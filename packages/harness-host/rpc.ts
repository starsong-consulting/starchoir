import { spawn } from 'node:child_process';

type Obj = Record<string, any>;
export class UnsupportedMethod extends Error {}
/** A JSON-RPC error reply. detail is the harness's own message, bounded and without control characters. */
export class RpcError extends Error {
  constructor(readonly code: unknown, readonly detail: string) { super('Harness rejected request'); }
}
/** Private stdio. Losing the pipe never means that a request was not delivered. */
export function rpc(executable: string, args: string[], cwd: string, event: (method: string, params: Obj, answer?: (result: Obj) => void, requestId?: string | number) => void, lost: () => void, env?: Record<string, string>) {
  const child = spawn(executable, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'], ...(env ? { env: { ...process.env, ...env } } : {}) });
  const exited = new Promise<void>(resolve => child.once('close', () => resolve()));
  let seq = 0, ended = false, buffer = '';
  const pending = new Map<number, { resolve: (x: Obj) => void; reject: (x: Error) => void; timer?: NodeJS.Timeout }>();
  function close() {
    if (ended) return;
    ended = true; child.kill();
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('Harness disconnected')); }
    pending.clear(); lost();
  }
  function send(obj: Obj) {
    if (ended) throw new Error('Harness disconnected');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n', error => { if (error) close(); });
  }
  child.on('error', close).on('close', close); child.stdin.on('error', close); child.stdout.on('end', close).on('error', close).setEncoding('utf8');
  child.stdout.on('data', (s: string) => {
    buffer += s;
    try {
      let cut;
      while (!ended && (cut = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, cut); buffer = buffer.slice(cut + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (typeof m.method === 'string') event(m.method, m.params ?? {}, m.id == null ? undefined : result => send({ id: m.id, result }), m.id);
        else {
          const p = pending.get(m.id);
          if (!p) continue;
          clearTimeout(p.timer); pending.delete(m.id);
          if (m.error?.code === -32601) p.reject(new UnsupportedMethod('Method not found'));
          else if (m.error) p.reject(new RpcError(m.error.code, typeof m.error.message === 'string' ? m.error.message.replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 500) : ''));
          else if (!m.result || typeof m.result !== 'object') p.reject(new Error('Harness rejected request'));
          else p.resolve(m.result);
        }
      }
    } catch { close(); }
  });
  return { close, exited, notify: (method: string, params: Obj) => send({ method, params }),
    call(method: string, params: Obj, timeout: number | AbortSignal = 20_000) {
      return new Promise<Obj>((resolve, reject) => {
        const id = ++seq;
        if (typeof timeout === 'number') {
          send({ id, method, params }); pending.set(id, { resolve, reject, timer: timeout ? setTimeout(close, timeout) : undefined });
        } else {
          // Stop waiting for this response without disconnecting an in-flight turn.
          timeout.throwIfAborted(); send({ id, method, params });
          const abort = () => { pending.delete(id); reject(new Error('Request wait cancelled')); };
          timeout.addEventListener('abort', abort, { once: true });
          const cleanup = () => timeout.removeEventListener('abort', abort);
          pending.set(id, { resolve: value => { cleanup(); resolve(value); }, reject: error => { cleanup(); reject(error); } });
        }
      });
    },
  };
}
