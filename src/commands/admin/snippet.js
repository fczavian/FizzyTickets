import {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder
} from 'discord.js';
import { config } from '../../config/config.js';
import { snippetService } from '../../services/snippetService.js';
import { embeds } from '../../utils/embedBuilder.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';

function buildSnippetModal({ customId, title, existing = null }) {
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title);

  if (!existing) {
    const nameInput = new TextInputBuilder()
      .setCustomId('snippet_name')
      .setLabel('Snippet Name (slug: a-z, 0-9, -, _)')
      .setPlaceholder('e.g. refund-policy')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(32);
    modal.addComponents(new ActionRowBuilder().addComponents(nameInput));
  }

  const titleInput = new TextInputBuilder()
    .setCustomId('snippet_title')
    .setLabel('Optional Title (bold header or embed title)')
    .setPlaceholder('e.g. Refund Policy')
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(100);
  if (existing?.title) {
    titleInput.setValue(existing.title);
  }

  const contentInput = new TextInputBuilder()
    .setCustomId('snippet_content')
    .setLabel('Message Content (supports {user}, {ticket})')
    .setPlaceholder('Hi {user}, please share your order ID for {ticket}...')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1900);
  if (existing?.content) {
    contentInput.setValue(existing.content);
  }

  const modeInput = new TextInputBuilder()
    .setCustomId('snippet_mode')
    .setLabel('Delivery Mode: text or embed')
    .setPlaceholder('text')
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(10)
    .setValue(existing?.asEmbed ? 'embed' : 'text');

  modal.addComponents(
    new ActionRowBuilder().addComponents(titleInput),
    new ActionRowBuilder().addComponents(contentInput),
    new ActionRowBuilder().addComponents(modeInput)
  );

  return modal;
}

