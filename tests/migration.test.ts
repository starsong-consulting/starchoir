import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SessionManager, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { SessionMigration } from '../packages/pi-extension/src/migration.ts';
import { migrationSelection, migrationPlanTool } from '../packages/pi-extension/src/migration-plan.ts';
import { migrationOperation, migrationPath, MIGRATION_CHUNK } from '../packages/protocol/src/migration.ts';

function context(cwd: string, id = randomUUID()) {
  const entries = [
    { type: 'model_change', id: 'model', parentId: null, timestamp: new Date().toISOString(), provider: 'test', modelId: 'test-model' },
    { type: 'thinking_level_change', id: 'thinking', parentId: 'model', timestamp: new Date().toISOString(), thinkingLevel: 'high' },
    { type: 'message', id: 'first', parentId: 'thinking', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Continue this work', timestamp: Date.now() } },
    { type: 'custom', id: 'alternate', parentId: 'first', timestamp: new Date().toISOString(), customType: 'task-state', data: { branch: 'alternate' } },
    { type: 'custom', id: 'selected', parentId: 'first', timestamp: new Date().toISOString(), customType: 'task-state', data: { branch: 'selected' } },
  ];
  let busy = false;
  const ctx = { cwd, isIdle: () => !busy, hasPendingMessages: () => false, sessionManager: {
    getSessionFile: () => join(cwd, 'source.jsonl'), getSessionId: () => id, getHeader: () => ({ type: 'session', version: 3, id, cwd, timestamp: '2026-01-01T00:00:00.000Z' }), getEntries: () => entries, getLeafId: () => 'selected',
  } } as unknown as ExtensionContext;
  return { ctx, entries, setBusy(value: boolean) { busy = value; } };
}
async function fixture() {
  const dir = temp(); const workspace = join(dir, 'workspace'); await mkdir(workspace);
  const source = context(workspace); const target = context(join(dir, 'broker'));
  const output = join(dir, 'tmux-args'); const tmux = join(dir, 'tmux');
  await writeFile(tmux, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(output)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`, { mode: 0o700 });
  const sourceWorker = new SessionMigration(join(dir, 'source-state'), () => source.ctx);
  const targetWorker = new SessionMigration(join(dir, 'target-state'), () => target.ctx, { tmuxExecutable: tmux, sessionDir: join(dir, 'sessions') });
  return { dir, workspace, source, target, output, sourceWorker, targetWorker, async close() { await sourceWorker.dispose(); await targetWorker.dispose(); await rm(dir, { recursive: true, force: true }); } };
}

test('agents can plan selected workspace paths or history-only migration without transferring anything', async () => {
  let tool: any; let refresh = 0; let saved: unknown;
  const pi = { registerTool(value: unknown) { tool = value; }, appendEntry(type: string, data: unknown) { assert.equal(type, 'starchoir-migration-plan'); saved = data; } };
  migrationPlanTool(pi as any, () => refresh++);
  assert.equal(tool.name, 'migration_plan');
  await tool.execute('tool', { paths: ['src', 'README.md'] });
  assert.deepEqual(saved, ['src', 'README.md']); assert.equal(refresh, 1);
  const ctx = { sessionManager: { getBranch: () => [{ type: 'custom', customType: 'starchoir-migration-plan', data: saved }] } } as unknown as ExtensionContext;
  assert.deepEqual(migrationSelection(ctx), ['src', 'README.md']);
  await tool.execute('tool', { paths: [] }); assert.deepEqual(migrationSelection(ctx), []);
  await assert.rejects(tool.execute('tool', { paths: ['../outside'] })); assert.equal(refresh, 2);
});
test('migration selection is confined to the workspace and protocol chunks are bounded', async () => {
  for (const path of ['../private', '/tmp', 'a/../../b', 'a\\b', 'a\nb', 'a//b']) assert.equal(migrationPath.safeParse(path).success, false);
  assert.equal(migrationPath.safeParse('.').success, true);
  assert.equal(migrationOperation.safeParse({ kind: 'write', transfer: randomUUID(), offset: 0, data: Buffer.alloc(MIGRATION_CHUNK + 10).toString('base64') }).success, false);
  const f = await fixture();
  try {
    await symlink(f.dir, join(f.workspace, 'outside'));
    assert.equal((await f.sourceWorker.execute({ kind: 'prepare', transfer: randomUUID(), paths: ['outside/tmux'] })).error, 'denied');
    f.source.setBusy(true);
    assert.equal((await f.sourceWorker.execute({ kind: 'prepare', transfer: randomUUID(), paths: [] })).error, 'busy');
    f.source.setBusy(false);
    assert.equal((await f.targetWorker.execute({ kind: 'begin', transfer: randomUUID(), cwd: f.workspace, size: 5 })).error, 'exists');
    const stateDir = join(f.workspace, '.host-state'); await mkdir(stateDir); await writeFile(join(stateDir, 'machine.json'), 'credential fixture');
    const isolated = new SessionMigration(join(stateDir, 'migrations'), () => f.source.ctx, { stateDir });
    try {
      const preview = await isolated.execute({ kind: 'prepare', transfer: randomUUID(), paths: ['.'] });
      assert.equal(preview.count, 0); assert.ok(preview.skipped?.includes('.host-state'));
    } finally { await isolated.dispose(); }
  } finally { await f.close(); }
});

test('snapshot copies selected binary and hidden files, excludes links/dependencies, and detects changed source state', async () => {
  const f = await fixture(); const id = randomUUID();
  try {
    await writeFile(join(f.workspace, 'binary'), Buffer.from([0, 255, 3]));
    await writeFile(join(f.workspace, '.config'), 'private project data');
    await mkdir(join(f.workspace, 'node_modules')); await writeFile(join(f.workspace, 'node_modules', 'dependency'), 'skip');
    await symlink('/tmp', join(f.workspace, 'link'));
    const preview = await f.sourceWorker.execute({ kind: 'prepare', transfer: id, paths: ['.'] });
    assert.equal(preview.count, 2); assert.deepEqual(preview.files!.map(file => file.path), ['.config', 'binary']);
    assert.deepEqual(preview.skipped, ['link', 'node_modules']);
    assert.deepEqual(await f.sourceWorker.execute({ kind: 'check', transfer: id }), {});
    assert.equal((await f.sourceWorker.execute({ kind: 'prepare', transfer: id, paths: ['binary'] })).error, 'denied');
    await writeFile(join(f.workspace, 'binary'), 'modified');
    assert.equal((await f.sourceWorker.execute({ kind: 'check', transfer: id })).error, 'changed');
    await f.sourceWorker.execute({ kind: 'release', transfer: id });
    assert.equal((await f.sourceWorker.execute({ kind: 'read', transfer: id, offset: 0 })).error, 'denied');
  } finally { await f.close(); }
});

test('complete session migration relays bounded chunks, preserves branch and state, launches once and leaves source intact', async () => {
  const f = await fixture(); const h = await harness(5000, { launchSessions: true, localLaunchSessions: false });
  const sourceConfig = await h.enroll('Source'); const targetConfig = await h.enroll('Destination');
  const sourceId = f.source.ctx.sessionManager.getSessionId(); const targetId = f.target.ctx.sessionManager.getSessionId();
  const client = (config: typeof sourceConfig, ctx: ExtensionContext, worker: SessionMigration) => new AgentClient({ config, runtime: randomUUID(), summary: () => ({ localId: ctx.sessionManager.getSessionId(), cwd: ctx.cwd, state: 'idle', pending: false }), migration: operation => worker.execute(operation), content: true, resumeSessions: true, execute: () => 'failed', status: () => {} });
  const source = client(sourceConfig, f.source.ctx, f.sourceWorker); const target = client(targetConfig, f.target.ctx, f.targetWorker);
  try {
    await writeFile(join(f.workspace, 'binary'), Buffer.alloc(MIGRATION_CHUNK * 2 + 23, 173));
    await writeFile(join(f.workspace, 'script'), '#!/bin/sh\necho hello\n', { mode: 0o700 });
    await writeFile(join(f.workspace, '.config'), 'hidden data');
    source.start(); target.start();
    await until(() => h.app.inventory().sessions.length === 2 && h.app.inventory().sessions.every(row => row.migration));
    const session = h.app.inventory().sessions.find(row => row.localId === sourceId)!;
    const request = { id: randomUUID(), session: session.id, machine: targetConfig.machine, cwd: join(f.dir, "destination ' ; $(false)"), paths: ['.'] };
    assert.equal((await h.request('/api/migration-preview', request)).status, 401);
    await h.login();
    assert.equal((await h.request('/api/migration-preview', request, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await h.request('/api/migration-preview', { ...request, paths: ['../outside'] })).status, 400);
    const preview = await (await h.request('/api/migration-preview', request)).json();
    assert.equal(preview.status, 'ready'); assert.equal(preview.preview.count, 3);
    assert.equal((await h.request('/api/migration-preview', { ...request, paths: [] })).status, 409);
    assert.equal((await h.request('/api/migration-start', { id: request.id, approved: false })).status, 400);
    assert.equal((await h.request('/api/migration-start', { id: request.id, approved: true })).status, 202);
    assert.equal((await h.request('/api/migration-start', { id: request.id, approved: true })).status, 202);
    await until(() => ['launched', 'uncertain'].includes(String(h.app.store.db.prepare('SELECT status FROM migrations WHERE id=?').get(request.id)?.status)), 30_000);
    const status = await (await h.request('/api/migration-status', { id: request.id })).json();
    assert.equal(status.status, 'launched', JSON.stringify(status));
    assert.equal(status.progress, preview.preview.size);
    assert.deepEqual(await readFile(join(request.cwd, 'binary')), await readFile(join(f.workspace, 'binary')));
    assert.equal((await readFile(join(request.cwd, '.config'), 'utf8')), 'hidden data');
    const argv = JSON.parse((await readFile(f.output, 'utf8')).trim());
    assert.equal(argv[5], request.cwd); assert.ok(argv.includes(`STARCHOIR_LAUNCH_ID=${request.id}`));
    const importedFile = argv[argv.indexOf('--session') + 1];
    const imported = SessionManager.open(importedFile);
    assert.equal(imported.getSessionId(), sourceId); assert.notEqual(sourceId, targetId);
    assert.equal(imported.getHeader()!.cwd, request.cwd);
    assert.ok(imported.getEntry('alternate')); assert.ok(imported.getEntry('selected'));
    const leaf = imported.getLeafEntry()!;
    assert.equal(leaf.parentId, 'selected'); assert.equal(leaf.type, 'custom');
    assert.equal(imported.getBranch().some(entry => entry.id === 'alternate'), false);
    assert.equal(imported.getBranch().some(entry => entry.type === 'thinking_level_change'), true);
    assert.equal(await f.targetWorker.execute({ kind: 'commit', transfer: request.id }).then(result => result.status), 'launched');
    assert.equal((await readFile(f.output, 'utf8')).trim().split('\n').length, 1);
    assert.equal(f.source.ctx.sessionManager.getLeafId(), 'selected'); assert.ok(existsSync(join(f.workspace, 'script')));
  } finally { source.stop(); target.stop(); await h.close(); await f.close(); }
});

test('import rejects corrupt archives and never overwrites destination files', async () => {
  const f = await fixture(); const id = randomUUID();
  try {
    const cwd = join(f.dir, 'new');
    assert.deepEqual(await f.targetWorker.execute({ kind: 'begin', transfer: id, cwd, size: 4 }), { offset: 0 });
    assert.equal((await f.targetWorker.execute({ kind: 'write', transfer: id, offset: 1, data: Buffer.alloc(4).toString('base64') })).error, 'invalid');
    assert.deepEqual(await f.targetWorker.execute({ kind: 'write', transfer: id, offset: 0, data: Buffer.alloc(4).toString('base64') }), { offset: 4 });
    assert.equal((await f.targetWorker.execute({ kind: 'commit', transfer: id })).error, 'uncertain');
    assert.equal((await f.targetWorker.execute({ kind: 'commit', transfer: id })).status, 'uncertain');
    assert.equal(existsSync(f.output), false);
  } finally { await f.close(); }
});
