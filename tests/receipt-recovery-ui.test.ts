import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { FOLLOWUP_KEY } from '../apps/web/src/followups.ts';
async function setup() {
 const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/s/s', pretendToBeVisual: true }); const saved = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, fetch: globalThis.fetch }; Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement }); const React = await import('react'); const testing = await import('@testing-library/react'); testing.configure({ asyncUtilTimeout: 10000 }); const { App } = await import('../apps/web/src/App.tsx');
 return { dom, React, App, ...testing, restore: async () => { testing.cleanup(); await new Promise(resolve => setTimeout(resolve, 60)); Object.assign(globalThis, saved); dom.window.close(); } };
}
// A message Pi received stays listed until it shows up in the conversation; nothing is left held, queued or unconfirmed.
const queueRows = (ui: { getByRole: (role: string, options: { name: string }) => HTMLElement }) => [...ui.getByRole('region', { name: 'Message queue' }).querySelectorAll<HTMLElement>('li')].map(li => [li.dataset.delivery, li.querySelector('.queue-text')?.textContent]);
const savedMessage = (id: string, text: string, delivery: 'queued' | 'uncertain', created: number) => ({ id, session: 's', machine: 'm', localId: 'l', text, mode: 'follow_up', delivery, pending: true, created });
const session = { id: 's', machine: 'm', runtime: 'r', localId: 'l', status: 'online', controllable: true, summary: { localId: 'l', cwd: '/work', state: 'idle', pending: false }, lastSeen: Date.now(), activity: [] };
test('a full legacy outbox cannot replay a retired harness or block a new draft in another conversation', async () => {
 const s = await setup(); const controls: any[] = [];
 const rows = Array.from({ length: 20 }, (_, i) => ({ ...savedMessage(randomUUID(), 'old input', 'uncertain', i + 1), session: 'old', localId: 'old-id' }));
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows }));
 globalThis.fetch = async (path, init) => {
  if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); }
  if (String(path) === '/api/command-receipts') return Response.json({ commands: rows.map(row => ({ id: row.id, session: row.session, status: 'not_recorded' })) });
  return Response.json({ sessions: [session, { ...session, id: 'old', localId: 'old-id', controllable: false, status: 'offline' }], machines: [], commands: [], commandReceipts: true,
    harnessSwitches: [{ id: 'switch', source: 'old', logical: 'old', destination: 's', switched: 1, phase: 'complete', reason: '', pending: 0 }] });
 };
 try {
  const ui = s.render(s.React.createElement(s.App)); const field = await ui.findByLabelText('Message');
  s.fireEvent.change(field, { target: { value: 'fresh input' } }); s.fireEvent.click(ui.getByRole('button', { name: 'Send' }));
  await s.waitFor(() => assert.deepEqual(controls.map(row => row.control.text), ['fresh input']));
  const saved = JSON.parse(s.dom.window.localStorage.getItem(FOLLOWUP_KEY)!).rows;
  assert.equal(saved.length, 20); assert.ok(saved.every((row: any) => !row.pending && row.text === 'old input'));
 } finally { await s.restore(); }
});

test('receipt checks are batched without limiting new input to twenty pending messages across tabs', async () => {
 const s = await setup(); const lookups: number[] = []; const controls: any[] = [];
 const rows = Array.from({ length: 21 }, (_, i) => ({ ...savedMessage(randomUUID(), `held ${i}`, 'uncertain', i + 1), session: 'another', localId: 'another-id' }));
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows }));
 globalThis.fetch = async (path, init) => {
  if (String(path) === '/api/command-receipts') { const { commands } = JSON.parse(String(init?.body)); lookups.push(commands.length); return Response.json({ commands: commands.map((row: any) => ({ ...row, status: 'unknown' })) }); }
  if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); }
  return Response.json({ sessions: [session], machines: [], commands: [], commandReceipts: true });
 };
 try {
  const ui = s.render(s.React.createElement(s.App)); const field = await ui.findByLabelText('Message');
  await s.waitFor(() => assert.deepEqual(lookups.slice(0, 2), [20, 1]));
  s.fireEvent.change(field, { target: { value: 'new draft' } }); s.fireEvent.click(ui.getByRole('button', { name: 'Send' }));
  await s.waitFor(() => assert.deepEqual(controls.map(row => row.control.text), ['new draft']));
  assert.equal(JSON.parse(s.dom.window.localStorage.getItem(FOLLOWUP_KEY)!).rows.length, 21);
 } finally { await s.restore(); }
});

