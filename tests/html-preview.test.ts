import test from 'node:test';
import assert from 'node:assert/strict';
import { HtmlPreviews, HTML_PREVIEW_BYTES, HTML_PREVIEW_CSP, HTML_INTERACTIVE_CSP, sanitizeHtmlPreview } from '../apps/coordinator/src/html-preview.ts';
import { harness } from '../packages/test-fixtures/fakes.ts';

test('HTML previews retain static structure and inline style but remove executable and navigable content', () => {
  const source = `<!doctype html><title>Report</title><style>h1{color:red;background:url(https://evil.invalid/a)}</style><h1 onclick="attack()">Hello</h1><script>attack()</script><meta http-equiv="refresh" content="0;url=https://evil.invalid"><base href="https://evil.invalid"><iframe src="https://evil.invalid"></iframe><a href="https://evil.invalid">link</a><form action="https://evil.invalid"><input value="safe"><button>Send</button></form><img src="https://evil.invalid/a"><img src="data:image/png;base64,YQ=="><svg><a href="https://evil.invalid">x</a></svg><noscript><meta http-equiv="refresh" content="0;url=https://evil.invalid"></noscript>`;
  const result = sanitizeHtmlPreview(source); assert.match(result, /<h1>Hello<\/h1>/); assert.match(result, /<style>h1\{color:red/); assert.match(result, /<a>link<\/a>/); assert.match(result, /<input value="safe" disabled="">/); assert.match(result, /<img src="data:image\/png;base64,YQ==">/); assert.doesNotMatch(result, /<script|<meta|<base|<iframe|<svg|<noscript|href=|onclick=|action=|src="https:/i); assert.match(HTML_PREVIEW_CSP, /^sandbox;/); assert.doesNotMatch(HTML_PREVIEW_CSP, /allow-scripts|allow-same-origin/); assert.match(HTML_PREVIEW_CSP, /default-src 'none'/); assert.match(HTML_PREVIEW_CSP, /style-src 'unsafe-inline'/); assert.match(HTML_PREVIEW_CSP, /img-src data:/); assert.match(HTML_PREVIEW_CSP, /form-action 'none'/); assert.match(HTML_PREVIEW_CSP, /frame-ancestors 'self'/);
  const tricky = sanitizeHtmlPreview('<a HREF="javascript:alert(1)" ping="https://bad.invalid">go</a><div style="background:url(https://bad.invalid/x)" onpointerenter="x()">safe</div><img srcset="https://bad.invalid/x 1x" src="data:image/svg+xml;base64,PHN2Zz4="><math><mtext><table><img src="https://bad.invalid"></table></mtext></math><template><meta http-equiv="refresh" content="0;url=https://bad.invalid"></template>'); assert.doesNotMatch(tricky, /href=|ping=|onpointerenter=|srcset=|src="data:image\/svg|<math|<template|<meta/i);
});
test('HTML preview endpoint is authenticated, isolated and revoked on logout', async () => {
  const h = await harness(); try { const dashboard = await h.request('/'); assert.ok(dashboard.headers.get('content-security-policy')?.includes(`frame-src ${h.origin}/api/html-preview https://bretto.org`)); assert.equal((await h.request('/api/html-preview', { html: '<h1>private</h1>' })).status, 401); await h.login(); assert.equal((await h.request('/api/html-preview', { html: 'x' }, { Origin: 'https://attacker.example' })).status, 403); const created = await h.request('/api/html-preview', { html: '<h1>private</h1><script>attack()</script><img src="https://example.invalid/a">' }); assert.equal(created.status, 200); const { id } = await created.json() as { id: string }; assert.equal((await h.request(`/api/html-preview?id=${id}`, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403); const response = await h.request(`/api/html-preview?id=${id}`, undefined, { 'Sec-Fetch-Site': 'same-origin' }); assert.equal(response.status, 200); assert.equal(response.headers.get('content-security-policy'), HTML_PREVIEW_CSP); assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN'); assert.equal(response.headers.get('cache-control'), 'no-store'); const html = await response.text(); assert.match(html, /<h1>private<\/h1>/); assert.doesNotMatch(html, /script|example\.invalid/); const firstCookie = h.cookie; await h.login(); assert.equal((await h.request(`/api/html-preview?id=${id}`)).status, 404); assert.equal((await h.request(`/api/html-preview?id=${id}`, undefined, { Cookie: firstCookie })).status, 200); assert.equal((await h.request('/api/html-preview/delete', { id }, { Cookie: firstCookie })).status, 200); assert.equal((await h.request(`/api/html-preview?id=${id}`)).status, 404); const other = await (await h.request('/api/html-preview', { html: 'private' })).json() as { id: string }; await h.request('/api/logout', {}); await h.login(); assert.equal((await h.request(`/api/html-preview?id=${other.id}`)).status, 404); } finally { await h.close(); }
});
test('interactive HTML is an authenticated, opaque-origin top-level document, not a dashboard script', async () => {
  const h = await harness();
  const source = '<!doctype html><base href="https://example.com/"><script>window.active = true</script><svg><path d="M0 0"/></svg><a href="https://example.com/">Link</a><form action="https://example.com/"><input><button>Send</button></form>';
  try {
    assert.equal((await h.request('/api/html-preview', { html: source, mode: 'interactive' })).status, 401); await h.login();
    assert.equal((await h.request('/api/html-preview', { html: source, mode: 'unexpected' })).status, 400);
    assert.equal((await h.request('/api/html-preview', { html: 'é'.repeat(HTML_PREVIEW_BYTES / 2 + 1), mode: 'interactive' })).status, 400);
    const created = await h.request('/api/html-preview', { html: source, mode: 'interactive' }); assert.equal(created.status, 200);
    const { id } = await created.json() as { id: string }; const path = `/api/html-preview?id=${id}`;
    const response = await h.request(path, undefined, { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(response.status, 200); assert.equal(await response.text(), source);
    assert.equal(response.headers.get('content-security-policy'), HTML_INTERACTIVE_CSP); assert.match(HTML_INTERACTIVE_CSP, /^sandbox .*allow-scripts.*allow-forms/); assert.doesNotMatch(HTML_INTERACTIVE_CSP, /allow-same-origin|allow-top-navigation/);
    assert.match(HTML_INTERACTIVE_CSP, /frame-ancestors 'none'/); assert.equal(response.headers.get('x-frame-options'), 'DENY'); assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin'); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal((await h.request(path, undefined, { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Dest': 'document' })).status, 200);
    for (const destination of ['iframe', 'embed', 'image', 'empty']) assert.equal((await h.request(path, undefined, { 'Sec-Fetch-Dest': destination })).status, 403);
    assert.equal((await h.request(path, undefined, { Origin: 'null' })).status, 403); assert.equal((await h.request('/api/inventory', undefined, { Origin: 'null' })).status, 403); assert.equal((await h.request('/api/control', {}, { Origin: 'null' })).status, 403);
    assert.equal((await h.request(path, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    const plain = await (await h.request('/api/html-preview', { html: source })).json() as { id: string };
    assert.equal((await h.request(`/api/html-preview?id=${plain.id}&mode=interactive`)).status, 400);
    assert.doesNotMatch(await (await h.request(`/api/html-preview?id=${plain.id}`)).text(), /<script|<svg|href=|action=/);
    const cookie = h.cookie; await h.login(); assert.equal((await h.request(path)).status, 404); assert.equal((await h.request(path, undefined, { Cookie: cookie })).status, 200);
    await h.request('/api/logout', {}, { Cookie: cookie }); assert.equal((await h.request(path, undefined, { Cookie: cookie })).status, 401);
  } finally { await h.close(); }
});

test('interactive and static HTML copies share bounded capacity, expiry and revocation', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const previews = new HtmlPreviews();
  try {
    assert.throws(() => previews.create('owner', 'x'.repeat(HTML_PREVIEW_BYTES + 1), 'interactive'));
    const staticId = previews.create('owner', '<h1>static</h1>'); const activeId = previews.create('owner', '<script>active()</script>', 'interactive');
    assert.equal(previews.document('owner', activeId)?.mode, 'interactive'); assert.equal(previews.document('other', activeId), undefined);
    previews.delete('owner', staticId); assert.equal(previews.get('owner', activeId), '<script>active()</script>');
    context.mock.timers.tick(120_001); assert.equal(previews.get('owner', activeId), undefined);
    for (let i = 0; i < 8; i++) previews.create('owner', 'x', i % 2 ? 'interactive' : 'static');
    assert.throws(() => previews.create('owner', 'x', 'interactive')); previews.revoke('owner'); assert.ok(previews.create('owner', 'x', 'interactive'));
  } finally { previews.close(); }
});

test('HTML preview size, depth, ownership and lifetime are bounded', () => {
  assert.throws(() => sanitizeHtmlPreview('x'.repeat(HTML_PREVIEW_BYTES + 1))); assert.throws(() => sanitizeHtmlPreview('<div>'.repeat(20_001)), /complex/); assert.throws(() => sanitizeHtmlPreview('&'.repeat(HTML_PREVIEW_BYTES / 2))); assert.throws(() => sanitizeHtmlPreview('<div>'.repeat(120) + 'x' + '</div>'.repeat(120))); const previews = new HtmlPreviews(); try { const id = previews.create('owner', '<h1>private</h1>'); assert.match(previews.get('owner', id)!, /private/); assert.equal(previews.get('other', id), undefined); previews.delete('other', id); assert.ok(previews.get('owner', id)); previews.revoke('owner'); assert.equal(previews.get('owner', id), undefined); for (let i = 0; i < 8; i++) previews.create('owner', 'x'); assert.throws(() => previews.create('owner', 'x')); previews.revoke('owner'); assert.ok(previews.create('owner', 'x')); } finally { previews.close(); } assert.throws(() => previews.create('owner', 'x'));
});
