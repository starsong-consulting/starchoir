import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../packages/test-fixtures/fakes.ts';

test('project state is shared through inventory and requires administrator writes', async () => {
  const h = await harness();
  try {
    await h.enroll();
    assert.equal((await h.request('/api/projects', { action: 'create', name: 'Hidden' })).status, 401);
    await h.login();
    assert.equal((await h.request('/api/projects', { action: 'create', name: '' })).status, 400);
    const created = await h.request('/api/projects', { action: 'create', name: 'Alpha' }); assert.equal(created.status, 200);
    const state = await created.json(); assert.equal(state.projects.length, 1); assert.equal(state.projects[0].name, 'Alpha');
    const inventory = await (await h.request('/api/inventory')).json(); assert.equal(inventory.projectState.projects[0].name, 'Alpha');
    const id = state.projects[0].id;
    const assigned = await h.request('/api/projects', { action: 'assign', machine: 'm', localId: 'l', projectId: id }); assert.equal(assigned.status, 200);
    assert.equal((await assigned.json()).assignments[0].projectId, id);
  } finally { await h.close(); }
});
