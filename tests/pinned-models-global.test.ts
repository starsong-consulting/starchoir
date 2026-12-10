import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../packages/test-fixtures/fakes.ts';

test('pinned models are stored once on the coordinator and shared across sessions and hosts', async () => {
  const h = await harness(); const machine = (await h.enroll()).machine;
  try {
    assert.equal((await h.request('/api/inventory')).status, 401);
    await h.login();
    const initial = await (await h.request('/api/inventory')).json() as { pinnedModels: string[]; pinnedModelsRevision: number };
    assert.deepEqual(initial.pinnedModels, []); assert.equal(initial.pinnedModelsRevision, 0);

    const saved = await h.request('/api/pinned-models', { revision: 0, models: ['openrouter/deepseek/deepseek-v4.1-flash', 'storoslop/deepseek-v4.1-flash', 'openrouter/deepseek/deepseek-v4.1-flash'] });
    assert.equal(saved.status, 200); const body = await saved.json(); assert.deepEqual(body.models, ['openrouter/deepseek/deepseek-v4.1-flash', 'storoslop/deepseek-v4.1-flash']); assert.equal(body.revision, 1);

    const current = await (await h.request('/api/inventory')).json() as { pinnedModels: string[]; pinnedModelsRevision: number };
    assert.deepEqual(current.pinnedModels, body.models); assert.equal(current.pinnedModelsRevision, 1);

    // Any browser or host reads the same list from the coordinator, so availability drives only the grey-out.
    assert.equal((await h.request('/api/pinned-models', { revision: 0, models: ['p/other'] })).status, 409);
    assert.deepEqual((await (await h.request('/api/inventory')).json() as { pinnedModels: string[] }).pinnedModels, body.models);
    assert.equal((await h.request('/api/pinned-models', { revision: 1, models: ['bad\nmodel'] })).status, 400);
    assert.equal((await h.request('/api/pinned-models', { revision: 1, models: Array.from({ length: 101 }, (_, index) => `p/${index}`) })).status, 400);
    const removed = await h.request('/api/pinned-models', { revision: 1, models: [] }); assert.equal(removed.status, 200); assert.deepEqual((await removed.json()).models, []);
    assert.ok(machine);
  } finally { await h.close(); }
});

test('pinned model writes require administrator authentication and same-origin requests', async () => {
  const h = await harness(); try {
    await h.enroll();
    assert.equal((await h.request('/api/pinned-models', { revision: 0, models: ['p/a'] })).status, 401);
    await h.login();
    assert.equal((await h.request('/api/pinned-models', { revision: 0, models: ['p/a'] }, { Origin: 'https://evil.example' })).status, 403);
    assert.deepEqual((await (await h.request('/api/inventory')).json() as { pinnedModels: string[] }).pinnedModels, []);
  } finally { await h.close(); }
});
