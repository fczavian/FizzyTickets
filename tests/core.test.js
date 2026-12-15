import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { withLock } from '../src/utils/lock.js';

test('startup commands serialize without duplicate names', async () => {
  const names = new Set();
  for (const folder of readdirSync('src/commands')) {
    for (const file of readdirSync('src/commands/' + folder)) {
      const command = (await import('../src/commands/' + folder + '/' + file)).default;
      const { name } = command.data.toJSON();
      assert.equal(typeof command.execute, 'function');
      assert(!names.has(name));
      names.add(name);
    }
  }
  assert(names.has('ticket'));
});

test('locks reject concurrent work and release on failure', async () => {
  await assert.rejects(
    withLock('a', async () => {
      await assert.rejects(
        withLock('a', () => {}),
        /already/
      );
      throw Error('failed');
    }),
    /failed/
  );
  assert.equal(await withLock('a', () => 1), 1);
});

import { ticketService } from '../src/services/ticketService.js';
import { Ticket } from '../src/models/Ticket.js';
test('deletion requires a current closed record', async (t) => {
  t.mock.method(Ticket, 'findOneAndUpdate', (filter) => {
    assert.equal(filter.status, 'CLOSED');
    assert.equal(filter.deletedAt, null);
    return null;
  });
  await assert.rejects(
    ticketService.deleteTicket({
      ticket: { channelId: '1' },
      channel: { id: '1', guild: { id: '2' } }
    }),
    /no longer current/
  );
});

test('reopen restores all participants and assignment', async (t) => {
  t.mock.method(Blacklist, 'exists', async () => false);
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(Ticket, 'countDocuments', async () => 0);
  const ticket = { status: 'CLOSED', claimedBy: 'staff', userId: 'owner', addedUsers: ['guest'] };
  t.mock.method(Ticket, 'findOneAndUpdate', (_, change) => Object.assign(ticket, change));
  const ids = [];
  await ticketService.reopenTicket({
    ticket,
    reopenedByUser: { id: 'owner' },
    channel: { permissionOverwrites: { edit: (id) => ids.push(id) }, send: async () => {} }
  });
  assert.deepEqual(ids, ['owner', 'guest']);
  assert.equal(ticket.status, 'CLAIMED');
});

import { embeds } from '../src/utils/embedBuilder.js';
test('five long responses fit one Discord embed', () => {
  const answers = Array(5).fill({ question: 'q'.repeat(45), answer: 'x'.repeat(1000) });
  const embed = embeds.ticketWelcome(
    { answers, subject: answers[0].answer, userId: '123', claimedBy: 'staff' },
    { label: 'a'.repeat(45), emoji: '🎫' },
    { tag: 'user', displayAvatarURL: () => 'https://example.org/a' }
  );
  assert(embed.length <= 6000);
  assert.equal(embed.data.fields.filter((f) => f.value.length === 1000).length, 5);
});

import { fetchTicketChannel } from '../src/services/inactivityService.js';
test('only Discord Unknown Channel confirms deletion', async () => {
  const client = (code) => ({
    channels: {
      fetch: async () => {
        throw Object.assign(Error('lookup'), { code });
      }
    }
  });
  assert.equal(await fetchTicketChannel(client(10003), 'a'), null);
  for (const code of [403, 50001, 503]) await assert.rejects(fetchTicketChannel(client(code), 'a'));
});

import { resolveStaffRoles, canManageTicket } from '../src/utils/permissionChecker.js';
test('restricted categories override global roles', async () => {
  const roles = resolveStaffRoles(
    { supportRoleIds: ['a'], adminRoleIds: ['b'] },
    { supportRoleIds: ['c'] },
    true
  );
  assert.deepEqual(roles.allStaffRoleIds, ['b', 'c']);
  assert.equal(await canManageTicket({ guild: { id: 'a' } }, { guildId: 'b' }), false);
});

import { aiService } from '../src/services/aiService.js';
test('initial form redaction', () => {
  const text = aiService.buildInitialTicketUserText({
    subject: 'Bearer example',
    answers: [{ answer: 'fz_live_example' }]
  });
  assert(!text.includes('example'));
});

