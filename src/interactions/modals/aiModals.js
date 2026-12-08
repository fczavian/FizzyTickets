import { MessageFlags } from 'discord.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { embeds } from '../../utils/embedBuilder.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';

export async function handleAiModal(interaction) {
  if (interaction.customId !== 'ai_system_prompt_modal') return;

  const isAdmin = await isGuildAdmin(interaction.member);
  if (!isAdmin) {
    return interaction.reply({
      embeds: [embeds.error('Permission Denied', 'Only administrators can update the AI system prompt.')],
      flags: [MessageFlags.Ephemeral]
    });
  }

  const prompt = interaction.fields.getTextInputValue('ai_system_prompt_input').trim();

  if (!prompt) {
    return interaction.reply({
      embeds: [embeds.error('Invalid Prompt', 'System prompt cannot be empty. Use `/ai clear-prompt` to reset it.')],
      flags: [MessageFlags.Ephemeral]
    });
  }

  if (prompt.length > 6000) {
    return interaction.reply({
      embeds: [embeds.error('Too Long', 'System prompt cannot exceed 6000 characters.')],
      flags: [MessageFlags.Ephemeral]
    });
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  await GuildConfig.findOneAndUpdate(
    { guildId: interaction.guild.id },
    {
      $set: {
        'aiSettings.systemPrompt': prompt,
        'aiSettings.updatedBy': interaction.user.id,
        'aiSettings.updatedAt': new Date()
      }
    },
    { upsert: true, new: true }
  );

  const preview = prompt.length > 300 ? `${prompt.slice(0, 297)}...` : prompt;
  return await interaction.editReply({
    embeds: [
      embeds.success(
        'AI System Prompt Saved',
        `Saved custom FizzyAI prompt (**${prompt.length}/6000** chars).\n\n**Preview:**\n\`\`\`\n${preview.replace(/```/g, "'''")}\n\`\`\``
      )
    ]
  });
}
