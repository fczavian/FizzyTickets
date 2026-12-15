import { MessageFlags } from 'discord.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { ticketService } from '../../services/ticketService.js';
import { config } from '../../config/config.js';
import { embeds } from '../../utils/embedBuilder.js';

export async function handleTicketCreateModal(interaction) {
  const categoryId = interaction.customId.replace('ticket_modal_', '');
  const guildConfig = await GuildConfig.findOne({ guildId: interaction.guild.id }).lean();
  const category = guildConfig?.categories?.find((c) => c.id === categoryId);

  const invalid = () => interaction.reply({
    content: 'Complete all required fields using the latest form.', flags: MessageFlags.Ephemeral
  });
  if (!category) return invalid();
  const answers = [];
  let subject = 'Support Request';
  let description = 'No description provided';

  if (category?.questions && category.questions.length > 0) {
    for (const [idx, q] of category.questions.entries()) {
      let val = '';
      try {
        val = interaction.fields.getTextInputValue(`ticket_q_${idx}`) || '';
      } catch {
        val = '';
      }
      val = val.trim();
      if (q.required !== false && !val) return invalid();
      if (val) {
        answers.push({ question: q.label, answer: val });
      }
    }

    if (answers.length > 0) {
      subject = answers[0]?.answer || subject;
      if (answers.length > 1) {
        description = answers
          .slice(1)
          .map((a) => `${a.question}: ${a.answer}`)
          .join('\n');
      }
    }
  } else {
    const value = key => {
      try { return interaction.fields.getTextInputValue(key).trim(); }
      catch { return ''; }
    };
    const title = value('ticket_subject');
    const details = value('ticket_description');
    if ((!title && config.features.modals.requireSubject) || (!details && config.features.modals.requireDescription)) return invalid();
    subject = title || subject;
    description = details || description;
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  try {
    const { channel } = await ticketService.createTicket({
      guild: interaction.guild,
      member: interaction.member,
      categoryId,
      subject,
      description,
      answers
    });

    const successEmbed = embeds.success('Ticket Created', `Your ticket has been opened in <#${channel.id}>.`);

    await interaction.editReply({ embeds: [successEmbed] });
  } catch (error) {
    const errorEmbed = embeds.error('Ticket Creation Failed', error.message);
    await interaction.editReply({ embeds: [errorEmbed] });
  }
}
