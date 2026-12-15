import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRepoProfiles } from '../packages/pi-extension/src/repo-profiles.ts';
import { FakeAgent, harness, until } from '../packages/test-fixtures/fakes.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { compileProfile, defaults, effectiveProfile, profileLibrary, repoProfilesFile } from '../packages/protocol/src/agent-profiles.ts';
import { starchoirUsage } from '../packages/pi-extension/src/starchoir-usage.ts';
import { peerOperation } from '../packages/protocol/src/peers.ts';

const lead = 'openai-codex/gpt-6.3-astra', small = 'openai-codex/gpt-6.1-terra';
test('Pi computes the actual prompt at turn start, including local model changes, without lead guidance on Terra', () => {
  const context = compileProfile(defaults, 'Tech Lead');
  let before: any;
  starchoirUsage({ on: (_name: string, handler: any) => { before = handler; } } as any, () => true, model => effectiveProfile(context, model));
  const sections: Record<string, string> = {};
  for (const model of [lead, small, lead]) {
    before({ systemPromptOptions: { sections } }, { mode: 'tui', model: { provider: 'openai-codex', id: model.split('/')[1] } });
    const prompt = sections.starchoir_usage;
    if (model === small) { assert.match(prompt, /Developer/); assert.doesNotMatch(prompt, /Tech Lead|thread_create|parallel|architecture|dependencies/); }
    else assert.match(prompt, /Up to 4 in parallel/);
  }
  const review = effectiveProfile(compileProfile(defaults, 'Tech Lead', 'review'), lead)!;
  assert.equal(review.solo, true); assert.match(review.text, /Review independently/); assert.doesNotMatch(review.text, /architecture/);
  const invalid = structuredClone(defaults); invalid.routes.research.profile = 'Tech Lead';
  assert.equal(profileLibrary.safeParse(invalid).success, false);
});

test('repository profiles require unique keys and a one-line description', () => {
  const profile = { key: 'web', label: 'Web', description: 'Use for interface changes.', instructions: 'Check the design system.' };
  assert.equal(repoProfilesFile.safeParse({ profiles: [profile] }).success, true);
  assert.equal(repoProfilesFile.safeParse({ profiles: [profile, profile] }).success, false);
  assert.equal(repoProfilesFile.safeParse({ profiles: [{ ...profile, description: 'two\nlines' }] }).success, false);
  assert.equal(repoProfilesFile.safeParse({ profiles: [{ ...profile, key: 'not valid' }] }).success, false);
  assert.equal(peerOperation.safeParse({ method: 'thread_create', id: randomUUID(), mode: 'brief', profile: 'web', brief: 'Fix UI' }).success, true);
});

