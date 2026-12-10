import { spawn } from 'node:child_process';
import { Duplex } from 'node:stream';
import { connect } from 'node:tls';
import { request } from 'node:https';
import WebSocket from 'ws';
import { MAX_MEDIA_FRAME } from '../../protocol/src/index.ts';
export interface Relay { host: string; user: string; identity: string; knownHosts: string; }
export function relayTls(url: URL, relay: Relay) {
  if (!['https:', 'wss:'].includes(url.protocol)) throw new Error('Relay requires TLS');
  const child = spawn('/usr/bin/ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${relay.knownHosts}`, '-o', 'ConnectTimeout=10', '-i', relay.identity, `${relay.user}@${relay.host}`], { stdio: ['pipe', 'pipe', 'pipe'] }); child.stderr.resume();
  const stream = Duplex.from({ readable: child.stdout, writable: child.stdin }); const socket = connect({ socket: stream, servername: url.hostname }); child.on('error', () => socket.destroy(new Error('Relay unavailable'))); child.on('exit', () => { if (!socket.destroyed) socket.destroy(); }); socket.once('close', () => { stream.destroy(); child.kill(); }); return socket;
}
export function relaySocket(url: URL, relay: Relay) { return new WebSocket(url, { maxPayload: MAX_MEDIA_FRAME, perMessageDeflate: false, handshakeTimeout: 15000, createConnection: () => relayTls(url, relay) }); }
export function relayFetch(relay: Relay): typeof fetch {
  return async (input, init) => {
    if (!(input instanceof URL) || init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Unsupported enrollment operation');
    return new Promise<Response>((resolve, reject) => { const req = request(input, { method: 'POST', headers: { ...Object.fromEntries(new Headers(init.headers)), Host: input.host }, signal: init.signal ?? undefined, createConnection: () => relayTls(input, relay) }, res => { const chunks: Buffer[] = []; let size = 0; res.on('data', chunk => { size += chunk.length; if (size > 4096) req.destroy(new Error('Enrollment response too large')); else chunks.push(chunk); }); res.on('error', reject); res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500 }))); }); req.on('error', reject); req.end(init.body); });
  };
}
