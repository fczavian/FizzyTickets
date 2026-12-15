import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { ticketService } from '../../services/ticketService.js';
import { embeds } from '../../utils/embedBuilder.js';
import { canManageTicket } from '../../utils/permissionChecker.js';

export async function handleTicketDeleteButton(interaction) {
  const channelId = interaction.customId.replace('ticket_delete_', '');
  const ticket = await Ticket.findOne({ channelId });

  if (
    !ticket ||
    (ticket.closureMessageId && ticket.closureMessageId !== interaction.message.id) ||
    ticket.status !== 'CLOSED' ||
    ticket.deletedAt
  ) {
    return interaction.reply({
      embeds: [embeds.error('Not Found', 'No ticket data found for this channel.')],
      flags: [MessageFlags.Ephemeral]
    });
  }

  const isStaff = await canManageTicket(interaction.member, ticket);
  if (!isStaff) {
    return interaction.reply({
      embeds: [embeds.error('Permission Denied', 'Only support staff can delete tickets.')],
      flags: [MessageFlags.Ephemeral]
    });
  }

  const prompt = await interaction.reply({
    content: 'Permanently delete this closed channel?',
    flags: MessageFlags.Ephemeral,
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('erase').setLabel('Delete').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('keep').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
      )
    ],
    withResponse: true
  });
  const choice = await prompt.resource.message
    .awaitMessageComponent({
      time: 30000,
      filter: (i) => i.user.id === interaction.user.id
    })
    .catch(() => null);
  if (!choice) return interaction.editReply({ content: 'Confirmation expired.', components: [] });
  await choice.deferUpdate();
  await interaction.editReply({ content: 'Confirmation closed.', components: [] });
  if (choice.customId !== 'erase' || !(await canManageTicket(choice.member, ticket))) return;

  try {
    await ticketService.deleteTicket({
      ticket,
      channel: interaction.channel,
      deletedByUser: interaction.user
    });
  } catch (error) {
    await interaction.followUp({
      embeds: [embeds.error('Failed to Delete Ticket', error.message)],
      flags: [MessageFlags.Ephemeral]
    });
  }
}