test('a stored uncertain delivery older than the inventory window is confirmed without replay and releases the next message', async () => {
 const s = await setup(); const first = randomUUID(), second = randomUUID(); const controls: any[] = []; const lookups: any[] = [];
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [savedMessage(first, 'Already handed to Pi', 'uncertain', 1), savedMessage(second, 'Next queued message', 'queued', 2)] }));
 globalThis.fetch = async (path, init) => {
  if (String(path) === '/api/command-receipts') { const body = JSON.parse(String(init?.body)); lookups.push(body); return Response.json({ commands: body.commands.map((item: any) => ({ ...item, status: 'invoked', kind: 'follow_up', created: 1 })) }); }
  if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); }
  return Response.json({ sessions: [session], machines: [], commands: [], commandReceipts: true });
 };
 try {
  const ui = s.render(s.React.createElement(s.App)); await s.waitFor(() => assert.equal(controls.length, 1)); assert.deepEqual(controls[0].control, { kind: 'follow_up', text: 'Next queued message' }); assert.notEqual(controls[0].id, first); assert.ok(lookups.some(query => query.commands.some((item: any) => item.id === first && item.session === 's'))); await s.waitFor(() => assert.deepEqual(queueRows(ui), [['invoked', 'Already handed to Pi'], ['invoked', 'Next queued message']]));
 } finally { await s.restore(); }
});
test('a safely unrecorded command is requeued with a new ID before later messages', async () => {
 const s = await setup(); const first = randomUUID(), second = randomUUID(); const controls: any[] = [];
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [savedMessage(first, 'Not received', 'uncertain', 1), savedMessage(second, 'Later message', 'queued', 2)] }));
 globalThis.fetch = async (path, init) => { if (String(path) === '/api/command-receipts') { const body = JSON.parse(String(init?.body)); return Response.json({ commands: body.commands.map((item: any) => ({ ...item, status: 'not_recorded' })) }); } if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); } return Response.json({ sessions: [session], machines: [], commands: [], commandReceipts: true }); };
 try { const ui = s.render(s.React.createElement(s.App)); await s.waitFor(() => assert.equal(controls.length, 2)); assert.deepEqual(controls.map(item => item.control.text), ['Not received', 'Later message']); assert.notEqual(controls[0].id, first); await s.waitFor(() => assert.deepEqual(queueRows(ui), [['invoked', 'Not received'], ['invoked', 'Later message']])); }
 finally { await s.restore(); }
});
test('unknown and genuinely uncertain receipts keep FIFO held and never replay the original message', async () => {
 const s = await setup(); const first = randomUUID(), second = randomUUID(); let controls = 0; let lookups = 0;
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [savedMessage(first, 'Unconfirmed work', 'uncertain', 1), savedMessage(second, 'Later work', 'queued', 2)] }));
 globalThis.fetch = async (path, init) => { if (String(path) === '/api/command-receipts') { lookups++; const body = JSON.parse(String(init?.body)); return Response.json({ commands: body.commands.map((item: any) => ({ ...item, status: lookups % 2 ? 'unknown' : 'uncertain' })) }); } if (String(path) === '/api/control') controls++; return Response.json({ sessions: [session], machines: [], commands: [], commandReceipts: true }); };
 try { const ui = s.render(s.React.createElement(s.App)); await s.waitFor(() => assert.ok(ui.getByText(/^Delivery unconfirmed, and later messages wait for it\. It clears by itself once it shows up in the conversation\. Otherwise send it again, recall it to edit, or dismiss it\./))); await s.waitFor(() => assert.ok(lookups >= 2), { timeout: 6000 }); assert.equal(controls, 0); assert.equal(ui.getByLabelText('Queued message 1').textContent, 'Unconfirmed work'); assert.equal(ui.getByLabelText('Queued message 2, click to edit').textContent, 'Later work'); }
 finally { await s.restore(); }
});

