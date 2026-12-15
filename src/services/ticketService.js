import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { Ticket } from '../models/Ticket.js';
import { config } from '../config/config.js';
import { embeds, PRIORITY_CONFIG } from '../utils/embedBuilder.js';
import { withLock } from '../utils/lock.js';
import { logger } from '../utils/logger.js';
import { creationService } from './creationService.js';
import { assignmentService } from './assignmentService.js';
import { memberService } from './memberService.js';
import { lifecycleService } from './lifecycleService.js';
import { transferService } from './transferService.js';

export const ticketService = {
  ...transferService,
  ...lifecycleService,
  ...memberService,
  ...assignmentService,
  ...creationService,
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

  async renameTicket({ ticket, newName, channel, renamedBy }) {
    const formattedName = newName
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .substring(0, 32);
    await channel.setName(formattedName);

    ticket.lastActivityAt = new Date();
    await ticket.save();

    const embed = embeds.primary(
      'Ticket Renamed',
      `Channel renamed to **#${formattedName}** by <@${renamedBy.id}>.`
    );
    await channel.send({ embeds: [embed] });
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

        await channel
          .send({
            embeds: [leaveEmbed],
            components: [closeRow],
            allowedMentions: { parse: [] }
          })
          .catch(() => {});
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
