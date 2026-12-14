import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_COMPACTION_SETTINGS, shouldCompact } from '@earendil-works/pi-coding-agent';
import { PiBudgets } from '../packages/pi-extension/src/context-budget.ts';
import { Ledger } from '../packages/pi-extension/src/ledger.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';

const model = 'openai-codex/gpt-6.2-sol';
const base = Object.freeze({ provider: 'openai-codex', id: 'gpt-6.2-sol', api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api', contextWindow: 500000 });

test('Pi changes the active compaction window, preserves thinking and isolates saved choices by model and session', async t => {
  const dir = temp(); const ledger = new Ledger(dir);
  t.after(() => { ledger.close(); rmSync(dir, {recursive:true,force:true}); });
  let active: any = base, thinking = 'high', session = 'one', idle = true;
  const ctx: any = { get model() { return active; }, modelRegistry: { find: () => base }, sessionManager: { getSessionId: () => session }, isIdle: () => idle, hasPendingMessages: () => false };
  const pi: any = { setModel: async (m: any) => { active = m; thinking = 'low'; return true; }, getThinkingLevel: () => thinking, setThinkingLevel: (v:string) => { thinking = v; } };
  const budgets = new PiBudgets(pi, ledger.db, session, dir);
  await budgets.selected(ctx); assert.equal(budgets.settings(ctx), undefined);
  writeFileSync(join(dir,'models_cache.json'), JSON.stringify({ models:[{ slug:base.id, context_window:500000, max_context_window:872000 }] }));
  await budgets.selected(ctx); assert.equal(budgets.settings(ctx)?.maximum,872000);
  assert.equal(await budgets.change(ctx,model,1234567),'rejected_scope');
  idle = false; assert.equal(await budgets.change(ctx,model,872000),'rejected_busy'); idle = true;
  assert.equal(await budgets.change(ctx,model,872000),'invoked');
  assert.equal(base.contextWindow,500000); assert.equal(active.contextWindow,872000); assert.equal(thinking,'high');
  assert.equal(shouldCompact(600000,base.contextWindow,DEFAULT_COMPACTION_SETTINGS),true);
  assert.equal(shouldCompact(600000,active.contextWindow,DEFAULT_COMPACTION_SETTINGS),false);
  assert.equal(shouldCompact(872001-DEFAULT_COMPACTION_SETTINGS.reserveTokens,active.contextWindow,DEFAULT_COMPACTION_SETTINGS),true);
  active = { ...base, id:'other' }; await budgets.selected(ctx); assert.equal(budgets.settings(ctx),undefined);
  assert.equal(await budgets.change(ctx,model,872000),'rejected_scope');
  active = base; session = 'two'; const other = new PiBudgets(pi,ledger.db,session,dir); await other.selected(ctx);
  assert.equal(active.contextWindow,500000); assert.equal(other.settings(ctx)?.requested,null);
  session = 'one'; const resumed = new PiBudgets(pi,ledger.db,session,dir); await resumed.selected(ctx);
  assert.equal(active.contextWindow,872000); assert.equal(await resumed.change(ctx,model,null),'invoked');
  assert.equal(active.contextWindow,500000); assert.equal(resumed.settings(ctx)?.requested,null);
  assert.equal(ledger.db.prepare('SELECT * FROM pi_context').get(),undefined);
});

test('only the current Pi model and its advertised budgets reach the agent', async () => {
  const h = await harness(); const host = await h.enroll(); const calls: unknown[] = [];
  const client = new AgentClient({ config:host, runtime:randomUUID(), advancedControls:true,
    summary: () => ({localId:'pi-budget',cwd:'/work',state:'idle',pending:false,model,contextSettings:{kind:'pi',standard:500000,maximum:872000,requested:null,choices:[]}}),
    execute(frame) { calls.push(frame.control); return 'invoked'; }, status() {} });
  client.start();
  try {
    await h.login(); await until(() => h.app.inventory().sessions.some(s => s.summary.contextSettings?.kind === 'pi'));
    const session = h.app.inventory().sessions[0].id;
    const send = (tokens:number|null, name = model) => h.request('/api/control', { id:randomUUID(), requestedAt:Date.now(), session, control:{kind:'context_budget',model:name,tokens} });
    assert.notEqual((await send(999999)).status,202);
    assert.notEqual((await send(872000,'openai-codex/other')).status,202);
    assert.equal((await send(872000)).status,202);
    await until(() => calls.length > 0);
    assert.deepEqual(calls,[{kind:'context_budget',model,tokens:872000}]);
  } finally { client.stop(); await h.close(); }
});
