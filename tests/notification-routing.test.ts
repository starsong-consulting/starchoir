import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { dashboardMessage } from '../apps/web/src/notification-routing.ts';
import { canonicalSession, resumedSession, sessionIdentity } from '../apps/web/src/session-link.ts';
function worker() {
  const listeners: Record<string, (event: any) => void> = {}; const opened: string[] = []; const calls: string[] = []; let clients: any[] = [];
  const self = { location: { origin: 'https://coordinator.example' }, addEventListener: (name: string, callback: (event: any) => void) => { listeners[name] = callback; }, clients: { matchAll: async () => clients, openWindow: async (url: string) => { opened.push(url); } } };
  runInNewContext(readFileSync('apps/web/public/sw.js', 'utf8'), { self, URL, MessageChannel, setTimeout, clearTimeout });
  const client = (name: string, url: string, focused = false) => {
    const value = { url, focused, focus: async () => { calls.push(`focus:${name}`); return value; }, navigate: async (target: string) => { calls.push(`navigate:${name}:${target}`); return value; } }; return value;
  };
  return { calls, opened, client, alert: async (source: unknown, path: string) => {
    let work: Promise<unknown> | undefined; let reply: unknown;
    listeners.message({ source, data: { type: 'starchoir-find-pane', path }, ports: [{ postMessage: (value: string) => { reply = value; } }], waitUntil: (promise: Promise<unknown>) => { work = promise; } });
    await work; return reply;
  }, set: (value: any[]) => { clients = value; }, click: async (url: string) => { let work: Promise<unknown> | undefined; listeners.notificationclick({ notification: { data: { url }, close() {} }, waitUntil: (promise: Promise<unknown>) => { work = promise; } }); await work; } };
}
test('an answered notification targets its original session tab across machine-filter URLs and encoding variants', async () => {
  const w = worker(); const target = 'https://coordinator.example/s/host%2Fruntime%2Fsession';
  w.set([w.client('unrelated', 'https://coordinator.example/s/another-session', true), w.client('original', 'https://coordinator.example/m/host/host%2fruntime%2fsession?filter=on')]);
  await w.click('/s/host%2Fruntime%2Fsession');
  assert.deepEqual(w.calls, ['focus:original', `navigate:original:${target}`, 'focus:original']); assert.deepEqual(w.opened, []);
});
test('a push notification activates an inline session without navigating a dashboard that acknowledges it', async () => {
  const w = worker();
  const client = w.client('open', 'https://coordinator.example/s/another-session', true);
  let accept = true;
  w.set([{ ...client, postMessage: (message: { type: string; path: string }, [port]: MessagePort[]) => {
    if (message.type === 'starchoir-has-pane') { port.postMessage(false); port.close(); return; }
    assert.equal(message.type, 'starchoir-open-inline-session');
    w.calls.push(`inline:${message.path}`);
    port.postMessage(accept); port.close();
  } }]);
  await w.click('/s/session');
  assert.deepEqual(w.calls, ['focus:open', 'inline:/s/session']);
  accept = false; w.calls.length = 0;
  await w.click('/s/session');
  assert.deepEqual(w.calls, ['focus:open', 'inline:/s/session', 'navigate:open:https://coordinator.example/s/session', 'focus:open']);
  assert.deepEqual(w.opened, []);
});

test('push and in-page alerts find an existing split behind another URL and only select one window', async () => {
  const w = worker();
  const pane = (id: string, owns: boolean) => ({ ...w.client(id, `https://coordinator.example/s/${id}`, id === 'front'), id,
    postMessage(data: unknown, ports: MessagePort[]) {
      dashboardMessage(new MessageEvent('message', { data, ports }), (session, select) => {
        if (!owns || session !== 'host/r/local') return false;
        if (select) w.calls.push(`select:${id}`); return true;
      }, () => { w.calls.push('duplicate'); return true; });
    },
  });
  const front = pane('front', false), split = pane('split', true);
  w.set([front, split, pane('other', true)]);
  const path = '/s/host%2Fr%2Flocal';
  await w.click(path); assert.deepEqual(w.calls, ['select:split', 'focus:split']);
  w.calls.length = 0;
  assert.equal(await w.alert(front, path), 'focused'); assert.deepEqual(w.calls, ['select:split', 'focus:split']);
  w.calls.length = 0; split.focus = async () => { throw new Error('denied'); };
  assert.equal(await w.alert(front, path), 'selected'); assert.deepEqual(w.calls, ['select:split']);
  w.set([front]); assert.equal(await w.alert(front, path), 'absent'); assert.deepEqual(w.opened, []);
});

