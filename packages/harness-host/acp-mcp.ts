import { createServer, type Socket } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { scopedPeerId, secret } from '../protocol/src/local.ts';
import type { NativeMessaging } from './messaging.ts';

// The CLI starts a stdio MCP server per session. Only forward its private pipe: the
// authenticated AgentClient and the Intercom registration stay in the host.
const proxy = `const s=require('node:net').connect(process.argv[1],()=>{s.write(process.env.STARCHOIR_PIPE_KEY+'\\n');process.stdin.pipe(s);s.pipe(process.stdout)});s.on('error',()=>process.exit(1)).on('close',()=>process.exit());`;
export async function acpMcp(tools: NativeMessaging) {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-mcp-')), path = join(dir, 's'), key = secret();
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)).on('error', () => socket.destroy());
    let buffer = '', authorized = false, initialized = false;
    const connection = randomUUID();
    const output = (frame: object) => {
      if (!socket.destroyed) socket.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
    };
    function handle(line: string) {
      if (!authorized) { if (line !== key) return socket.destroy(); authorized = true; return; }
      const { jsonrpc, id, method, params } = JSON.parse(line);
      if (jsonrpc !== '2.0') return socket.destroy();
      if (id == null) return;
      if (!Number.isSafeInteger(id) && !(typeof id === 'string' && id.length <= 256)) return socket.destroy();
      if (method === 'initialize' && !initialized) {
        initialized = true;
        const protocolVersion = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(params?.protocolVersion) ? params.protocolVersion : '2025-11-25';
        return output({ id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'starchoir', version: '1' } } });
      }
      // Newer ACP clients try server/discover before falling back to initialize.
      if (!initialized) return output({ id, error: { code: -32601, message: 'Initialize required' } });
      if (method === 'ping') return output({ id, result: {} });
      if (method === 'tools/list') return output({ id, result: { tools: tools.specs } });
      if (method !== 'tools/call') return output({ id, error: { code: -32601, message: 'Method not found' } });
      void tools.call(params?.name, params?.arguments ?? {}, scopedPeerId(connection, String(id))).then(value => {
        output({ id, result: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: (value as {kind?: string}).kind === 'error' } });
      });
    }
    socket.setEncoding('utf8').on('data', data => {
      buffer += data;
      try {
        let i;
        while ((i = buffer.indexOf('\n')) >= 0 && !socket.destroyed) {
          handle(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
        }
      } catch { socket.destroy(); }
    });
  });
  server.maxConnections = 4;
  function close() { for (const s of sockets) s.destroy(); server.close(); rmSync(dir, { recursive: true, force: true }); }
  try { await new Promise<void>((resolve, reject) => server.once('error', reject).listen(path, resolve)); }
  catch (error) { close(); throw error; }
  return { dir, descriptor: { name: 'starchoir', command: process.execPath, args: ['-e', proxy, path], env: [{ name: 'STARCHOIR_PIPE_KEY', value: key }] }, close };
}
