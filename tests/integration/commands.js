import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { GuildConfig } from '../../src/models/GuildConfig.js';
import { Ticket } from '../../src/models/Ticket.js';
import { ticketService } from '../../src/services/ticketService.js';
import { config } from '../../src/config/config.js';
import { aiClient } from '../../src/services/aiClient.js';
import { consume } from '../../src/models/AiUsage.js';
import category from '../../src/commands/admin/category.js';
import settings from '../../src/commands/admin/settings.js';
import staff from '../../src/commands/staff/ticket.js';
import stats from '../../src/commands/staff/ticket-stats.js';
import ai from '../../src/commands/admin/ai.js';

test('server commands against MongoDB', async (t) => {
  await mongoose.connect('mongodb://127.0.0.1:27017/fizzy_test_' + crypto.randomUUID(), {
    serverSelectionTimeoutMS: 3000
  });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const guild = { id: '21', name: 'Test', ownerId: '1', client: { user: { id: '22' } } };
  const channel = { id: '42', name: 'sample', guild, send: async () => ({ id: 'welcome' }) };
  guild.channels = { create: async () => channel };
  const user = {
    id: '1',
    username: 'Demo',
    tag: 'Demo',
    displayAvatarURL: () => 'https://example.org/avatar'
  };
  const member = { guild, user, id: user.id };
  const i = (name, values = {}, group = null) => ({
    member,
    user,
    guild,
    channel,
    guildId: guild.id,
    channelId: channel.id,
    deferReply: async () => {},
    editReply: async (v) => v,
    reply: async (v) => v,
    options: {
      getSubcommand: () => name,
      getString: (k) => values[k],
      getInteger: (k) => values[k],
      getSubcommandGroup: () => group,
      data: Object.entries(values).map(([name, value]) => ({ name, value }))
    }
  });
  await GuildConfig.create({ guildId: guild.id, categories: [{ id: 'help', label: 'Help' }] });
  await t.test('category changes and preferences round trip', async () => {
    await category.execute(i(null, { id: 'help', priority: 'HIGH', limit: 1 }));
    const exported = await settings.execute(i('export'));
    const json = exported.files[0].attachment.toString();
    assert.match(await settings.execute(i('import', { json })), /applied/);
    assert.match(await settings.execute(i('import', { json: '{}' })), /Invalid/);
  });
  await t.test('failed creation removes incomplete records', async () => {
    const failed = {
      ...channel,
      send: async () => {
        throw Error('offline');
      },
      delete: async () => {}
    };
    guild.channels.create = async () => failed;
    await assert.rejects(ticketService.createTicket({ guild, member, categoryId: 'help' }), /offline/);
    assert.equal(await Ticket.countDocuments(), 0);
    guild.channels.create = async () => channel;
  });
  const { ticket } = await ticketService.createTicket({ guild, member, categoryId: 'help' });
  assert.equal(ticket.priority, 'HIGH');
  await t.test('private notes and status update', async () => {
    await staff.execute(i('add', { text: 'private' }, 'note'));
    assert.match((await staff.execute(i('list', {}, 'note'))).content, /private/);
    await staff.execute(i('status', { state: 'On Hold' }));
    assert.equal((await Ticket.findById(ticket.id)).workflow, 'On Hold');
  });
  await t.test('statistics serialize', async () => {
    let output;
    await stats.execute({
      ...i(null, { days: 30 }),
      editReply: async (data) => {
        output = data;
      }
    });
    assert.equal(output.embeds[0].toJSON().fields[0].value, '1');
  });
  await t.test('AI blocks missing consent and retries unsupported images as text', async (context) => {
    config.ai.apiKey = 'test';
    config.features.ai.enabled = true;
    const calls = [];
    context.mock.method(globalThis, 'fetch', async (_, request) => {
      calls.push(JSON.parse(request.body));
      return calls.length === 1
        ? { ok: false, status: 415 }
        : { ok: true, json: async () => ({ choices: [{ message: { content: 'done' } }] }) };
    });
    const ask = () =>
      aiClient.requestChatCompletion(ticket, [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }]);
    await assert.rejects(ask(), /disabled/);
    assert.equal(calls.length, 0);
    await GuildConfig.updateOne({ guildId: guild.id }, { 'aiSettings.consent': true });
    assert.equal(await ask(), 'done');
    assert.equal(typeof calls[1].messages[0].content, 'string');
    await GuildConfig.updateOne({ guildId: guild.id }, { 'categories.0.ai': false });
    await assert.rejects(ask(), /disabled/);
    assert.equal(calls.length, 2);
  });
  await t.test('knowledge and budget enforcement', async () => {
    await ai.execute(i('add', { text: 'policy' }, 'knowledge'));
    assert.match(await ai.execute(i('list', {}, 'knowledge')), /policy/);
    await consume('separate', 1);
    await assert.rejects(consume('separate', 1), /exhausted/);
  });
});
