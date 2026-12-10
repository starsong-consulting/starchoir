import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/coordinator/src/store.ts';
import { Projects } from '../apps/coordinator/src/projects.ts';
import { temp } from '../packages/test-fixtures/fakes.ts';

test('projects keep a hierarchy, assignments, revisions and protect manual choices from plans', () => {
  const dir = temp(); const store = new Store(dir); const projects = new Projects(store);
  try {
    const root = projects.create('Alpha'); const child = projects.create('Subproject', 'details', root);
    assert.equal(projects.projects().length, 2); assert.equal(projects.projects().find(row => row.id === child)?.parentId, root);
    assert.throws(() => projects.update(root, { parentId: child }));
    store.db.prepare("INSERT INTO sessions VALUES ('s','machine','runtime','local','{}',0,'online')").run();
    projects.assign('machine', 'local', root);
    const manual = projects.assignments()[0]; assert.equal(manual.source, 'manual');
    const result = projects.applyPlan({ projects: [{ key: 'root', name: 'Alpha' }, { key: 'child', name: 'Later', parent: 'root' }], assignments: [{ machine: 'machine', localId: 'local', project: 'child' }] });
    assert.equal(result.created, 1); assert.equal(result.assignments, 0);
    assert.equal(projects.assignments()[0].projectId, root); assert.equal(projects.assignments()[0].source, 'manual');
    projects.assign('machine', 'local', child); assert.equal(projects.assignments()[0].projectId, child);
    assert.equal(projects.remove(root), true);
    assert.equal(projects.projects().find(row => row.id === child)?.parentId, null);
    assert.equal(projects.state().revision > 0, true);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('project moves persist sibling order, reparent safely, and reject stale revisions', () => {
  const dir = temp(); const store = new Store(dir); const projects = new Projects(store);
  try {
    const a = projects.create('Alpha'); const b = projects.create('Beta'); const c = projects.create('Child', '', a);
    projects.move(b, null, a, projects.revision());
    assert.equal(projects.projects().find(row => row.id === b)?.order, 0);
    projects.move(b, a, c, projects.revision());
    assert.equal(projects.projects().find(row => row.id === b)?.parentId, a);
    assert.equal(projects.projects().find(row => row.id === b)?.order, 0);
    assert.throws(() => projects.move(a, b, null, projects.revision()), /cycle/);
    assert.throws(() => projects.move(b, null, null, 0), /changed/);
    assert.throws(() => projects.move(b, randomUUID(), null, projects.revision()), /not found/);
    assert.equal(new Projects(store).projects().find(row => row.id === b)?.parentId, a);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('project plans create nested projects and skip unknown sessions', () => {
  const dir = temp(); const store = new Store(dir); const projects = new Projects(store);
  try {
    store.db.prepare("INSERT INTO sessions VALUES (?,?,?,?,?,?,?)").run(`${randomUUID()}/r/l`, 'm', 'r', 'l', '{}', 0, 'online');
    const result = projects.applyPlan({ projects: [{ key: 'one', name: 'One' }, { key: 'two', name: 'Two', parent: 'one' }], assignments: [{ machine: 'm', localId: 'l', project: 'two' }, { machine: 'm', localId: 'missing', project: 'one' }] });
    assert.equal(result.created, 2); assert.equal(result.assignments, 1);
    const rows = projects.projects(); const two = rows.find(row => row.name === 'Two')!;
    assert.equal(rows.find(row => row.id === two.parentId)?.name, 'One');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
