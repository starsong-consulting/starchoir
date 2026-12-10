import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import { duplexPair } from 'node:stream';
import { connect } from 'node:tls';
import { request } from 'node:https';
import { MAX_MEDIA_FRAME } from '../../protocol/src/index.ts';
export interface TailscaleOptions { socket: string; host?: string; binary?: string; }
export function tailscaleTls(url: URL, options: TailscaleOptions) {
  if (!['https:', 'wss:'].includes(url.protocol)) throw new Error('Tailscale transport requires TLS');
  const child = spawn(options.binary ?? '/usr/bin/tailscale', [`--socket=${options.socket}`, 'nc', options.host ?? url.hostname, url.port || '443'], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.resume();
  // Duplex.from({readable, writable}) synthesizes an AbortError when TLS closes the pipe early.
  const [socket, pipe] = duplexPair();
  child.stdout.pipe(pipe).pipe(child.stdin);
  const secure = connect({ socket, servername: url.hostname });
  const fail = (err: Error) => secure.destroy(err);
  child.stdin.on('error', fail); child.stdout.on('error', fail); pipe.on('error', fail);
  child.on('error', () => secure.destroy(new Error('Tailscale dial unavailable'))); child.on('exit', () => { if (!secure.destroyed) secure.destroy(); });
  secure.once('close', () => { socket.destroy(); pipe.destroy(); child.kill(); }); return secure;
}
export function tailscaleSocket(url: URL, options: TailscaleOptions) {
  return new WebSocket(url, { maxPayload: MAX_MEDIA_FRAME, perMessageDeflate: false, handshakeTimeout: 15_000, createConnection: () => tailscaleTls(url, options) });
}
export function tailscaleFetch(options: TailscaleOptions): typeof fetch {
  return async (input, init) => {
    if (!(input instanceof URL) || init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Unsupported enrollment request');
    return new Promise<Response>((resolve, reject) => {
      const req = request(input, { method: 'POST', headers: { ...Object.fromEntries(new Headers(init.headers)), Host: input.host }, createConnection: () => tailscaleTls(input, options), signal: init.signal ?? undefined }, res => {
        const chunks: Buffer[] = []; let size = 0;
        res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 4096) req.destroy(new Error('Enrollment response too large')); else chunks.push(chunk); });
        res.on('error', reject); res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500 })));
      });
      req.on('error', reject); req.end(init.body);
    });
  };
}
