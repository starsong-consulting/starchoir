import test from 'node:test';
import assert from 'node:assert/strict';
import { providerDiagnostic } from '../packages/pi-extension/src/provider-diagnostic.ts';
import { failureContent } from '../packages/pi-extension/src/provider-usage.ts';
import { LiveCapture, historyRows } from '../packages/pi-extension/src/live-content.ts';
import { recordedFailure } from '../apps/web/src/ProviderUsage.tsx';
const message = (errorMessage: string, content: unknown = []) => ({ role: 'assistant', provider: 'openai-codex', model: 'test-model', timestamp: 1000, stopReason: 'error', errorMessage, content });

test('provider diagnostics preserve the actual transport error and useful status text', () => {
  for (const text of ['WebSocket error', 'WebSocket closed 1006', 'connect ECONNREFUSED', 'Request timed out', 'fetch failed']) assert.equal(providerDiagnostic(text), text);
  assert.equal(providerDiagnostic('429 '+JSON.stringify({ error: { message: 'Rate limit exceeded', details: 'PRIVATE-RESPONSE', api_key: 'SECRET-CREDENTIAL' } })), 'HTTP 429: Rate limit exceeded');
  assert.equal(providerDiagnostic(JSON.stringify({ error: { type: 'usage_limit_reached', details: 'PRIVATE-RESPONSE' } })), undefined);
  assert.equal(providerDiagnostic('WebSocket error; private provider debug payload'), 'WebSocket error');
  assert.match(failureContent(message('WebSocket error'))!.text, /Provider request failed\.\n\nWebSocket error/);
});

test('an upstream retry status does not override the final provider error', () => {
  const raw = '400 ' + JSON.stringify({ error: { type: 'invalid_request_error', message: 'tools.24.custom.input_schema: JSON schema is invalid.' }, metadata: { previous_errors: [{ code: 401, message: 'Authentication failed', raw: 'PRIVATE-RETRY' }] } });
  const failure = failureContent(message(raw))!;
  assert.equal(failure.failure.kind, 'provider_error');
  assert.match(failure.text, /HTTP 400: tools\.24\.custom\.input_schema: JSON schema is invalid/);
  assert.doesNotMatch(failure.text, /PRIVATE-RETRY/);
});

test('diagnostics omit request payloads, headers, credentials, URL secrets and stacks', () => {
  const raw = 'Failure\nAuthorization: Bearer short-auth-secret\nCookie: session=short-cookie; csrf=other-cookie\napi_key: short-key\nclient_secret=short-secret\npassword="short password"\ntoken=short-token\nhttps://user:short-pass@example.test/private?api_key=short-query\nsk-short-key\n'+ 'a'.repeat(64);
  const diagnostic = providerDiagnostic(raw)!;
  for (const secret of ['short-auth-secret','short-cookie','other-cookie','short-key','short-secret','short password','short-token','short-pass','short-query','/private','a'.repeat(64)]) assert.equal(diagnostic.includes(secret), false, secret);
  assert.ok(diagnostic.includes('https://example.test'));
  assert.equal(providerDiagnostic(JSON.stringify({ error: { message: 'Validation failed: '+JSON.stringify({ input: 'PRIVATE-CONVERSATION' }) } })), undefined);
  assert.equal(providerDiagnostic('Network failure\n at internalFrame (PRIVATE-STACK)'), 'Network failure');
  assert.ok(providerDiagnostic('word '.repeat(1000))!.length <= 1000);
});

test('empty and partial failed turns keep their diagnostics before preview truncation, live and historical', () => {
  const empty = message('WebSocket error'); const partial = message('Request timed out', [{ type: 'text', text: 'partial answer '.repeat(3000) }]); const sent: any[] = []; const capture = new LiveCapture(row => sent.push(row), () => {});
  capture.message(empty, 'end'); capture.message({ ...partial, timestamp: 1001 }, 'end');
  assert.match(sent[0].text, /WebSocket error/); assert.match(sent[1].text, /^Provider request failed\.\n\nRequest timed out/); assert.match(sent[1].text, /Partial response:/);
  const history = historyRows([{ id: 'failed', type: 'message', timestamp: '2026-11-05T02:11:34Z', message: partial }]); assert.equal(history.length, 1); assert.match(history[0].row.kind === 'message' ? history[0].row.text : '', /^Provider request failed\.\n\nRequest timed out/);
});

test('composer diagnostics match the current failure rather than another model or a recovered turn', () => {
  const content = failureContent(message('WebSocket error'))!; const entry = { at: 1000, row: { id: 'row', kind: 'message' as const, role: 'assistant' as const, state: 'complete' as const, truncated: false, ...content } };
  assert.equal(recordedFailure(content.failure, [entry]), content.text);
  for (const mismatch of [{ ...content.failure, at: 1001 }, { ...content.failure, provider: 'other' }, { ...content.failure, model: 'other' }]) assert.equal(recordedFailure(mismatch, [entry]), undefined);
  assert.equal(recordedFailure(undefined, [entry]), undefined);
});