test('a native session gets an uncertain command the coordinator never recorded sent again under a new ID', async () => {
 const s = await setup(); const id = randomUUID(), localId = 'agy:fixture'; const controls: any[] = []; let lookups = 0;
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [{ ...savedMessage(id, 'Check delivery', 'uncertain', 1), localId, mode: 'prompt' }] }));
 globalThis.fetch = async (path, init) => {
  if (String(path) === '/api/command-receipts') { lookups++; return Response.json({ commands: JSON.parse(String(init?.body)).commands.map((item: any) => ({ ...item, status: 'not_recorded' })) }); }
  if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); }
  return Response.json({ sessions: [{ ...session, localId, summary: { ...session.summary, localId } }], machines: [], commands: [], commandReceipts: true });
 };
 try {
  const ui = s.render(s.React.createElement(s.App)); await s.waitFor(() => assert.equal(controls.length, 1), { timeout: 6000 });
  assert.ok(lookups >= 1 && ui); assert.equal(controls[0].control.text, 'Check delivery'); assert.notEqual(controls[0].id, id);
 } finally { await s.restore(); }
});

test('an unconfirmed message can be sent again under a new ID, ahead of later messages', async () => {
 const s = await setup(); const first = randomUUID(), second = randomUUID(); const controls: any[] = [];
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [savedMessage(first, 'Lost in a restart', 'uncertain', 1), savedMessage(second, 'Later message', 'queued', 2)] }));
 globalThis.fetch = async (path, init) => { if (String(path) === '/api/command-receipts') { const body = JSON.parse(String(init?.body)); return Response.json({ commands: body.commands.map((item: any) => ({ ...item, status: 'uncertain' })) }); } if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); } return Response.json({ sessions: [session], machines: [], commands: [], commandReceipts: true }); };
 try {
  const ui = s.render(s.React.createElement(s.App)); const again = await s.waitFor(() => ui.getByRole('button', { name: 'Send again' })); assert.equal(ui.getAllByRole('button', { name: 'Recall' }).length, 2); assert.equal(controls.length, 0);
  assert.match(ui.getByText(/sending again delivers it twice/).textContent!, /already has it/);
  s.fireEvent.click(again); assert.equal(ui.queryByRole('group', { name: 'Confirm' }), null); await s.waitFor(() => assert.equal(controls.length, 2));
  assert.deepEqual(controls.map(item => item.control.text), ['Lost in a restart', 'Later message']); assert.notEqual(controls[0].id, first);
 } finally { await s.restore(); }
});

test('an unconfirmed message that appears in the conversation is released without resending', async () => {
 const s = await setup(); const first = randomUUID(), second = randomUUID(); const controls: any[] = [];
 s.dom.window.localStorage.setItem(FOLLOWUP_KEY, JSON.stringify({ version: 2, rows: [savedMessage(first, 'It did arrive', 'uncertain', 1), savedMessage(second, 'Later message', 'queued', 2)] }));
 const content = { mode: 'live', connected: true, generation: 'g', since: 1, gaps: 0, evicted: 0, rows: [{ at: 1, row: { kind: 'message', id: randomUUID(), role: 'user', state: 'complete', truncated: false, text: 'It did arrive' } }] };
 globalThis.fetch = async (path, init) => { if (String(path) === '/api/command-receipts') { const body = JSON.parse(String(init?.body)); return Response.json({ commands: body.commands.map((item: any) => ({ ...item, status: 'uncertain' })) }); } if (String(path).startsWith('/api/content?')) return Response.json({ content }); if (String(path) === '/api/control') { controls.push(JSON.parse(String(init?.body))); return Response.json({ status: 'invoked' }); } return Response.json({ sessions: [{ ...session, content: { ...content, rows: undefined, rowCount: 1 } }], machines: [], commands: [], commandReceipts: true }); };
 try {
  s.render(s.React.createElement(s.App)); await s.waitFor(() => assert.equal(controls.length, 1), { timeout: 6000 });
  assert.deepEqual(controls.map(item => item.control.text), ['Later message']);
 } finally { await s.restore(); }
});
