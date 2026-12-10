import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { harness, temp, until } from '../packages/test-fixtures/fakes.ts';

test('same-host interactive HTML reads the validated file without relaying chunks', async () => {
  const dir = temp(); const cwd = join(dir, 'work'); const state = join(dir, 'state'); mkdirSync(cwd); const files = new SessionFiles(state, cwd, 's'); const source = '<h1>Local</h1>' + 'x'.repeat(2 * 1024 * 1024); writeFileSync(join(cwd, 'report.html'), source);
  const h = await harness(500, { localAgentLoopback: true, localAgentDir: state }); const config = await h.enroll(); writeFileSync(join(state, 'machine.json'), JSON.stringify({ url: config.url, machine: config.machine, privateKey: config.privateKey }), { mode: 0o600 });
  const sha = (value: string) => createHash('sha256').update(value).digest('hex'); let reads = 0;
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, localFileImport: true, localFileState: sha(`${resolve(state)}\0${realpathSync(state)}`), localFileProof: id => sha(readFileSync(join(state, 'incoming', `probe-${id}`), 'utf8')), summary: () => ({ localId: 's', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, files: operation => { reads++; return files.execute(operation); } });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.files)); await until(() => { try { return readdirSync(join(state, 'incoming')).length === 0; } catch { return false; } }); await new Promise(resolve => setTimeout(resolve, 50)); await h.login();
    const session = h.app.inventory().sessions[0].id; const info = files.execute({ kind: 'read', path: 'report.html', offset: 0 });
    const response = await h.request(`/api/html-file?${new URLSearchParams({ session, path: 'report.html', version: info.version! })}`, undefined, { 'Sec-Fetch-Dest': 'document' }); assert.equal(response.status, 200); assert.equal(await response.text(), source); assert.equal(reads, 0);
    const immediate = await h.request(`/api/html-file?${new URLSearchParams({ session, path: 'report.html' })}`, undefined, { 'Sec-Fetch-Dest': 'document' }); assert.equal(immediate.status, 200); assert.equal(await immediate.text(), source); assert.equal(reads, 0);
  } finally { client.stop(); await h.close(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('large interactive HTML streams complete version-bound bytes with an opaque sandbox', async () => {
  const dir = temp(); const cwd = join(dir, 'work'); mkdirSync(cwd); const source = '<h1>Start</h1>' + 'x'.repeat(1024 * 1024 + 10000) + '<script>document.title="done"</script>';
  writeFileSync(join(cwd, 'report.html'), source); writeFileSync(join(cwd, 'other.txt'), source); const files = new SessionFiles(join(dir, 'state'), cwd, 's'); const h = await harness();
  const client = new AgentClient({ config: await h.enroll(), runtime: randomUUID(), content: true, summary: () => ({ localId: 's', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, largeFileReads: true, files: operation => files.execute(operation) });
  try {
    client.start(); await until(() => h.app.inventory().sessions.some(row => row.files)); const session = h.app.inventory().sessions[0].id; const info = files.execute({ kind: 'read', path: 'report.html', offset: 0 });
    const url = `/api/html-file?${new URLSearchParams({ session, path: 'report.html', version: info.version! })}`;
    assert.equal((await h.request(url)).status, 401); await h.login();
    const immediate = `/api/html-file?${new URLSearchParams({ session, path: 'report.html' })}`;
    assert.equal((await h.request(immediate, undefined, { 'Sec-Fetch-Dest': 'iframe' })).status, 403);
    const direct = await h.request(immediate, undefined, { 'Sec-Fetch-Dest': 'document' }); assert.equal(direct.status, 200); assert.match(direct.headers.get('content-security-policy')!, /^sandbox allow-scripts/); assert.equal(await direct.text(), source);
    assert.equal((await h.request(url, undefined, { 'Sec-Fetch-Dest': 'iframe' })).status, 403);
    assert.equal((await h.request(url, undefined, { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'document' })).status, 403);
    assert.equal((await h.request(url.replace(encodeURIComponent(info.version!), 'old'), undefined, { 'Sec-Fetch-Dest': 'document' })).status, 409);
    const response = await h.request(url, undefined, { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'none' });
    assert.equal(response.status, 200); assert.doesNotMatch(response.headers.get('content-security-policy')!, /allow-same-origin/); assert.equal(response.headers.get('x-frame-options'), 'DENY'); assert.match(response.headers.get('content-disposition') ?? '', /^inline/); assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8'); assert.equal(await response.text(), source);
    const other = files.execute({ kind: 'read', path: 'other.txt', offset: 0 }); assert.equal((await h.request(`/api/html-file?${new URLSearchParams({ session, path: 'other.txt', version: other.version! })}`)).status, 415);
  } finally { client.stop(); await h.close(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});
