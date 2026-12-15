import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { Ticket } from '../models/Ticket.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { config } from '../config/config.js';
import { embeds } from '../utils/embedBuilder.js';
import { withLock, enqueue } from '../utils/lock.js';
import { canManageTicket } from '../utils/permissionChecker.js';
import { logger } from '../utils/logger.js';

const pendingTimers = new Map();
import { conversation, truncateText } from './conversation.js';
export { redactSecrets } from './conversation.js';

export function parseAiDecision(rawText, { forceEscalate = false } = {}) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        parsed = null;
      }
    }
  }

  if (parsed && typeof parsed === 'object') {
    const rawAction = String(parsed.action || '')
      .trim()
      .toLowerCase();
    const action = forceEscalate || rawAction === 'escalate' ? 'escalate' : 'ask';
    const reply = String(parsed.reply || '').trim();
    const summary = String(parsed.summary || '').trim();

    return {
      action,
      reply: truncateText(
        reply || (action === 'ask' ? 'Could you share a bit more detail or a screenshot of the issue?' : ''),
        1900
      ),
      summary: truncateText(
        summary || reply || 'User requested assistance; escalated for human review.',
        3500
      )
    };
  }

  // Fallback if model returned plain text instead of JSON
  const fallbackText = truncateText(
    cleaned || 'Please share any extra details or screenshots so our team can assist.',
    1900
  );
  if (forceEscalate) {
    return {
      action: 'escalate',
      reply: '',
      summary: fallbackText
    };
  }

  return {
    action: 'ask',
    reply: fallbackText,
    summary: ''
  };
}

export function resolveEscalationRoles(guildConfig, category) {
  if (config.features.perCategoryRoles.enabled && Array.isArray(category?.supportRoleIds) && category.supportRoleIds.length > 0) {
    return [...new Set(category.supportRoleIds)];
  }
  if (Array.isArray(guildConfig?.supportRoleIds) && guildConfig.supportRoleIds.length > 0) {
    return [...new Set(guildConfig.supportRoleIds)];
  }
  if (Array.isArray(guildConfig?.adminRoleIds) && guildConfig.adminRoleIds.length > 0) {
    return [...new Set(guildConfig.adminRoleIds)];
  }
  return [];
}

import { aiClient } from './aiClient.js';

