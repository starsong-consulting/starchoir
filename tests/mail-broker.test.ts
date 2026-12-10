import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { MAIL_REQUEST, mailOperation, mailPacket } from '../packages/protocol/src/mail-rpc.ts';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { MailClient } from '../packages/openclaw-extension/src/mail.ts';
import { MailBroker } from '../packages/mail-broker/src/broker.ts';
import { cliArgs } from '../packages/mail-broker/src/daemon.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';

test('mail RPC exposes only bounded reads and unsent draft operations without command/file inputs', () => {
  for (const action of ['send', 'delete', 'exec', 'credential']) assert.equal(mailOperation.safeParse({ action, account: 'alex' }).success, false);
  for (const input of [{ action: 'read' }, { action: 'draft_edit', account: 'alex', messageId: 'one', message: 'body' }, { action: 'read', account: 'alex', messageId: 'one', file: '/etc/shadow' }, { action: 'read', account: 'alex', messageId: 'one', offset: 1 }]) assert.equal(mailOperation.safeParse(input).success, false);
  assert.throws(() => mailPacket(MAIL_REQUEST, { text: '😀'.repeat(3000) }));
  assert.deepEqual(cliArgs(mailOperation.parse({ action: 'search', account: 'alex', query: 'subject invoice' })), ['search', 'alex', '--folder', 'INBOX', '--limit', '10', '--page', '1', 'subject invoice']);
});

