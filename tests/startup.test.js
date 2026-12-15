import test from 'node:test';
import assert from 'node:assert/strict';
import { REST, Routes } from 'discord.js';
import ready from '../src/events/client/ready.js';
import { config } from '../src/config/config.js';
import { stopInactivityMonitor } from '../src/services/inactivityService.js';
import command from '../src/commands/staff/ticket.js';

for (const guild of ['123456789123456789', '']) {
  test('automatic command registration ' + (guild ? 'guild' : 'global'), async (t) => {
    const id = '123456789012345678';
    Object.assign(config.bot, { clientId: id, devGuildId: guild });
    const rest = t.mock.method(REST.prototype, 'put', async () => []);
    t.after(stopInactivityMonitor);
    await ready.execute({
      commands: new Map([['ticket', command]]),
      user: { id, tag: 'test', setPresence: () => {} }
    });
    assert.equal(rest.mock.callCount(), 1);
    const [route, options] = rest.mock.calls[0].arguments;
    assert.equal(route, guild ? Routes.applicationGuildCommands(id, guild) : Routes.applicationCommands(id));
    assert.equal(options.body[0].name, 'ticket');
    assert(options.body[0].options.length <= 25);
  });
}