export const aiService = {
  ...aiClient,
  ...conversation,
  async disableLastIntakePrompt(channel, messageId) {
    if (!channel || !messageId) return;
    try {
      const msg = await channel.messages.fetch(messageId).catch(() => null);
      if (!msg || !msg.components?.length) return;

      const disabledRows = msg.components.map((row) => {
        const nextRow = new ActionRowBuilder();
        for (const comp of row.components || []) {
          nextRow.addComponents(ButtonBuilder.from(comp).setDisabled(true));
        }
        return nextRow;
      });
      await msg.edit({ components: disabledRows });
    } catch {
      // Ignore missing or deleted messages
    }
  },

  async handleInitialIntake({ ticket, channel, guildConfig, category }) {
    if (!this.isConfigured() || guildConfig?.aiSettings?.consent !== true) {
      return;
    }

    const lockKey = `ticket_ai_${channel.id}`;
    let typingInterval = null;

    try {
      await enqueue(lockKey, async () => {
        const fresh = await Ticket.findOne({ channelId: channel.id });
        if (
          !fresh ||
          fresh.aiEscalated ||
          !fresh.aiIntakeActive ||
          fresh.status === 'CLOSED' ||
          fresh.status === 'CLOSING'
        ) {
          return;
        }

        await channel.sendTyping().catch(() => {});
        typingInterval = setInterval(() => channel.sendTyping().catch(() => {}), 8000);
        typingInterval.unref?.();

        const messages = await this.buildConversationMessages({
          ticket: fresh,
          channel,
          guildConfig,
          category,
          forceEscalate: false
        });

        const rawReply = await this.requestChatCompletion(fresh, messages);
        const decision = parseAiDecision(rawReply, { forceEscalate: false });

        // Re-check DB state in case staff claimed/replied/closed while AI was generating
        const latest = await Ticket.findOne({ channelId: channel.id });
        if (
          !latest ||
          latest.aiEscalated ||
          !latest.aiIntakeActive ||
          latest.status === 'CLOSED' ||
          latest.status === 'CLOSING'
        ) {
          return;
        }

        if (decision.action === 'escalate') {
          await this.escalateTicket({
            ticket: latest,
            channel,
            summary: decision.summary,
            escalatedBy: 'AI'
          });
          return;
        }

        await this.postIntakeReply({
          ticket: latest,
          channel,
          replyText: decision.reply
        });
      });
    } catch (error) {
      logger.warn(`FizzyAI initial intake failed for ticket #${ticket.ticketNumber}: ${error.message}`);
      const latest = await Ticket.findOne({ channelId: channel.id }).catch(() => null);
      if (latest && latest.aiIntakeActive && !latest.aiEscalated && latest.status !== 'CLOSED' && latest.status !== 'CLOSING') {
        await this.escalateTicket({
          ticket: latest,
          channel,
          summary: this.buildFallbackSummary(
            latest,
            category,
            'FizzyAI could not complete intake automatically.'
          ),
          escalatedBy: 'AI_FALLBACK'
        }).catch(() => {});
      }
    } finally {
      if (typingInterval) clearInterval(typingInterval);
    }
  },

  scheduleUserMessage({ message, ticket }) {
    if (!this.isConfigured()) return;
    if (!ticket || ticket.aiEscalated || !ticket.aiIntakeActive) return;
    if (message.author.id !== ticket.userId) return;

    const channelId = message.channel.id;
    const existingTimer = pendingTimers.get(channelId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const debounceMs = config.features.ai.debounceMs ?? 1200;
    const timer = setTimeout(() => {
      pendingTimers.delete(channelId);
      void this.processUserTurn(message.channel).catch((err) => {
        logger.error(`Error in FizzyAI turn for channel ${channelId}:`, err);
      });
    }, debounceMs);
    timer.unref?.();

    pendingTimers.set(channelId, timer);
  },

  async stopIntakeOnStaffIntervention({ ticket, staffMember, channel }) {
    if (!ticket || ticket.aiEscalated || !ticket.aiIntakeActive) return;

    const existingTimer = pendingTimers.get(channel.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      pendingTimers.delete(channel.id);
    }

    const updated = await Ticket.findOneAndUpdate(
      { channelId: channel.id, aiEscalated: false },
      {
        aiIntakeActive: false,
        aiEscalated: true,
        aiEscalatedAt: new Date(),
        aiEscalatedBy: staffMember?.id || 'STAFF'
      },
      { new: true }
    );

    if (updated?.aiLastPromptMessageId) {
      await this.disableLastIntakePrompt(channel, updated.aiLastPromptMessageId);
    }
  },

  async processUserTurn(channel) {
    const lockKey = `ticket_ai_${channel.id}`;
    let typingInterval = null;

    try {
      await enqueue(lockKey, async () => {
        const ticket = await Ticket.findOne({ channelId: channel.id });
        if (!ticket || ticket.aiEscalated || !ticket.aiIntakeActive) return;
        if (ticket.status === 'CLOSED' || ticket.status === 'CLOSING') return;

        const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id }).lean();
        if (guildConfig?.aiSettings?.consent !== true) return;

        const category = guildConfig?.categories?.find((c) => c.id === ticket.categoryId) || null;
        if (!category || category.ai === false) return;
        const maxTurns = config.features.ai.maxIntakeTurns || 6;
        const forceEscalate = (ticket.aiTurnCount || 0) >= maxTurns;

        await channel.sendTyping().catch(() => {});
        typingInterval = setInterval(() => channel.sendTyping().catch(() => {}), 8000);
        typingInterval.unref?.();

        const messages = await this.buildConversationMessages({
          ticket,
          channel,
          guildConfig,
          category,
          forceEscalate
        });

        const rawReply = await this.requestChatCompletion(ticket, messages);
        const decision = parseAiDecision(rawReply, { forceEscalate });

        // Re-check DB state in case staff claimed/replied/closed during the HTTP call
        const latest = await Ticket.findOne({ channelId: channel.id });
        if (!latest || latest.aiEscalated || !latest.aiIntakeActive) return;
        if (latest.status === 'CLOSED' || latest.status === 'CLOSING') return;

        if (decision.action === 'escalate' || forceEscalate) {
          await this.escalateTicket({
            ticket: latest,
            channel,
            summary: decision.summary,
            escalatedBy: 'AI'
          });
          return;
        }

        await this.postIntakeReply({
          ticket: latest,
          channel,
          replyText: decision.reply
        });
      });
    } catch (error) {
      logger.warn(`FizzyAI turn failed for channel ${channel.id}: ${error.message}`);
      const latest = await Ticket.findOne({ channelId: channel.id }).catch(() => null);
      if (
        latest &&
        !latest.aiEscalated &&
        latest.aiIntakeActive &&
        latest.status !== 'CLOSED' &&
        latest.status !== 'CLOSING'
      ) {
        const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id })
          .lean()
          .catch(() => null);
        const category = guildConfig?.categories?.find((c) => c.id === latest.categoryId) || null;
        await this.escalateTicket({
          ticket: latest,
          channel,
          summary: this.buildFallbackSummary(
            latest,
            category,
            'FizzyAI encountered an error and handed this ticket over to human staff.'
          ),
          escalatedBy: 'AI_FALLBACK'
        }).catch(() => {});
      }
    } finally {
      if (typingInterval) clearInterval(typingInterval);
    }
  },

  async postIntakeReply({ ticket, channel, replyText }) {
    if (ticket.aiLastPromptMessageId) {
      await this.disableLastIntakePrompt(channel, ticket.aiLastPromptMessageId);
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`ticket_ai_escalate_${channel.id}`)
        .setLabel('Escalate to Human Staff')
        .setEmoji('🙋')
        .setStyle(ButtonStyle.Secondary)
    );

    const plainMessage = truncateText(`<@${ticket.userId}> ${String(replyText || '').trim()}`, 2000);

    const sentMsg = await channel.send({
      content: plainMessage,
      components: [row],
      allowedMentions: { users: [ticket.userId], parse: [] }
    });

    ticket.aiTurnCount = (ticket.aiTurnCount || 0) + 1;
    ticket.aiLastPromptMessageId = sentMsg.id;
    ticket.lastActivityAt = new Date();
    ticket.inactivityWarningSent = false;
    await ticket.save();
  },

  buildFallbackSummary(ticket, category, note = '') {
    const lines = [
      `**Category:** ${category?.label || ticket.categoryId}`,
      `**Subject:** ${ticket.subject || 'No subject provided'}`
    ];

    if (Array.isArray(ticket.answers) && ticket.answers.length > 0) {
      for (const item of ticket.answers.slice(0, 5)) {
        lines.push(`• **${item.question}:** ${truncateText(item.answer || 'N/A', 200)}`);
      }
    } else if (ticket.description && ticket.description !== 'No description provided') {
      lines.push(`**Details:** ${truncateText(ticket.description, 400)}`);
    }

    if (note) {
      lines.push(`\n*${note}*`);
    }
    return truncateText(lines.join('\n'), 3500);
  },

  async escalateTicket({ ticket, channel, summary = null, escalatedBy = 'AI' }) {
    const existingTimer = pendingTimers.get(channel.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      pendingTimers.delete(channel.id);
    }

    const lockKey = `ticket_state_${channel.id}`;

    return await withLock(lockKey, async () => {
      const freshTicket = await Ticket.findOne({ channelId: channel.id });
      if (!freshTicket) {
        throw new Error('Ticket record no longer exists.');
      }
      if (freshTicket.status === 'CLOSED' || freshTicket.status === 'CLOSING') {
        throw new Error('Cannot escalate a closed ticket.');
      }
      if (freshTicket.aiEscalated) {
        return freshTicket;
      }

      const guildConfig = await GuildConfig.findOne({ guildId: channel.guild.id }).lean();
      const category = guildConfig?.categories?.find((c) => c.id === freshTicket.categoryId) || null;

      let finalSummary = String(summary || '').trim();
      if (
        !finalSummary &&
        escalatedBy === 'AI' &&
        this.isConfigured() &&
        guildConfig?.aiSettings?.consent === true
      ) {
        try {
          const messages = await this.buildConversationMessages({
            ticket: freshTicket,
            channel,
            guildConfig,
            category,
            forceEscalate: true
          });
          const raw = await this.requestChatCompletion(freshTicket, messages, 10000);
          const decision = parseAiDecision(raw, { forceEscalate: true });
          finalSummary = decision.summary;
        } catch {
          finalSummary = '';
        }
      }

      if (!finalSummary) {
        finalSummary = this.buildFallbackSummary(freshTicket, category);
      }

      const lastPromptId = freshTicket.aiLastPromptMessageId;

      // Hard lock BEFORE sending to prevent any concurrent AI reply
      freshTicket.aiEscalated = true;
      freshTicket.aiIntakeActive = false;
      freshTicket.aiEscalatedAt = new Date();
      freshTicket.aiEscalatedBy = escalatedBy;
      freshTicket.aiEscalationSummary = truncateText(finalSummary, 3500);
      freshTicket.lastActivityAt = new Date();
      freshTicket.inactivityWarningSent = false;
      await freshTicket.save();

      if (lastPromptId) {
        await this.disableLastIntakePrompt(channel, lastPromptId);
      }

      const rolesToPing = resolveEscalationRoles(guildConfig, category);
      const rolePings = rolesToPing.map((id) => `<@&${id}>`).join(' ');

      const summaryEmbed = embeds
        .primary('📋 Issue Summary — Escalated to Human Staff', truncateText(finalSummary, 3900))
        .addFields(
          { name: '👤 Ticket Creator', value: `<@${freshTicket.userId}>`, inline: true },
          {
            name: '📁 Category',
            value: category ? `${category.emoji || '🎫'} ${category.label}` : freshTicket.categoryId,
            inline: true
          }
        )
        .setFooter({ text: 'FizzyAI intake complete • AI replies disabled for this ticket' });

      await channel.send({
        content: rolePings ? `${rolePings} <@${freshTicket.userId}>` : `<@${freshTicket.userId}>`,
        embeds: [summaryEmbed],
        allowedMentions: {
          roles: rolesToPing,
          users: [freshTicket.userId],
          parse: []
        }
      });

      logger.info(
        `Escalated ticket #${freshTicket.ticketNumber} (${channel.id}) to human staff (${escalatedBy}).`
      );
      return freshTicket;
    });
  },

  async handleManualEscalateButton(interaction) {
    const channelId = interaction.customId.replace('ticket_ai_escalate_', '');
    const ticket = await Ticket.findOne({ channelId });

    if (!ticket) {
      return interaction.reply({
        embeds: [embeds.error('Not Found', 'No ticket data found for this channel.')],
        flags: [MessageFlags.Ephemeral]
      });
    }

    const isCreator = ticket.userId === interaction.user.id;
    const isStaff = await canManageTicket(interaction.member, ticket);
    if (!isCreator && !isStaff) {
      return interaction.reply({
        embeds: [
          embeds.error(
            'Permission Denied',
            'Only the ticket creator or support staff can escalate this ticket.'
          )
        ],
        flags: [MessageFlags.Ephemeral]
      });
    }

    if (ticket.aiEscalated || !ticket.aiIntakeActive) {
      return interaction.reply({
        embeds: [
          embeds.warning('Already Escalated', 'This ticket has already been escalated to human staff.')
        ],
        flags: [MessageFlags.Ephemeral]
      });
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      await this.escalateTicket({
        ticket,
        channel: interaction.channel,
        summary: null,
        escalatedBy: interaction.user.id
      });

      return await interaction.editReply({
        embeds: [embeds.success('Escalated', 'Summary posted and category staff have been notified.')]
      });
    } catch (error) {
      return await interaction.editReply({
        embeds: [embeds.error('Escalation Failed', error.message)]
      });
    }
  }
};
