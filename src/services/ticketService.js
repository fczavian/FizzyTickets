import { ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { Ticket } from '../models/Ticket.js';
import { config } from '../config/config.js';
import { embeds, PRIORITY_CONFIG } from '../utils/embedBuilder.js';
import { withLock } from '../utils/lock.js';
import { logger } from '../utils/logger.js';
import { canManageTicket, isGuildAdmin, computeCategoryRoleDiff } from '../utils/permissionChecker.js';
import { creationService } from './creationService.js';
import { assignmentService } from './assignmentService.js';
import { memberService } from './memberService.js';
import { lifecycleService } from './lifecycleService.js';

export const ticketService = {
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