test('mail broker enforces grants, returns authenticated paged results and deduplicates draft writes across restart', async () => {
  const h = await harness(); const claw = await h.enroll('Claw'); const config = await h.enroll('Broker'); const other = await h.enroll('Other'); const dir = mkdtempSync(join(tmpdir(), 'pi-mail-broker-')); const targetFile = join(dir, 'mail.json'); let sourceConnected = false; let deniedConnected = false; let calls = 0;
  const grants = { [claw.machine]: { accounts: ['alex'], drafts: true } }; const accounts = { alex: { email: 'fixture@example.org', backend: 'jmap' }, private: { email: 'private@example.org', backend: 'imap' } };
  const execute = async (operation: any) => { calls++; return operation.action === 'draft_create' ? { data: { id: 'draft-fixture', status: 'draft_created' } } : { data: 'Long fixture response '.repeat(1000) }; };
  let broker = new MailBroker({ config, stateDir: join(dir, 'state'), grants, accounts, execute }); let mail!: MailClient; let denied!: MailClient;
  const source = new AgentClient({ config: claw, runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId: 'claw', cwd: '/fixture', state: 'idle', pending: false }), execute: command => mail.receive(command) ? 'invoked' : 'failed', status: value => { sourceConnected = value.startsWith('connected'); } });
  const stranger = new AgentClient({ config: other, runtime: randomUUID(), peers: true, messageChannels: true, summary: () => ({ localId: 'stranger', cwd: '/fixture', state: 'idle', pending: false }), execute: command => denied.receive(command) ? 'invoked' : 'failed', status: value => { deniedConnected = value.startsWith('connected'); } });
  mail = new MailClient(targetFile, (operation, signal) => source.peer(operation, signal), { machine: claw.machine, localId: 'claw' }); denied = new MailClient(targetFile, (operation, signal) => stranger.peer(operation, signal), { machine: other.machine, localId: 'stranger' });
  try {
    writeFileSync(targetFile, JSON.stringify({ machine: config.machine, localId: broker.localId }), { mode: 0o600 }); source.start(); stranger.start(); broker.start(); await until(() => sourceConnected && deniedConnected && h.app.inventory().sessions.length === 3); await h.login();
    for (const c of [claw, config, other]) assert.equal((await h.request('/api/peer-machines', { machine: c.machine, enabled: true })).status, 200);
    const listing = await mail.request({ action: 'accounts' }); assert.equal(listing.status, 'ok'); assert.deepEqual(JSON.parse(listing.data!).accounts.map((a: any) => a.alias), ['alex']); assert.equal((await denied.request({ action: 'check', account: 'alex' })).status, 'denied'); assert.equal((await mail.request({ action: 'check', account: 'private' })).status, 'denied'); assert.equal(calls, 0);
    const first = await mail.request({ action: 'read', account: 'alex', messageId: 'one' }); assert.equal(first.status, 'ok'); assert.ok(first.nextOffset); const next = await mail.request({ action: 'read', account: 'alex', messageId: 'one', offset: first.nextOffset, resultHash: first.hash }); assert.equal(next.offset, first.nextOffset); assert.equal(next.hash, first.hash);
    const draft = { action: 'draft_create', account: 'alex', message: 'From: fixture@example.org\r\nTo: target@example.org\r\n\r\nFixture draft.' }; const before = calls; const saved = await mail.request(draft); assert.equal(saved.status, 'ok'); const duplicate = await mail.request(draft); assert.equal(duplicate.status, 'ok'); assert.equal(calls, before + 1); assert.equal(duplicate.operationId, saved.operationId);
    const identity = broker.localId; broker.stop(); await until(() => h.app.inventory().sessions.filter(s => s.machine === config.machine).every(s => s.status === 'offline')); const interrupted = randomUUID(); const db = new DatabaseSync(join(dir, 'state', 'operations.sqlite')); db.prepare('INSERT INTO operations VALUES(?,?,?,?,?,NULL)').run(JSON.stringify([claw.machine, 'claw']), interrupted, 'ab'.repeat(32), Date.now(), 'running'); db.close(); broker = new MailBroker({ config, stateDir: join(dir, 'state'), grants, accounts, execute }); assert.equal(broker.localId, identity); broker.start(); await until(() => h.app.inventory().sessions.some(s => s.runtime === broker.runtime && s.status === 'online')); const status = await mail.request({ action: 'status', operationId: saved.operationId }); assert.equal(status.status, 'ok'); assert.equal((await mail.request({ action: 'status', operationId: interrupted })).status, 'uncertain'); assert.equal((await mail.request(draft)).operationId, saved.operationId); assert.equal(calls, before + 1);
    grants[claw.machine].drafts = false; assert.equal((await mail.request({ ...draft, message: draft.message + 'different' })).status, 'denied');
  } finally { mail.stop(); denied.stop(); source.stop(); stranger.stop(); broker.stop(); await h.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('service credential adapter never invokes the desktop vault and redacts passwords and refreshed access tokens', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-mail-adapter-')); const library = join(dir, 'library'); const credentials = join(dir, 'credentials'); mkdirSync(library, { mode: 0o700 }); mkdirSync(credentials, { mode: 0o700 });
  try {
    writeFileSync(join(credentials, 'mail-secrets'), JSON.stringify({ accounts: { fixture: { email: 'fixture@example.org', backend: 'imap' } }, secrets: { fixture: 'fixture-secret-password' } }), { mode: 0o600 });
    writeFileSync(join(library, 'keepass_bridge.py'), 'class SafeError(Exception): pass\nclass Vault:\n def __init__(self,*args,**kwargs): raise RuntimeError("Desktop vault must not run")\n');
    writeFileSync(join(library, 'google_oauth.py'), 'def access_token(secret): return "fixture-refreshed-access-token"\n');
    writeFileSync(join(library, 'agent_mail.py'), 'import json\nfrom keepass_bridge import Vault\nimport google_oauth\ndef emit(data): raise RuntimeError("Must replace emitter")\ndef entrypoint():\n a=json.loads(CONFIG.read_text())["fixture"]\n with Vault() as v:\n  v.connect()\n  p=v.get(a)["password"]\n  token=google_oauth.access_token(p)\n  emit({"password":p,"nested":[token],"ok":True})\n return 0\n');
    const output = execFileSync('/usr/bin/python3', ['packages/mail-broker/credential_adapter.py'], { cwd: process.cwd(), encoding: 'utf8', env: { PATH: '/usr/bin:/bin', AGENT_MAIL_LIBRARY: library, AGENT_MAIL_HIMALAYA: '/unused', CREDENTIALS_DIRECTORY: credentials, PYTHONDONTWRITEBYTECODE: '1' } }); assert.ok(!output.includes('fixture-secret-password')); assert.ok(!output.includes('fixture-refreshed-access-token')); assert.deepEqual(JSON.parse(output), { password: '[REDACTED]', nested: ['[REDACTED]'], ok: true });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
