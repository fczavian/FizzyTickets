import { Ticket } from '../models/Ticket.js';
import { withLock } from '../utils/lock.js';
import { config } from '../config/config.js';
import { embeds } from '../utils/embedBuilder.js';

async function manage(args, operation) {
  return withLock('ticket_state_' + args.channel.id, async () => {
    const ticket = await Ticket.findOne({
      _id: args.ticket._id,
      channelId: args.channel.id,
      guildId: args.channel.guild.id,
      status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] }
    });
    if (!ticket) throw Error('Ticket no longer active.');
    return operation({ ...args, ticket });
  });
}

export const memberService = {
  addUser(args) {
    return manage(args, this.addParticipant);
  },
  removeUser(args) {
    return manage(args, this.removeParticipant);
  },
  async addParticipant({ ticket, targetUser, channel, addedBy }) {
    if (!config.features.memberManagement.enabled) {
      throw new Error('Member management is disabled.');
    }

    if (targetUser.bot || !(await channel.guild.members.fetch(targetUser.id)))
      throw Error('Select a server member.');
    if (ticket.userId === targetUser.id || ticket.addedUsers.includes(targetUser.id)) {
      throw new Error('This user is already part of this ticket.');
    }

    await channel.permissionOverwrites.edit(targetUser.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      AttachFiles: true,
      EmbedLinks: true
    });

    ticket.addedUsers.push(targetUser.id);
    ticket.lastActivityAt = new Date();
    await ticket.save();

    const successEmbed = embeds.success(
      'User Added',
      `<@${targetUser.id}> was added to the ticket by <@${addedBy.id}>.`
    );
    await channel.send({ embeds: [successEmbed] });
  },

  async removeParticipant({ ticket, targetUser, channel, removedBy }) {
    if (!config.features.memberManagement.enabled) {
      throw new Error('Member management is disabled.');
    }

    if (ticket.userId === targetUser.id) {
      throw new Error('You cannot remove the ticket creator from their own ticket.');
    }

    if (!ticket.addedUsers.includes(targetUser.id)) throw Error('This member was not added.');
    await channel.permissionOverwrites.delete(targetUser.id);

    ticket.addedUsers = ticket.addedUsers.filter((id) => id !== targetUser.id);
    ticket.lastActivityAt = new Date();
    await ticket.save();

    const successEmbed = embeds.warning(
      'User Removed',
      `<@${targetUser.id}> was removed from the ticket by <@${removedBy.id}>.`
    );
    await channel.send({ embeds: [successEmbed] });
  }
};
