import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/coordinator/src/store.ts';
import { SessionTemplates, SessionTemplateError } from '../apps/coordinator/src/session-templates.ts';
import { sessionTemplate } from '../packages/protocol/src/session-templates.ts';
import { harness } from '../packages/test-fixtures/fakes.ts';
test('session templates are authenticated, coordinator-shared, machine-pinned metadata and never start work', async () => {
  const h = await harness(); const machine = (await h.enroll()).machine; const labelId = randomUUID(); const data = { action: 'save', id: randomUUID(), revision: 0, machine, cwd: '/workspace/project', name: 'Project work', labelId };
  try {
    assert.equal((await h.request('/api/session-templates')).status, 401); assert.equal((await h.request('/api/session-templates', data)).status, 401); await h.login();
    assert.equal((await h.request('/api/labels', { action: 'save', id: labelId, revision: 0, name: 'Project', color: 'teal' })).status, 200);
    assert.equal((await h.request('/api/session-templates', data, { Origin: 'https://evil.example' })).status, 403);
    const saved = await h.request('/api/session-templates', data); assert.equal(saved.status, 200); const rows = (await saved.json()).templates; assert.equal(rows.length, 1); assert.ok(sessionTemplate.safeParse(rows[0]).success); assert.equal(rows[0].machine, machine); assert.equal(rows[0].labelId, labelId); assert.equal(rows[0].revision, 1);
    const second = new Store(h.app.store.dir); try { assert.deepEqual(new SessionTemplates(second).list().map(row => ({ ...row })), rows); } finally { second.db.close(); }
    assert.deepEqual((await (await h.request('/api/session-templates')).json()).templates, rows); assert.equal(h.app.inventory().sessionTemplates, true); assert.equal(h.app.inventory().commands.length, 0); assert.equal((h.app.store.db.prepare('SELECT count(*) AS n FROM launches').get() as { n: number }).n, 0);
  } finally { await h.close(); }
});
test('templates reject unsafe or unknown fields, missing/revoked machines and stale labels without silently changing hosts', async () => {
  const h = await harness(); const machine = (await h.enroll()).machine; const data = { action: 'save', id: randomUUID(), revision: 0, machine, cwd: '~/project', name: 'Work', labelId: null };
  try {
    await h.login();
    for (const invalid of [{ ...data, cwd: 'relative/path' }, { ...data, cwd: '/work\nunsafe' }, { ...data, name: '' }, { ...data, prompt: 'must not be stored' }]) assert.equal((await h.request('/api/session-templates', invalid)).status, 400);
    assert.equal((await h.request('/api/session-templates', { ...data, machine: randomUUID() })).status, 409); assert.equal((await h.request('/api/session-templates', { ...data, labelId: randomUUID() })).status, 409);
    h.app.store.db.prepare('UPDATE machines SET revoked=1 WHERE id=?').run(machine); assert.equal((await h.request('/api/session-templates', data)).status, 409); assert.deepEqual((await (await h.request('/api/session-templates')).json()).templates, []);
  } finally { await h.close(); }
});
test('template revisions prevent one device from overwriting another and removal keeps sessions intact', async () => {
  const h = await harness(); const machine = (await h.enroll()).machine; const data = { action: 'save', id: randomUUID(), revision: 0, machine, cwd: '/work', name: 'Work', labelId: null };
  try {
    await h.login(); await h.request('/api/session-templates', data);
    const replies = await Promise.all([h.request('/api/session-templates', { ...data, revision: 1, name: 'First edit' }), h.request('/api/session-templates', { ...data, revision: 1, name: 'Second edit' })]); assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 409]);
    assert.equal((await h.request('/api/session-templates', { action: 'delete', id: data.id, revision: 1 })).status, 409); const row = (await (await h.request('/api/session-templates')).json()).templates[0]; assert.equal(row.revision, 2);
    assert.equal((await h.request('/api/session-templates', { action: 'delete', id: data.id, revision: 2 })).status, 200); assert.deepEqual((await (await h.request('/api/session-templates')).json()).templates, []);
  } finally { await h.close(); }
});
test('coordinator template storage has a fixed 100-entry bound', async () => {
  const h = await harness(); const machine = (await h.enroll()).machine; const templates = new SessionTemplates(h.app.store);
  try { for (let index = 0; index < 100; index++) templates.mutate({ action: 'save', id: randomUUID(), revision: 0, machine, cwd: '/work', name: `Template ${index}`, labelId: null }); assert.throws(() => templates.mutate({ action: 'save', id: randomUUID(), revision: 0, machine, cwd: '/work', name: 'One too many', labelId: null }), error => error instanceof SessionTemplateError && error.status === 409); assert.equal(templates.list().length, 100); }
  finally { await h.close(); }
});
