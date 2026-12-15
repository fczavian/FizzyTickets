import { config } from '../config/config.js';
import { embeds } from '../utils/embedBuilder.js';

export const memberService = {
  async addUser({ ticket, targetUser, channel, addedBy }) {
    if (!config.features.memberManagement.enabled) {
      throw new Error('Member management is disabled.');
    }

    if (targetUser.bot || !await channel.guild.members.fetch(targetUser.id)) throw Error('Select a server member.');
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

  async removeUser({ ticket, targetUser, channel, removedBy }) {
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
