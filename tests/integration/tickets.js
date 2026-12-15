import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Ticket } from '../../src/models/Ticket.js';
import { ticketService } from '../../src/services/ticketService.js';
import { config } from '../../src/config/config.js';
import message from '../../src/events/guild/messageCreate.js';
import interactions from '../../src/events/guild/interactionCreate.js';
import { processInactiveTickets } from '../../src/services/inactivityService.js';

test('real MongoDB lifecycle with mocked Discord', async (t) => {
  await mongoose.connect('mongodb://127.0.0.1:27017/fizzy_test_' + crypto.randomUUID(), {
    serverSelectionTimeoutMS: 3000
  });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const ticket = await Ticket.create({
    channelId: '1',
    guildId: '2',
    ticketNumber: 1,
    categoryId: 'help',
    userId: '3',
    lastActivityAt: new Date(0),
    workflow: 'Open',
    addedUsers: ['4']
  });
  const get = () => Ticket.findById(ticket.id);
  const sent = [];
  const channel = {
    id: '1',
    guild: { id: '2' },
    send: async (data) => {
      sent.push(data);
      return { id: 'msg' };
    },
    messages: { edit: async () => {} },
    permissionOverwrites: { edit: async () => {} }
  };
  config.features.transcripts.enabled = false;
  config.features.ratings.enabled = true;
  await processInactiveTickets({ channels: { fetch: async () => channel } });
  assert.equal((await get()).status, 'OPEN');
  await Ticket.updateOne(
    { _id: ticket.id },
    { workflow: 'Waiting for Customer', closeRequestedAt: new Date() }
  );
  await message.execute({ author: { id: '3' }, channel, guild: channel.guild });
  assert.equal((await get()).workflow, 'Open');
  assert.equal((await get()).closeRequestedAt, null);
  await t.test('overlapping reminder scans reserve a single notification', async () => {
    config.features.unclaimed.enabled = true;
    config.features.unclaimed.minutes = 0;
    const client = { channels: { fetch: async () => channel } };
    await Promise.all([processInactiveTickets(client), processInactiveTickets(client)]);
    assert.equal(sent.filter((p) => p.content?.includes('assignee')).length, 1);
    config.features.unclaimed.enabled = false;
  });
  const args = { ticket, channel, closedByUser: { id: '5' } };
  await assert.rejects(ticketService.closeTicket({ ...args, condition: { lastActivityAt: new Date(0) } }));
  await ticketService.closeTicket(args);
  const closed = await get();
  assert.equal(closed.status, 'CLOSED');
  assert.equal(closed.closureMessageId, 'msg');
  const rate = (id) =>
    interactions.execute({
      inGuild: () => true,
      isButton: () => true,
      user: { id },
      customId: 'rate_5',
      message: { id: 'msg' },
      guildId: '2',
      channelId: '1',
      reply: async (r) => r.content
    });
  assert.match(await rate('4'), /Only/);
  assert.match(await rate('3'), /Thank/);
  assert.match(await rate('3'), /Only/);
  await ticketService.reopenTicket({ ticket: closed, channel, reopenedByUser: { id: '3' } });
  assert.equal((await get()).status, 'REOPENED');
  await assert.rejects(ticketService.deleteTicket({ ticket: closed, channel }), /no longer/);
  assert((await get()).timeline.length >= 3);
});
