import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/coordinator/src/store.ts';
import { SessionLabels } from '../apps/coordinator/src/labels.ts';
import { LABEL_COLORS, labelMutation } from '../packages/protocol/src/labels.ts';
import { labelGroups, labelHex, labelStyle, reconcileLabelInventory } from '../apps/web/src/session-labels.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';

test('session labels validate bounded names, palette colors and mutation shapes', () => {
  const save = { action: 'save', id: randomUUID(), name: '  Work  ', color: 'teal', revision: 0 };
  assert.equal(labelMutation.parse(save).action, 'save'); assert.equal((labelMutation.parse(save) as typeof save).name, 'Work');
  assert.ok(LABEL_COLORS.length >= 20); const custom = labelMutation.parse({ ...save, color: '#12ABef' }); assert.ok(custom.action === 'save' && custom.color === '#12abef');
  for (const patch of [{ color: '#12345' }, { color: '#123456;background:red' }, { name: ' ' }, { name: 'a'.repeat(49) }, { name: 'A\nB' }, { color: 'url(invalid)' }, { revision: -1 }, { extra: true }]) assert.equal(labelMutation.safeParse({ ...save, ...patch }).success, false);
});

test('label initials preserve complete graphemes and all colors have readable foregrounds', () => {
  assert.equal(labelHex('blue'), '#397cce'); assert.equal(labelHex('#ABCDEF'), '#abcdef'); assert.equal(labelStyle('#ffffff').color, '#000000'); assert.equal(labelStyle('#000000').color, '#ffffff');
});

test('labels persist by conversation, share across runtimes, isolate machines and do not invoke Pi or change recency', async () => {
  const h = await harness(); const config = await h.enroll('One'); const other = await h.enroll('Two'); const a = new FakeAgent(config); const b = new FakeAgent(other); let replacement: FakeAgent | undefined;
  try {
    await until(() => a.registered && b.registered); const original = h.app.inventory().sessions.find(s => s.runtime === a.runtime)!; const id = randomUUID();
    const save = { action: 'save', id, name: 'Work', color: 'blue', revision: 0, session: original.id };
    assert.equal((await h.request('/api/labels', save)).status, 401); await h.login(); const at = original.orderAt;
    assert.equal((await h.request('/api/labels', save)).status, 200); let inventory = h.app.inventory(); assert.equal(inventory.labels[0].name, 'Work'); assert.equal(inventory.sessions.find(s => s.id === original.id)?.labelId, id); assert.equal(inventory.sessions.find(s => s.runtime === b.runtime)?.labelId, undefined); assert.equal(inventory.sessions.find(s => s.id === original.id)?.orderAt, at);
    replacement = new FakeAgent(config); await until(() => replacement!.registered); assert.equal(h.app.inventory().sessions.find(s => s.runtime === replacement!.runtime)?.labelId, id);
    assert.equal((await h.request('/api/labels', { ...save, name: 'Projects', color: 'purple', revision: 1 })).status, 200);
    assert.equal((await h.request('/api/labels', { ...save, name: 'Stale', revision: 1 })).status, 409);
    assert.equal((await h.request('/api/labels', { ...save, id: randomUUID(), name: 'projects' })).status, 409);
    assert.equal((await h.request('/api/labels', { ...save, id: randomUUID(), name: 'Atomic', session: 'missing' })).status, 404); assert.equal(h.app.inventory().labels.length, 1);
    assert.equal((await h.request('/api/labels', { action: 'assign', session: original.id, label: null })).status, 200); assert.equal(h.app.inventory().sessions.find(s => s.runtime === replacement!.runtime)?.labelId, undefined);
    assert.equal((await h.request('/api/labels', { action: 'assign', session: original.id, label: id })).status, 200);
    assert.equal((await h.request('/api/labels', { action: 'delete', id, revision: 2 })).status, 200); inventory = h.app.inventory(); assert.equal(inventory.labels.length, 0); assert.ok(inventory.sessions.every(s => s.labelId === undefined)); assert.equal(inventory.sessions.length, 3); assert.equal(inventory.commands.length, 0); assert.equal(a.commands.length + b.commands.length + replacement.commands.length, 0);
  } finally { a.close(); b.close(); replacement?.close(); await h.close(); }
});

test('label metadata survives coordinator storage reopen and has bounded capacity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-labels-')); let store = new Store(dir);
  try {
    let labels = new SessionLabels(store); const id = randomUUID(); const machine = randomUUID(); store.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)').run('saved', machine, 'runtime', 'conversation', '{}', Date.now(), 'offline'); labels.mutate({ action: 'save', id, name: 'Persisted', color: 'green', revision: 0, session: 'saved' }); store.close(); store = new Store(dir); labels = new SessionLabels(store); assert.equal(labels.snapshot().labels[0].id, id); assert.equal(labels.snapshot().version, 1); assert.equal(labels.snapshot().assignments.get(JSON.stringify([machine, 'conversation'])), id);
    for (let n = 1; n < 100; n++) labels.mutate({ action: 'save', id: randomUUID(), name: `Label ${n}`, color: 'gray', revision: 0 });
    assert.throws(() => labels.mutate({ action: 'save', id: randomUUID(), name: 'Overflow', color: 'gray', revision: 0 })); assert.equal(labels.snapshot().labels.length, 100);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('label grouping leaves each section in its original rank order and ignores unavailable labels', () => {
  const work = { id: randomUUID(), name: 'Work', color: 'blue' as const, revision: 1 }; const alpha = { ...work, id: randomUUID(), name: 'Alpha' };
  const rows = [{ id: 'recent', labelId: work.id }, { id: 'plain' }, { id: 'alpha', labelId: alpha.id }, { id: 'old', labelId: work.id }, { id: 'removed', labelId: 'missing' }];
  const groups = labelGroups(rows, [work, alpha]); assert.deepEqual(groups.map(g => g.label?.name ?? 'Unlabeled'), ['Unlabeled', 'Alpha', 'Work']); assert.deepEqual(groups.flatMap(g => g.sessions.map(s => s.id)), ['plain', 'removed', 'alpha', 'recent', 'old']);
});

test('late inventory responses cannot undo a confirmed label or its runtime replacement', () => {
  const label = { id: randomUUID(), name: 'Work', color: 'blue' as const, revision: 1 }; const previous: { labels: typeof label[]; labelsVersion: number; sessions: { machine: string; localId: string; runtime: string; labelId?: string }[] } = { labels: [label], labelsVersion: 3, sessions: [{ machine: 'm', localId: 'one', labelId: label.id, runtime: 'old' }] };
  const late = { labels: [], labelsVersion: 2, sessions: [{ machine: 'm', localId: 'one', runtime: 'new', labelId: undefined }] };
  const merged = reconcileLabelInventory(previous, late); assert.equal(merged.sessions[0].runtime, 'new'); assert.equal(merged.sessions[0].labelId, label.id); assert.deepEqual(merged.labels, [label]); assert.equal(merged.labelsVersion, 3);
});
