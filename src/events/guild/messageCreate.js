import { Events } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { aiService } from '../../services/aiService.js';
import { canManageTicket } from '../../utils/permissionChecker.js';
import { logger } from '../../utils/logger.js';

const nonTickets = new Map();
export function markTicket(channelId) {
  nonTickets.delete(channelId);
}

export default {
  name: Events.MessageCreate,
  async execute(message) {
    if (message.author.bot || !message.guild) return;

    try {
      if (nonTickets.get(message.channel.id) > Date.now()) return;
      const filter = { channelId: message.channel.id, status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] } };
      const current = await Ticket.findOne(filter).lean();
      if (!current) {
        if (nonTickets.size >= 10000) nonTickets.delete(nonTickets.keys().next().value);
        nonTickets.set(message.channel.id, Date.now() + 30000);
        return;
      }
      const creator = message.author.id === current.userId;
      const staff = !creator && message.member && (await canManageTicket(message.member, current));
      const at = message.createdAt || new Date();
      const timestamps = { lastActivityAt: at };
      const changes = { inactivityWarningSent: false };
      if (creator) {
        timestamps.lastCustomerAt = at;
        changes.staffReminderAt = null;
        Object.assign(changes, {
          closeRequestedAt: null,
          closeRequestedBy: null,
          closeRequestAutoCloseAt: null,
          closeRequestReason: null,
          closeRequestMessageId: null
        });
        if (['Waiting for Customer', 'Resolved'].includes(current.workflow)) changes.workflow = 'Open';
      }
      if (staff) timestamps.lastStaffAt = at;
      const update = { $max: timestamps, $set: changes };
      if (staff) update.$min = { firstStaffAt: at };
      const ticket = await Ticket.findOneAndUpdate(filter, update, { new: true });
      if (!ticket || ticket.aiEscalated || !ticket.aiIntakeActive) return;

      // If the ticket creator sent a message or screenshot, queue a debounced AI intake turn
      if (message.author.id === ticket.userId) {
        aiService.scheduleUserMessage({ message, ticket });
        return;
      }

      // If human staff stepped in before escalation, permanently stop AI in this ticket
      if (staff) {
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
