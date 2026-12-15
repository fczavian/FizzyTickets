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
  await assert.rejects(withLock('a', async () => {
    await assert.rejects(withLock('a', () => {}), /already/);
    throw Error('failed');
  }), /failed/);
  assert.equal(await withLock('a', () => 1), 1);
});

import { ticketService } from '../src/services/ticketService.js';
import { Ticket } from '../src/models/Ticket.js';
test('deletion requires a current closed record', async t => {
  t.mock.method(Ticket, 'findOneAndUpdate', filter => {
    assert.equal(filter.status, 'CLOSED');
    assert.equal(filter.deletedAt, null);
    return null;
  });
  await assert.rejects(ticketService.deleteTicket({
    ticket: { channelId: '1' }, channel: { id: '1', guild: { id: '2' } }
  }), /no longer current/);
});
