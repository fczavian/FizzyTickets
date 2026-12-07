import { Events } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { config } from '../../config/config.js';
import { ticketService } from '../../services/ticketService.js';
import { logger } from '../../utils/logger.js';

export default {
  name: Events.GuildMemberRemove,
  async execute(member) {
    try {
      if (!config.features.memberLeaveHandling.enabled) return;
      if (!member?.guild) return;
      if (member.id === member.client?.user?.id || member.user?.bot) return;

      const activeTickets = await Ticket.find({
        guildId: member.guild.id,
        status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] },
        $or: [
          { userId: member.id },
          { claimedBy: member.id },
          { addedUsers: member.id }
        ]
      });

      if (activeTickets.length === 0) return;

      for (const ticket of activeTickets) {
        try {
          await ticketService.handleMemberLeave({
            ticket,
            member,
            guild: member.guild
          });
        } catch (err) {
          logger.error(`Error handling member leave for ticket ${ticket.channelId}:`, err);
        }
      }
    } catch (error) {
      logger.error('Error in guildMemberRemove handler:', error);
    }
  }
};