test('initial focus rejection does not suppress navigation and a closed matching tab does not steal routing', async () => {
  const w = worker(); const target = w.client('target', 'https://coordinator.example/m/host/session'); let attempts = 0;
  target.focus = async () => { attempts++; if (attempts === 1) throw new Error('initial focus denied'); return target; };
  w.set([target]); await w.click('/s/session'); assert.equal(attempts, 2); assert.deepEqual(w.calls, ['navigate:target:https://coordinator.example/s/session']); assert.deepEqual(w.opened, []);
  w.calls.length = 0; const closed = w.client('closed', 'https://coordinator.example/s/session', true); closed.navigate = async () => { throw new Error('closed'); };
  w.set([closed, target, w.client('unrelated', 'https://coordinator.example/')]); await w.click('/s/session');
  assert.ok(w.calls.includes('navigate:target:https://coordinator.example/s/session')); assert.ok(!w.calls.some(call => call.includes('unrelated'))); assert.deepEqual(w.opened, []);
});
test('non-dashboard and foreign tabs are not hijacked, and focus failure falls back to an explicit target window', async () => {
  const w = worker(); w.set([w.client('api', 'https://coordinator.example/api/inventory', true), w.client('foreign', 'https://evil.example/s/session')]);
  await w.click('/s/session'); assert.equal(w.calls.length, 0); assert.deepEqual(w.opened, ['https://coordinator.example/s/session']);
  const blocked = w.client('blocked', 'https://coordinator.example/s/session'); blocked.focus = async () => { throw new Error('denied'); };
  w.set([blocked]); await w.click('/s/session'); assert.ok(w.calls.includes('navigate:blocked:https://coordinator.example/s/session')); assert.equal(w.opened.length, 2);
});
test('session links follow the newest same-conversation runtime, including when the original record is absent', () => {
  const target = { id: 'host/new-runtime/conversation', machine: 'host', localId: 'conversation', controllable: true };
  assert.equal(resumedSession('host/old-runtime/conversation', [target])?.id, target.id);
  assert.equal(resumedSession(target.id, [target]), undefined);
  assert.equal(resumedSession('host/old-runtime/conversation', [{ ...target, lastSeen: 1 }, { ...target, id: 'host/another-runtime/conversation', lastSeen: 2 }])?.id, 'host/another-runtime/conversation');
  assert.equal(resumedSession('host/old-runtime/conversation', [{ ...target, localId: 'fork' }]), undefined);
  assert.equal(resumedSession('host/old-runtime/conversation', [{ ...target, machine: 'another-host' }]), undefined);
  assert.equal(resumedSession('host/old-runtime/conversation', [{ ...target, controllable: false }]), undefined);
  assert.equal(resumedSession('invalid', [target]), undefined);
});
test('a dashboard URL with a stale session id lands on the conversation\'s current session', () => {
  const machine = '0b6f2e44-6a63-4c55-9d7e-2b0c0d6f5a11';
  const row = (runtime: string, extra: Record<string, unknown> = {}) => ({ id: `${machine}/${runtime}/claude:5f0c`, machine, runtime, localId: 'claude:5f0c', lastSeen: 1, status: 'online', controllable: true, ...extra });
  const current = row('new-runtime');
  // The stale row was pruned from the inventory: the URL alone names the conversation.
  assert.equal(canonicalSession(`${machine}/old-runtime/claude:5f0c`, [current])?.id, current.id);
  // The stale row is still listed offline.
  assert.equal(canonicalSession(`${machine}/old-runtime/claude:5f0c`, [row('old-runtime', { status: 'offline', controllable: false }), current])?.id, current.id);
  // A stopped conversation lands on its newest row.
  const stopped = row('last-runtime', { status: 'offline', controllable: false, lastSeen: 5 });
  assert.equal(canonicalSession(`${machine}/old-runtime/claude:5f0c`, [stopped])?.id, stopped.id);
  assert.equal(canonicalSession(current.id, [current]), undefined);
  assert.deepEqual(sessionIdentity(`${machine}/r/codex:a/b`), { machine, localId: 'codex:a/b' });
  assert.equal(sessionIdentity('not-a-session'), undefined);
});
