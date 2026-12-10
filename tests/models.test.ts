import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { getModelCatalog, refreshModelCatalog, getSummary } from '../packages/pi-extension/src/adapter.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { ModelCatalogStore } from '../apps/coordinator/src/models.ts';
import { modelCatalogFrame, MAX_FRAME } from '../packages/protocol/src/index.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

const registry = Array.from({ length: 260 }, (_, index) => ({ provider: 'fake', id: `model-${String(index).padStart(4, '0')}`, apiKey: 'DO_NOT_TRANSMIT' }));

test('catalog requests refresh provider discovery before publishing newly available models', async () => {
  let models = [{ provider: 'openai-codex', id: 'gpt-6-luna' }];
  let refreshes = 0;
  const ctx = { modelRegistry: {
    getAvailable: () => models,
    refresh: async (options: { allowNetwork: boolean; signal: AbortSignal }) => {
      refreshes++; assert.equal(options.allowNetwork, true); assert.equal(options.signal.aborted, false);
      await new Promise(resolve => setTimeout(resolve, 10));
      models = [...models, { provider: 'openai-codex', id: 'gpt-6.1-luna' }];
    },
  } } as unknown as ExtensionContext;
  assert.deepEqual(getModelCatalog(ctx).models, ['openai-codex/gpt-6-luna']);
  assert.deepEqual((await refreshModelCatalog(ctx)).models, ['openai-codex/gpt-6-luna', 'openai-codex/gpt-6.1-luna']);
  assert.equal(refreshes, 1);
  const failed = { modelRegistry: { getAvailable: () => models, refresh: async () => { throw new Error('Private provider error'); } } } as unknown as ExtensionContext;
  assert.deepEqual(await refreshModelCatalog(failed), getModelCatalog(ctx));
  const controller = new AbortController(); controller.abort();
  await refreshModelCatalog(ctx, controller.signal); assert.equal(refreshes, 1);
  const pending = { modelRegistry: { getAvailable: () => models, refresh: () => new Promise(() => {}) } } as unknown as ExtensionContext;
  const abort = new AbortController(); const request = refreshModelCatalog(pending, abort.signal); abort.abort();
  assert.deepEqual(await request, getModelCatalog(ctx));
});

test('idle Pi remains switchable despite UI prompts; active prompts and native pending messages retain truthful state', () => {
  let idle = true; let pending = false;
  const ctx = { cwd: '/work', sessionManager: { getSessionId: () => 's' }, modelRegistry: { getAvailable: () => registry }, isIdle: () => idle, hasPendingMessages: () => pending } as unknown as ExtensionContext;
  const pi = { getSessionName: () => undefined };
  assert.equal(getSummary(pi, ctx, true).state, 'idle');
  idle = false; assert.equal(getSummary(pi, ctx, true).state, 'waiting_for_user');
  assert.equal(getSummary(pi, ctx, false).state, 'working');
  idle = true; pending = true; assert.equal(getSummary(pi, ctx, true).pending, true);
  assert.equal(getSummary(pi, ctx, false).models!.length, 80);
  const catalog = getModelCatalog(ctx); assert.equal(catalog.models.length, 260);
  assert.ok(catalog.models.includes('fake/model-0259'));
  assert.ok(!JSON.stringify(catalog).includes('DO_NOT_TRANSMIT'));
});

test('model catalog assembly is atomic, bounded and rejects mixed revisions and offsets', () => {
  const store = new ModelCatalogStore(); const revision = randomUUID();
  const frame = { v: 1 as const, type: 'models' as const, revision, offset: 0, models: ['fake/one'], complete: true, omitted: 0 };
  store.apply('a', frame); assert.deepEqual(store.get('a')!.models, ['fake/one']);
  const next = randomUUID(); store.apply('a', { ...frame, revision: next, complete: false, models: ['fake/two'] });
  assert.deepEqual(store.get('a')!.models, ['fake/one']);
  assert.throws(() => store.apply('a', { ...frame, revision, offset: 1 }));
  store.apply('a', { ...frame, revision: next, offset: 1, models: ['fake/three'] });
  assert.deepEqual(store.get('a')!.models, ['fake/two', 'fake/three']);
  store.delete('a'); assert.ok(!store.get('a'));
  const tiny = new ModelCatalogStore(1); tiny.apply('a', frame); assert.ok(!tiny.get('a'));
  assert.equal(modelCatalogFrame.safeParse({ ...frame, models: ['x'.repeat(578)] }).success, false);
});

test('full model catalogs transfer beyond 80 entries without oversized metadata or per-frame payloads', async () => {
  const h = await harness(); const config = await h.enroll();
  const models = [...registry.map(model => `${model.provider}/${model.id}`), ...Array.from({ length: 80 }, (_, index) => `unicode/${'λ'.repeat(440)}-${index}`)].sort();
  const client = new AgentClient({ config, runtime: randomUUID(), summary: () => ({ localId: 'catalog', cwd: '/work', state: 'idle', pending: false, models: models.slice(0, 80) }), models: async () => { await new Promise(resolve => setTimeout(resolve, 50)); return { models, omitted: 0 }; }, execute: () => 'invoked', status: () => {} });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1);
    const id = h.app.inventory().sessions[0].id; const path = `/api/models?session=${encodeURIComponent(id)}`;
    assert.equal((await h.request(path)).status, 401);
    await h.login();
    let result: { models: string[]; complete: boolean; available: boolean } | undefined;
    await until(async () => { const response = await h.request(path); result = await response.json(); await new Promise(resolve => setTimeout(resolve, 50)); return !!result?.complete; }, 8000);
    assert.equal(result!.available, true); assert.deepEqual(result!.models, models);
    const inventory = h.app.inventory(); assert.equal(inventory.sessions[0].summary.models, undefined); assert.deepEqual(inventory.modelLists[`${config.machine}/pi`], models.slice(0, 80));
    assert.ok(Buffer.byteLength(JSON.stringify(inventory.sessions[0].summary)) < MAX_FRAME);
  } finally { client.stop(); await h.close(); }
});
