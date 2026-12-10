import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MailClient } from '../packages/openclaw-extension/src/mail.ts';
import { MAIL_RESPONSE, mailPacket } from '../packages/protocol/src/mail-rpc.ts';
import { scopedPeerId } from '../packages/protocol/src/local.ts';
import { until } from '../packages/test-fixtures/fakes.ts';
function fixture() { const dir = mkdtempSync(join(tmpdir(), 'pi-mail-client-')); const target = { machine: randomUUID(), localId: randomUUID() }; const runtime = randomUUID(); const entry = { ...target, runtime, session: 'fixture' }; const file = join(dir, 'mail.json'); writeFileSync(file, JSON.stringify(target), { mode: 0o600 }); const source = { machine: randomUUID(), localId: 'caller' }; return { dir, file, target, runtime, entry, source, client: (invoke: ConstructorParameters<typeof MailClient>[1]) => new MailClient(file, invoke, source) }; }

test('mail replies bind the exact request, authenticated broker identity and runtime without dispatching malformed broker data', async () => {
  const f = fixture(); let sent: any; const client = f.client(async operation => operation.method === 'sessions' ? { kind: 'sessions', entries: [f.entry] } as any : (sent = operation, { kind: 'message', id: 'id' in operation ? operation.id : undefined, status: 'accepted' } as any));
  try {
    let settled = false; const response = client.request({ action: 'accounts' }).then(value => { settled = true; return value; }); await until(() => !!sent);
    const frame = (sender: object, replyTo = scopedPeerId(`peer/${f.source.machine}/${f.source.localId}`, sent.id), text = mailPacket(MAIL_RESPONSE, { id: sent.id, status: 'ok', data: '{}', contentTrust: 'untrusted_email' })) => ({ control: { kind: 'follow_up', text }, peer: { replyTo, sender } }) as any;
    const sender = { ...f.target, runtime: f.runtime }; assert.equal(client.receive(frame({ ...sender, machine: randomUUID() })), false); assert.equal(client.receive(frame({ ...sender, runtime: randomUUID() })), true); assert.equal(client.receive(frame(sender, randomUUID())), true); assert.equal(client.receive(frame(sender, sent.id, MAIL_RESPONSE + '{')), true); await new Promise(resolve => setImmediate(resolve)); assert.equal(settled, false);
    assert.equal(client.receive(frame(sender)), true); assert.equal((await response).status, 'ok'); assert.equal((await client.request({ action: 'send' })).status, 'invalid');
  } finally { client.stop(); rmSync(f.dir, { recursive: true, force: true }); }
});

test('mail request bounds include discovery and disposed clients never start delayed writes', async () => {
  const f = fixture(); const releases: Array<(value: any) => void> = []; let sends = 0; const client = f.client(operation => operation.method === 'sessions' ? new Promise(resolve => releases.push(resolve)) : (sends++, Promise.resolve({ kind: 'error', error: 'unavailable' })));
  try {
    const pending = Array.from({ length: 4 }, () => client.request({ action: 'draft_create', account: 'fixture', message: 'draft' })); await until(() => releases.length === 4); assert.equal((await client.request({ action: 'accounts' })).status, 'busy'); client.stop(); for (const release of releases) release({ kind: 'sessions', entries: [f.entry] }); assert.deepEqual((await Promise.all(pending)).map(r => r.status), ['unavailable', 'unavailable', 'unavailable', 'unavailable']); assert.equal(sends, 0);
  } finally { client.stop(); rmSync(f.dir, { recursive: true, force: true }); }
});

test('cancelling discovery never delivers a draft request', async () => {
  const f = fixture(); let release!: (value: any) => void; let sends = 0; const controller = new AbortController(); const client = f.client(operation => operation.method === 'sessions' ? new Promise(resolve => { release = resolve; }) : (sends++, Promise.resolve({ kind: 'error', error: 'unavailable' })));
  try { const pending = client.request({ action: 'draft_create', account: 'fixture', message: 'draft' }, controller.signal); await until(() => !!release); controller.abort(); release({ kind: 'sessions', entries: [f.entry] }); assert.equal((await pending).status, 'cancelled'); assert.equal(sends, 0); }
  finally { client.stop(); rmSync(f.dir, { recursive: true, force: true }); }
});
