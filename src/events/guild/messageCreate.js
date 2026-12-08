import { Events } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { aiService } from '../../services/aiService.js';
import { canManageTicket } from '../../utils/permissionChecker.js';
import { logger } from '../../utils/logger.js';

export default {
  name: Events.MessageCreate,
  async execute(message) {
    if (message.author.bot || !message.guild) return;

    try {
      // Reset inactivity timer and fetch active ticket state if this is a ticket channel
      const ticket = await Ticket.findOneAndUpdate(
        {
          channelId: message.channel.id,
          status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] }
        },
        {
          $set: {
            lastActivityAt: new Date(),
            inactivityWarningSent: false
          }
        },
        { new: true }
      );

      if (!ticket || ticket.aiEscalated || !ticket.aiIntakeActive) {
        return;
      }

      // If the ticket creator sent a message or screenshot, queue a debounced AI intake turn
      if (message.author.id === ticket.userId) {
        aiService.scheduleUserMessage({ message, ticket });
        return;
      }

      // If human staff stepped in before escalation, permanently stop AI in this ticket
      if (message.member && (await canManageTicket(message.member, ticket))) {
        await aiService.stopIntakeOnStaffIntervention({
          ticket,
          staffMember: message.member,
          channel: message.channel
        });
      }
    } catch (error) {
      logger.debug(`Error in messageCreate for channel ${message.channel.id}:`, error.message);
    }
  }
};
