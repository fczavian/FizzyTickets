import {
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} from 'discord.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { Ticket } from '../models/Ticket.js';
import { Blacklist } from '../models/Blacklist.js';
import { config } from '../config/config.js';
import { embeds, PRIORITY_CONFIG } from '../utils/embedBuilder.js';
import { transcriptService } from './transcriptService.js';
import { aiService } from './aiService.js';
import { withLock } from '../utils/lock.js';
import { rateLimiter } from '../utils/rateLimiter.js';
import { logger } from '../utils/logger.js';
import {
  canManageTicket,
  isGuildAdmin,
  resolveStaffRoles,
  computeCategoryRoleDiff
} from '../utils/permissionChecker.js';

import { markTicket } from '../events/guild/messageCreate.js';

export const ticketService = {
  async createTicket({ guild, member, categoryId, subject, description, answers = [] }) {
    const lockKey = `create_ticket_${guild.id}_${member.id}`;

    return await withLock(lockKey, async () => {
      // 1. Blacklist check
      if (config.features.blacklist.enabled) {
        const isBlacklisted = await Blacklist.findOne({
          guildId: guild.id,
          userId: member.id
        }).lean();

        if (isBlacklisted) {
          throw new Error(`You are blacklisted from opening tickets. Reason: ${isBlacklisted.reason}`);
        }
      }

      // 2. Cooldown check (anti-spam protection)
      const cooldownSec = config.features.cooldowns?.defaultCooldownSeconds || 15;
      if (config.features.cooldowns?.enabled) {
        const { onCooldown, secondsLeft } = rateLimiter.checkTicketCooldown(guild.id, member.id, cooldownSec);
        if (onCooldown) {
          throw new Error(`You are creating tickets too fast. Please wait ${secondsLeft} second(s) before opening another ticket.`);
        }
      }

      // 3. Fetch or initialize GuildConfig
      let guildConfig = await GuildConfig.findOne({ guildId: guild.id });
      if (!guildConfig) {
        guildConfig = await GuildConfig.create({
          guildId: guild.id,
          ticketCounter: 0
        });
      }

      // 4. User Ticket Limit check
      if (config.features.ticketLimits.enabled) {
        const maxLimit = guildConfig.ticketLimit || config.features.ticketLimits.maxOpenTicketsPerUser || 3;
        const activeTicketsCount = await Ticket.countDocuments({
          guildId: guild.id,
          userId: member.id,
          status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] }
        });

        if (activeTicketsCount >= maxLimit) {
          throw new Error(`You have reached the maximum open ticket limit (${maxLimit}). Please close an existing ticket first.`);
        }
      }

      // 4. Find Category configuration
      const category = guildConfig.categories?.find(c => c.id === categoryId);
      if (!category) throw new Error('Category removed. Please use the latest panel.');

      if (config.features.ticketLimits.enabled && category.limit && await Ticket.countDocuments({
        guildId: guild.id, userId: member.id, categoryId, status: { $in: ['OPEN','CLAIMED','REOPENED'] }
      }) >= category.limit) throw Error('Category ticket limit reached.');

      if (config.features.cooldowns.enabled && category.cooldown && await Ticket.exists({
        guildId: guild.id, userId: member.id, categoryId, createdAt: { $gt: new Date(Date.now() - category.cooldown * 1000) }
      })) throw Error('Please wait before opening another ticket in this category.');

      // 5. Increment counter atomically
      const updatedConfig = await GuildConfig.findOneAndUpdate(
        { guildId: guild.id },
        { $inc: { ticketCounter: 1 } },
        { new: true, upsert: true }
      );

      const ticketNumber = updatedConfig.ticketCounter;
      const formattedCounter = String(ticketNumber).padStart(4, '0');

      // 6. Build channel name
      const channelName = (category.namingFormat || 'ticket-{counter}')
        .replace('{counter}', formattedCounter)
        .replace('{username}', member.user.username.toLowerCase().replace(/[^a-z0-9]/g, ''))
        .replace('{category}', category.id).slice(0, 100);

      // 7. Prepare channel permission overwrites
      const permissionOverwrites = [
        {
          id: guild.id,
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: member.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks
          ]
        },
        {
          id: guild.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.ManageMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles
          ]
        }
      ];

      // Staff roles permission determination
      const staffRoleIds = new Set();

      // Add admin roles
      if (Array.isArray(guildConfig.adminRoleIds)) {
        guildConfig.adminRoleIds.forEach((id) => staffRoleIds.add(id));
      }

      // Add category roles or global roles
      if (config.features.perCategoryRoles.enabled && Array.isArray(category.supportRoleIds) && category.supportRoleIds.length > 0) {
        category.supportRoleIds.forEach((id) => staffRoleIds.add(id));
      } else if (Array.isArray(guildConfig.supportRoleIds)) {
        guildConfig.supportRoleIds.forEach((id) => staffRoleIds.add(id));
      }

      for (const roleId of staffRoleIds) {
        permissionOverwrites.push({
          id: roleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.ManageMessages
          ]
        });
      }

      // 8. Create Discord text channel
      const channelOptions = {
        name: channelName,
        type: ChannelType.GuildText,
        topic: `Ticket #${formattedCounter} | Creator: ${member.user.tag} (${member.id}) | Category: ${category.label}`,
        permissionOverwrites
      };

      if (category.channelCategoryId) {
        const parentCategory = guild.channels.cache.get(category.channelCategoryId);
        if (parentCategory && parentCategory.type === ChannelType.GuildCategory) {
          channelOptions.parent = category.channelCategoryId;
        }
      }

      const channel = await guild.channels.create(channelOptions);

      try {
        // 9. Save Ticket document in MongoDB
        const initialPriority = category.defaultPriority || config.features.priority.defaultPriority || 'MEDIUM';
        const ticketDoc = await Ticket.create({
          guildId: guild.id,
          channelId: channel.id,
          ticketNumber,
          categoryId: category.id,
          userId: member.id,
          priority: initialPriority,
          subject: subject || 'No subject provided',
          description: description || 'No description provided',
          answers: answers || [],
          status: 'OPEN',
          lastActivityAt: new Date()
        });

        markTicket(channel.id);
        // 10. Send Welcome Embed with Action Buttons
        const aiActive = category.ai !== false && aiService.isConfigured() && guildConfig.aiSettings?.consent === true;
        const welcomeEmbed = embeds.ticketWelcome(ticketDoc, category, member.user);
        const controlButtons = embeds.ticketControlButtons(ticketDoc);
        if (aiActive) controlButtons.push(new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('ticket_ai_escalate_' + channel.id)
            .setStyle(ButtonStyle.Secondary).setLabel('Talk to a human')
        ));

        // Build staff mention list for initial alert (respecting mentionStaff toggle)
        const shouldMentionStaff = guildConfig.mentionStaff !== false;
        const staffPings = shouldMentionStaff
          ? Array.from(staffRoleIds).map((id) => `<@&${id}>`).join(' ')
          : '';
        const mentionContent = staffPings ? `<@${member.id}> ${staffPings}` : `<@${member.id}>`;

        const welcomeMessage = await channel.send({
          content: mentionContent + (category.greeting ? "\n" + category.greeting : "") + (aiActive ? '\nAI intake is enabled. Form answers and customer messages may reach the AI provider. Never share secrets.' : ''),
          allowedMentions: { users: [member.id], roles: shouldMentionStaff ? [...staffRoleIds] : [] },
          embeds: [welcomeEmbed],
          components: controlButtons
        });

        ticketDoc.welcomeMessageId = welcomeMessage.id;

        // Enable FizzyAI intake if configured and enabled for this server

        if (aiActive) {
          ticketDoc.aiIntakeActive = true;
          ticketDoc.aiEscalated = false;
        }

        await ticketDoc.save();

        // Record creation for cooldown tracking
        rateLimiter.recordTicketCreation(guild.id, member.id);

        if (aiActive) {
          // Run async so ticket creation never hits Discord's 3-second interaction limit
          void aiService
            .handleInitialIntake({
              ticket: ticketDoc,
              channel,
              guildConfig,
              category
            })
            .catch((err) => logger.error(`Initial FizzyAI intake failed for #${formattedCounter}:`, err));
        }

        logger.info(`Created ticket #${formattedCounter} in channel #${channel.name} (${channel.id}) for ${member.user.tag}`);
        return { ticket: ticketDoc, channel };
      } catch (error) {
        try {
          await channel.delete('Ticket setup failed');
          await Ticket.deleteOne({ channelId: channel.id });
        } catch (cleanupError) {
          logger.error('Review incomplete ticket ' + channel.id, cleanupError);
        }
        throw error;
      }
    });
  },

  async syncClaimerOverwrites({ channel, guildConfig, category, newClaimerId = null, oldClaimerId = null, ticket }) {
    const { adminRoleIds, supportRoleIds } = resolveStaffRoles(guildConfig, category);
    const adminSet = new Set(adminRoleIds);
    const allSupportIds = [...new Set([...supportRoleIds, ...(guildConfig?.supportRoleIds || [])])].filter(
      (id) => !adminSet.has(id)
    );

    if (config.features.claiming.restrictToClaimerOnly) {
      if (newClaimerId) {
        for (const roleId of allSupportIds) {
          if (channel.permissionOverwrites.cache.has(roleId)) {
            await channel.permissionOverwrites.edit(roleId, { SendMessages: false }).catch(() => {});
          }
        }
        await channel.permissionOverwrites.edit(newClaimerId, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
          AttachFiles: true,
          EmbedLinks: true,
          ManageMessages: true
        }).catch(() => {});
      } else {
        for (const roleId of allSupportIds) {
          if (channel.permissionOverwrites.cache.has(roleId)) {
            await channel.permissionOverwrites.edit(roleId, { SendMessages: true }).catch(() => {});
          }
        }
      }
    }

    if (
      oldClaimerId &&
      oldClaimerId !== newClaimerId &&
      oldClaimerId !== ticket.userId &&
      !(ticket.addedUsers || []).includes(oldClaimerId)
    ) {
      await channel.permissionOverwrites.delete(oldClaimerId).catch(() => {});
    }
  },

  async claimTicket({ ticket, member, channel }) {
    if (!config.features.claiming.enabled) {
      throw new Error('Ticket claiming is currently disabled in system settings.');
    }

    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      // Atomic claim check on active tickets only
      const updatedTicket = await Ticket.findOneAndUpdate(
        {
          channelId: ticket.channelId,
          claimedBy: null,
          status: { $in: ['OPEN', 'REOPENED'] }
        },
        { claimedBy: member.id, status: 'CLAIMED', lastActivityAt: new Date(), inactivityWarningSent: false },
        { new: true }
      );

      if (!updatedTicket) {
        const current = await Ticket.findOne({ channelId: ticket.channelId }).lean();
        if (!current) throw new Error('Ticket record no longer exists.');
        if (current.status === 'CLOSED' || current.status === 'CLOSING') {
          throw new Error('Cannot claim a closed ticket.');
        }
        throw new Error('This ticket has already been claimed by another staff member.');
      }

      if (updatedTicket.aiIntakeActive || !updatedTicket.aiEscalated) {
        updatedTicket.aiIntakeActive = false;
        if (!updatedTicket.aiEscalated) {
          updatedTicket.aiEscalated = true;
          updatedTicket.aiEscalatedAt = new Date();
          updatedTicket.aiEscalatedBy = member.id;
        }
        await updatedTicket.save();
        if (updatedTicket.aiLastPromptMessageId) {
          await aiService.disableLastIntakePrompt(channel, updatedTicket.aiLastPromptMessageId);
        }
      }

      if (!updatedTicket) throw Error('Assignment changed. Try again.');
      const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id }).lean();
      const category = guildConfig?.categories?.find((c) => c.id === updatedTicket.categoryId) || null;
      await this.syncClaimerOverwrites({
        channel,
        guildConfig,
        category,
        newClaimerId: member.id,
        oldClaimerId: null,
        ticket: updatedTicket
      });

      // Update Channel Topic
      await channel.setTopic(
        `Ticket #${String(updatedTicket.ticketNumber).padStart(4, '0')} | Claimed by: ${member.user.tag}`
      ).catch(() => {});

      // Refresh Welcome Message Embed
      await this.refreshWelcomeMessage(updatedTicket, channel);

      await channel.send({ content: '<@' + updatedTicket.userId + '> Your ticket has been assigned to <@' + member.id + '>.',
        allowedMentions: { users: [updatedTicket.userId] } }).catch(error => logger.warn('Claim notice failed', error.message));
      return updatedTicket;
    });
  },

  async unclaimTicket({ ticket, member, channel }) {
    if (!config.features.claiming.enabled) {
      throw new Error('Ticket claiming is currently disabled in system settings.');
    }

    if (!config.features.claiming.allowStaffUnclaim) {
      throw new Error('Staff unclaiming is disabled.');
    }

    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const existing = await Ticket.findOne({ channelId: ticket.channelId });
      if (!existing) {
        throw new Error('Ticket record no longer exists.');
      }
      if (existing.status === 'CLOSED' || existing.status === 'CLOSING') {
        throw new Error('Cannot unclaim a closed ticket.');
      }
      if (!existing.claimedBy) {
        throw new Error('This ticket is not currently claimed.');
      }

      if (existing.claimedBy !== member.id && !await isGuildAdmin(member)) {
        throw Error('Only the assignee or an administrator can release this claim.');
      }
      const oldClaimerId = existing.claimedBy;
      const updatedTicket = await Ticket.findOneAndUpdate(
        { channelId: ticket.channelId, claimedBy: oldClaimerId, status: existing.status },
        { claimedBy: null, status: 'OPEN', lastActivityAt: new Date() },
        { new: true }
      );

      if (!updatedTicket) throw Error('Assignment changed. Try again.');
      const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id }).lean();
      const category = guildConfig?.categories?.find((c) => c.id === updatedTicket.categoryId) || null;
      await this.syncClaimerOverwrites({
        channel,
        guildConfig,
        category,
        newClaimerId: null,
        oldClaimerId,
        ticket: updatedTicket
      });

      // Update Channel Topic
      await channel.setTopic(
        `Ticket #${String(updatedTicket.ticketNumber).padStart(4, '0')} | Unclaimed`
      ).catch(() => {});

      // Refresh Welcome Message Embed
      await this.refreshWelcomeMessage(updatedTicket, channel);

      return updatedTicket;
    });
  },

  async setPriority({ ticket, priority, member, channel }) {
    if (!config.features.priority.enabled) {
      throw new Error('Priority management is disabled in system settings.');
    }

    const validPriorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
    if (!validPriorities.includes(priority)) {
      throw new Error('Invalid priority level.');
    }

    ticket.priority = priority;
    ticket.lastActivityAt = new Date();
    await ticket.save();

    await this.refreshWelcomeMessage(ticket, channel);

    const priorityInfo = PRIORITY_CONFIG[priority];
    const alertEmbed = embeds.primary(
      'Priority Updated',
      `Ticket priority changed to **${priorityInfo.emoji} ${priorityInfo.label}** by <@${member.id}>.`
    );
    await channel.send({ embeds: [alertEmbed] });

    return ticket;
  },

  async addUser({ ticket, targetUser, channel, addedBy }) {
    if (!config.features.memberManagement.enabled) {
      throw new Error('Member management is disabled.');
    }

    if (targetUser.bot || !await channel.guild.members.fetch(targetUser.id)) throw Error('Select a server member.');
    if (ticket.userId === targetUser.id || ticket.addedUsers.includes(targetUser.id)) {
      throw new Error('This user is already part of this ticket.');
    }

    await channel.permissionOverwrites.edit(targetUser.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      AttachFiles: true,
      EmbedLinks: true
    });

    ticket.addedUsers.push(targetUser.id);
    ticket.lastActivityAt = new Date();
    await ticket.save();

    const successEmbed = embeds.success(
      'User Added',
      `<@${targetUser.id}> was added to the ticket by <@${addedBy.id}>.`
    );
    await channel.send({ embeds: [successEmbed] });
  },

  async removeUser({ ticket, targetUser, channel, removedBy }) {
    if (!config.features.memberManagement.enabled) {
      throw new Error('Member management is disabled.');
    }

    if (ticket.userId === targetUser.id) {
      throw new Error('You cannot remove the ticket creator from their own ticket.');
    }

    if (!ticket.addedUsers.includes(targetUser.id)) throw Error('This member was not added.');
    await channel.permissionOverwrites.delete(targetUser.id);

    ticket.addedUsers = ticket.addedUsers.filter((id) => id !== targetUser.id);
    ticket.lastActivityAt = new Date();
    await ticket.save();

    const successEmbed = embeds.warning(
      'User Removed',
      `<@${targetUser.id}> was removed from the ticket by <@${removedBy.id}>.`
    );
    await channel.send({ embeds: [successEmbed] });
  },

  async renameTicket({ ticket, newName, channel, renamedBy }) {
    const formattedName = newName.toLowerCase().replace(/[^a-z0-9-]/g, '-').substring(0, 32);
    await channel.setName(formattedName);

    ticket.lastActivityAt = new Date();
    await ticket.save();

    const embed = embeds.primary(
      'Ticket Renamed',
      `Channel renamed to **#${formattedName}** by <@${renamedBy.id}>.`
    );
    await channel.send({ embeds: [embed] });
  },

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

  async _closeTicketUnlocked({ freshTicket, channel, closedByUser, reason = 'Closed by user/staff' }) {
    const pendingMsgId = freshTicket.closeRequestMessageId;
    const aiPromptMsgId = freshTicket.aiLastPromptMessageId;

    freshTicket.status = 'CLOSED';
    freshTicket.feedback = undefined;
    freshTicket.rating = undefined;
    freshTicket.ratedAt = undefined;
    freshTicket.remindAt = undefined;
    freshTicket.closedAt = new Date();
    freshTicket.closedBy = closedByUser.id;
    freshTicket.closeReason = reason;
    freshTicket.closeRequestedAt = null;
    freshTicket.closeRequestedBy = null;
    freshTicket.closeRequestReason = null;
    freshTicket.closeRequestMessageId = null;
    freshTicket.closeRequestAutoCloseAt = null;
    freshTicket.aiIntakeActive = false;
    await freshTicket.save();

    if (pendingMsgId) {
      await this.disableCloseRequestMessage(channel, pendingMsgId, `Ticket closed by ${closedByUser.tag || closedByUser.id}`);
    }
    if (aiPromptMsgId) {
      await aiService.disableLastIntakePrompt(channel, aiPromptMsgId);
    }

    // Revoke ticket creator write permissions
    await channel.permissionOverwrites.edit(freshTicket.userId, {
      SendMessages: false
    }).catch(() => {});

    for (const addedId of freshTicket.addedUsers) {
      await channel.permissionOverwrites.edit(addedId, {
        SendMessages: false
      }).catch(() => {});
    }

    // Generate HTML Transcript and dispatch to log channel and DM
    const delivery = await transcriptService.handleTicketClosureTranscripts(freshTicket, channel, closedByUser, reason)
      .catch(error => {
        logger.error('Transcript delivery failed', error);
        return 'Delivery failed';
      });

    // Post closed action box in channel
    const closedEmbed = new EmbedBuilder()
      .setColor('#ED4245')
      .setTitle('🔒 Ticket Closed')
      .setFooter({ text: 'Transcript • ' + delivery })
      .setDescription(
        `This ticket was closed by <@${closedByUser.id}>.\n` +
        `**Reason:** ${reason}`
      )
      .setTimestamp();

    const closedButtons = embeds.closedControlButtons(freshTicket);

    if (config.features.ratings.enabled && !closedByUser.bot) {
      closedButtons.push(new ActionRowBuilder().addComponents(...[1,2,3,4,5].map(score =>
        new ButtonBuilder().setCustomId('rate_' + score).setLabel(score + ' ★').setStyle(ButtonStyle.Secondary))));
    }
    const controls = await channel.send({
      embeds: [closedEmbed],
      components: closedButtons
    });
    await Ticket.updateOne({ _id: freshTicket._id, closedAt: freshTicket.closedAt }, { closureMessageId: controls.id });

    logger.info(`Ticket #${freshTicket.ticketNumber} closed by ${closedByUser.tag}`);
    return freshTicket;
  },

  async closeTicket({ ticket, channel, closedByUser, condition = {}, reason = 'Closed by user/staff' }) {
    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOneAndUpdate({
        channelId: ticket.channelId, status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] }, ...condition
      }, { status: 'CLOSED', closedAt: new Date(), closedBy: closedByUser.id, closeReason: reason }, { new: true });
      if (!freshTicket) {
        throw new Error('Ticket record no longer exists.');
      }


      return await this._closeTicketUnlocked({
        freshTicket,
        channel,
        closedByUser,
        reason
      });
    });
  },

  async requestClose({ ticket, channel, requestedByUser, reason = 'Issue appears resolved' }) {
    if (!config.features.closeRequest.enabled) {
      throw new Error('Close requests are currently disabled in system settings.');
    }

    const cleanReason = String(reason || '').trim().slice(0, 500) || 'Issue appears resolved';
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
      const autoCloseAt =
        autoCloseHours > 0 ? new Date(Date.now() + autoCloseHours * 60 * 60 * 1000) : null;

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
      freshTicket.closeRequestedAt = null;
      freshTicket.closeRequestedBy = null;
      freshTicket.closeRequestReason = null;
      freshTicket.closeRequestMessageId = null;
      freshTicket.closeRequestAutoCloseAt = null;
      freshTicket.lastActivityAt = new Date();
      freshTicket.inactivityWarningSent = false;
      await freshTicket.save();

      if (promptMsgId) {
        await this.disableCloseRequestMessage(channel, promptMsgId, `Declined by ${declinedByUser.tag || declinedByUser.id}`);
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

  async reopenTicket({ ticket, channel, reopenedByUser }) {
    if (!config.features.reopen.enabled) {
      throw new Error('Ticket reopening is disabled.');
    }

    if (ticket.status !== 'CLOSED') {
      throw new Error('Only closed tickets can be reopened.');
    }

    if (config.features.blacklist.enabled && await Blacklist.exists({ guildId: ticket.guildId, userId: ticket.userId })) {
      throw Error('Remove the blacklist entry before reopening.');
    }
    if (config.features.ticketLimits.enabled) {
      const settings = await GuildConfig.findOne({ guildId: ticket.guildId }).lean();
      const active = { guildId: ticket.guildId, userId: ticket.userId, status: { $in: ['OPEN','REOPENED','CLAIMED'] } };
      const category = settings?.categories?.find(c => c.id === ticket.categoryId);
      if (await Ticket.countDocuments(active) >= (settings?.ticketLimit || config.features.ticketLimits.maxOpenTicketsPerUser)
        || (category?.limit && await Ticket.countDocuments({ ...active, categoryId: ticket.categoryId }) >= category.limit)) {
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

    ticket = await Ticket.findOneAndUpdate({
      _id: ticket._id, status: 'CLOSED', closedAt: ticket.closedAt, deletedAt: null
    }, {
      workflow: 'Open', status: ticket.claimedBy ? 'CLAIMED' : 'REOPENED',
      reopenedAt: new Date(), reopenedBy: reopenedByUser.id,
      lastActivityAt: new Date(), inactivityWarningSent: false
    }, { new: true });
    if (!ticket) throw new Error('This closure is no longer current.');

    markTicket(channel.id);
    if (ticket.closureMessageId) {
      await channel.messages.edit(ticket.closureMessageId, { components: [] })
        .catch(error => logger.warn('Cannot retire close controls', error.message));
    }
    const failures = [];
    for (const id of new Set([ticket.userId, ...ticket.addedUsers])) {
      try {
        await channel.permissionOverwrites.edit(id, {
          ViewChannel: true, SendMessages: true, ReadMessageHistory: true,
          AttachFiles: true, EmbedLinks: true
        });
      } catch (err) {
        failures.push(id);
        logger.error('Failed to restore member ' + id, err);
      }
    }
    if (failures.length) await channel.send({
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
  },

  async transferTicket({ ticket, targetUser, callerMember, channel }) {
    if (!config.features.claiming.enabled || !config.features.transfer.enabled) {
      throw new Error('Ticket transfer is currently disabled in system settings.');
    }

    if (targetUser.bot) {
      throw new Error('You cannot transfer a ticket to a bot.');
    }

    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOne({ channelId: ticket.channelId });
      if (!freshTicket) {
        throw new Error('Ticket record no longer exists.');
      }
      if (freshTicket.status === 'CLOSED' || freshTicket.status === 'CLOSING') {
        throw new Error('Cannot transfer a closed ticket.');
      }

      const callerIsStaff = await canManageTicket(callerMember, freshTicket);
      if (!callerIsStaff) {
        throw new Error('You do not have permission to transfer this ticket.');
      }

      if (
        freshTicket.claimedBy &&
        freshTicket.claimedBy !== callerMember.id &&
        !config.features.transfer.allowAnyStaffTransfer
      ) {
        const callerIsAdmin = await isGuildAdmin(callerMember);
        if (!callerIsAdmin) {
          throw new Error('Only the current claimer or an administrator can transfer this ticket.');
        }
      }

      if (!freshTicket.claimedBy && !config.features.transfer.allowUnclaimedTransfer) {
        throw new Error('Unclaimed tickets cannot be transferred. Use `/ticket claim` instead.');
      }

      if (freshTicket.claimedBy === targetUser.id) {
        throw new Error(`This ticket is already claimed by <@${targetUser.id}>.`);
      }

      const targetMember = await channel.guild.members.fetch(targetUser.id).catch(() => null);
      if (!targetMember) {
        throw new Error('Target user is no longer in this server.');
      }

      const targetCanManage = await canManageTicket(targetMember, freshTicket);
      if (!targetCanManage) {
        throw new Error(`<@${targetUser.id}> does not have staff permissions for this ticket category.`);
      }

      const oldClaimerId = freshTicket.claimedBy;
      freshTicket.claimedBy = targetMember.id;
      freshTicket.status = 'CLAIMED';
      freshTicket.lastActivityAt = new Date();
      freshTicket.inactivityWarningSent = false;
      await freshTicket.save();

      const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id }).lean();
      const category = guildConfig?.categories?.find((c) => c.id === freshTicket.categoryId) || null;

      await this.syncClaimerOverwrites({
        channel,
        guildConfig,
        category,
        newClaimerId: targetMember.id,
        oldClaimerId,
        ticket: freshTicket
      });

      const formattedCounter = String(freshTicket.ticketNumber).padStart(4, '0');
      await channel.setTopic(
        `Ticket #${formattedCounter} | Claimed by: ${targetMember.user.tag}`
      ).catch(() => {});

      await this.refreshWelcomeMessage(freshTicket, channel);

      const previousNote = oldClaimerId && oldClaimerId !== callerMember.id
        ? `\nPrevious claimer: <@${oldClaimerId}>`
        : '';
      const transferEmbed = embeds.primary(
        'Ticket Transferred',
        `<@${callerMember.id}> transferred this ticket to <@${targetMember.id}>.${previousNote}`
      );
      await channel.send({ content: '<@' + targetMember.id + '>', allowedMentions: { users: [targetMember.id] }, embeds: [transferEmbed] });

      logger.info(`Transferred ticket #${formattedCounter} to ${targetMember.user.tag} by ${callerMember.user.tag}`);
      return freshTicket;
    });
  },

  async moveTicketCategory({ ticket, targetCategoryId, callerMember, channel }) {
    if (!config.features.categoryMove.enabled) {
      throw new Error('Category moving is currently disabled in system settings.');
    }

    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOne({ channelId: ticket.channelId });
      if (!freshTicket) {
        throw new Error('Ticket record no longer exists.');
      }
      if (freshTicket.status === 'CLOSED' || freshTicket.status === 'CLOSING') {
        throw new Error('Cannot move a closed ticket.');
      }

      const callerIsStaff = await canManageTicket(callerMember, freshTicket);
      if (!callerIsStaff) {
        throw new Error('You do not have permission to move this ticket.');
      }

      const normalizedTargetId = String(targetCategoryId || '').trim().toLowerCase();
      const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id }).lean();
      const newCategory = guildConfig?.categories?.find((c) => c.id === normalizedTargetId);

      if (!newCategory) {
        throw new Error(`Category \`${targetCategoryId}\` was not found in server settings.`);
      }

      if (freshTicket.categoryId === newCategory.id) {
        throw new Error(`This ticket is already in **${newCategory.label}**.`);
      }

      const previousCategoryId = freshTicket.categoryId;
      const oldCategory = guildConfig?.categories?.find((c) => c.id === previousCategoryId) || null;

      // Pre-flight bot permissions & destination Discord category capacity
      const botMember = channel.guild.members.me || (await channel.guild.members.fetchMe().catch(() => null));
      if (
        !botMember ||
        !botMember.permissionsIn(channel).has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])
      ) {
        throw new Error('I need `Manage Channels` and `Manage Roles` permissions in this channel to move it.');
      }

      let destParent = null;
      if (newCategory.channelCategoryId) {
        destParent = await channel.guild.channels.fetch(newCategory.channelCategoryId).catch(() => null);
        if (!destParent || destParent.type !== ChannelType.GuildCategory) {
          throw new Error(`The Discord category configured for **${newCategory.label}** no longer exists.`);
        }

        if (channel.parentId !== destParent.id) {
          const siblingCount = channel.guild.channels.cache.filter((c) => c.parentId === destParent.id).size;
          if (siblingCount >= 50) {
            throw new Error(`Destination Discord category **${destParent.name}** has reached Discord's 50-channel limit.`);
          }
          if (!botMember.permissionsIn(destParent).has(PermissionFlagsBits.ManageChannels)) {
            throw new Error(`I lack \`Manage Channels\` permission in destination category **${destParent.name}**.`);
          }
        }
      }

      // 1. Structural move first (lockPermissions: false preserves ticket member/staff overwrites)
      if (destParent && channel.parentId !== destParent.id) {
        await channel.setParent(destParent.id, { lockPermissions: false });
      }

      // 2. Reconcile staff role overwrites without stripping admins, creator, or addedUsers
      const { rolesToRemove, rolesToEnsure, newNonAdminSupportRoles } = computeCategoryRoleDiff(
        guildConfig,
        oldCategory,
        newCategory
      );

      for (const roleId of rolesToRemove) {
        await channel.permissionOverwrites.delete(roleId).catch(() => {});
      }

      const restrictOtherStaff = Boolean(config.features.claiming.restrictToClaimerOnly && freshTicket.claimedBy);
      const nonAdminSet = new Set(newNonAdminSupportRoles);

      for (const roleId of rolesToEnsure) {
        if (!channel.guild.roles.cache.has(roleId)) continue;
        await channel.permissionOverwrites.edit(roleId, {
          ViewChannel: true,
          SendMessages: !(restrictOtherStaff && nonAdminSet.has(roleId)),
          ReadMessageHistory: true,
          AttachFiles: true,
          EmbedLinks: true,
          ManageMessages: true
        }).catch(() => {});
      }

      // Re-assert creator and addedUsers access defensively
      const participantIds = [freshTicket.userId, ...(freshTicket.addedUsers || [])];
      for (const uid of participantIds) {
        await channel.permissionOverwrites.edit(uid, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
          AttachFiles: true,
          EmbedLinks: true
        }).catch(() => {});
      }

      // 3. Cross-department claimer check: unclaim if claimer cannot manage the new category
      let autoUnclaimedFrom = null;
      if (freshTicket.claimedBy) {
        const claimerMember = await channel.guild.members.fetch(freshTicket.claimedBy).catch(() => null);
        const canStayClaimed = claimerMember
          ? await canManageTicket(claimerMember, { categoryId: newCategory.id })
          : false;

        if (!canStayClaimed) {
          autoUnclaimedFrom = freshTicket.claimedBy;
          freshTicket.claimedBy = null;
          freshTicket.status = 'OPEN';

          await this.syncClaimerOverwrites({
            channel,
            guildConfig,
            category: newCategory,
            newClaimerId: null,
            oldClaimerId: autoUnclaimedFrom,
            ticket: freshTicket
          });
        }
      }

      // 4. Optional non-fatal channel rename (guards against Discord 2-renames/10-min rate limit)
      const formattedCounter = String(freshTicket.ticketNumber).padStart(4, '0');
      if (config.features.categoryMove.renameChannelOnMove && newCategory.namingFormat) {
        const creatorUser = await channel.client.users.fetch(freshTicket.userId).catch(() => null);
        const safeUsername = (creatorUser?.username || 'user').toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';
        const nextName = newCategory.namingFormat
          .replace('{counter}', formattedCounter)
          .replace('{username}', safeUsername)
          .replace('{category}', newCategory.id)
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '-')
          .substring(0, 32);

        if (nextName && nextName !== channel.name) {
          await channel.setName(nextName).catch((err) => {
            logger.warn(`Non-fatal channel rename skipped during move for #${formattedCounter}: ${err.message}`);
          });
        }
      }

      // 5. Persist DB state & refresh UI
      freshTicket.categoryId = newCategory.id;
      freshTicket.lastActivityAt = new Date();
      freshTicket.inactivityWarningSent = false;
      await freshTicket.save();

      const topicParts = [`Ticket #${formattedCounter}`, `Category: ${newCategory.label}`];
      if (freshTicket.claimedBy) {
        const claimerUser = await channel.client.users.fetch(freshTicket.claimedBy).catch(() => null);
        if (claimerUser) topicParts.push(`Claimed by: ${claimerUser.tag}`);
      }
      await channel.setTopic(topicParts.join(' | ')).catch(() => {});

      await this.refreshWelcomeMessage(freshTicket, channel);

      const oldLabel = oldCategory ? `${oldCategory.emoji || '🎫'} ${oldCategory.label}` : previousCategoryId;
      const newLabel = `${newCategory.emoji || '🎫'} ${newCategory.label}`;
      const unclaimNote = autoUnclaimedFrom
        ? `\nPrevious claimer <@${autoUnclaimedFrom}> was unclaimed (no staff role in the new category).`
        : '';

      const moveEmbed = embeds.primary(
        'Ticket Category Moved',
        `<@${callerMember.id}> moved this ticket from **${oldLabel}** to **${newLabel}**.${unclaimNote}`
      );

      const shouldPing =
        guildConfig?.mentionStaff !== false &&
        config.features.categoryMove.pingNewCategoryRoles &&
        newNonAdminSupportRoles.length > 0;

      const pingContent = shouldPing
        ? newNonAdminSupportRoles.map((id) => `<@&${id}>`).join(' ')
        : undefined;

      await channel.send({
        content: pingContent,
        embeds: [moveEmbed],
        allowedMentions: shouldPing ? { roles: newNonAdminSupportRoles, parse: [] } : { parse: [] }
      });

      logger.info(`Moved ticket #${formattedCounter} to category ${newCategory.id} by ${callerMember.user.tag}`);
      return { ticket: freshTicket, newCategory, autoUnclaimedFrom };
    });
  },

  async deleteTicket({ ticket, channel, deletedByUser }) {
    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const deleted = await Ticket.findOneAndUpdate({
        _id: ticket._id, channelId: channel.id, guildId: channel.guild.id,
        status: 'CLOSED', closedAt: ticket.closedAt, deletedAt: null
      }, { deletedAt: new Date() });
      if (!deleted) throw new Error('This closure is no longer current.');
      try {
        await channel.delete('Ticket deleted by ' + deletedByUser.tag);
      } catch (error) {
        if (error.code !== 10003) {
          await Ticket.updateOne({ _id: deleted._id }, { deletedAt: null });
          throw error;
        }
      }
    });
  },

  async handleMemberLeave({ ticket, member, guild }) {
    if (!config.features.memberLeaveHandling.enabled) return;

    const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
    if (!channel) return;

    const lockKey = `ticket_state_${ticket.channelId}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOne({ channelId: ticket.channelId });
      if (!freshTicket || freshTicket.status === 'CLOSED' || freshTicket.status === 'CLOSING') {
        return;
      }

      const userTag = member.user?.tag || member.id;
      const formattedCounter = String(freshTicket.ticketNumber).padStart(4, '0');
      let modified = false;

      // 1. Assigned staff member left -> unclaim and restore staff permissions
      if (freshTicket.claimedBy === member.id && config.features.memberLeaveHandling.unclaimOnStaffLeave) {
        const guildConfig = await GuildConfig.findOne({ guildId: guild.id }).lean();
        const category = guildConfig?.categories?.find((c) => c.id === freshTicket.categoryId) || null;

        freshTicket.claimedBy = null;
        freshTicket.status = 'OPEN';
        freshTicket.lastActivityAt = new Date();
        modified = true;
        await freshTicket.save();

        await this.syncClaimerOverwrites({
          channel,
          guildConfig,
          category,
          newClaimerId: null,
          oldClaimerId: member.id,
          ticket: freshTicket
        });

        await channel.setTopic(`Ticket #${formattedCounter} | Unclaimed`).catch(() => {});
        await this.refreshWelcomeMessage(freshTicket, channel);

        const unclaimEmbed = embeds.warning(
          'Assigned Staff Left',
          `Assigned staff member <@${member.id}> (${userTag}) left the server.\n` +
          `This ticket has been automatically unclaimed and returned to the queue.`
        );
        await channel.send({ embeds: [unclaimEmbed], allowedMentions: { parse: [] } }).catch(() => {});
      }

      // 2. Added participant left -> clean up addedUsers & channel overwrite
      if (
        Array.isArray(freshTicket.addedUsers) &&
        freshTicket.addedUsers.includes(member.id) &&
        config.features.memberLeaveHandling.cleanupAddedUserOnLeave
      ) {
        freshTicket.addedUsers = freshTicket.addedUsers.filter((id) => id !== member.id);
        modified = true;
        await freshTicket.save();

        if (member.id !== freshTicket.userId) {
          await channel.permissionOverwrites.delete(member.id).catch(() => {});
        }
      }

      // 3. Ticket creator left -> notify staff with quick Close button
      if (freshTicket.userId === member.id && config.features.memberLeaveHandling.notifyOnCreatorLeave) {
        const leaveEmbed = embeds.warning(
          'Ticket Creator Left',
          `Ticket creator <@${member.id}> (${userTag}) has left the server.`
        );

        const closeRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`ticket_close_${channel.id}`)
            .setLabel('Close Ticket')
            .setEmoji('🔒')
            .setStyle(ButtonStyle.Danger)
        );

        await channel.send({
          embeds: [leaveEmbed],
          components: [closeRow],
          allowedMentions: { parse: [] }
        }).catch(() => {});
      }

      if (modified) {
        logger.info(`Processed member leave (${userTag}) for ticket #${formattedCounter} (${channel.id})`);
      }
    });
  },

  async refreshWelcomeMessage(ticket, channel) {
    if (!ticket.welcomeMessageId) return;

    try {
      const welcomeMsg = await channel.messages.fetch(ticket.welcomeMessageId).catch(() => null);
      if (!welcomeMsg) return;

      const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id }).lean();
      const category = guildConfig?.categories?.find((c) => c.id === ticket.categoryId);
      const creatorUser = await channel.client.users.fetch(ticket.userId).catch(() => null);

      const updatedEmbed = embeds.ticketWelcome(ticket, category, creatorUser);
      const updatedButtons = embeds.ticketControlButtons(ticket);

      await welcomeMsg.edit({
        embeds: [updatedEmbed],
        components: updatedButtons
      });
    } catch (error) {
      logger.debug(`Could not update welcome message for ticket ${ticket.channelId}:`, error.message);
    }
  }
};
