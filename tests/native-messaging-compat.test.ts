import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { rmSync, writeFileSync } from 'node:fs';
import { managedRead } from '../packages/harness-host/managed-read.ts';
import { acpMcp } from '../packages/harness-host/acp-mcp.ts';
import { nativeMessaging } from '../packages/harness-host/messaging.ts';
import { rpc, UnsupportedMethod } from '../packages/harness-host/rpc.ts';
import { temp, until } from '../packages/test-fixtures/fakes.ts';

// Probe the real ACP client side of the MCP boundary, without a provider turn.
// Use an empty HOME and a synthetic key (all provider endpoints/proxies local).
test('installed Antigravity negotiates the session-scoped stdio MCP tool catalog', { skip: !process.env.STARCHOIR_TEST_AGY_BIN }, async () => {
  const cwd = temp(), wrapper = join(cwd,'agy');
  writeFileSync(wrapper, `#!/bin/sh\nexec env -i HOME="\$PWD" PATH=/usr/bin:/bin HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:9 GEMINI_API_KEY=synthetic "$STARCHOIR_TEST_AGY_BIN" "$@" --cloud_code_endpoint http://127.0.0.1:9\n`,{mode:0o700});
  let listed = false;
  const tools = nativeMessaging({ active: () => false, peer: async () => { throw Error('No turn'); } });
  const mcp = await acpMcp({ ...tools, get specs() { listed = true; return tools.specs; } });
  const client = rpc(wrapper, ['acp','--sandbox','--disable-telemetry'], cwd, (_m,_p,answer)=>answer?.({outcome:{outcome:'cancelled'}}), ()=>{});
  try {
    const init = await client.call('initialize',{protocolVersion:1,clientCapabilities:{}});
    assert.equal(init.protocolVersion,1);
    await client.call('authenticate',{methodId:'gemini-api-key'});
    const session = await client.call('session/new',{cwd,mcpServers:[mcp.descriptor]});
    assert.ok(session.sessionId); await until(()=>listed,10_000);
    // Probe a method, never send a slash command as model input.
    if (init.agentInfo?.version === '1.5.16') {
      const modes = session.configOptions.find((o:any) => o.id === 'mode');
      for (const id of ['default','accept-edits','plan']) {
        assert.ok(modes.options.some((o:any) => o.value === id));
        const updated = await client.call('session/set_config_option',{sessionId:session.sessionId,configId:'mode',value:id});
        assert.equal(updated.configOptions.find((o:any) => o.id === 'mode').currentValue,id);
      }
      await assert.rejects(client.call('session/set_config_option',{sessionId:session.sessionId,configId:'mode',value:'dangerously-skip-permissions'}));
      assert.equal(init.agentCapabilities?.sessionCapabilities?.compact, undefined);
      await assert.rejects(client.call('session/compact', {sessionId:session.sessionId}), UnsupportedMethod);
    }
  } finally { client.close(); mcp.close(); rmSync(cwd,{recursive:true,force:true}); }
});