export default {
  data: new SlashCommandBuilder()
    .setName('snippet')
    .setDescription('Manage reusable canned response snippets for staff')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Create a new canned response snippet')
    )
    .addSubcommand((sub) =>
      sub
        .setName('edit')
        .setDescription('Edit an existing canned response snippet')
        .addStringOption((opt) =>
          opt
            .setName('name')
            .setDescription('Snippet name to edit')
            .setAutocomplete(true)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Delete a canned response snippet')
        .addStringOption((opt) =>
          opt
            .setName('name')
            .setDescription('Snippet name to remove')
            .setAutocomplete(true)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription('List all saved canned response snippets')
    )
    .addSubcommand((sub) =>
      sub
        .setName('preview')
        .setDescription('Preview a snippet with sample placeholder values')
        .addStringOption((opt) =>
          opt
            .setName('name')
            .setDescription('Snippet name to preview')
            .setAutocomplete(true)
            .setRequired(true)
        )
    ),

  async autocomplete(interaction) {
    if (!interaction.guild || !config.features.snippets.enabled) {
      return interaction.respond([]);
    }

    const isAdmin = await isGuildAdmin(interaction.member);
    if (!isAdmin) {
      return interaction.respond([]);
    }

    const focused = String(interaction.options.getFocused() || '').trim().toLowerCase();
    const snippets = await snippetService.listSnippets(interaction.guild.id);

    const choices = snippets
      .filter((s) => !focused || s.name.includes(focused) || (s.title || '').toLowerCase().includes(focused))
      .slice(0, 25)
      .map((s) => {
        const label = s.title ? `${s.name} — ${s.title}` : s.name;
        return {
          name: label.slice(0, 100),
          value: s.name
        };
      });

    return interaction.respond(choices);
  },

  async execute(interaction) {
    if (!config.features.snippets.enabled) {
      return interaction.reply({
        embeds: [embeds.error('Feature Disabled', 'Snippets are currently disabled in config.yml.')],
        flags: [MessageFlags.Ephemeral]
      });
    }

    const isAdmin = await isGuildAdmin(interaction.member);
    if (!isAdmin) {
      return interaction.reply({
        embeds: [embeds.error('Permission Denied', 'Only administrators can manage snippets.')],
        flags: [MessageFlags.Ephemeral]
      });
    }

    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'add') {
      const modal = buildSnippetModal({
        customId: 'snippet_modal_add',
        title: 'Create Canned Response'
      });
      return interaction.showModal(modal);
    }

    if (subcommand === 'edit') {
      const name = interaction.options.getString('name');
      const existing = await snippetService.getSnippet(interaction.guild.id, name);

      if (!existing) {
        return interaction.reply({
          embeds: [embeds.error('Not Found', `No snippet found matching \`${name}\`.`)],
          flags: [MessageFlags.Ephemeral]
        });
      }

      const modal = buildSnippetModal({
        customId: `snippet_modal_edit_${existing.name}`,
        title: `Edit: ${existing.name}`.slice(0, 45),
        existing
      });
      return interaction.showModal(modal);
    }

    if (subcommand === 'remove') {
      const name = interaction.options.getString('name');
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      try {
        await snippetService.removeSnippet({
          guildId: interaction.guild.id,
          name
        });

        return interaction.editReply({
          embeds: [embeds.success('Snippet Removed', `Deleted snippet \`${name.trim().toLowerCase()}\`.`)]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Remove Failed', error.message)]
        });
      }
    }

    if (subcommand === 'list') {
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      const snippets = await snippetService.listSnippets(interaction.guild.id);
      if (snippets.length === 0) {
        return interaction.editReply({
          embeds: [embeds.primary('Saved Snippets', 'No snippets have been created yet. Use `/snippet add` to create one.')]
        });
      }

      const lines = [];
      let totalLength = 0;
      let shownCount = 0;

      for (const s of snippets) {
        const preview = s.content.replace(/\s+/g, ' ').slice(0, 65);
        const suffix = s.content.length > 65 ? '...' : '';
        const modeTag = s.asEmbed ? 'Embed' : 'Text';
        const line = `• \`${s.name}\` [${modeTag}] — ${preview}${suffix}`;

        if (totalLength + line.length + 1 > 3700) {
          break;
        }
        lines.push(line);
        totalLength += line.length + 1;
        shownCount++;
      }

      const overflowNote =
        shownCount < snippets.length
          ? `\n\n*Showing ${shownCount} of ${snippets.length} snippets.*`
          : '';

      const listEmbed = embeds.primary(
        `Saved Snippets (${snippets.length}/${config.features.snippets.maxPerGuild || 50})`,
        `${lines.join('\n')}${overflowNote}\n\n` +
        `**Placeholders:** \`{user}\`, \`{username}\`, \`{staff}\`, \`{ticket}\`, \`{channel}\`, \`{category}\`, \`{guild}\``
      );

      return interaction.editReply({ embeds: [listEmbed] });
    }

    if (subcommand === 'preview') {
      const name = interaction.options.getString('name');
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      const snippet = await snippetService.getSnippet(interaction.guild.id, name);
      if (!snippet) {
        return interaction.editReply({
          embeds: [embeds.error('Not Found', `No snippet found matching \`${name}\`.`)]
        });
      }

      const payload = snippetService.buildMessagePayload(snippet, {
        targetUser: interaction.user,
        staffUser: interaction.user,
        ticket: { ticketNumber: 42, categoryId: 'support', userId: interaction.user.id },
        channel: interaction.channel,
        category: { label: 'Support' },
        guild: interaction.guild
      });

      const header = `**Preview of \`${snippet.name}\` (${snippet.asEmbed ? 'Embed' : 'Text'} mode):**`;
      if (payload.embeds) {
        return interaction.editReply({
          content: header,
          embeds: payload.embeds,
          allowedMentions: { parse: [] }
        });
      }

      return interaction.editReply({
        content: `${header}\n\n${payload.content}`.slice(0, 2000),
        allowedMentions: { parse: [] }
      });
    }
  }
};
