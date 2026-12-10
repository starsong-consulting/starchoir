import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_CONTENT_FRAME } from '../protocol/src/index.ts';

const PREFIX = 2048;
const PAGE = MAX_CONTENT_FRAME - 512;
function safeEnd(text: string, end: number) {
  return end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) ? end - 1 : end;
}

/** Only a prefix enters the coordinator capture. An unlinked host-private file lives as
 * long as the row does, including across socket reconnects, without a cleanup journal. */
export class NativeMessageBody {
  readonly startedAt = Date.now();
  private fd?: number;
  private prefix = '';
  private version = randomUUID();
  private length = 0;
  constructor(private dir: string) {}
  close() { if (this.fd !== undefined) closeSync(this.fd); this.fd = undefined; }
  append(text: string) {
    if (!text) return;
    if (this.fd === undefined && this.length + text.length > PREFIX) {
      const path = join(this.dir, `body-${randomUUID()}`);
      this.fd = openSync(path, 'wx+', 0o600); unlinkSync(path);
      this.write(this.prefix, 0);
    }
    if (this.fd !== undefined) this.write(text, this.length);
    if (this.length < PREFIX) {
      const start = this.prefix + text.slice(0, PREFIX + 1);
      this.prefix = start.slice(0, safeEnd(start, Math.min(start.length, PREFIX)));
    } else if (this.length === PREFIX && /[\uD800-\uDBFF]$/.test(this.prefix)) this.prefix = this.prefix.slice(0, -1);
    this.length += text.length;
  }
  private write(text: string, offset: number) {
    const buf = Buffer.from(text, 'utf16le');
    for (let n = 0; n < buf.length;) n += writeSync(this.fd!, buf, n, buf.length - n, offset * 2 + n);
  }
  private read(offset: number, length: number) {
    if (this.fd === undefined) return this.prefix.slice(offset, offset + length);
    const buf = Buffer.allocUnsafe(length * 2);
    for (let n = 0; n < buf.length;) {
      const count = readSync(this.fd, buf, n, buf.length - n, offset * 2 + n);
      if (!count) throw Error('Incomplete native message');
      n += count;
    }
    return buf.toString('utf16le');
  }
  // Codex's terminal snapshot can correct its deltas. Only invalidate readers on a rewrite.
  finish(text: string) {
    let matched = 0;
    while (matched < this.length && this.length <= text.length) {
      const size = Math.min(PAGE, this.length - matched);
      if (this.read(matched, size) !== text.slice(matched, matched + size)) break;
      matched += size;
    }
    if (matched !== this.length) { this.close(); this.prefix = ''; this.length = 0; this.version = randomUUID(); matched = 0; }
    this.append(text.slice(matched));
  }
  snapshot() {
    return { text: this.prefix, truncated: this.length > this.prefix.length, ...(this.fd === undefined ? {} : { body: { version: this.version, length: this.length } }) };
  }
  page(version: string, offset: number) {
    if (this.fd === undefined || this.version !== version || offset >= this.length) return null;
    return fit(this.read(offset, Math.min(PAGE + 1, this.length - offset)));
  }
}
function fit(chunk: string) {
  let end = Math.min(PAGE, chunk.length);
  // Leave room for the response envelope, including JSON escaping and multibyte text.
  while (Buffer.byteLength(JSON.stringify(chunk.slice(0, end))) > PAGE) end = Math.floor(end / 2);
  return chunk.slice(0, safeEnd(chunk, end));
}
/** A complete text the host already holds (a transcript entry), shown like a body file: the same prefix, the rest in pages. */
export function textBody(text: string, version: string) {
  const prefix = text.slice(0, safeEnd(text, Math.min(text.length, PREFIX)));
  return { text: prefix, truncated: text.length > prefix.length, ...(text.length > prefix.length ? { body: { version, length: text.length } } : {}) };
}
export function textPage(text: string, offset: number) {
  return offset >= text.length ? null : fit(text.slice(offset, offset + PAGE + 1));
}
