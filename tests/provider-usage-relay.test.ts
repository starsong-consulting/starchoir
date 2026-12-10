import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import { UsageRelay } from '../apps/coordinator/src/usage.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { USAGE_PROVENANCE_HEADER, type ProviderUsage } from '../packages/protocol/src/usage.ts';
const snapshot: ProviderUsage = { provider: 'openai-codex', model: 'test', mode: 'subscription', status: 'available', checkedAt: 1000, plan: 'pro', windows: [], money: [] };

test('usage relay coalesces reads, caches results and binds responses to exact session, socket and model', async () => {
  const relay = new UsageRelay(); const frames: any[] = []; const ws = { bufferedAmount: 0, send: (value: string) => frames.push(JSON.parse(value)) } as unknown as WebSocket;
  const target = { session: 'host/runtime/session', runtime: randomUUID(), localId: 'session', provider: snapshot.provider, model: snapshot.model, ws };
  try {
    const first = relay.request(target); const second = relay.request(target); assert.equal(first, second); assert.equal(frames.length, 1);
    assert.throws(() => relay.response('other', ws, frames[0].id, snapshot), /scope/); assert.throws(() => relay.response(target.session, {} as WebSocket, frames[0].id, snapshot), /scope/); assert.throws(() => relay.response(target.session, ws, frames[0].id, { ...snapshot, model: 'other' }), /scope/);
    relay.response(target.session, ws, frames[0].id, snapshot); assert.deepEqual(await first, snapshot); assert.deepEqual(await relay.request(target, true), snapshot); assert.equal(frames.length, 1);
    assert.equal(frames[0].provenance, undefined);
    relay.disconnect(target.session); const pending = relay.request({ ...target, provenance: true }); assert.equal(frames.length, 2); assert.equal(frames[1].provenance, true); relay.disconnect(target.session); assert.equal(await pending, null);
  } finally { relay.disconnect(target.session); }
});

test('provider usage endpoint authenticates, respects capability and does not permit arbitrary endpoints', async () => {
  const h = await harness(); let agent: FakeAgent | undefined; let legacy: FakeAgent | undefined;
  try {
    assert.equal((await h.request('/api/provider-usage', { session: 'unknown' })).status, 401); await h.login();
    assert.equal((await h.request('/api/provider-usage', { session: 'unknown' })).status, 404);
    assert.equal((await h.request('/api/provider-usage', { session: 'unknown', url: 'https://attacker.example' })).status, 400);
    const config = await h.enroll(); agent = new FakeAgent(config, randomUUID(), { providerUsage: true }); agent.summary = { ...agent.summary, model: 'openai-codex/test' }; await until(() => agent!.registered);
    let requests = 0; agent.ws.on('message', data => { const frame = JSON.parse(data.toString()); if (frame.type === 'usage_request') { requests++; assert.equal(frame.runtime, agent!.runtime); assert.equal(frame.localId, agent!.summary.localId); agent!.send({ v: 1, type: 'usage_response', id: frame.id, result: snapshot }); } });
    const row = h.app.inventory().sessions.find(row => row.runtime === agent!.runtime)!; assert.equal(row.providerUsage, true);
    assert.equal((await h.request('/api/provider-usage', { session: row.id }, { Origin: 'https://attacker.example' })).status, 403);
    const replies = await Promise.all([h.request('/api/provider-usage', { session: row.id }), h.request('/api/provider-usage', { session: row.id })]); for (const reply of replies) { assert.equal(reply.status, 200); assert.deepEqual((await reply.json() as any).usage, snapshot); } assert.equal(requests, 1);
    await h.request('/api/provider-usage', { session: row.id, refresh: true }); assert.equal(requests, 1); assert.equal(agent.commands.length, 0);
    legacy = new FakeAgent(config); await until(() => legacy!.registered); const old = h.app.inventory().sessions.find(row => row.runtime === legacy!.runtime)!; assert.equal((await (await h.request('/api/provider-usage', { session: old.id })).json() as any).usage, null);
  } finally { agent?.close(); legacy?.close(); await h.close(); }
});

test('Claude usage relays measured history while an older bridge can only report an estimate', async () => {
  const h = await harness(); const agents: FakeAgent[] = [];
  try {
    await h.login(); const config = await h.enroll(); const now = Date.now(), observedAt = now - 60_000;
    for (const measured of [true, false]) {
      const agent = new FakeAgent(config, randomUUID(), { providerUsage: true, ...(measured ? { headers: { [USAGE_PROVENANCE_HEADER]: '1' } } : {}) });
      agents.push(agent); agent.summary = { ...agent.summary, localId: measured ? 'measured-session' : 'legacy-session', model: 'claude/test' }; await until(() => agent.registered);
      agent.ws.on('message', data => {
        const frame = JSON.parse(data.toString()); if (frame.type !== 'usage_request') return;
        assert.equal(frame.provenance, measured ? true : undefined);
        agent.send({ v: 1, type: 'usage_response', id: frame.id, result: {
          ...snapshot, provider: 'claude', source: 'account', checkedAt: now, ...(measured ? { observedAt } : {}),
          windows: [{ kind: 'secondary', seconds: 604800, usedPercent: measured ? 8.8 : 6, resetsAt: now + 86_400_000 }],
        } });
      });
      const row = h.app.inventory().sessions.find(row => row.runtime === agent.runtime)!;
      const reply = await h.request('/api/provider-usage', { session: row.id });
      assert.equal(reply.status, 200);
      const result = await reply.json() as { usage: ProviderUsage; history: { points: unknown[] } };
      assert.equal(result.usage.source, measured ? 'account' : 'session_estimate');
      assert.deepEqual(result.history.points, [{ at: observedAt, percent: 8.8 }]);
    }
  } finally { agents.forEach(agent => agent.close()); await h.close(); }
});

test('a model change during a provider usage read cannot publish the previous model snapshot', async () => {
  const h = await harness(); let agent: FakeAgent | undefined;
  try {
    await h.login(); agent = new FakeAgent(await h.enroll(), randomUUID(), { providerUsage: true }); agent.summary = { ...agent.summary, model: 'openai-codex/test' }; await until(() => agent!.registered);
    let request: any; agent.ws.on('message', data => { const frame = JSON.parse(data.toString()); if (frame.type === 'usage_request') request = frame; });
    const row = h.app.inventory().sessions.find(row => row.runtime === agent!.runtime)!; const loading = h.request('/api/provider-usage', { session: row.id }); await until(() => !!request);
    agent.summary = { ...agent.summary, model: 'openrouter/other' }; agent.beat(); await until(() => h.app.inventory().sessions.find(item => item.id === row.id)?.summary.model === 'openrouter/other'); agent.send({ v: 1, type: 'usage_response', id: request.id, result: snapshot }); assert.equal((await loading).status, 409);
  } finally { agent?.close(); await h.close(); }
});
