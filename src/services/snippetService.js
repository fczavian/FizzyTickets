import { EmbedBuilder } from 'discord.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { config } from '../config/config.js';
import { withLock } from '../utils/lock.js';

const SLUG_REGEX = /^[a-z0-9-_]{1,32}$/;
const PLACEHOLDER_REGEX = /\{(user\.tag|staff\.tag|username|user|staff|ticket|channel|category|guild)\}/gi;

function sanitizeText(value, fallback = '') {
  const str = String(value ?? fallback);
  return str.replace(/@/g, '@\u200b');
}

function truncateText(text, maxLength) {
  if (!text || text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

export const snippetService = {
  validateSlug(rawName) {
    const slug = String(rawName || '').trim().toLowerCase();
    if (!SLUG_REGEX.test(slug)) {
      throw new Error('Snippet name must be 1-32 characters using only lowercase letters, numbers, `-`, or `_`.');
    }
    return slug;
  },

  validatePayload({ title = '', content = '' }) {
    const trimmedContent = String(content || '').trim();
    if (!trimmedContent) {
      throw new Error('Snippet content cannot be empty.');
    }
    if (trimmedContent.length > 1900) {
      throw new Error('Snippet content cannot exceed 1900 characters.');
    }

    const trimmedTitle = String(title || '').trim();
    if (trimmedTitle.length > 100) {
      throw new Error('Snippet title cannot exceed 100 characters.');
    }

    return {
      title: trimmedTitle,
      content: trimmedContent
    };
  },

  async listSnippets(guildId) {
    const guildConfig = await GuildConfig.findOne({ guildId }).select('snippets').lean();
    const snippets = Array.isArray(guildConfig?.snippets) ? guildConfig.snippets : [];
    return [...snippets].sort((a, b) => a.name.localeCompare(b.name));
  },

  async getSnippet(guildId, rawName) {
    const name = String(rawName || '').trim().toLowerCase();
    if (!name) return null;
    const guildConfig = await GuildConfig.findOne({ guildId }).select('snippets').lean();
    return guildConfig?.snippets?.find((s) => s.name === name) || null;
  },

  async addSnippet({ guildId, name, title = '', content, asEmbed = false, userId }) {
    if (!config.features.snippets.enabled) {
      throw new Error('Snippets are currently disabled in system settings.');
    }

    const slug = this.validateSlug(name);
    const validated = this.validatePayload({ title, content });

    return await withLock(`guild_snippets_${guildId}`, async () => {
      let guildConfig = await GuildConfig.findOne({ guildId });
      if (!guildConfig) {
        guildConfig = await GuildConfig.create({ guildId, ticketCounter: 0 });
      }

      const snippets = guildConfig.snippets || [];
      const maxPerGuild = config.features.snippets.maxPerGuild || 50;

      if (snippets.some((s) => s.name === slug)) {
        throw new Error(`A snippet named \`${slug}\` already exists. Use \`/snippet edit\` to update it.`);
      }

      if (snippets.length >= maxPerGuild) {
        throw new Error(`This server has reached the maximum limit of ${maxPerGuild} snippets.`);
      }

      const newSnippet = {
        name: slug,
        title: validated.title,
        content: validated.content,
        asEmbed: Boolean(asEmbed),
        createdBy: userId || null,
        updatedAt: new Date()
      };

      guildConfig.snippets.push(newSnippet);
      await guildConfig.save();

      return newSnippet;
    });
  },

  async updateSnippet({ guildId, name, title = '', content, asEmbed = false, userId }) {
    if (!config.features.snippets.enabled) {
      throw new Error('Snippets are currently disabled in system settings.');
    }

    const slug = this.validateSlug(name);
    const validated = this.validatePayload({ title, content });

    return await withLock(`guild_snippets_${guildId}`, async () => {
      const guildConfig = await GuildConfig.findOne({ guildId });
      const existing = guildConfig?.snippets?.find((s) => s.name === slug);

      if (!existing) {
        throw new Error(`Snippet \`${slug}\` was not found (it may have been deleted).`);
      }

      existing.title = validated.title;
      existing.content = validated.content;
      existing.asEmbed = Boolean(asEmbed);
      existing.updatedAt = new Date();
      if (!existing.createdBy && userId) {
        existing.createdBy = userId;
      }

      await guildConfig.save();
      return existing.toObject ? existing.toObject() : existing;
    });
  },

  async removeSnippet({ guildId, name }) {
    if (!config.features.snippets.enabled) {
      throw new Error('Snippets are currently disabled in system settings.');
    }

    const slug = this.validateSlug(name);

    return await withLock(`guild_snippets_${guildId}`, async () => {
      const result = await GuildConfig.findOneAndUpdate(
        { guildId, 'snippets.name': slug },
        { $pull: { snippets: { name: slug } } },
        { new: true }
      );

      if (!result) {
        throw new Error(`Snippet \`${slug}\` was not found.`);
      }

      return true;
    });
  },

  renderSnippet(snippet, context = {}) {
    const {
      targetUser = null,
      targetUserId = null,
      staffUser = null,
      ticket = null,
      channel = null,
      category = null,
      guild = null
    } = context;

    const resolvedTargetId = targetUser?.id || targetUserId || ticket?.userId || null;
    const resolvedStaffId = staffUser?.id || null;

    const tokens = {
      user: resolvedTargetId ? `<@${resolvedTargetId}>` : 'User',
      username: sanitizeText(targetUser?.username || targetUser?.globalName || 'User'),
      'user.tag': sanitizeText(targetUser?.tag || targetUser?.username || 'User'),
      staff: resolvedStaffId ? `<@${resolvedStaffId}>` : 'Staff',
      'staff.tag': sanitizeText(staffUser?.tag || staffUser?.username || 'Staff'),
      ticket: ticket?.ticketNumber != null ? `#${String(ticket.ticketNumber).padStart(4, '0')}` : '#0000',
      channel: channel?.id ? `<#${channel.id}>` : '#ticket',
      category: sanitizeText(category?.label || ticket?.categoryId || 'Support'),
      guild: sanitizeText(guild?.name || 'Server')
    };

    const replaceTokens = (raw) =>
      String(raw || '').replace(PLACEHOLDER_REGEX, (match, key) => {
        const mapped = tokens[key.toLowerCase()];
        return mapped !== undefined ? mapped : match;
      });

    const renderedTitle = snippet.title ? truncateText(replaceTokens(snippet.title), 256) : '';
    const maxBodyLength = snippet.asEmbed ? 4096 : 2000;
    const renderedContent = truncateText(replaceTokens(snippet.content), maxBodyLength);

    const allowedUserIds = [...new Set([resolvedTargetId, resolvedStaffId].filter(Boolean))];

    return {
      title: renderedTitle,
      content: renderedContent,
      asEmbed: Boolean(snippet.asEmbed),
      allowedMentions: {
        users: allowedUserIds,
        roles: [],
        parse: []
      }
    };
  },

  buildMessagePayload(snippet, context = {}) {
    const rendered = this.renderSnippet(snippet, context);

    if (rendered.asEmbed) {
      const embed = new EmbedBuilder()
        .setColor(config.bot.embedColor)
        .setDescription(rendered.content)
        .setFooter({ text: `Snippet: ${snippet.name}` })
        .setTimestamp();

      if (rendered.title) {
        embed.setTitle(rendered.title);
      }

      return {
        embeds: [embed],
        allowedMentions: rendered.allowedMentions
      };
    }

    const plainText = rendered.title ? `**${rendered.title}**\n${rendered.content}` : rendered.content;
    return {
      content: truncateText(plainText, 2000),
      allowedMentions: rendered.allowedMentions
    };
  }
};
