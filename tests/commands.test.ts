import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { slashCommands } from '../packages/pi-extension/src/commands.ts';
import { slashText } from '../packages/protocol/src/index.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
test('slash catalogs list every command, omit source paths/internal commands, and validate single-line execution', () => {
  const pi = { getCommands: () => [{ name: 'starchoir-history', description: 'internal', source: 'extension' }, ...Array.from({ length: 200 }, (_, n) => ({ name: `command-${n}`, description: 'x'.repeat(200), source: 'extension', sourceInfo: { path: 'SECRET_SOURCE_PATH' } }))] } as unknown as ExtensionAPI;
  const commands = slashCommands(pi, { shutdown: () => {} } as unknown as ExtensionContext);
  assert.equal(commands.length, 202); assert.ok(commands.some(command => command.name === 'quit')); assert.ok(!JSON.stringify(commands).includes('SECRET_SOURCE_PATH')); assert.ok(!commands.some(command => command.name === 'starchoir-history'));
  for (const text of ['/cmd\n/quit', '/cmd\0', 'cmd', '/']) assert.equal(slashText.safeParse(text).success, false);
  assert.ok(slashText.safeParse('/cmd literal $(touch FILE)').success);
});
test('slash controls require advertised command identities on the exact runtime', async () => {
  const h = await harness(); const config = await h.enroll(); let calls = 0;
  const client = new AgentClient({ config, runtime: randomUUID(), summary: () => ({ localId: 'l', cwd: '/work', state: 'idle', pending: false }), slashCommands: [{ name: 'known', description: 'Known', source: 'extension' }], execute: () => { calls++; return 'invoked'; }, status: () => {} });
  try { client.start(); await until(() => h.app.inventory().sessions.length === 1); await h.login(); const session = h.app.inventory().sessions[0].id;
    const request = (text: string) => h.request('/api/control', { id: randomUUID(), session, requestedAt: Date.now(), control: { kind: 'slash', text } });
    assert.equal((await request('/unknown')).status, 409); assert.equal(calls, 0); assert.equal((await request('/known args')).status, 202); await until(() => calls === 1);
  } finally { client.stop(); await h.close(); }
});