import staff from '../src/commands/staff/ticket.js';
test('private notes reject blank input without writing', async (t) => {
  t.mock.method(Ticket, 'findOne', () => ({ guildId: 'g', status: 'OPEN' }));
  const output = await staff.execute({
    member: { id: 'a', guild: { id: 'g', ownerId: 'a' } },
    user: { id: 'a' },
    channel: { id: 'c' },
    options: { getSubcommand: () => 'add', getSubcommandGroup: () => 'note', getString: () => ' ' },
    deferReply: async (o) => assert(o.flags),
    editReply: (o) => o.content
  });
  assert.equal(output, 'Enter a note.');
});

import { buildPanel } from '../src/interactions/selects/wizardSelects.js';
test('panel boundaries', () => {
  const guild = { name: 'Demo', iconURL: () => 'https://example.org/img' };
  const categories = Array.from({ length: 25 }, (_, i) => ({ id: String(i), label: 'Test' }));
  assert.equal(buildPanel({ categories }, guild).components.length, 5);
  assert.throws(() => buildPanel({ categories: [...categories, categories[0]] }, guild));
});

import { transcriptService } from '../src/services/transcriptService.js';
test('concurrent transcript requests share a render', async (t) => {
  const render = t.mock.method(transcriptService, 'render', async () => null);
  await Promise.all([1, 2].map(() => transcriptService.generateTranscript({ id: 'c' })));
  assert.equal(render.mock.callCount(), 1);
});

test('knowledge stays scoped to the selected server', () => {
  const a = aiService.buildSystemPrompt({ knowledge: [{ text: 'public policy A' }] });
  assert(a.includes('public policy A'));
  assert(!aiService.buildSystemPrompt({}).includes('public policy A'));
});

import { Blacklist } from '../src/models/Blacklist.js';
import { GuildConfig } from '../src/models/GuildConfig.js';

import { portable } from '../src/commands/admin/settings.js';
test('export omits credentials, role grants and private content', () => {
  assert.deepEqual(Object.keys(portable({ aiSettings: {}, adminRoleIds: ['1'], knowledge: ['private'] })), [
    'ticketLimit',
    'mentionStaff',
    'panelSettings'
  ]);
});

import { enqueue } from '../src/utils/lock.js';
test('queued turns survive earlier failures in order', async () => {
  const calls = [];
  await Promise.allSettled([
    enqueue('channel', async () => {
      calls.push(1);
      throw Error();
    }),
    enqueue('channel', async () => calls.push(2))
  ]);
  assert.deepEqual(calls, [1, 2]);
});

import { validate, config } from '../src/config/config.js';
test('reject unsafe inactivity and AI limits', () => {
  const settings = structuredClone(config);
  settings.features.inactivity.warningHours = settings.features.inactivity.autoCloseHours;
  assert.throws(() => validate(settings), /warning/);
  settings.features.inactivity.enabled = false;
  settings.features.ai.dailyLimit = -1;
  assert.throws(() => validate(settings), /dailyLimit/);
});

import { safe } from '../src/utils/logger.js';
test('sanitize log output', () =>
  assert.equal(safe('mongodb://localhost/db Bearer example'), '[database] [credential]'));

import { deliver } from '../src/services/transcriptService.js';
test('permanent upload failures are not retried', async () => {
  let attempts = 0;
  await assert.rejects(
    deliver(
      {
        send: async () => {
          attempts++;
          throw Object.assign(Error('blocked'), { status: 403 });
        }
      },
      {}
    )
  );
  assert.equal(attempts, 1);
});

import { handleTicketCreateModal } from '../src/interactions/modals/ticketCreateModal.js';
test('whitespace is not a required form answer',async t=>{
  t.mock.method(GuildConfig,'findOne',()=>({lean:async()=>({categories:[{id:'help',questions:[{required:true}]}]})}));
  const result = await handleTicketCreateModal({customId:'ticket_modal_help',guild:{id:'g'},
    fields:{getTextInputValue:()=> '   '},reply:r=>r.content});
  assert.match(result,/required/);
});
