import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, statSync, existsSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AgentClient } from '../packages/pi-extension/src/client.ts';
import { harness, until } from '../packages/test-fixtures/fakes.ts';
import { MULTI_UNSUPPORTED, SecretRequests, requestSecret, secretFields, secretTool } from '../packages/pi-extension/src/secrets.ts';
import { questionRequest, type QuestionRequest } from '../packages/protocol/src/index.ts';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { fileOperation, MAX_SECRET_CHARS, MAX_SECRET_FIELDS, MAX_SECRET_PROMPT, SECRET_TTL_MS } from '../packages/protocol/src/files.ts';

test('secret requests cancel on decline and abort, reject mismatched IDs and clear pending dialogs', async () => {
  let published: QuestionRequest | null = null;
  const requests = new SecretRequests(request => { published = request; return true; });
  const controller = new AbortController();
  const pending = requests.request('Credential needed', controller.signal);
  assert.ok(published); assert.throws(() => requests.request('Concurrent'));
  const files = { execute: () => { throw new Error('Must not write'); } } as unknown as SessionFiles;
  assert.deepEqual(requests.submit({ kind: 'secret', requestId: randomUUID(), value: 'ignored' }, files), { error: 'denied' });
  controller.abort(); assert.equal(await pending, undefined); assert.equal(published, null);
  const declined = requests.request('Credential needed'); requests.cancel((published as unknown as QuestionRequest).id);
  assert.equal(await declined, undefined); assert.equal(published, null);
});

test('authenticated secret relay bypasses command execution and coordinator persistence', async () => {
  const h = await harness();
  const dir = mkdtempSync(join(tmpdir(), 'pi-secret-relay-'));
  const cwd = join(dir, 'work'); mkdirSync(cwd);
  const files = new SessionFiles(join(dir, 'state'), cwd, 'session');
  const config = await h.enroll(); let calls = 0; let published: QuestionRequest | null = null;
  const secrets = new SecretRequests(request => { published = request; client.question(request); return true; });
  const client = new AgentClient({ config, runtime: randomUUID(), content: true, summary: () => ({ localId: 'session', cwd, state: 'idle', pending: false }), execute: () => { calls++; return 'invoked'; }, status: () => {}, files: operation => operation.kind === 'secret' ? secrets.submit(operation, files) : files.execute(operation) });
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1);
    const session = h.app.inventory().sessions[0].id;
    const pending = secrets.request('Provide a test credential');
    await until(() => !!h.app.inventory().sessions[0].question?.secret);
    const requestId = (published as unknown as QuestionRequest).id;
    const value = 'relay-secret-test-unique'; const operation = { kind: 'secret', requestId, value };
    assert.equal((await h.request('/api/files', { session, operation })).status, 401);
    await h.login();
    assert.equal((await h.request('/api/files', { session, operation }, { Origin: 'https://evil.example' })).status, 403);
    const response = await h.request('/api/files', { session, operation }); assert.equal(response.status, 200);
    const result = await response.json() as { path: string };
    assert.equal(readFileSync(result.path, 'utf8'), value); assert.equal(calls, 0);
    assert.equal(await pending, result.path);
    assert.equal((await h.request('/api/files', { session, operation })).status, 409);
    assert.equal(JSON.stringify(h.app.inventory()).includes(value), false);
    for (const name of ['coordinator.sqlite', 'coordinator.sqlite-wal']) {
      const path = join(h.dir, name); if (existsSync(path)) assert.equal(readFileSync(path).includes(Buffer.from(value)), false);
    }
    assert.equal((await h.request('/api/files', { session, operation: { kind: 'read', path: result.path, offset: 0 } })).status, 403);
  } finally { secrets.cancel(); client.stop(); files.dispose(); await h.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('secrets are private, excluded from downloads and exports, bounded, expired and disposed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-secrets-'));
  const cwd = join(dir, 'work'); mkdirSync(cwd);
  const files = new SessionFiles(join(dir, 'state'), cwd, 'session');
  try {
    const value = 'test-password-\nwith unicode 🗝';
    const result = files.execute({ kind: 'secret', requestId: randomUUID(), value });
    assert.ok(result.complete); assert.ok(result.path);
    assert.equal(JSON.stringify(result).includes(value), false);
    assert.equal(readFileSync(result.path, 'utf8'), value);
    assert.equal(statSync(result.path).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(result.path)).mode & 0o777, 0o700);
    assert.deepEqual(files.execute({ kind: 'read', path: result.path, offset: 0 }), { error: 'denied' });
    assert.throws(() => files.exportFolder(dirname(result.path!)));
    files.execute({ kind: 'cleanup', keep: [] }); assert.ok(existsSync(result.path));
    const past = new Date(Date.now() - SECRET_TTL_MS); utimesSync(result.path, past, past);
    const next = files.execute({ kind: 'secret', requestId: randomUUID(), value: 'next' }); assert.ok(next.path);
    assert.equal(existsSync(result.path), false);
    files.dispose(); assert.equal(existsSync(next.path), false);
    assert.equal(fileOperation.safeParse({ kind: 'secret', value: '' }).success, false);
    assert.equal(fileOperation.safeParse({ kind: 'secret', value: 'x'.repeat(MAX_SECRET_CHARS + 1) }).success, false);
  } finally { files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});


