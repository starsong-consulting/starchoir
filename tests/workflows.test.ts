import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { Store } from '../apps/coordinator/src/store.ts';
import { Workflows, type GlobalWorkflowRequest } from '../apps/coordinator/src/workflows.ts';
import { SessionLabels } from '../apps/coordinator/src/labels.ts';
import type { Workspaces } from '../apps/coordinator/src/workspaces.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';

test('agents save global workflows only through approval and update disabled workflows, which stay disabled', () => {
  const dir = temp(); const store = new Store(dir); new SessionLabels(store);
  try {
    store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run('m/r/l', 'm', 'r', 'l', JSON.stringify({ localId: 'l', cwd: '/w', state: 'idle', pending: false, name: 'Agent' }), 1, 'online');
    // A workspace with no access to any other workspace.
    const workspaces = { get: () => 'isolated', has: () => true, list: () => [{ id: 'isolated' }, { id: 'other' }], peerAccess: () => () => ({ message: false, history: false, files: false }) } as unknown as Workspaces;
    const requests: GlobalWorkflowRequest[] = [];
    const workflows = new Workflows(store, workspaces, request => { requests.push(request); return true; });
    const asked = workflows.apply('m/r/l', { action: 'save', name: 'deploy', description: 'Deploy it', body: 'Run the deploy.', scope: 'global' });
    assert.ok(asked.kind === 'error' && asked.error === 'approval_pending');
    assert.equal(workflows.list().length, 0);
    assert.deepEqual(requests.map(request => [request.session, request.existing]), [['m/r/l', false]]);
    const saved = requests[0].commit();
    assert.equal(saved.kind, 'saved'); if (saved.kind !== 'saved') return;
    assert.equal(saved.workflow.scope, 'global'); assert.equal(saved.workflow.enabled, true);
    // Moving a global workflow to a narrower scope also changes what every workspace sees.
    const moved = workflows.apply('m/r/l', { action: 'save', name: 'deploy', description: 'Deploy it', body: 'Run the deploy.', scope: 'workspace', id: saved.workflow.id, revision: saved.workflow.revision });
    assert.ok(moved.kind === 'error' && moved.error === 'approval_pending');
    assert.deepEqual(requests.map(request => request.existing), [false, true]);
    assert.equal(workflows.get(saved.workflow.id).scope, 'global');
    assert.ok(workflows.apply('m/r/l', { action: 'save', name: 'check', description: 'Check it', body: 'Run the checks.', scope: 'workspace' }).kind === 'saved');
    assert.equal(requests.length, 2);

    const disabled = workflows.mutate({ action: 'set_enabled', id: saved.workflow.id, revision: saved.workflow.revision, enabled: false })!;
    const listed = workflows.apply('m/r/l', { action: 'list' });
    assert.ok(listed.kind === 'workflows' && listed.workflows.some(item => item.id === saved.workflow.id && !item.enabled));
    const read = workflows.apply('m/r/l', { action: 'get', name: 'deploy' });
    assert.ok(read.kind === 'workflow' && !read.workflow.enabled && read.rendered === undefined && read.workflow.revision === disabled.revision);

    assert.ok(workflows.apply('m/r/l', { action: 'save', name: 'deploy', description: 'Deploy it', body: 'Run the deploy, then check it.', id: saved.workflow.id, revision: disabled.revision }).kind === 'error');
    const updated = requests[2].commit();
    assert.ok(updated.kind === 'saved' && updated.workflow.enabled === false);
    assert.equal(workflows.get(saved.workflow.id).body, 'Run the deploy, then check it.');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('an agent asks for a global workflow and the dashboard approval saves it', async () => {
  const h = await harness(1000); let client: AgentClient | undefined;
  try {
    const config = await h.enroll(); await h.login(); let connected = false;
    client = new AgentClient({ config, runtime: randomUUID(), summary: () => ({ localId: 'agent', cwd: '/example', name: 'Example agent', state: 'idle', pending: false }), execute: () => 'invoked', status: status => { connected = status.startsWith('connected'); } });
    client.start(); await until(() => connected);
    const save = { action: 'save', name: 'release', description: 'Release it', body: 'Tag and push.', scope: 'global' };
    await until(async () => (await client!.workflows({ action: 'list' })).kind === 'workflows');
    for (let i = 0; i < 2; i++) assert.equal((await client.workflows(save) as { error?: string }).error, 'approval_pending');
    assert.equal(h.app.inventory().workspaceApprovalCount, 2);
    const { approvals } = await (await h.request('/api/workspace-approvals')).json();
    assert.equal(approvals.length, 2); assert.equal(approvals[0].kind, 'workflow'); assert.match(approvals[0].text, /New global workflow release: Release it\n\nTag and push\./);
    assert.equal((await (await h.request('/api/workflows')).json()).workflows.length, 0);
    assert.equal((await (await h.request('/api/workspace-approvals', { id: approvals[1].id, approve: false })).json()).result, undefined);
    const approved = await (await h.request('/api/workspace-approvals', { id: approvals[0].id, approve: true })).json();
    assert.equal(approved.result.kind, 'saved'); assert.equal(approved.result.workflow.scope, 'global');
    assert.deepEqual((await (await h.request('/api/workflows')).json()).workflows.map((item: { name: string }) => item.name), ['release']);
    assert.equal(h.app.inventory().workspaceApprovalCount, 0);
  } finally { client?.stop(); await h.close(); }
});
