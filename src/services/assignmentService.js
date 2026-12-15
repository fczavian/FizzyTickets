import { GuildConfig } from '../models/GuildConfig.js';
import { Ticket } from '../models/Ticket.js';
import { config } from '../config/config.js';
import { aiService } from './aiService.js';
import { withLock } from '../utils/lock.js';
import { logger } from '../utils/logger.js';
import { isGuildAdmin, resolveStaffRoles } from '../utils/permissionChecker.js';

export const assignmentService = {
  async syncClaimerOverwrites({
    channel,
    guildConfig,
    category,
    newClaimerId = null,
    oldClaimerId = null,
    ticket
  }) {
    const { adminRoleIds, supportRoleIds } = resolveStaffRoles(guildConfig, category);
    const adminSet = new Set(adminRoleIds);
    const allSupportIds = [...new Set([...supportRoleIds, ...(guildConfig?.supportRoleIds || [])])].filter(
      (id) => !adminSet.has(id)
    );

    if (config.features.claiming.restrictToClaimerOnly) {
      if (newClaimerId) {
        for (const roleId of allSupportIds) {
          if (channel.permissionOverwrites.cache.has(roleId)) {
            await channel.permissionOverwrites
              .edit(roleId, { SendMessages: false })
              .catch((error) => logger.error('Discord synchronization failed in ' + channel.id, error));
          }
        }
        await channel.permissionOverwrites
          .edit(newClaimerId, {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true,
            AttachFiles: true,
            EmbedLinks: true,
            ManageMessages: true
          })
          .catch((error) => logger.error('Discord synchronization failed in ' + channel.id, error));
      } else {
        for (const roleId of allSupportIds) {
          if (channel.permissionOverwrites.cache.has(roleId)) {
            await channel.permissionOverwrites
              .edit(roleId, { SendMessages: true })
              .catch((error) => logger.error('Discord synchronization failed in ' + channel.id, error));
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
      await channel.permissionOverwrites
        .delete(oldClaimerId)
        .catch((error) => logger.error('Discord synchronization failed in ' + channel.id, error));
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

      if (updatedTicket.aiIntakeActive) {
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
      await channel
        .setTopic(
          `Ticket #${String(updatedTicket.ticketNumber).padStart(4, '0')} | Claimed by: ${member.user.tag}`
        )
        .catch((error) => logger.error('Discord synchronization failed in ' + channel.id, error));

      // Refresh Welcome Message Embed
      await this.refreshWelcomeMessage(updatedTicket, channel);

      await channel
        .send({
          content: '<@' + updatedTicket.userId + '> Your ticket has been assigned to <@' + member.id + '>.',
          allowedMentions: { users: [updatedTicket.userId] }
        })
        .catch((error) => logger.warn('Claim notice failed', error.message));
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

      if (existing.claimedBy !== member.id && !(await isGuildAdmin(member))) {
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
      await channel
        .setTopic(`Ticket #${String(updatedTicket.ticketNumber).padStart(4, '0')} | Unclaimed`)
        .catch((error) => logger.error('Discord synchronization failed in ' + channel.id, error));

      // Refresh Welcome Message Embed
      await this.refreshWelcomeMessage(updatedTicket, channel);

      return updatedTicket;
    });
  }
};
