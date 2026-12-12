import test from 'node:test';
import assert from 'node:assert/strict';
import { previousConversation, switchView } from '../apps/web/src/HarnessSwitch.tsx';

const row = (id: string, localId: string, status: string) => ({ id, machine: 'm', localId, runtime: id, lastSeen: 1, status, controllable: status === 'online' });
const sw = { id: 's', logical: 'm/old/claude:a', source: 'm/old/claude:a', destination: 'm/pi/pi-a', phase: 'complete', switched: 1, reason: '', pending: 0 };

test('a source conversation resumed after its switch is not aliased to the switch destination', () => {
  const stopped = [row('m/old/claude:a', 'claude:a', 'offline'), row('m/pi/pi-a', 'pi-a', 'online')];
  assert.equal(switchView(stopped, [sw]).aliases.get(JSON.stringify(['m', 'claude:a']))?.localId, 'pi-a');
  const resumed = [...stopped, row('m/new/claude:a', 'claude:a', 'online')];
  assert.equal(switchView(resumed, [sw]).aliases.has(JSON.stringify(['m', 'claude:a'])), false);
});

test('a reload keeps the logical route and earlier runtimes stay out of the list across switches', async () => {
  const old = row('old', 'claude:a', 'offline');
  const middle = { ...row('middle', 'pi-a', 'offline'), handoffFrom: old.localId };
  const last = { ...row('last', 'codex:b', 'offline'), handoffFrom: middle.localId };
  const live = { ...last, id: 'new', status: 'online', controllable: true };
  const sessions = [live, last, middle, old, row('even-older', old.localId, 'offline')];
  const switches = [{ ...sw, logical: old.id, source: old.id, destination: middle.id }, { ...sw, id: 's2', logical: old.id, source: middle.id, destination: last.id }];
  const projection = switchView(sessions, switches);
  assert.deepEqual(projection.sessions, [live]); assert.equal(projection.resolve(old.id), live.id); assert.equal(projection.logicalFor(live.id), old.id);
  const calls: unknown[] = [];
  const previous = previousConversation(live, sessions, switches, async (_, body) => { calls.push(body); return { rows: [], cursor: calls.length === 1 ? 7 : undefined }; });
  assert.ok(previous?.seamless);
  const signal = new AbortController().signal;
  const first = await previous.load(undefined, signal), second = await previous.load(first.cursor, signal);
  assert.equal((await previous.load(second.cursor, signal)).cursor, undefined);
  assert.deepEqual(calls, [{ session: 'middle' }, { session: 'middle', before: 7 }, { session: 'old' }]);
});