test('named secrets are reused until their time limit and survive extension reloads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-named-secrets-')); const state = join(dir, 'state'); const cwd = join(dir, 'work'); mkdirSync(cwd);
  let files = new SessionFiles(state, cwd, 'session'); let published: QuestionRequest | null = null;
  const requests = new SecretRequests(request => { published = request; return true; });
  try {
    const pending = requests.request('Provide API credential', undefined, { name: 'api-token', ttlMs: 2 * 3_600_000 });
    const request = published as unknown as QuestionRequest;
    assert.deepEqual(request.secret, { name: 'api-token', ttlMs: 7_200_000 });
    const result = requests.submit({ kind: 'secret', requestId: request.id, value: 'named-secret-value' }, files);
    const path = await pending; assert.equal(result.path, path); assert.ok(path);
    const found = files.findSecret('api-token'); assert.equal(found?.path, path); assert.ok(found!.expiresAt > Date.now());
    const index = readFileSync(join(dirname(path!), 'secrets.json'), 'utf8'); assert.equal(index.includes('named-secret-value'), false);
    assert.equal(files.execute({ kind: 'read', path: join(dirname(path!), 'secrets.json'), offset: 0 }).error, 'denied');
    files.dispose();

    files = new SessionFiles(state, cwd, 'session');
    assert.equal(files.findSecret('api-token')?.path, path);
    let tool: { execute: (...args: unknown[]) => Promise<{ content: { text: string }[] }> } | undefined;
    secretTool({ registerTool: (definition: unknown) => { tool = definition as typeof tool; } } as never, requests, () => files);
    const reused = await tool!.execute('id', { prompt: 'Need it again', name: 'api-token' }, undefined, undefined, { sessionManager: { getSessionId: () => 'session' } });
    assert.match(reused.content[0].text, /reusable until/); assert.equal(reused.content[0].text.includes('named-secret-value'), false);

    files.rememberSecret('api-token', path!, Date.now() + 20); await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(files.findSecret('api-token'), undefined); assert.equal(existsSync(path!), false);
  } finally { files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('multi-secret parameters and frames are bounded, uniquely named and separate from the single form', () => {
  const entry = (name: string) => ({ name, label: name });
  assert.equal(secretFields({ prompt: 'One' , name: 'api-token' }), undefined);
  assert.deepEqual(secretFields({ prompt: 'Two', secrets: [{ name: 'user', label: ' User ', input: 'text', optional: true }, { name: 'key', label: 'Key', input: 'multiline', description: 'A **PEM** block', ttlMinutes: 120, replace: true }] }), [
    { name: 'user', label: 'User', input: 'text', optional: true, ttlMs: 3_600_000 },
    { name: 'key', label: 'Key', input: 'multiline', description: 'A **PEM** block', ttlMs: 7_200_000, replace: true },
  ]);
  assert.throws(() => secretFields({ prompt: 'x', secrets: [] }), /1 to 10/);
  assert.throws(() => secretFields({ prompt: 'x', secrets: Array.from({ length: MAX_SECRET_FIELDS + 1 }, (_, index) => entry(`n${index}`)) }), /1 to 10/);
  assert.throws(() => secretFields({ prompt: 'x', secrets: [entry('same'), entry('same')] }), /unique name/);
  assert.throws(() => secretFields({ prompt: 'x', secrets: [entry('bad name')] }), /Invalid secrets entry "bad name": name/);
  assert.throws(() => secretFields({ prompt: 'x', secrets: [{ name: 'ok', label: '' }] }), /label/);
  assert.throws(() => secretFields({ prompt: 'x', secrets: [{ name: 'ok', label: 'Ok', input: 'checkbox' as never }] }), /input/);
  for (const mixed of [{ name: 'api-token' }, { ttlMinutes: 5 }, { replace: true }]) assert.throws(() => secretFields({ prompt: 'x', secrets: [entry('a')], ...mixed }), /on each entry/);

  const frame = (secret: unknown) => questionRequest.safeParse({ id: randomUUID(), secret, questions: [{ question: 'Q', header: 'Secret', multiSelect: false, options: [] }] }).success;
  const field = (name: string) => ({ name, label: 'Label' });
  assert.equal(frame({ prompt: 'p'.repeat(MAX_SECRET_PROMPT), fields: [field('a'), { ...field('b'), input: 'multiline', optional: true, stored: true, ttlMs: 60_000, description: 'd' }] }), true);
  assert.equal(frame({ prompt: 'p'.repeat(MAX_SECRET_PROMPT + 1) }), false);
  assert.equal(frame({ fields: [] }), false);
  assert.equal(frame({ fields: Array.from({ length: MAX_SECRET_FIELDS + 1 }, (_, index) => field(`n${index}`)) }), false);
  assert.equal(frame({ fields: [field('a'), field('a')] }), false);
  assert.equal(frame({ fields: [{ ...field('a'), description: 'd'.repeat(2049) }] }), false);
  const op = (values: unknown) => fileOperation.safeParse({ kind: 'secrets', requestId: randomUUID(), values }).success;
  assert.equal(op([{ name: 'a', value: 'v' }]), true); assert.equal(op([]), true);
  assert.equal(op([{ name: 'a', value: '' }]), false); assert.equal(op([{ name: 'a b', value: 'v' }]), false);
  assert.equal(op(Array.from({ length: MAX_SECRET_FIELDS + 1 }, (_, index) => ({ name: `n${index}`, value: 'v' }))), false);
});

test('a multi-secret request reuses, replaces and cancels per field and reports paths only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-multi-secrets-')); const cwd = join(dir, 'work'); mkdirSync(cwd);
  const files = new SessionFiles(join(dir, 'state'), cwd, 'session'); let published: QuestionRequest | null = null; let forms = true;
  const requests = new SecretRequests(request => { published = request; return true; }, () => forms);
  const current = () => published as unknown as QuestionRequest;
  const logged: string[] = []; const consoles = { log: console.log, warn: console.warn, error: console.error };
  for (const name of ['log', 'warn', 'error'] as const) console[name] = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  const values = { user: 'synthetic-user-71', token: 'synthetic-token-83', fresh: 'synthetic-token-97', pem: '-----BEGIN SYNTHETIC-----\nabc\n-----END SYNTHETIC-----\n' };
  const outputs: string[] = [];
  const ask = async (params: Parameters<typeof requestSecret>[2], signal?: AbortSignal) => { const result = await requestSecret(files, requests, params, signal); outputs.push(JSON.stringify(result)); return result; };
  const secrets = [{ name: 'user', label: 'User name', input: 'text' as const }, { name: 'token', label: 'API token', description: 'Scopes `api`', ttlMinutes: 120 }, { name: 'pem', label: 'Deploy key', input: 'multiline' as const, optional: true }];
  try {
    const first = ask({ prompt: 'Create a token at [the settings page](https://example.test/tokens).', secrets });
    const request = current();
    assert.equal(typeof request.secret === 'object' && request.secret.prompt, 'Create a token at [the settings page](https://example.test/tokens).');
    assert.deepEqual(typeof request.secret === 'object' && request.secret.fields, [
      { name: 'user', label: 'User name', input: 'text', ttlMs: 3_600_000 }, { name: 'token', label: 'API token', description: 'Scopes `api`', ttlMs: 7_200_000 }, { name: 'pem', label: 'Deploy key', input: 'multiline', optional: true, ttlMs: 3_600_000 }]);
    assert.equal(questionRequest.safeParse(request).success, true);
    // A single value, an unknown or repeated name and a missing required field are all refused without ending the request.
    assert.deepEqual(requests.submit({ kind: 'secret', requestId: request.id, value: values.token }, files), { error: 'denied' });
    assert.deepEqual(requests.submit({ kind: 'secrets', requestId: request.id, values: [{ name: 'user', value: values.user }] }, files), { error: 'denied' });
    assert.deepEqual(requests.submit({ kind: 'secrets', requestId: request.id, values: [{ name: 'user', value: values.user }, { name: 'token', value: values.token }, { name: 'other', value: 'x' }] }, files), { error: 'denied' });
    assert.deepEqual(requests.submit({ kind: 'secrets', requestId: request.id, values: [{ name: 'user', value: values.user }, { name: 'user', value: values.user }, { name: 'token', value: values.token }] }, files), { error: 'denied' });
    assert.deepEqual(requests.submit({ kind: 'secrets', requestId: randomUUID(), values: [{ name: 'user', value: values.user }, { name: 'token', value: values.token }] }, files), { error: 'denied' });
    assert.equal(files.findSecret('user'), undefined); assert.equal(published, request);
    assert.deepEqual(requests.submit({ kind: 'secrets', requestId: request.id, values: [{ name: 'user', value: values.user }, { name: 'token', value: values.token }] }, files), { complete: true });
    const stored = await first; assert.equal(published, null);
    const listed = stored.details.secrets as { name: string; status: string; path?: string; expiresAt?: number }[];
    assert.deepEqual(listed.map(item => [item.name, item.status]), [['user', 'stored'], ['token', 'stored'], ['pem', 'not_provided']]);
    assert.equal(readFileSync(listed[0].path!, 'utf8'), values.user); assert.equal(readFileSync(listed[1].path!, 'utf8'), values.token);
    assert.equal(statSync(listed[1].path!).mode & 0o777, 0o600); assert.ok(listed[1].expiresAt! - listed[0].expiresAt! > 3_500_000);
    assert.match(stored.text, /- pem: not provided/); assert.ok(stored.text.includes(JSON.stringify(listed[0].path)));

    // Stored names are reused and marked in the form; replace asks again; the optional field can now be filled.
    const second = ask({ prompt: 'Again', secrets: [secrets[0], { ...secrets[1], replace: true }, secrets[2]] });
    const again = current(); const fields = typeof again.secret === 'object' ? again.secret.fields! : [];
    assert.deepEqual(fields.map(field => [field.name, field.stored]), [['user', true], ['token', undefined], ['pem', undefined]]);
    assert.deepEqual(requests.submit({ kind: 'secrets', requestId: again.id, values: [{ name: 'pem', value: values.pem }] }, files), { error: 'denied' });
    assert.deepEqual(requests.submit({ kind: 'secrets', requestId: again.id, values: [{ name: 'token', value: values.fresh }, { name: 'pem', value: values.pem }] }, files), { complete: true });
    const replaced = (await second).details.secrets as typeof listed;
    assert.deepEqual(replaced.map(item => [item.name, item.status]), [['user', 'reused'], ['token', 'stored'], ['pem', 'stored']]);
    assert.equal(replaced[0].path, listed[0].path); assert.notEqual(replaced[1].path, listed[1].path); assert.equal(existsSync(listed[1].path!), false);
    assert.equal(readFileSync(replaced[1].path!, 'utf8'), values.fresh); assert.equal(readFileSync(replaced[2].path!, 'utf8'), values.pem);

    // Everything stored: no dialog. This also works without form support.
    forms = false; published = null;
    const reused = await ask({ prompt: 'Third', secrets });
    assert.equal(published, null); assert.deepEqual((reused.details.secrets as typeof listed).map(item => item.status), ['reused', 'reused', 'reused']);
    await assert.rejects(ask({ prompt: 'Old coordinator', secrets: [...secrets, { name: 'extra', label: 'Extra' }] }), new Error(MULTI_UNSUPPORTED));
    assert.equal(published, null);
    const long = requests.request('p'.repeat(3000)); assert.equal(current().questions[0].question.length, 2048); assert.deepEqual(current().secret, { ttlMs: SECRET_TTL_MS });
    requests.cancel(); assert.equal(await long, undefined);

    // Declining or aborting stores nothing, including for fields already typed elsewhere.
    forms = true;
    const declined = ask({ prompt: 'Fourth', secrets: [{ name: 'one', label: 'One' }, { name: 'two', label: 'Two' }] });
    requests.cancel(current().id);
    assert.deepEqual((await declined).details, { cancelled: true }); assert.equal(files.findSecret('one'), undefined); assert.equal(files.findSecret('two'), undefined);
    const controller = new AbortController(); const aborted = ask({ prompt: 'Fifth', secrets: [{ name: 'one', label: 'One' }] }, controller.signal);
    controller.abort(); assert.deepEqual((await aborted).details, { cancelled: true }); assert.equal(published, null);

    for (const text of [...outputs, ...logged, readFileSync(join(dirname(listed[0].path!), 'secrets.json'), 'utf8')]) for (const value of Object.values(values)) assert.equal(text.includes(value) || text.includes(JSON.stringify(value).slice(1, -1)), false);
  } finally { Object.assign(console, consoles); requests.cancel(); files.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('a multi-secret form relays through the coordinator once, without persisting or exposing values', async () => {
  const h = await harness();
  const dir = mkdtempSync(join(tmpdir(), 'pi-multi-relay-')); const cwd = join(dir, 'work'); mkdirSync(cwd);
  const files = new SessionFiles(join(dir, 'state'), cwd, 'session');
  const config = await h.enroll();
  const secrets: SecretRequests = new SecretRequests(request => { client.question(request); return true; }, () => client.supportsSecretForms);
  const client: AgentClient = new AgentClient({ config, runtime: randomUUID(), content: true, summary: () => ({ localId: 'session', cwd, state: 'idle', pending: false }), execute: () => 'invoked', status: () => {}, files: operation => operation.kind === 'secret' || operation.kind === 'secrets' ? secrets.submit(operation, files) : files.execute(operation) });
  const logged: string[] = []; const consoles = { log: console.log, warn: console.warn, error: console.error };
  for (const name of ['log', 'warn', 'error'] as const) console[name] = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  try {
    client.start(); await until(() => h.app.inventory().sessions.length === 1 && client.supportsSecretForms);
    const session = h.app.inventory().sessions[0].id;
    const single = secrets.request('Plain');
    await until(() => !!h.app.inventory().sessions[0].question?.secret);
    const plain = h.app.inventory().sessions[0].question!;
    await h.login();
    assert.equal((await h.request('/api/files', { session, operation: { kind: 'secrets', requestId: plain.id, values: [{ name: 'user', value: 'x' }] } })).status, 409);
    secrets.cancel(); assert.equal(await single, undefined); await until(() => !h.app.inventory().sessions[0].question);

    const pending = requestSecret(files, secrets, { prompt: 'See [docs](https://example.test/docs) for both values.', secrets: [{ name: 'user', label: 'User', input: 'text' }, { name: 'pass', label: 'Password' }] });
    await until(() => !!h.app.inventory().sessions[0].question?.secret);
    const question = h.app.inventory().sessions[0].question!;
    assert.equal(typeof question.secret === 'object' && question.secret.prompt, 'See [docs](https://example.test/docs) for both values.');
    assert.deepEqual(typeof question.secret === 'object' && question.secret.fields?.map(field => field.name), ['user', 'pass']);
    const values = { user: 'relay-multi-user-unique', pass: 'relay-multi-pass-unique' };
    const operation = { kind: 'secrets', requestId: question.id, values: [{ name: 'user', value: values.user }, { name: 'pass', value: values.pass }] };
    const response = await h.request('/api/files', { session, operation }); assert.equal(response.status, 200);
    const body = await response.text(); assert.deepEqual(JSON.parse(body), { complete: true });
    const result = await pending; const listed = result.details.secrets as { name: string; path: string }[];
    assert.equal(readFileSync(listed[0].path, 'utf8'), values.user); assert.equal(readFileSync(listed[1].path, 'utf8'), values.pass);
    assert.equal((await h.request('/api/files', { session, operation })).status, 409);
    const texts = [body, JSON.stringify(result), JSON.stringify(h.app.inventory()), ...logged];
    for (const name of ['coordinator.sqlite', 'coordinator.sqlite-wal']) { const path = join(h.dir, name); if (existsSync(path)) texts.push(readFileSync(path, 'latin1')); }
    for (const text of texts) for (const value of Object.values(values)) assert.equal(text.includes(value), false);
  } finally { Object.assign(console, consoles); secrets.cancel(); client.stop(); files.dispose(); await h.close(); rmSync(dir, { recursive: true, force: true }); }
});
