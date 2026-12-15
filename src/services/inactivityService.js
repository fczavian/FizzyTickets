import { CronJob } from 'cron';
import { resolveStaffRoles } from '../utils/permissionChecker.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { Ticket } from '../models/Ticket.js';
import { config } from '../config/config.js';
import { embeds } from '../utils/embedBuilder.js';
import { ticketService } from './ticketService.js';
import { logger } from '../utils/logger.js';

let cronJob = null;

export function startInactivityMonitor(client) {
  const intervalMinutes = Math.min(
    59,
    Math.max(1, Number(config.features.inactivity.checkIntervalMinutes) || 10)
  );
  const cronPattern = `*/${intervalMinutes} * * * *`;

  logger.info(`Starting background ticket monitor cron (${cronPattern})...`);

  if (cronJob) return;
  let busy = false;
  cronJob = new CronJob(cronPattern, async () => {
    if (busy) return;
    busy = true;
    try {
      await processInactiveTickets(client);
    } catch (error) {
      logger.error('Error during inactivity check run:', error);
    } finally {
      busy = false;
    }
  });

  cronJob.start();
}

export function stopInactivityMonitor() {
  if (cronJob) {
    cronJob.stop();
    cronJob = null;
    logger.info('Inactivity monitor stopped.');
  }
}

export async function fetchTicketChannel(client, id) {
  try {
    const channel = await client.channels.fetch(id);
    if (!channel) throw Error('Channel lookup returned no result');
    return channel;
  } catch (error) {
    if (error.code === 10003) return null;
    throw error;
  }
}

