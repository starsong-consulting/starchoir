import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { Store } from '../apps/coordinator/src/store.ts';
import { Links, LinkError } from '../apps/coordinator/src/links.ts';
import { linkHref, linkMutation } from '../packages/protocol/src/links.ts';
import { temp } from '../packages/test-fixtures/fakes.ts';

const save = (overrides: Record<string, unknown> = {}) => ({ action: 'save', id: randomUUID(), revision: 0, name: 'Agent Mail', url: 'http://127.0.0.1:8025/', ...overrides });
function status(run: () => unknown) {
  try { run(); } catch (error) { if (error instanceof LinkError) return error.status; throw error; }
  return 200;
}

test('link schema fills defaults and rejects bad names and addresses', () => {
  const parsed = linkMutation.parse(save());
  assert.deepEqual(parsed.action === 'save' && [parsed.icon, parsed.remoteUrl], ['', '']);
  for (const bad of [{ name: ' ' }, { name: 'x'.repeat(61) }, { url: 'ftp://files.example/' }, { url: 'javascript:alert(1)' }, { url: 'http://user:pass@host/' }, { url: 'not a url' }, { remoteUrl: 'file:///etc/passwd' }, { icon: 'Bad Icon' }, { extra: 1 }])
    assert.equal(linkMutation.safeParse(save(bad)).success, false, JSON.stringify(bad));
});

test('a link opens its plain URL on localhost and its other URL elsewhere', () => {
  const both = { url: 'http://127.0.0.1:8025/', remoteUrl: 'https://mail.example.net/' };
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(linkHref(both, host), both.url);
  assert.equal(linkHref(both, 'workstation.example.ts.net'), both.remoteUrl);
  assert.equal(linkHref({ ...both, remoteUrl: '' }, 'workstation.example.ts.net'), both.url);
  assert.equal(linkHref(both, 'localhost.example.net'), both.remoteUrl);
});

test('the links store saves, guards revisions, reorders and deletes', () => {
  const dir = temp(); const store = new Store(dir); const links = new Links(store);
  try {
    const mail = save(); const dev = save({ name: 'Dev Server', url: 'http://localhost:3000/', remoteUrl: 'https://dev.example.net/' });
    links.mutate(mail);
    assert.deepEqual(links.mutate(dev).links.map(link => [link.name, link.position, link.revision]), [['Agent Mail', 0, 1], ['Dev Server', 1, 1]]);
    assert.equal(status(() => links.mutate({ ...mail, name: 'Stale' })), 409);
    assert.equal(links.mutate({ ...mail, revision: 1, name: 'Mail' }).links[0].revision, 2);
    assert.deepEqual(links.mutate({ action: 'reorder', ids: [dev.id, mail.id] }).links.map(link => link.name), ['Dev Server', 'Mail']);
    assert.equal(status(() => links.mutate({ action: 'reorder', ids: [dev.id] })), 409);
    assert.deepEqual(links.mutate({ action: 'delete', id: dev.id }).links.map(link => [link.name, link.position]), [['Mail', 0]]);
    assert.deepEqual(new Links(store).overview().links.map(link => link.url), ['http://127.0.0.1:8025/']);
  } finally { store.db.close(); rmSync(dir, { recursive: true, force: true }); }
});
