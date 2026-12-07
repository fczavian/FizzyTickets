import { MessageFlags } from 'discord.js';
import { config } from '../../config/config.js';
import { snippetService } from '../../services/snippetService.js';
import { embeds } from '../../utils/embedBuilder.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';

function parseAsEmbed(rawMode) {
  const mode = String(rawMode || 'text').trim().toLowerCase();
  if (mode === '' || mode === 'text' || mode === 'plain' || mode === 'false' || mode === 'no') {
    return false;
  }
  if (mode === 'embed' || mode === 'true' || mode === 'yes') {
    return true;
  }
  throw new Error('Delivery mode must be either `text` or `embed`.');
}

export async function handleSnippetModal(interaction) {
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

  const customId = interaction.customId;

  if (customId === 'snippet_modal_add') {
    const rawName = interaction.fields.getTextInputValue('snippet_name');
    const title = interaction.fields.getTextInputValue('snippet_title') || '';
    const content = interaction.fields.getTextInputValue('snippet_content');
    const rawMode = interaction.fields.getTextInputValue('snippet_mode') || 'text';

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const asEmbed = parseAsEmbed(rawMode);
      const created = await snippetService.addSnippet({
        guildId: interaction.guild.id,
        name: rawName,
        title,
        content,
        asEmbed,
        userId: interaction.user.id
      });

      return await interaction.editReply({
        embeds: [
          embeds.success(
            'Snippet Created',
            `Saved snippet \`${created.name}\` (${created.asEmbed ? 'Embed' : 'Text'} mode).\n` +
            `Staff can send it inside any ticket with \`/ticket snippet name:${created.name}\`.`
          )
        ]
      });
    } catch (error) {
      return await interaction.editReply({
        embeds: [embeds.error('Could Not Create Snippet', error.message)]
      });
    }
  }

  if (customId.startsWith('snippet_modal_edit_')) {
    const name = customId.replace('snippet_modal_edit_', '');
    const title = interaction.fields.getTextInputValue('snippet_title') || '';
    const content = interaction.fields.getTextInputValue('snippet_content');
    const rawMode = interaction.fields.getTextInputValue('snippet_mode') || 'text';

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const asEmbed = parseAsEmbed(rawMode);
      const updated = await snippetService.updateSnippet({
        guildId: interaction.guild.id,
        name,
        title,
        content,
        asEmbed,
        userId: interaction.user.id
      });

      return await interaction.editReply({
        embeds: [
          embeds.success(
            'Snippet Updated',
            `Updated snippet \`${updated.name}\` (${updated.asEmbed ? 'Embed' : 'Text'} mode).`
          )
        ]
      });
    } catch (error) {
      return await interaction.editReply({
        embeds: [embeds.error('Could Not Update Snippet', error.message)]
      });
    }
  }
}