export async function processInactiveTickets(client) {
  const guilds = new Map();
  async function settings(guildId) {
    if (!guilds.has(guildId)) guilds.set(guildId, await GuildConfig.findOne({ guildId }).lean());
    return guilds.get(guildId);
  }
  const active = { $in: ['OPEN', 'CLAIMED', 'REOPENED'] };
  for (const item of await Ticket.find({ status: active, remindAt: { $lte: new Date() } }).limit(100)) {
    try {
      const channel = await fetchTicketChannel(client, item.channelId);
      if (!channel) continue;
      const claimed = await Ticket.findOneAndUpdate(
        { _id: item._id, status: active, remindAt: item.remindAt },
        { remindAt: new Date(Date.now() + 600000) },
        { new: true }
      );
      if (!claimed) continue;
      await channel.send({
        content: '<@' + item.remindBy + '> Follow up due.',
        allowedMentions: { users: [item.remindBy] }
      });
      await Ticket.updateOne({ _id: item._id, remindAt: claimed.remindAt }, { $unset: { remindAt: 1 } });
    } catch (error) {
      logger.error('Follow up failed', error);
    }
  }
  if (config.features.unclaimed.enabled) {
    const due = {
      status: { $in: ['OPEN', 'REOPENED'] },
      claimedBy: null,
      unclaimedReminderAt: null,
      closeRequestedAt: null,
      workflow: { $nin: ['On Hold', 'Resolved', 'Waiting for Customer'] },
      createdAt: { $lte: new Date(Date.now() - config.features.unclaimed.minutes * 60000) }
    };
    for (const item of await Ticket.find(due).limit(100)) {
      try {
        const guild = await settings(item.guildId);
        const category = guild?.categories.find((c) => c.id === item.categoryId);
        const channel = await fetchTicketChannel(client, item.channelId);
        if (!channel) continue;
        const roles =
          guild?.mentionStaff && category
            ? resolveStaffRoles(guild, category).supportRoleIds.filter(
                (id) => id !== item.guildId && channel.guild.roles.cache.has(id)
              )
            : [];
        const reserved = await Ticket.findOneAndUpdate(
          { ...due, _id: item._id, categoryId: item.categoryId },
          { unclaimedReminderAt: new Date() },
          { new: true }
        );
        if (!reserved) continue;
        try {
          await channel.send({
            content: roles.map((id) => '<@&' + id + '>').join(' ') + ' This ticket still needs an assignee.',
            allowedMentions: { roles }
          });
        } catch (error) {
          await Ticket.updateOne(
            { _id: item._id, unclaimedReminderAt: reserved.unclaimedReminderAt },
            { unclaimedReminderAt: null }
          );
          throw error;
        }
      } catch (error) {
        logger.error('Unclaimed reminder failed', error);
      }
    }
  }
  if (config.features.reminders.enabled) {
    const pending = {
      status: active,
      workflow: { $nin: ['On Hold', 'Resolved', 'Waiting for Customer'] },
      staffReminderAt: null,
      closeRequestedAt: null,
      lastCustomerAt: { $lte: new Date(Date.now() - config.features.reminders.minutes * 60000) },
      $expr: { $gt: ['$lastCustomerAt', { $ifNull: ['$lastStaffAt', new Date(0)] }] }
    };
    for (const item of await Ticket.find(pending).limit(100)) {
      try {
        const channel = await fetchTicketChannel(client, item.channelId);
        if (!channel) continue;
        const reserved = await Ticket.findOneAndUpdate(
          { ...pending, _id: item._id },
          { staffReminderAt: new Date() },
          { new: true }
        );
        if (!reserved) continue;
        try {
          await channel.send({
            content:
              (reserved.claimedBy ? '<@' + reserved.claimedBy + '>' : 'Support') +
              ' • The customer is waiting for a reply.',
            allowedMentions: { users: reserved.claimedBy ? [reserved.claimedBy] : [] }
          });
        } catch (error) {
          await Ticket.updateOne(
            { _id: item._id, staffReminderAt: reserved.staffReminderAt },
            { staffReminderAt: null }
          );
          throw error;
        }
      } catch (error) {
        logger.error('Staff reminder failed', error);
      }
    }
  }
  if (config.features.sla.enabled) {
    const pending = {
      status: active,
      workflow: { $nin: ['On Hold', 'Resolved', 'Waiting for Customer'] },
      slaAlertAt: null,
      firstStaffAt: null,
      closeRequestedAt: null
    };
    for (const [priority, minutes] of Object.entries(config.features.sla.minutes)) {
      const due = { ...pending, priority, createdAt: { $lte: new Date(Date.now() - minutes * 60000) } };
      for (const item of await Ticket.find(due).limit(100)) {
        try {
          const channel = await fetchTicketChannel(client, item.channelId);
          if (!channel) continue;
          const guild = await settings(item.guildId);
          const role = guild?.escalationRole;
          const mention = role && role !== item.guildId && channel.guild.roles.cache.has(role) ? role : null;
          const alert = await Ticket.findOneAndUpdate(
            { ...due, _id: item._id },
            { slaAlertAt: new Date() },
            { new: true }
          );
          if (!alert) continue;
          try {
            await channel.send({
              content:
                (mention ? '<@&' + mention + '> ' : '') +
                (alert.claimedBy ? '<@' + alert.claimedBy + '>' : 'Unclaimed ticket') +
                ' • First staff response overdue (' +
                priority +
                ').',
              allowedMentions: {
                roles: mention ? [mention] : [],
                users: alert.claimedBy ? [alert.claimedBy] : []
              }
            });
          } catch (error) {
            await Ticket.updateOne(
              { _id: item._id, slaAlertAt: alert.slaAlertAt },
              { $unset: { slaAlertAt: 1 } }
            );
            throw error;
          }
          if (mention)
            await Ticket.updateOne(
              { _id: item._id, status: active, firstStaffAt: null, workflow: item.workflow },
              { workflow: 'Escalated' }
            );
        } catch (error) {
          logger.error('SLA notification failed', error);
        }
      }
    }
  }
  // 0. Process expired pending close requests first
  if (config.features.closeRequest?.enabled) {
    const expiredCloseRequests = await Ticket.find({
      status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] },
      closeRequestAutoCloseAt: { $ne: null, $lte: new Date() }
    });

    for (const ticket of expiredCloseRequests) {
      try {
        const channel = await fetchTicketChannel(client, ticket.channelId);
        if (!channel) {
          ticket.status = 'CLOSED';
          ticket.closedAt = new Date();
          ticket.closeReason = 'Channel deleted or inaccessible';
          ticket.closeRequestedAt = null;
          ticket.closeRequestedBy = null;
          ticket.closeRequestReason = null;
          ticket.closeRequestMessageId = null;
          ticket.closeRequestAutoCloseAt = null;
          await ticket.save();
          continue;
        }

        const autoCloseHours = Number(config.features.closeRequest.autoCloseHours) || 24;
        const reason = ticket.closeRequestReason
          ? `${ticket.closeRequestReason} (Auto-closed after ${autoCloseHours}h close request)`
          : `Auto-closed after ${autoCloseHours} hours pending close request`;

        await ticketService.closeTicket({
          ticket,
          channel,
          condition: {
            lastActivityAt: ticket.lastActivityAt,
            closeRequestAutoCloseAt: ticket.closeRequestAutoCloseAt,
            closeRequestMessageId: ticket.closeRequestMessageId
          },
          closedByUser: client.user,
          reason
        });

        logger.info(
          `Auto-closed ticket #${ticket.ticketNumber} after close request expiry (${ticket.channelId})`
        );
      } catch (error) {
        logger.error(`Failed to auto-close expired close request ${ticket.channelId}:`, error);
      }
    }
  }

  if (!config.features.inactivity.enabled) {
    return;
  }

  const warningHours = config.features.inactivity.warningHours || 24;
  const autoCloseHours = config.features.inactivity.autoCloseHours || 48;

  const warningThreshold = new Date(Date.now() - warningHours * 60 * 60 * 1000);
  const closeThreshold = new Date(Date.now() - autoCloseHours * 60 * 60 * 1000);

  // 1. Process tickets ready for auto-closure (skip tickets with active close requests)
  const ticketsToClose = await Ticket.find({
    status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] },
    workflow: { $in: ['Waiting for Customer', 'Resolved'] },
    closeRequestedAt: null,
    lastActivityAt: { $lte: closeThreshold }
  });

  for (const ticket of ticketsToClose) {
    try {
      const channel = await fetchTicketChannel(client, ticket.channelId);
      if (!channel) {
        // Channel was deleted externally, mark closed
        ticket.status = 'CLOSED';
        ticket.closedAt = new Date();
        ticket.closeReason = 'Channel deleted or inaccessible';
        await ticket.save();
        continue;
      }

      await ticketService.closeTicket({
        ticket,
        channel,
        closedByUser: client.user,
        condition: {
          workflow: ticket.workflow,
          lastActivityAt: ticket.lastActivityAt,
          closeRequestedAt: null
        },
        reason: `Auto-closed after ${autoCloseHours} hours of inactivity`
      });

      logger.info(`Auto-closed inactive ticket #${ticket.ticketNumber} (${ticket.channelId})`);
    } catch (error) {
      logger.error(`Failed to auto-close inactive ticket ${ticket.channelId}:`, error);
    }
  }

  // 2. Process tickets needing inactivity warning
  const ticketsToWarn = await Ticket.find({
    status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] },
    workflow: { $in: ['Waiting for Customer', 'Resolved'] },
    closeRequestedAt: null,
    inactivityWarningSent: false,
    lastActivityAt: { $lte: warningThreshold, $gt: closeThreshold }
  });

  for (const ticket of ticketsToWarn) {
    try {
      const channel = await fetchTicketChannel(client, ticket.channelId);
      if (!channel) continue;

      const remainingHours = Math.max(1, autoCloseHours - warningHours);
      const warningEmbed = embeds.warning(
        'Inactivity Notice',
        `Hello <@${ticket.userId}>, this ticket has had no activity for **${warningHours} hours**.\n` +
          `If no response is received, this ticket will automatically close in **${remainingHours} hours**.`
      );

      await channel.send({
        content: `<@${ticket.userId}>`,
        allowedMentions: { users: [ticket.userId] },
        embeds: [warningEmbed]
      });

      ticket.inactivityWarningSent = true;
      await ticket.save();

      logger.info(`Sent inactivity reminder for ticket #${ticket.ticketNumber} (${ticket.channelId})`);
    } catch (error) {
      logger.error(`Failed to send inactivity warning for ticket ${ticket.channelId}:`, error);
    }
  }
}
