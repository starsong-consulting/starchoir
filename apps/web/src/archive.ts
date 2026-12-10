import { gunzipSync, unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

export type ArchiveKind = 'zip' | 'tar' | 'tgz' | 'gz';
export interface ArchiveEntry { path: string; rawName: string; size: number; isDir: boolean; offset?: number; }
export interface ParsedArchive { kind: ArchiveKind; entries: ArchiveEntry[]; extract: (entry: ArchiveEntry) => File; }

const MAX_ENTRIES = 4096;
const MAX_DECLARED_BYTES = 128 * 1024 * 1024;
const MAX_EXTRACT_BYTES = 16 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  pdf: 'application/pdf', html: 'text/html', htm: 'text/html', md: 'text/markdown', markdown: 'text/markdown',
  txt: 'text/plain', log: 'text/plain', csv: 'text/csv', json: 'application/json', xml: 'application/xml', yaml: 'text/yaml', yml: 'text/yaml',
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain', css: 'text/css', py: 'text/plain', rs: 'text/plain', go: 'text/plain', sh: 'text/plain', scad: 'text/plain',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4',
  zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', tgz: 'application/gzip',
};

export function archiveKind(name: string): ArchiveKind | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tgz';
  if (lower.endsWith('.tar')) return 'tar';
  if (lower.endsWith('.gz')) return 'gz';
  if (/\.(?:zip|jar|whl|epub|apk)$/.test(lower)) return 'zip';
  return undefined;
}

function guessMime(name: string) {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return MIME_BY_EXT[ext] ?? '';
}

function cleanPath(raw: string): string | undefined {
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!normalized) return undefined;
  const parts = normalized.split('/').filter(part => part && part !== '.');
  if (!parts.length || parts.some(part => part === '..')) return undefined;
  return parts.join('/');
}

function parseOctal(bytes: Uint8Array, start: number, length: number) {
  let text = '';
  for (let i = start; i < start + length; i++) {
    const c = bytes[i];
    if (c === 0) break;
    text += String.fromCharCode(c);
  }
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Number.parseInt(trimmed, 8) || 0;
}

function readTarString(bytes: Uint8Array, start: number, length: number) {
  let end = start;
  while (end < start + length && bytes[end] !== 0) end++;
  return new TextDecoder().decode(bytes.subarray(start, end));
}

function parseTarBuffer(bytes: Uint8Array): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  let offset = 0; let declared = 0; let nextLongName: string | undefined;
  while (offset + 512 <= bytes.length) {
    let empty = true;
    for (let i = 0; i < 512; i++) if (bytes[offset + i] !== 0) { empty = false; break; }
    if (empty) break;
    const rawName = readTarString(bytes, offset, 100);
    const size = parseOctal(bytes, offset + 124, 12);
    const typeFlag = bytes[offset + 156];
    const prefix = readTarString(bytes, offset + 345, 155);
    const dataOffset = offset + 512;
    const padded = Math.ceil(size / 512) * 512;
    if (size < 0 || dataOffset + size > bytes.length) throw new Error('Truncated TAR archive.');
    if (typeFlag === 76 /* 'L' GNU LongLink */) {
      nextLongName = readTarString(bytes, dataOffset, size);
    } else if (typeFlag === 120 /* 'x' PAX */) {
      const pax = new TextDecoder().decode(bytes.subarray(dataOffset, dataOffset + size));
      const match = /\d+ path=([^\n]+)\n/.exec(pax);
      if (match) nextLongName = match[1];
    } else {
      const fullName = nextLongName ?? (prefix ? `${prefix}/${rawName}` : rawName);
      nextLongName = undefined;
      const isDir = typeFlag === 53 /* '5' */ || fullName.endsWith('/');
      const isFile = typeFlag === 0 || typeFlag === 48 /* '0' */;
      if (isDir || isFile) {
        const path = cleanPath(fullName);
        if (path) {
          entries.push({ path, rawName: fullName, size: isDir ? 0 : size, isDir, offset: isDir ? undefined : dataOffset });
          declared += isDir ? 0 : size;
          if (entries.length > MAX_ENTRIES || declared > MAX_DECLARED_BYTES) throw new Error('Archive exceeds preview limits.');
        }
      }
    }
    offset = dataOffset + padded;
  }
  return entries;
}

