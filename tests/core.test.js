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