test('Pi reads absent, invalid and valid repository files', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'profiles-'));
  try {
    assert.equal(readRepoProfiles(cwd).status, 'missing');
    mkdirSync(join(cwd, '.starchoir'));
    writeFileSync(join(cwd, '.starchoir', 'profiles.json'), '{');
    assert.equal(readRepoProfiles(cwd).status, 'invalid');
    writeFileSync(join(cwd, '.starchoir', 'profiles.json'), JSON.stringify({ profiles: [{ key: 'web', label: 'Web', description: 'Use for UI.' }] }));
    assert.equal(readRepoProfiles(cwd).status, 'ok');
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('admin profiles route a brief, enforce capacity and solo workers, and survive reconnects', async () => {
  const h = await harness(4000, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll();
  const broker = new FakeAgent(host, randomUUID(), { launchSessions: true, advancedControls: true, namedLaunchSessions: true });
  const parent = new AgentClient({ config: host, runtime: randomUUID(), peers: true,
    summary: () => ({ localId: 'parent', cwd: '/work', model: lead, state: 'idle', pending: false }), execute: () => 'invoked', status() {} });
  const id = randomUUID(); const received: string[] = [];
  const child = new AgentClient({ config: host, runtime: randomUUID(), peers: true, messageChannels: true,
    summary: () => ({ localId: 'child', launchId: id, cwd: '/work', model: small, state: 'idle', pending: false }),
    execute(frame) { received.push(frame.control.kind); return 'invoked'; }, status() {} });
  parent.start();
  try {
    await until(() => parent.isConnected && broker.registered);
    const session = h.app.store.db.prepare("SELECT id FROM sessions WHERE localId='parent'").get()!.id;
    const library = structuredClone(defaults); library.profiles[0].parallel = 1;
    const update = { session, scope: 'session', selected: 'Tech Lead', library, revision: 0 };
    const url = '/api/agent-profiles';
    assert.notEqual((await h.request(url, update)).status, 200);
    await h.login(); await h.request('/api/peer-machines', { machine: host.machine, enabled: true });
    assert.equal((await h.request(url, update)).status, 200);
    assert.equal((await h.request(url, update)).status, 409);
    const result = await h.request(`${url}?session=${encodeURIComponent(String(session))}`);
    assert.equal(result.status, 200);
    const settings = await result.json();
    assert.equal(settings.selected, 'Tech Lead');
    assert.equal(settings.connected, true);
    assert.equal(settings.model, lead);
    await until(() => !!parent.agentProfile());
    assert.equal(parent.agentProfile()?.solo, false);
    const work = { method: 'thread_create', id, mode: 'brief', role: 'implementation', brief: 'Change the label' } as const;
    assert.equal((await parent.peer(work)).kind, 'thread');
    await until(() => broker.commands.length === 1);
    assert.equal(h.app.store.db.prepare('SELECT model FROM thread_launches WHERE id=?').get(id)?.model, small);
    assert.equal((await parent.peer(work)).kind, 'thread');
    assert.equal((await parent.peer({ ...work, id: randomUUID() }) as any).error, 'limited');
    broker.result(broker.commands[0]); child.start();
    await until(() => !!child.agentProfile());
    assert.match(child.agentProfile()?.text ?? '', /thread_report/);
    assert.equal((await child.peer({ ...work, id: randomUUID() }) as any).error, 'denied');
    await until(() => received.includes('follow_up'), 8000);
    assert.equal((await parent.peer({ ...work, id: randomUUID() }) as any).error, 'limited');
    assert.equal((await h.request(url, { ...update, selected: null, revision: 1 })).status, 200);
    await until(() => !parent.agentProfile()); assert.equal(child.agentProfile()?.solo, true);
  } finally { child.stop(); parent.stop(); broker.close(); await h.close(); }
});

test('repository workers retain their launch snapshot and settings validate session assignments', async () => {
  const h = await harness(4000, { launchSessions: true, localLaunchSessions: false });
  const host = await h.enroll();
  const broker = new FakeAgent(host, randomUUID(), { launchSessions: true, advancedControls: true, namedLaunchSessions: true });
  const repo = { key: 'web', label: 'Web specialist', description: 'Use for UI changes.', model: small, instructions: 'Original instructions.' };
  const parent = new AgentClient({ config: host, runtime: randomUUID(), peers: true, repoProfiles: () => ({ status: 'ok', profiles: [repo] }),
    summary: () => ({ localId: 'repo-parent', cwd: '/work', model: lead, state: 'idle', pending: false }), execute: () => 'invoked', status() {} });
  const id = randomUUID(); const received: string[] = [];
  const child = new AgentClient({ config: host, runtime: randomUUID(), peers: true, messageChannels: true,
    summary: () => ({ localId: 'repo-child', launchId: id, cwd: '/work', model: small, state: 'idle', pending: false }), execute: frame => { received.push(frame.control.kind); return 'invoked'; }, status() {} });
  parent.start();
  try {
    await until(() => parent.isConnected && broker.registered);
    await h.login(); await h.request('/api/peer-machines', { machine: host.machine, enabled: true });
    const session = String(h.app.store.db.prepare("SELECT id FROM sessions WHERE localId='repo-parent'").get()!.id);
    const url = '/api/agent-profiles';
    await until(async () => (await (await h.request(`${url}?session=${encodeURIComponent(session)}`)).json()).repoProfiles?.status === 'ok');
    const base = { session, scope: 'session', selected: 'Tech Lead', library: defaults, revision: 0 };
    assert.equal((await h.request(url, base)).status, 200);
    await until(() => !!parent.agentProfile()?.text.includes('web: Use for UI changes.'));
    const unknown = await parent.peer({ method: 'thread_create', id: randomUUID(), mode: 'brief', profile: 'missing', brief: 'Fix UI' });
    assert.deepEqual(unknown.kind === 'error' && unknown.profiles, ['web']);
    assert.equal((await parent.peer({ method: 'thread_create', id, mode: 'brief', profile: 'web', brief: 'Fix UI' })).kind, 'thread');
    await until(() => broker.commands.length === 1);
    assert.equal(h.app.store.db.prepare('SELECT model FROM thread_launches WHERE id=?').get(id)?.model, small);
    repo.instructions = 'Changed instructions.';
    broker.result(broker.commands[0]); child.start();
    await until(() => !!child.agentProfile());
    assert.match(child.agentProfile()!.text, /Original instructions/);
    assert.doesNotMatch(child.agentProfile()!.text, /Changed instructions/);
    const stored = h.app.store.db.prepare("SELECT repoProfile FROM threads WHERE localId='repo-child'").get()!.repoProfile;
    assert.equal(JSON.parse(String(stored)).instructions, 'Original instructions.');
    assert.equal((await h.request(url, { ...base, revision: 1, selected: 'repository:web', scope: 'workspace' })).status, 409);
    assert.equal((await h.request(url, { ...base, revision: 1, selected: 'repository:web' })).status, 200);
    await until(() => !!parent.agentProfile()?.text.includes('Original instructions.'));
    assert.equal((await h.request(url, { ...base, revision: 2, selected: 'repository:missing' })).status, 409);
    await until(() => received.includes('follow_up'), 8000);
  } finally { child.stop(); parent.stop(); broker.close(); await h.close(); }
});
