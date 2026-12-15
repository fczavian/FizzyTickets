import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { Ticket } from '../../models/Ticket.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { config } from '../../config/config.js';
import { ticketService } from '../../services/ticketService.js';
import { snippetService } from '../../services/snippetService.js';
import { embeds } from '../../utils/embedBuilder.js';
import { canManageTicket, isTicketStaff } from '../../utils/permissionChecker.js';

export default {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Manage active ticket channels')
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a user to the current ticket')
        .addUserOption((opt) => opt.setName('user').setDescription('User to add').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a user from the current ticket')
        .addUserOption((opt) => opt.setName('user').setDescription('User to remove').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('rename')
        .setDescription('Rename the ticket channel')
        .addStringOption((opt) => opt.setName('name').setDescription('New channel name').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('priority')
        .setDescription('Change the priority level of this ticket')
        .addStringOption((opt) =>
          opt
            .setName('level')
            .setDescription('Priority urgency level')
            .addChoices(
              { name: 'Low', value: 'LOW' },
              { name: 'Medium', value: 'MEDIUM' },
              { name: 'High', value: 'HIGH' },
              { name: 'Urgent', value: 'URGENT' }
            )
            .setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('claim').setDescription('Claim this ticket for yourself'))
    .addSubcommand((sub) => sub.setName('unclaim').setDescription('Release your claim on this ticket'))
    .addSubcommand((sub) =>
      sub
        .setName('close')
        .setDescription('Close the current ticket')
        .addStringOption((opt) =>
          opt
            .setName('reason')
            .setMaxLength(500)
            .setAutocomplete(true)
            .setDescription('Reason for closing')
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('snippet')
        .setDescription('Send a saved canned response in this ticket')
        .addStringOption((opt) =>
          opt.setName('name').setDescription('Snippet name').setAutocomplete(true).setRequired(true)
        )
        .addUserOption((opt) =>
          opt
            .setName('target')
            .setDescription('User to address (defaults to ticket creator)')
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('transfer')
        .setDescription('Transfer ticket ownership/claim to another staff member')
        .addUserOption((opt) =>
          opt.setName('staff').setDescription('Staff member to assign this ticket to').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('move')
        .setDescription('Move this ticket to another ticket category')
        .addStringOption((opt) =>
          opt
            .setName('category')
            .setDescription('Destination ticket category')
            .setAutocomplete(true)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('close-request')
        .setDescription('Send a close confirmation request to the ticket creator')
        .addStringOption((opt) =>
          opt
            .setName('reason')
            .setMaxLength(500)
            .setDescription('Reason for requesting ticket closure')
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('feedback')
        .setDescription('Leave a private comment after rating')
        .addStringOption((o) =>
          o.setName('comment').setDescription('Comment for staff').setMaxLength(500).setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('info').setDescription('Inspect current ticket details'))
    .addSubcommandGroup((group) => {
      group.setName('note').setDescription('Private staff notes');
      for (const action of ['add', 'edit', 'remove', 'list']) {
        group.addSubcommand((sub) => {
          sub.setName(action).setDescription(action + ' private notes');
          if (['edit', 'remove'].includes(action))
            sub.addStringOption((o) => o.setName('id').setDescription('Note ID').setRequired(true));
          if (['add', 'edit'].includes(action))
            sub.addStringOption((o) =>
              o.setName('text').setDescription('Private note').setMaxLength(500).setRequired(true)
            );
          if (action === 'list')
            sub.addIntegerOption((o) =>
              o.setName('page').setDescription('Page').setMinValue(1).setMaxValue(34)
            );
          return sub;
        });
      }
      return group;
    })
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('Set support progress independently of assignment')
        .addStringOption((o) =>
          o
            .setName('state')
            .setDescription('Progress')
            .setRequired(true)
            .addChoices(
              ...['Open', 'In Progress', 'Waiting for Customer', 'On Hold', 'Escalated', 'Resolved'].map(
                (name) => ({ name, value: name })
              )
            )
        )
    )
    .addSubcommand((sub) => sub.setName('timeline').setDescription('Show the latest eight lifecycle changes'))
    .addSubcommand((sub) =>
      sub
        .setName('remind')
        .setDescription('Schedule one follow up in minutes or use zero to cancel')
        .addIntegerOption((o) =>
          o.setName('minutes').setDescription('0 cancels').setMinValue(0).setMaxValue(43200).setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('link')
        .setDescription('Link another ticket for staff reference')
        .addChannelOption((o) =>
          o.setName('target').setDescription('Related ticket channel').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('merge')
        .setDescription('Close this duplicate into another ticket without copying private content')
        .addChannelOption((o) =>
          o.setName('target').setDescription('Related ticket channel').setRequired(true)
        )
        .addBooleanOption((o) =>
          o.setName('confirm').setDescription('Close this ticket as a duplicate').setRequired(true)
        )
    ),

  async autocomplete(interaction) {
    if (!interaction.guild || !interaction.channel) {
      return interaction.respond([]);
    }

    const subcommand = interaction.options.getSubcommand(false);
    if (subcommand === 'close') {
      const term = interaction.options.getFocused().toLowerCase();
      return interaction.respond(
        config.closureReasons
          .filter((r) => r.toLowerCase().includes(term))
          .slice(0, 25)
          .map((value) => ({ name: value.slice(0, 100), value: value.slice(0, 100) }))
      );
    }
    const focused = String(interaction.options.getFocused() || '')
      .trim()
      .toLowerCase();

    const ticket = await Ticket.findOne({ channelId: interaction.channel.id }).lean();
    const isStaff = ticket
      ? await canManageTicket(interaction.member, ticket)
      : await isTicketStaff(interaction.member);

    if (!isStaff) {
      return interaction.respond([]);
    }

    if (subcommand === 'snippet') {
      if (!config.features.snippets.enabled) {
        return interaction.respond([]);
      }

      const snippets = await snippetService.listSnippets(interaction.guild.id);
      const choices = snippets
        .filter(
          (s) => !focused || s.name.includes(focused) || (s.title || '').toLowerCase().includes(focused)
        )
        .slice(0, 25)
        .map((s) => {
          const label = s.title ? `${s.name} — ${s.title}` : s.name;
          return {
            name: label.slice(0, 100),
            value: s.name
          };
        });

      return interaction.respond(choices);
    }

    if (subcommand === 'move') {
      if (!config.features.categoryMove.enabled) {
        return interaction.respond([]);
      }

      const guildConfig = await GuildConfig.findOne({ guildId: interaction.guild.id })
        .select('categories')
        .lean();
      const categories = Array.isArray(guildConfig?.categories) ? guildConfig.categories : [];

      const choices = categories
        .filter((c) => !ticket || c.id !== ticket.categoryId)
        .filter(
          (c) => !focused || c.id.toLowerCase().includes(focused) || c.label.toLowerCase().includes(focused)
        )
        .slice(0, 25)
        .map((c) => ({
          name: `${c.emoji || '🎫'} ${c.label}`.slice(0, 100),
          value: c.id
        }));

      return interaction.respond(choices);
    }

    return interaction.respond([]);
  },

  async execute(interaction) {
    const ticket = await Ticket.findOne({ channelId: interaction.channel.id });

    if (!ticket) {
      return interaction.reply({
        embeds: [
          embeds.error('Not a Ticket', 'This command can only be used inside an active ticket channel.')
        ],
        flags: [MessageFlags.Ephemeral]
      });
    }

    const subcommand = interaction.options.getSubcommand();

    // Check staff permissions
    const isStaff = await canManageTicket(interaction.member, ticket);
    const isCreator = ticket.userId === interaction.user.id;

    if (subcommand === 'feedback' && config.features.ratings.enabled) {
      const feedback = interaction.options.getString('comment').trim();
      const saved =
        feedback &&
        (await Ticket.updateOne(
          {
            _id: ticket._id,
            userId: interaction.user.id,
            status: 'CLOSED',
            rating: { $gte: 1 },
            feedback: null,
            closedAt: { $gt: new Date(Date.now() - config.features.ratings.hours * 3600000) }
          },
          { feedback }
        ));
      return interaction.reply({
        content: saved?.modifiedCount
          ? 'Feedback saved for staff.'
          : 'Rate first. One comment per recent closure.',
        flags: MessageFlags.Ephemeral
      });
    }
    if (subcommand === 'info' && ticket.status === 'CLOSED' && isStaff) {
      return interaction.reply({
        content: 'Rating ' + (ticket.rating || 'none') + ' • ' + (ticket.feedback || 'No feedback'),
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] }
      });
    }
    if (ticket.status === 'CLOSED')
      return interaction.reply({ content: 'This ticket is closed.', flags: MessageFlags.Ephemeral });
    if (subcommand === 'close') {
      if (!isStaff && !isCreator) {
        return interaction.reply({
          embeds: [embeds.error('Permission Denied', 'You do not have permission to close this ticket.')],
          flags: [MessageFlags.Ephemeral]
        });
      }

      const reason = interaction.options.getString('reason') || 'Closed by user/staff';
      await interaction.deferReply();

      try {
        await ticketService.closeTicket({
          ticket,
          channel: interaction.channel,
          closedByUser: interaction.user,
          reason
        });

        return interaction.editReply({
          embeds: [
            embeds.success(
              'Ticket Closed',
              'Ticket closed. Check the closure message for transcript delivery.'
            )
          ]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Failed to Close', error.message)]
        });
      }
    }

    // All other subcommands require staff permissions
    if (!isStaff) {
      return interaction.reply({
        embeds: [embeds.error('Permission Denied', 'Only support staff can use this command.')],
        flags: [MessageFlags.Ephemeral]
      });
    }

    if (subcommand === 'info') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const respond = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
      return respond(
        [
          `Ticket #${ticket.ticketNumber} • ${ticket.categoryId}`,
          `Owner <@${ticket.userId}> • ${ticket.priority} • ${ticket.workflow || 'Open'}`,
          ticket.claimedBy ? `Assigned to <@${ticket.claimedBy}>` : 'Unassigned',
          'Related ' +
            (ticket.related || [])
              .slice(-10)
              .map((id) => '<#' + id + '>')
              .join(' '),
          `Guests ${ticket.addedUsers.length}`,
          `Opened ${ticket.createdAt?.toISOString() || 'unknown'}`
        ].join('\n')
      );
    }

    if (interaction.options.getSubcommandGroup(false) === 'note') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const respond = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
      const filter = { _id: ticket._id, status: { $in: ['OPEN', 'REOPENED', 'CLAIMED'] } };
      const options = interaction.options;
      const action = options.getSubcommand();
      const text = options.getString('text')?.trim();
      const id = options.getString('id');
      const author = interaction.user.id;
      const notes = ticket.notes || [];
      if (action === 'list') {
        const offset = ((options.getInteger('page') || 1) - 1) * 3;
        return respond(
          notes
            .slice()
            .reverse()
            .slice(offset, offset + 3)
            .map((n) => `${n.id} • <@${n.author}> • ${n.at.toISOString()}\n${n.text}`)
            .join('\n\n') || 'No notes on this page.'
        );
      }
      if (['add', 'edit'].includes(action) && !text) return respond('Enter a note.');
      let update;
      if (action === 'add') {
        filter['notes.99'] = { $exists: false };
        update = { $push: { notes: { author, text, at: new Date() } } };
      } else {
        if (!/^[a-f0-9]{24}$/.test(id)) return respond('Copy the ID from the list.');
        filter.notes = { $elemMatch: { _id: id, author } };
        update =
          action === 'edit' ? { $set: { 'notes.$.text': text } } : { $pull: { notes: { _id: id, author } } };
      }
      const result = await Ticket.updateOne(filter, update);
      return respond(
        result.matchedCount ? 'Notes updated.' : 'Check ownership, ticket state and the 100 note limit.'
      );
    }

    if (subcommand === 'status') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const respond = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
      const filter = { _id: ticket._id, status: { $in: ['OPEN', 'REOPENED', 'CLAIMED'] } };
      const workflow = interaction.options.getString('state');
      const result = await Ticket.updateOne(filter, {
        $set: { workflow, lastActivityAt: new Date(), inactivityWarningSent: false }
      });
      if (!result.matchedCount) return respond('Ticket already closed.');
      await interaction.channel.send({ content: 'Support status • ' + workflow });
      return respond('Status updated.');
    }

    if (subcommand === 'timeline') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const respond = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
      return respond(
        ticket.timeline
          .slice(-8)
          .reverse()
          .map((e) => e.at.toISOString() + ' ' + e.action)
          .join('\n') || 'No changes recorded yet.'
      );
    }

    if (subcommand === 'remind') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const respond = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
      const filter = { _id: ticket._id, status: { $in: ['OPEN', 'REOPENED', 'CLAIMED'] } };
      const minutes = interaction.options.getInteger('minutes');
      const remindAt = minutes ? new Date(Date.now() + minutes * 60000) : null;
      const result = await Ticket.updateOne(filter, { remindAt, remindBy: interaction.user.id });
      return respond(
        !result.matchedCount
          ? 'Ticket closed.'
          : remindAt
            ? 'Scheduled for ' + remindAt.toISOString()
            : 'Reminder cancelled.'
      );
    }

    if (subcommand === 'link') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const respond = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
      const filter = { _id: ticket._id, status: { $in: ['OPEN', 'REOPENED', 'CLAIMED'] } };
      const target = interaction.options.getChannel('target');
      if (target.id === ticket.channelId) return respond('Choose another ticket.');
      const other = await Ticket.findOne({
        guildId: interaction.guildId,
        channelId: target.id,
        status: filter.status
      });
      if (!other || !(await canManageTicket(interaction.member, other)))
        return respond('Choose an active ticket you support.');
      const result = await Ticket.updateOne(filter, { $addToSet: { related: target.id } });
      return respond(result.matchedCount ? 'Reference saved.' : 'Ticket closed.');
    }

    if (subcommand === 'merge') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const respond = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
      const filter = { _id: ticket._id, status: { $in: ['OPEN', 'REOPENED', 'CLAIMED'] } };
      const target = interaction.options.getChannel('target');
      if (target.id === ticket.channelId) return respond('Choose another ticket.');
      const other = await Ticket.findOne({
        guildId: interaction.guildId,
        channelId: target.id,
        status: filter.status
      });
      if (!other || !(await canManageTicket(interaction.member, other)))
        return respond('Choose an active ticket you support.');
      if (
        !interaction.options.getBoolean('confirm') ||
        ticket.userId !== other.userId ||
        ticket.categoryId !== other.categoryId ||
        [...ticket.addedUsers].sort().join() !== [...other.addedUsers].sort().join()
      ) {
        return respond('Confirm and select the same owner, category and guest list.');
      }
      const result = await Ticket.updateOne(
        { _id: other._id, status: filter.status },
        { $addToSet: { related: ticket.channelId } }
      );
      if (!result.matchedCount) return respond('Target has closed.');
      await ticketService.closeTicket({
        ticket,
        channel: interaction.channel,
        closedByUser: interaction.user,
        reason: 'Duplicate. Continue in <#' + target.id + '>'
      });
      return respond('Duplicate closed and linked.');
    }

    if (subcommand === 'add') {
      const targetUser = interaction.options.getUser('user');
      await interaction.deferReply();

      try {
        await ticketService.addUser({
          ticket,
          targetUser,
          channel: interaction.channel,
          addedBy: interaction.user
        });

        return interaction.editReply({
          embeds: [embeds.success('User Added', `<@${targetUser.id}> was added to the ticket.`)]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Failed to Add User', error.message)]
        });
      }
    }

    if (subcommand === 'remove') {
      const targetUser = interaction.options.getUser('user');
      await interaction.deferReply();

      try {
        await ticketService.removeUser({
          ticket,
          targetUser,
          channel: interaction.channel,
          removedBy: interaction.user
        });

        return interaction.editReply({
          embeds: [embeds.success('User Removed', `<@${targetUser.id}> was removed from the ticket.`)]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Failed to Remove User', error.message)]
        });
      }
    }

    if (subcommand === 'rename') {
      const newName = interaction.options.getString('name');
      await interaction.deferReply();

      try {
        await ticketService.renameTicket({
          ticket,
          newName,
          channel: interaction.channel,
          renamedBy: interaction.user
        });

        return interaction.editReply({
          embeds: [embeds.success('Ticket Renamed', `Channel renamed to **#${newName}**.`)]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Failed to Rename', error.message)]
        });
      }
    }

    if (subcommand === 'priority') {
      const level = interaction.options.getString('level');
      await interaction.deferReply();

      try {
        await ticketService.setPriority({
          ticket,
          priority: level,
          member: interaction.member,
          channel: interaction.channel
        });

        return interaction.editReply({
          embeds: [embeds.success('Priority Updated', `Priority set to **${level}**.`)]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Failed to Update Priority', error.message)]
        });
      }
    }

    if (subcommand === 'claim') {
      await interaction.deferReply();

      try {
        await ticketService.claimTicket({
          ticket,
          member: interaction.member,
          channel: interaction.channel
        });

        return interaction.editReply({
          embeds: [embeds.success('Ticket Claimed', 'You have claimed this ticket.')]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Claim Failed', error.message)]
        });
      }
    }

    if (subcommand === 'unclaim') {
      await interaction.deferReply();

      try {
        await ticketService.unclaimTicket({
          ticket,
          member: interaction.member,
          channel: interaction.channel
        });

        return interaction.editReply({
          embeds: [embeds.success('Ticket Unclaimed', 'You have unclaimed this ticket.')]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Unclaim Failed', error.message)]
        });
      }
    }

    if (subcommand === 'snippet') {
      if (!config.features.snippets.enabled) {
        return interaction.reply({
          embeds: [embeds.error('Feature Disabled', 'Snippets are currently disabled in config.yml.')],
          flags: [MessageFlags.Ephemeral]
        });
      }

      if (ticket.status === 'CLOSED' || ticket.status === 'CLOSING') {
        return interaction.reply({
          embeds: [embeds.error('Ticket Closed', 'Cannot send snippets into a closed ticket.')],
          flags: [MessageFlags.Ephemeral]
        });
      }

      const snippetName = interaction.options.getString('name');
      const targetOption = interaction.options.getUser('target');

      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      const snippet = await snippetService.getSnippet(interaction.guild.id, snippetName);
      if (!snippet) {
        return interaction.editReply({
          embeds: [
            embeds.error('Snippet Not Found', `No snippet named \`${snippetName}\` exists in this server.`)
          ]
        });
      }

      const targetUser =
        targetOption || (await interaction.client.users.fetch(ticket.userId).catch(() => null));

      const guildConfig = await GuildConfig.findOne({ guildId: interaction.guild.id }).lean();
      const category = guildConfig?.categories?.find((c) => c.id === ticket.categoryId) || null;

      const payload = snippetService.buildMessagePayload(snippet, {
        targetUser,
        targetUserId: targetOption?.id || ticket.userId,
        staffUser: interaction.user,
        ticket,
        channel: interaction.channel,
        category,
        guild: interaction.guild
      });

      await interaction.channel.send(payload);

      ticket.lastActivityAt = new Date();
      ticket.inactivityWarningSent = false;
      await ticket.save();

      return interaction.editReply({
        embeds: [embeds.success('Snippet Sent', `Sent \`${snippet.name}\` to <#${interaction.channel.id}>.`)]
      });
    }

    if (subcommand === 'transfer') {
      const targetUser = interaction.options.getUser('staff');
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      try {
        await ticketService.transferTicket({
          ticket,
          targetUser,
          callerMember: interaction.member,
          channel: interaction.channel
        });

        return interaction.editReply({
          embeds: [embeds.success('Ticket Transferred', `Ticket assigned to <@${targetUser.id}>.`)]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Transfer Failed', error.message)]
        });
      }
    }

    if (subcommand === 'move') {
      const targetCategoryId = interaction.options.getString('category');
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      try {
        const { newCategory, autoUnclaimedFrom } = await ticketService.moveTicketCategory({
          ticket,
          targetCategoryId,
          callerMember: interaction.member,
          channel: interaction.channel
        });

        const extra = autoUnclaimedFrom
          ? `\nPrevious claimer <@${autoUnclaimedFrom}> was automatically unclaimed.`
          : '';

        return interaction.editReply({
          embeds: [
            embeds.success(
              'Ticket Moved',
              `Moved ticket to **${newCategory.emoji || '🎫'} ${newCategory.label}**.${extra}`
            )
          ]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Move Failed', error.message)]
        });
      }
    }

    if (subcommand === 'close-request') {
      const reason = interaction.options.getString('reason') || 'Issue appears resolved';
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

      try {
        await ticketService.requestClose({
          ticket,
          channel: interaction.channel,
          requestedByUser: interaction.user,
          reason
        });

        return interaction.editReply({
          embeds: [
            embeds.success('Close Request Sent', 'Sent close confirmation buttons to the ticket creator.')
          ]
        });
      } catch (error) {
        return interaction.editReply({
          embeds: [embeds.error('Close Request Failed', error.message)]
        });
      }
    }
  }
};
