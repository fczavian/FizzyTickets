import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { Ticket } from '../models/Ticket.js';
import { Blacklist } from '../models/Blacklist.js';
import { config } from '../config/config.js';
import { embeds } from '../utils/embedBuilder.js';
import { transcriptService } from './transcriptService.js';
import { aiService } from './aiService.js';
import { withLock } from '../utils/lock.js';
import { logger } from '../utils/logger.js';
import { canManageTicket } from '../utils/permissionChecker.js';
import { markTicket } from '../events/guild/messageCreate.js';

export const lifecycleService = {
  async disableCloseRequestMessage(channel, messageId, statusNote = null) {
    if (!channel || !messageId) return;

    try {
      const msg = await channel.messages.fetch(messageId).catch(() => null);
      if (!msg) return;

      const disabledRows = (msg.components || []).map((row) => {
        const nextRow = new ActionRowBuilder();
        for (const comp of row.components || []) {
          const btn = ButtonBuilder.from(comp).setDisabled(true);
          nextRow.addComponents(btn);
        }
        return nextRow;
      });

      const editPayload = { components: disabledRows };
      if (statusNote && msg.embeds?.length > 0) {
        const updatedEmbed = EmbedBuilder.from(msg.embeds[0]).setFooter({ text: statusNote });
        editPayload.embeds = [updatedEmbed];
      }

      await msg.edit(editPayload);
    } catch (error) {
      logger.debug(`Could not disable close request message ${messageId}:`, error.message);
    }
  },

  async _closeTicketUnlocked({
    freshTicket,
    channel,
    closedByUser,
    reason = 'Closed by user/staff',
    condition = {}
  }) {
    const pendingMsgId = freshTicket.closeRequestMessageId;
    const aiPromptMsgId = freshTicket.aiLastPromptMessageId;

    freshTicket = await Ticket.findOneAndUpdate(
      {
        _id: freshTicket._id,
        status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] },
        ...condition
      },
      {
        $set: {
          status: 'CLOSED',
          closedAt: new Date(),
          closedBy: closedByUser.id,
          closeReason: reason,
          aiIntakeActive: false,
          closeRequestedAt: null,
          closeRequestedBy: null,
          closeRequestReason: null,
          closeRequestMessageId: null,
          closeRequestAutoCloseAt: null
        },
        $unset: { remindAt: 1, feedback: 1, rating: 1, ratedAt: 1 }
      },
      { new: true }
    );
    if (!freshTicket) throw Error('Ticket changed or already closed. Check the current controls.');

    if (pendingMsgId) {
      await this.disableCloseRequestMessage(
        channel,
        pendingMsgId,
        `Ticket closed by ${closedByUser.tag || closedByUser.id}`
      );
    }
    if (aiPromptMsgId) {
      await aiService.disableLastIntakePrompt(channel, aiPromptMsgId);
    }

    const failed = [];
    for (const id of new Set([freshTicket.userId, ...freshTicket.addedUsers])) {
      try {
        await channel.permissionOverwrites.edit(id, { SendMessages: false });
      } catch (error) {
        failed.push(id);
        logger.error('Cannot revoke posting permission in ' + channel.id, error);
      }
    }

    // Generate HTML Transcript and dispatch to log channel and DM
    const delivery = await transcriptService
      .handleTicketClosureTranscripts(freshTicket, channel, closedByUser, reason)
      .catch((error) => {
        logger.error('Transcript delivery failed', error);
        return 'Delivery failed';
      });

    // Post closed action box in channel
    const closedEmbed = new EmbedBuilder()
      .setColor('#ED4245')
      .setTitle('🔒 Ticket Closed')
      .setFooter({
        text:
          'Transcript • ' +
          delivery +
          (failed.length ? ' • Check posting permissions for ' + failed.length + ' participants' : '')
      })
      .setDescription(`This ticket was closed by <@${closedByUser.id}>.\n` + `**Reason:** ${reason}`)
      .setTimestamp();

    const closedButtons = embeds.closedControlButtons(freshTicket);

    if (config.features.ratings.enabled && !closedByUser.bot) {
      closedButtons.push(
        new ActionRowBuilder().addComponents(
          ...[1, 2, 3, 4, 5].map((score) =>
            new ButtonBuilder()
              .setCustomId('rate_' + score)
              .setLabel(score + ' ★')
              .setStyle(ButtonStyle.Secondary)
          )
        )
      );
    }
    const controls = await channel.send({
      embeds: [closedEmbed],
      components: closedButtons
    });
    await Ticket.updateOne(
      { _id: freshTicket._id, closedAt: freshTicket.closedAt },
      { closureMessageId: controls.id }
    );

    logger.info(`Ticket #${freshTicket.ticketNumber} closed by ${closedByUser.tag}`);
    return freshTicket;
  },

  async closeTicket({ ticket, channel, closedByUser, condition = {}, reason = 'Closed by user/staff' }) {
    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      return this._closeTicketUnlocked({ freshTicket: ticket, channel, closedByUser, condition, reason });
    });
  },

  async requestClose({ ticket, channel, requestedByUser, reason = 'Issue appears resolved' }) {
    if (!config.features.closeRequest.enabled) {
      throw new Error('Close requests are currently disabled in system settings.');
    }

    const cleanReason =
      String(reason || '')
        .trim()
        .slice(0, 500) || 'Issue appears resolved';
    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOne({ channelId: ticket.channelId });
      if (!freshTicket) {
        throw new Error('Ticket record no longer exists.');
      }
      if (freshTicket.status === 'CLOSED' || freshTicket.status === 'CLOSING') {
        throw new Error('Cannot request closure on a closed ticket.');
      }
      if (freshTicket.closeRequestedAt) {
        throw new Error('A close request is already pending for this ticket.');
      }

      const creatorMember = await channel.guild.members.fetch(freshTicket.userId).catch(() => null);
      if (!creatorMember) {
        throw new Error('Ticket creator is no longer in this server. Use `/ticket close` instead.');
      }

      const autoCloseHours = Number(config.features.closeRequest.autoCloseHours) || 0;
      const autoCloseAt = autoCloseHours > 0 ? new Date(Date.now() + autoCloseHours * 60 * 60 * 1000) : null;

      const autoCloseNote = autoCloseAt
        ? `\n\nIf there is no response, this ticket will automatically close <t:${Math.floor(autoCloseAt.getTime() / 1000)}:R>.`
        : '';

      const requestEmbed = embeds.warning(
        'Close Request',
        `<@${requestedByUser.id}> has requested to close this ticket.\n` +
          `**Reason:** ${cleanReason}\n\n` +
          `<@${freshTicket.userId}>, please confirm below if your issue has been resolved or keep the ticket open.${autoCloseNote}`
      );

      const actionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`ticket_closereq_accept_${channel.id}`)
          .setLabel('Confirm Close')
          .setEmoji('✅')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`ticket_closereq_decline_${channel.id}`)
          .setLabel('Keep Open')
          .setEmoji('💬')
          .setStyle(ButtonStyle.Secondary)
      );

      const promptMessage = await channel.send({
        content: `<@${freshTicket.userId}>`,
        embeds: [requestEmbed],
        components: [actionRow],
        allowedMentions: { users: [freshTicket.userId], parse: [] }
      });

      freshTicket.closeRequestedAt = new Date();
      freshTicket.closeRequestedBy = requestedByUser.id;
      freshTicket.closeRequestReason = cleanReason;
      freshTicket.closeRequestMessageId = promptMessage.id;
      freshTicket.closeRequestAutoCloseAt = autoCloseAt;
      freshTicket.lastActivityAt = new Date();
      freshTicket.inactivityWarningSent = false;
      await freshTicket.save();

      logger.info(`Close request sent for ticket #${freshTicket.ticketNumber} by ${requestedByUser.tag}`);
      return freshTicket;
    });
  },

  async acceptCloseRequest({ ticket, channel, acceptedByUser, member }) {
    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOne({ channelId: ticket.channelId });
      if (!freshTicket) {
        throw new Error('Ticket record no longer exists.');
      }
      if (freshTicket.status === 'CLOSED' || freshTicket.status === 'CLOSING') {
        throw new Error('This ticket is already closed.');
      }
      if (!freshTicket.closeRequestedAt) {
        throw new Error('This close request is no longer active.');
      }

      const isCreator = freshTicket.userId === member.id;
      const isStaff = await canManageTicket(member, freshTicket);
      if (!isCreator && !isStaff) {
        throw new Error('Only the ticket creator or support staff can confirm this close request.');
      }

      const reason = freshTicket.closeRequestReason || 'Close request confirmed';
      return await this._closeTicketUnlocked({
        freshTicket,
        channel,
        condition: {
          closeRequestMessageId: ticket.closeRequestMessageId,
          closeRequestedAt: ticket.closeRequestedAt
        },
        closedByUser: acceptedByUser,
        reason
      });
    });
  },

  async declineCloseRequest({ ticket, channel, declinedByUser, member }) {
    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOne({ channelId: ticket.channelId });
      if (!freshTicket) {
        throw new Error('Ticket record no longer exists.');
      }
      if (freshTicket.status === 'CLOSED' || freshTicket.status === 'CLOSING') {
        throw new Error('This ticket is already closed.');
      }
      if (!freshTicket.closeRequestedAt) {
        throw new Error('There is no pending close request on this ticket.');
      }

      const isCreator = freshTicket.userId === member.id;
      const isStaff = await canManageTicket(member, freshTicket);
      const staffAllowed = Boolean(config.features.closeRequest.allowStaffCancel);

      if (!isCreator && !(isStaff && staffAllowed)) {
        throw new Error('Only the ticket creator can keep this ticket open.');
      }

      const promptMsgId = freshTicket.closeRequestMessageId;
      const result = await Ticket.updateOne(
        {
          _id: ticket._id,
          closeRequestMessageId: ticket.closeRequestMessageId,
          closeRequestedAt: ticket.closeRequestedAt,
          status: freshTicket.status
        },
        {
          $set: {
            closeRequestedAt: null,
            closeRequestedBy: null,
            closeRequestReason: null,
            closeRequestMessageId: null,
            closeRequestAutoCloseAt: null,
            lastActivityAt: new Date(),
            inactivityWarningSent: false
          }
        }
      );
      if (!result.modifiedCount) throw Error('Request changed. Check the latest message.');

      if (promptMsgId) {
        await this.disableCloseRequestMessage(
          channel,
          promptMsgId,
          `Declined by ${declinedByUser.tag || declinedByUser.id}`
        );
      }

      const keptOpenEmbed = embeds.success(
        'Ticket Kept Open',
        `<@${declinedByUser.id}> declined the close request. This ticket will remain open.`
      );
      await channel.send({ embeds: [keptOpenEmbed] });

      logger.info(`Close request declined for ticket #${freshTicket.ticketNumber} by ${declinedByUser.tag}`);
      return freshTicket;
    });
  },

  async reopenTicket(args) {
    return withLock('create_ticket_' + args.ticket.guildId + '_' + args.ticket.userId, () =>
      withLock('ticket_state_' + args.ticket.channelId, () => this.reopenUnderLock(args))
    );
  },

  async reopenUnderLock({ ticket, channel, reopenedByUser }) {
    if (!config.features.reopen.enabled) {
      throw new Error('Ticket reopening is disabled.');
    }

    if (ticket.status !== 'CLOSED') {
      throw new Error('Only closed tickets can be reopened.');
    }

    if (
      config.features.blacklist.enabled &&
      (await Blacklist.exists({ guildId: ticket.guildId, userId: ticket.userId }))
    ) {
      throw Error('Remove the blacklist entry before reopening.');
    }
    if (config.features.ticketLimits.enabled) {
      const settings = await GuildConfig.findOne({ guildId: ticket.guildId }).lean();
      const active = {
        guildId: ticket.guildId,
        userId: ticket.userId,
        status: { $in: ['OPEN', 'REOPENED', 'CLAIMED'] }
      };
      const category = settings?.categories?.find((c) => c.id === ticket.categoryId);
      if (
        (await Ticket.countDocuments(active)) >=
          (settings?.ticketLimit || config.features.ticketLimits.maxOpenTicketsPerUser) ||
        (category?.limit &&
          (await Ticket.countDocuments({ ...active, categoryId: ticket.categoryId })) >= category.limit)
      ) {
        throw Error('Open ticket limit reached.');
      }
    }
    // Check reopen time window
    const reopenWindowMinutes = config.features.reopen.reopenWindowMinutes || 60;
    if (ticket.closedAt) {
      const elapsedMinutes = (Date.now() - new Date(ticket.closedAt).getTime()) / (1000 * 60);
      if (elapsedMinutes > reopenWindowMinutes) {
        throw new Error(`The reopen window of ${reopenWindowMinutes} minutes has passed.`);
      }
    }

    ticket = await Ticket.findOneAndUpdate(
      {
        _id: ticket._id,
        status: 'CLOSED',
        closedAt: ticket.closedAt,
        deletedAt: null
      },
      {
        workflow: 'Open',
        status: ticket.claimedBy ? 'CLAIMED' : 'REOPENED',
        reopenedAt: new Date(),
        reopenedBy: reopenedByUser.id,
        lastActivityAt: new Date(),
        inactivityWarningSent: false
      },
      { new: true }
    );
    if (!ticket) throw new Error('This closure is no longer current.');

    markTicket(channel.id);
    if (ticket.closureMessageId) {
      await channel.messages
        .edit(ticket.closureMessageId, { components: [] })
        .catch((error) => logger.warn('Cannot retire close controls', error.message));
    }
    const failures = [];
    for (const id of new Set([ticket.userId, ...ticket.addedUsers])) {
      try {
        await channel.permissionOverwrites.edit(id, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
          AttachFiles: true,
          EmbedLinks: true
        });
      } catch (err) {
        failures.push(id);
        logger.error('Failed to restore member ' + id, err);
      }
    }
    if (failures.length)
      await channel.send({
        content: 'Reopened with permission errors. Staff should check members ' + failures.join(', '),
        allowedMentions: { parse: [] }
      });

    await this.refreshWelcomeMessage(ticket, channel);

    const reopenEmbed = embeds.success(
      'Ticket Reopened',
      `This ticket was reopened by <@${reopenedByUser.id}>.`
    );
    await channel.send({ embeds: [reopenEmbed] });

    logger.info(`Ticket #${ticket.ticketNumber} reopened by ${reopenedByUser.tag}`);
    return ticket;
  }
};
