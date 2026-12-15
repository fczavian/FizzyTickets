import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { embeds } from '../../utils/embedBuilder.js';
import { isTicketStaff } from '../../utils/permissionChecker.js';

import { config } from '../../config/config.js';

export default {
  data: new SlashCommandBuilder()
    .setName('ticket-stats')
    .setDescription('View server ticket statistics and performance metrics')
    .addStringOption((o) =>
      o
        .setName('view')
        .setDescription('Focus the report')
        .addChoices(
          ...['overview', 'staff', 'categories', 'ratings', 'performance', 'sla', 'ai'].map((name) => ({
            name,
            value: name
          }))
        )
    )
    .addIntegerOption((o) =>
      o
        .setName('days')
        .setDescription('Filter by creation date, trailing days')
        .setMinValue(1)
        .setMaxValue(3650)
    ),

  async execute(interaction) {
    const isStaff = await isTicketStaff(interaction.member);
    if (!isStaff) {
      return interaction.reply({
        embeds: [embeds.error('Permission Denied', 'Only support staff can view ticket statistics.')],
        flags: [MessageFlags.Ephemeral]
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guildId = interaction.guild.id;
    const days = interaction.options.getInteger('days');
    const target = {
      $switch: {
        branches: Object.entries(config.features.sla.minutes).map(([priority, minutes]) => ({
          case: { $eq: ['$priority', priority] },
          then: minutes * 60000
        })),
        default: 1800000
      }
    };
    const [data] = await Ticket.aggregate([
      {
        $match: days ? { guildId, createdAt: { $gte: new Date(Date.now() - days * 86400000) } } : { guildId }
      },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                open: { $sum: { $cond: [{ $in: ['$status', ['OPEN', 'REOPENED']] }, 1, 0] } },
                claimed: { $sum: { $cond: [{ $eq: ['$status', 'CLAIMED'] }, 1, 0] } },
                closed: { $sum: { $cond: [{ $eq: ['$status', 'CLOSED'] }, 1, 0] } },
                response: { $avg: { $subtract: ['$firstStaffAt', '$createdAt'] } },
                score: { $avg: { $cond: [{ $eq: ['$status', 'CLOSED'] }, '$rating', null] } },
                compliance: {
                  $avg: {
                    $cond: [
                      '$firstStaffAt',
                      { $cond: [{ $lte: [{ $subtract: ['$firstStaffAt', '$createdAt'] }, target] }, 100, 0] },
                      null
                    ]
                  }
                },
                late: { $sum: { $cond: ['$slaAlertAt', 1, 0] } },
                reopened: { $sum: { $cond: ['$reopenedAt', 1, 0] } },
                ai: { $sum: { $cond: ['$aiEscalated', 1, 0] } },
                resolution: {
                  $avg: {
                    $cond: [{ $eq: ['$status', 'CLOSED'] }, { $subtract: ['$closedAt', '$createdAt'] }, null]
                  }
                }
              }
            }
          ],
          categories: [
            {
              $group: {
                _id: '$categoryId',
                count: { $sum: 1 },
                response: { $avg: { $subtract: ['$firstStaffAt', '$createdAt'] } }
              }
            },
            { $sort: { count: -1 } },
            { $limit: 10 }
          ],
          staff: [
            { $match: { status: 'CLOSED', claimedBy: { $type: 'string' } } },
            {
              $group: {
                _id: '$claimedBy',
                count: { $sum: 1 },
                rating: { $avg: '$rating' },
                duration: { $avg: { $subtract: ['$closedAt', '$createdAt'] } }
              }
            },
            { $sort: { count: -1 } },
            { $limit: 5 }
          ]
        }
      }
    ]);
    const stats = data.totals[0] || {};
    const minutes = (ms) => (ms == null ? 'No data' : Math.round(ms / 60000) + ' min');
    const statsEmbed = embeds.primary('Ticket analytics', interaction.guild.name).addFields(
      { name: 'Total', value: String(stats.total || 0) },
      { name: 'Open including reopened', value: String(stats.open || 0) },
      { name: 'Claimed', value: String(stats.claimed || 0) },
      { name: 'Closed', value: String(stats.closed || 0) },
      { name: 'Average first reply', value: minutes(stats.response) },
      { name: 'Average rating', value: stats.score?.toFixed(2) || 'No ratings' },
      {
        name: 'First replies within current targets',
        value: stats.compliance == null ? 'No replies' : stats.compliance.toFixed(1) + '%'
      },
      { name: 'SLA alerts', value: String(stats.late || 0) },
      {
        name: 'Tickets ever reopened',
        value: stats.total
          ? stats.reopened + ' (' + ((100 * stats.reopened) / stats.total).toFixed(1) + '%)'
          : 'No data'
      },
      { name: 'AI escalations', value: String(stats.ai || 0) },
      { name: 'Average resolution', value: minutes(stats.resolution) },
      {
        name: 'Top categories',
        value:
          data.categories
            .map((c) => c._id + ' • ' + c.count + ' • ' + minutes(c.response))
            .join('\n')
            .slice(0, 1024) || 'No data'
      },
      {
        name: 'Assignments at closure',
        value:
          data.staff
            .map(
              (s) =>
                '<@' +
                s._id +
                '> • ' +
                s.count +
                ' • ' +
                minutes(s.duration) +
                ' • ' +
                (s.rating?.toFixed(1) || '—') +
                ' ★'
            )
            .join('\n') || 'No data'
      }
    );

    const view = interaction.options.getString('view');
    const sections = {
      staff: /Assignments/,
      categories: /categories/,
      ratings: /rating|Assignments/,
      performance: /Average|reopened/,
      sla: /targets|SLA|first reply/,
      ai: /AI/
    };
    if (sections[view])
      statsEmbed.setFields(statsEmbed.data.fields.filter((field) => sections[view].test(field.name)));
    await interaction.editReply({ embeds: [statsEmbed] });
  }
};