for (const skip of [false,true]) test(`installed sandboxed Antigravity returns the Pi source-only marker as a real MCP tool result (native skip: ${skip})`, { skip: !process.env.STARCHOIR_TEST_AGY_BIN }, async () => {
  const { createServer } = await import('node:http');
  const { writePiSource } = await import('./fixtures/source-archive.ts');
  const { resolveHostArchive } = await import('../packages/harness-host/pi-source-archive.ts');
  const { archivePointer } = await import('../packages/pi-extension/src/source-archive.ts');
  const cwd = temp(), old = process.env.PI_CODING_AGENT_DIR, pi = crypto.randomUUID();
  let granted = 0, requests = 0, retrieved = false;
  const { sessionFile, marker } = writePiSource(cwd, cwd, pi);
  process.env.PI_CODING_AGENT_DIR = join(cwd, '.pi/agent');
  let result: ReturnType<typeof resolveHostArchive>;
  try { result = resolveHostArchive(pi, cwd, { cwd, sessionFile }); }
  finally { if (old === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = old; }
  assert.ok('archive' in result && 'sessionFile' in result.archive);
  const { archive } = result;
  const tools = nativeMessaging({ active: () => true, archive: query => archive.query(query) });
  const mcp = await acpMcp(tools);
  const provider = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const data = JSON.parse(body || '{}');
    const name = data.tools?.flatMap((t: any) => t.functionDeclarations ?? []).find((t: any) => t.name.endsWith('_search_source_archive'))?.name;
    if (!name) { res.writeHead(404).end(); return; }
    const output = data.contents.flatMap((c: any) => c.parts).find((p: any) => p.functionResponse?.name === name)?.functionResponse.response.output;
    retrieved ||= typeof output === 'string' && output.includes(marker);
    const part = requests++ === 0 && !body.includes(marker) ? { functionCall: { name, args: { query: 'Source archive marker:', role: 'user', toolSummary: 'Find the requested marker' } } } : { text: 'Done.' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(`data: ${JSON.stringify({ candidates: [{ index: 0, content: { role: 'model', parts: [part] }, finishReason: 'STOP' }] })}\n\n`);
  });
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  const port = (provider.address() as { port: number }).port, wrapper = join(cwd, 'agy');
  writeFileSync(wrapper, `#!/bin/sh\nexec env -i HOME="$PWD" PATH=/usr/bin:/bin NO_PROXY=127.0.0.1 HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:${port} GEMINI_API_KEY=synthetic "$STARCHOIR_TEST_AGY_BIN" "$@" --cloud_code_endpoint http://127.0.0.1:9\n`, { mode: 0o700 });
  const client = rpc(wrapper, ['acp', '--sandbox', '--disable-telemetry', ...(skip ? ['--dangerously-skip-permissions'] : [])], cwd, (method, p, answer) => {
    if (!answer) return;
    const once = method === 'session/request_permission' && managedRead(p,tools) === 'search_source_archive' && p.options?.find((o: any) => o.kind === 'allow_once');
    if (once) granted++;
    answer(once ? { outcome: { outcome: 'selected', optionId: once.optionId } } : { outcome: { outcome: 'cancelled' } });
  }, () => {});
  try {
    await client.call('initialize', { protocolVersion: 1, clientCapabilities: {} });
    await client.call('authenticate', { methodId: 'gemini-api-key' });
    const { sessionId } = await client.call('session/new', { cwd, mcpServers: [mcp.descriptor] });
    const text = archivePointer(pi, archive, '', true); assert.ok(!text.includes(marker));
    await client.call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, 30_000);
    assert.equal(granted, skip ? 0 : 1); assert.equal(retrieved, true);
  } finally { archive.dispose(); client.close(); mcp.close(); provider.closeAllConnections(); provider.close(); rmSync(cwd, { recursive: true, force: true }); }
});

test('managed reads require the checked tool identity, catalog membership and exact input shape', () => {
  const tools = nativeMessaging({ active: () => true, archive: async () => ({}) });
  const options = [{kind:'allow_once',optionId:'allow'}];
  const toolCall = {sessionUpdate:'tool_call', toolCallId:'call', kind:'other', name:'mcp_starchoir_read_source_archive', status:'pending', args:{offset:0}, rawInput:{offset:0}};
  const request = { sessionId:'session', toolCall, options };
  assert.equal(managedRead(request,tools),'read_source_archive');
  for (const changes of [
    { name: 'mcp_other_read_source_archive' }, { name: 'mcp_starchoir_export_folder' },
    { name: 'mcp_starchoir_remote_sessions' }, { kind:'read' }, { args:{} },
    { args:{credential:'value'}, rawInput:{credential:'value'} }, { additionalPermissions: {} },
  ]) assert.equal(managedRead({...request,toolCall:{...toolCall,...changes}},tools),undefined);
  for (const [name, args] of Object.entries({ recent_source_messages: { limit: 1 }, search_source_archive: { query: 'literal', toolSummary: 'Find text' }, read_source_entry: { offset: 0, context: 3 } })) {
    const check = (name: string, args: object) => managedRead({ ...request, toolCall: { ...toolCall, name, args, rawInput: args } }, tools);
    assert.equal(check(`mcp_starchoir_${name}`, args), name);
    assert.equal(check(`mcp_other_${name}`, args), undefined);
    for (const extra of [{ path: '/else' }, { session: 'other' }, { limit: 0 }]) {
      assert.equal(check(`mcp_starchoir_${name}`, { ...args, ...extra }), undefined);
    }
  }
  assert.equal(managedRead({...request,question:'Continue?'},tools),undefined);
});
