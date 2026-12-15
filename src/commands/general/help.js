import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { embeds } from '../../utils/embedBuilder.js';
import { isGuildAdmin, isTicketStaff } from '../../utils/permissionChecker.js';

export default {
  data: new SlashCommandBuilder().setName('help').setDescription('View available commands and documentation'),

  async execute(interaction) {
    const isAdmin = await isGuildAdmin(interaction.member);
    const ticket = await Ticket.findOne({ channelId: interaction.channelId }).select('categoryId').lean();
    const isStaff = await isTicketStaff(interaction.member, ticket?.categoryId);

    const embed = embeds.primary(
      'FizzyTickets | Command Guide',
      'Complete list of commands available in the server.'
    );

    embed.addFields({
      name: '🌐 General Commands',
      value:
        '`/ping` - Check bot latency and heartbeat\n' +
        '`/help` - View this help guide\n`/ticket feedback` - Leave feedback after rating when enabled',
      inline: false
    });

    if (isStaff || isAdmin) {
      embed.addFields({
        name: '🛠️ Staff Commands (Inside Tickets)',
        value:
          '`/ticket claim` - Claim ticket to handle it personally\n' +
          '`/ticket unclaim` - Release claimed ticket\n' +
          '`/ticket transfer <staff>` - Transfer ticket claim to another staff member\n' +
          '`/ticket move <category>` - Move ticket to another support category\n' +
          '`/ticket snippet <name> [target]` - Send a saved canned response\n' +
          '`/ticket priority <level>` - Set ticket urgency (Low, Medium, High, Urgent)\n' +
          '`/ticket add <user>` - Add a user to the ticket\n' +
          '`/ticket remove <user>` - Remove a user from the ticket\n' +
          '`/ticket rename <name>` - Rename the ticket channel\n' +
          '`/ticket close-request [reason]` - Send a close confirmation request to the creator\n' +
          '`/ticket close [reason]` - Close ticket and generate transcript\n' +
          '`/ticket-stats` - View server ticket statistics',
        inline: false
      });
    }

    if (isStaff || isAdmin)
      embed.addFields({
        name: 'Staff tools',
        value:
          '`/ticket info` • `/ticket status` • `/ticket timeline` • `/ticket note` • `/ticket remind` • `/ticket link` • `/ticket merge`\n' +
          'Private AI tools when enabled • `/ai summarize`, `/ai suggest`, `/ai classify`, `/ai rewrite`'
      });

    if (isAdmin) {
      embed.addFields({
        name: '👑 Administrator Commands',
        value:
          '`/settings` • `/category` • `/panel` • `/ai knowledge` • `/ai usage`\n' +
          '`/setup` - Interactive 3-step setup wizard (settings, categories, panel)\n' +
          '`/ai <system-prompt|view|clear-prompt|toggle|status>` - Configure FizzyAI ticket intake\n' +
          '`/snippet <add|edit|remove|list|preview>` - Manage canned response snippets\n' +
          '`/ticket-blacklist <add|remove|list>` - Manage user ticket blacklist',
        inline: false
      });
    }

    embed.setFooter({ text: 'FizzyTickets • Developed by FizzyStudio' });

    await interaction.reply({
      embeds: [embed],
      flags: [MessageFlags.Ephemeral]
    });
  }
};
