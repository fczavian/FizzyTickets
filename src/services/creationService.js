import { ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { Ticket } from '../models/Ticket.js';
import { Blacklist } from '../models/Blacklist.js';
import { config } from '../config/config.js';
import { embeds } from '../utils/embedBuilder.js';
import { aiService } from './aiService.js';
import { withLock } from '../utils/lock.js';
import { rateLimiter } from '../utils/rateLimiter.js';
import { logger } from '../utils/logger.js';
import { markTicket } from '../events/guild/messageCreate.js';

import { resolveStaffRoles } from '../utils/permissionChecker.js';

export const creationService = {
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
      const cooldownSec = config.features.cooldowns?.defaultCooldownSeconds ?? 15;
      if (config.features.cooldowns?.enabled) {
        const { onCooldown, secondsLeft } = rateLimiter.checkTicketCooldown(guild.id, member.id, cooldownSec);
        if (onCooldown) {
          throw new Error(
            `You are creating tickets too fast. Please wait ${secondsLeft} second(s) before opening another ticket.`
          );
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
          throw new Error(
            `You have reached the maximum open ticket limit (${maxLimit}). Please close an existing ticket first.`
          );
        }
      }

      // 4. Find Category configuration
      const category = guildConfig.categories?.find((c) => c.id === categoryId);
      if (!category) throw new Error('Category removed. Please use the latest panel.');

      if (
        config.features.ticketLimits.enabled &&
        category.limit &&
        (await Ticket.countDocuments({
          guildId: guild.id,
          userId: member.id,
          categoryId,
          status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] }
        })) >= category.limit
      )
        throw Error('Category ticket limit reached.');

      if (
        config.features.cooldowns.enabled &&
        category.cooldown &&
        (await Ticket.exists({
          guildId: guild.id,
          userId: member.id,
          categoryId,
          createdAt: { $gt: new Date(Date.now() - category.cooldown * 1000) }
        }))
      )
        throw Error('Please wait before opening another ticket in this category.');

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
        .replace('{category}', category.id)
        .slice(0, 100);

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

      const staffRoleIds = new Set(resolveStaffRoles(guildConfig, category).allStaffRoleIds);
      if (staffRoleIds.has(guild.id))
        throw Error('Remove @everyone from support roles before creating tickets.');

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
        if (!parentCategory || parentCategory.type !== ChannelType.GuildCategory) {
          throw Error('Category unavailable. Ask an administrator to review /setup.');
        }
        if (parentCategory) {
          channelOptions.parent = category.channelCategoryId;
        }
      }

      const channel = await guild.channels.create(channelOptions);

      try {
        // 9. Save Ticket document in MongoDB
        const initialPriority =
          category.defaultPriority || config.features.priority.defaultPriority || 'MEDIUM';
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
        const aiActive =
          category.ai !== false && aiService.isConfigured() && guildConfig.aiSettings?.consent === true;
        const welcomeEmbed = embeds.ticketWelcome(ticketDoc, category, member.user);
        const controlButtons = embeds.ticketControlButtons(ticketDoc);
        if (aiActive)
          controlButtons.push(
            new ActionRowBuilder().addComponents(
              new ButtonBuilder()
                .setCustomId('ticket_ai_escalate_' + channel.id)
                .setStyle(ButtonStyle.Secondary)
                .setLabel('Talk to a human')
            )
          );

        // Build staff mention list for initial alert (respecting mentionStaff toggle)
        const shouldMentionStaff = guildConfig.mentionStaff !== false;
        const staffPings = shouldMentionStaff
          ? Array.from(staffRoleIds)
              .map((id) => `<@&${id}>`)
              .join(' ')
          : '';
        const mentionContent = staffPings ? `<@${member.id}> ${staffPings}` : `<@${member.id}>`;

        const welcomeMessage = await channel.send({
          content:
            mentionContent +
            (category.greeting ? '\n' + category.greeting : '') +
            (aiActive
              ? '\nAI intake is enabled. Form answers and customer messages may reach the AI provider. Never share secrets.'
              : ''),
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

        logger.info(
          `Created ticket #${formattedCounter} in channel #${channel.name} (${channel.id}) for ${member.user.tag}`
        );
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
  }
};