export function parseArchive(name: string, data: ArrayBuffer): ParsedArchive {
  const kind = archiveKind(name);
  if (!kind) throw new Error('Unsupported archive format.');
  const bytes = new Uint8Array(data);
  if (kind === 'zip') {
    const entries: ArchiveEntry[] = [];
    let declared = 0;
    unzipSync(bytes, {
      filter: entry => {
        const isDir = entry.name.endsWith('/');
        const path = cleanPath(entry.name);
        if (path) {
          entries.push({ path, rawName: entry.name, size: entry.originalSize, isDir });
          declared += entry.originalSize;
          if (entries.length > MAX_ENTRIES || declared > MAX_DECLARED_BYTES) throw new Error('ZIP archive exceeds preview limits.');
        }
        return false;
      },
    });
    return {
      kind,
      entries,
      extract: entry => {
        if (entry.isDir) throw new Error('Cannot extract a folder.');
        if (entry.size > MAX_EXTRACT_BYTES) throw new Error('File inside archive is larger than 16 MiB. Download the archive to open it.');
        const extracted = unzipSync(bytes, { filter: candidate => candidate.name === entry.rawName });
        const content = extracted[entry.rawName];
        if (!content) throw new Error('Could not read file from ZIP archive.');
        const base = entry.path.split('/').at(-1) || 'file';
        return new File([content as BlobPart], base, { type: guessMime(base) });
      },
    };
  }
  if (kind === 'tar' || kind === 'tgz') {
    const tarBytes = kind === 'tgz' ? gunzipSync(bytes) : bytes;
    if (tarBytes.byteLength > MAX_DECLARED_BYTES) throw new Error('Archive exceeds preview limits.');
    const entries = parseTarBuffer(tarBytes);
    return {
      kind,
      entries,
      extract: entry => {
        if (entry.isDir || entry.offset === undefined) throw new Error('Cannot extract a folder.');
        if (entry.size > MAX_EXTRACT_BYTES) throw new Error('File inside archive is larger than 16 MiB. Download the archive to open it.');
        const slice = tarBytes.subarray(entry.offset, entry.offset + entry.size);
        const base = entry.path.split('/').at(-1) || 'file';
        return new File([slice as BlobPart], base, { type: guessMime(base) });
      },
    };
  }
  // Single .gz file
  const innerName = name.replace(/\.gz$/i, '') || 'file';
  const entry: ArchiveEntry = { path: innerName, rawName: innerName, size: bytes.byteLength, isDir: false };
  return {
    kind,
    entries: [entry],
    extract: () => {
      const content = gunzipSync(bytes);
      if (content.byteLength > MAX_EXTRACT_BYTES) throw new Error('Decompressed file is larger than 16 MiB. Download the archive to open it.');
      const base = innerName.split('/').at(-1) || 'file';
      return new File([content as BlobPart], base, { type: guessMime(base) });
    },
  };
}

export function listArchiveFolder(entries: ArchiveEntry[], parts: string[]) {
  const prefix = parts.length ? `${parts.join('/')}/` : '';
  const folders = new Set<string>();
  const files: { name: string; entry: ArchiveEntry }[] = [];
  for (const entry of entries) {
    if (!entry.path.startsWith(prefix)) continue;
    const rest = entry.path.slice(prefix.length);
    if (!rest) continue;
    const slash = rest.indexOf('/');
    if (slash >= 0) { folders.add(rest.slice(0, slash)); }
    else if (entry.isDir) { folders.add(rest); }
    else { files.push({ name: rest, entry }); }
  }
  return {
    folders: [...folders].sort((a, b) => a.localeCompare(b)),
    files: files.sort((a, b) => a.name.localeCompare(b.name)),
  };
}
