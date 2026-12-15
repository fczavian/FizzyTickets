import { MessageFlags } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { ticketService } from '../../services/ticketService.js';
import { embeds } from '../../utils/embedBuilder.js';

export async function handleCloseRequestAccept(interaction) {
  const channelId = interaction.customId.replace('ticket_closereq_accept_', '');
  const ticket = await Ticket.findOne({ channelId });

  if (!ticket || (ticket.closeRequestMessageId && ticket.closeRequestMessageId !== interaction.message.id)) {
    return interaction.reply({
      embeds: [embeds.error('Not Found', 'No ticket data found for this channel.')],
      flags: [MessageFlags.Ephemeral]
    });
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  try {
    await ticketService.acceptCloseRequest({
      ticket,
      channel: interaction.channel,
      acceptedByUser: interaction.user,
      member: interaction.member
    });

    return await interaction.editReply({
      embeds: [embeds.success('Ticket Closed', 'Close request confirmed. Generating transcript...')]
    });
  } catch (error) {
    return await interaction.editReply({
      embeds: [embeds.error('Cannot Close Ticket', error.message)]
    });
  }
}

export async function handleCloseRequestDecline(interaction) {
  const channelId = interaction.customId.replace('ticket_closereq_decline_', '');
  const ticket = await Ticket.findOne({ channelId });

  if (!ticket || (ticket.closeRequestMessageId && ticket.closeRequestMessageId !== interaction.message.id)) {
    return interaction.reply({
      embeds: [embeds.error('Not Found', 'No ticket data found for this channel.')],
      flags: [MessageFlags.Ephemeral]
    });
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  try {
    await ticketService.declineCloseRequest({
      ticket,
      channel: interaction.channel,
      declinedByUser: interaction.user,
      member: interaction.member
    });

    return await interaction.editReply({
      embeds: [embeds.success('Ticket Kept Open', 'The close request has been cancelled.')]
    });
  } catch (error) {
    return await interaction.editReply({
      embeds: [embeds.error('Action Failed', error.message)]
    });
  }
}
