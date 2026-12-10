import { readSync } from 'node:fs';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { ENTRY_PAGE, RECENT_SNIPPET, TRUNCATED_HINT } from '../protocol/src/tool-catalog.ts';
import { invalid, unavailable, type ArchiveQuery } from './archive-tools.ts';

const block = 64 * 1024, maxLine = 1024 * 1024;
type Line = { offset: number; end: number; raw?: string };
type Entry = { offset: number; id?: string; type?: string; role?: string; timestamp?: string; text: string };
const label = (s: unknown, max: number) => typeof s === 'string' && s.length <= max ? s : undefined;

// Yield whole lines in either direction. Even a single enormous base64/tool row
// costs at most maxLine + O(block); its raw bytes remain available by cursor.
async function* lines(fd: () => number, size: number, start: number, back: boolean): AsyncGenerator<Line> {
  let parts: Buffer[] = [], length = 0, edge = start, blocks = 0;
  function add(bytes: Buffer) {
    length += bytes.length;
    if (length > maxLine) parts = [];
    else if (bytes.length) parts.push(bytes);
  }
  function line(offset: number, end: number): Line {
    const raw = length > maxLine ? undefined : (parts.length === 1 ? parts[0] : Buffer.concat(back ? parts.reverse() : parts, length)).toString('utf8');
    parts = []; length = 0;
    return { offset, end, raw };
  }
  for (let pos = start; back ? pos > 0 : pos < size;) {
    if (++blocks % 16 === 0) await yieldTurn();
    const base = back ? Math.max(0, pos - block) : pos;
    const bytes = Buffer.allocUnsafe(back ? pos - base : Math.min(block, size - base));
    if (readSync(fd(), bytes, 0, bytes.length, base) !== bytes.length) throw Error();
    if (back) {
      let stop = bytes.length;
      while (stop) {
        const nl = bytes.lastIndexOf(10, stop - 1);
        add(bytes.subarray(nl + 1, stop));
        if (nl < 0) break;
        if (base + nl + 1 < edge) yield line(base + nl + 1, edge);
        edge = base + nl + 1; stop = nl;
      }
      pos = base;
    } else {
      let i = 0;
      while (i < bytes.length) {
        const nl = bytes.indexOf(10, i);
        add(bytes.subarray(i, nl < 0 ? bytes.length : nl));
        if (nl < 0) break;
        yield line(edge, base + nl + 1); edge = base + nl + 1; i = nl + 1;
      }
      pos += bytes.length;
    }
  }
  if (back ? edge > 0 : edge < size) yield line(back ? 0 : edge, back ? edge : size);
}

function decode({ raw, offset }: Line): Entry | undefined {
  if (!raw) return;
  let row;
  try { row = JSON.parse(raw); } catch { return; }
  if (!row || typeof row.type !== 'string') return;
  const content = row.message?.content;
  const text = row.type !== 'message' ? raw : typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n') : '';
  return { offset, type: label(row.type, 64), role: label(row.message?.role, 64), id: label(row.id, 256), timestamp: label(row.timestamp, 64), text };
}
function preview(entry: Entry, length: number, start = 0) {
  return { ...entry, text: entry.text.slice(start, start + length), truncated: start > 0 || entry.text.length > length };
}
function detail(line: Line) {
  const entry = decode(line);
  return entry ? preview(entry, 2048) : { offset: line.offset, error: line.raw === undefined ? 'oversized entry' : 'invalid entry' };
}

export async function piArchiveQuery(fd: () => number, size: number, query: Exclude<ArchiveQuery, { tool: 'read_source_archive' }>) {
  const entries = []; let skipped = 0;
  if (query.tool === 'read_source_entry') {
    const { id, offset, context = 0 } = query;
    if ((id === undefined) === (offset === undefined)) return invalid;
    if (offset !== undefined && (offset >= size || (offset && readByte(fd(), offset - 1) !== 10))) return invalid;
    for await (const target of lines(fd, size, offset ?? size, offset === undefined)) {
      if (id !== undefined && decode(target)?.id !== id) continue;
      if (context) {
        for await (const before of lines(fd, size, target.offset, true)) {
          entries.unshift(detail(before)); if (entries.length === context) break;
        }
      }
      // The target entry is paged in full; neighbors stay short previews.
      const full = decode(target), start = query.start ?? 0;
      entries.push(full ? { ...full, text: full.text.slice(start, start + ENTRY_PAGE), start, length: full.text.length, ...(start + ENTRY_PAGE < full.text.length ? { nextStart: start + ENTRY_PAGE } : {}) } : detail(target));
      if (context) {
        let count = 0;
        for await (const after of lines(fd, size, target.end, false)) {
          entries.push(detail(after)); if (++count === context) break;
        }
      }
      return { targetOffset: target.offset, entries };
    }
    return { kind: 'error', error: 'Entry not found in decodable records.' };
  }
  const search = query.tool === 'search_source_archive' ? query : undefined;
  const since = search?.since ? Date.parse(search.since) : -Infinity, until = search?.until ? Date.parse(search.until) : Infinity;
  if (since > until) return invalid;
  for await (const line of lines(fd, size, size, true)) {
    const e = decode(line);
    if (!e) { skipped++; continue; }
    let match = 0;
    if (search) {
      if ((search.role && search.role !== e.role) || (search.type && search.type !== e.type)) continue;
      if (search.since || search.until) {
        const time = Date.parse(e.timestamp ?? '');
        if (!(time >= since && time <= until)) continue;
      }
      match = e.text.indexOf(search.query); if (match < 0) continue;
    } else if (e.type !== 'message' || (e.role !== 'user' && e.role !== 'assistant') || !e.text) continue;
    entries.push(search ? preview(e, 768, Math.max(0, match - 96)) : preview(e, RECENT_SNIPPET));
    if (entries.length === (query.limit ?? 6)) break;
  }
  return { entries, skipped, ...(entries.some(entry => entry.truncated) ? { hint: TRUNCATED_HINT } : {}) };
}
function readByte(fd: number, at: number) {
  const b = Buffer.allocUnsafe(1);
  if (readSync(fd, b, 0, 1, at) !== 1) throw Error(unavailable.error);
  return b[0];
}
