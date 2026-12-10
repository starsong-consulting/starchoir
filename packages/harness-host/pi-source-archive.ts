import { type ArchiveQuery, unavailable } from './archive-tools.ts';
import { piArchiveQuery } from './pi-archive-query.ts';
import { openIndexedSnapshot } from './indexed-archive-query.ts';
import { closeSync, constants, copyFileSync, mkdtempSync, rmSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { Command } from '../protocol/src/index.ts';
import { nativeIdentity, nativeSessionId } from '../protocol/src/native-harness.ts';
import { archivePageSize } from '../protocol/src/tool-catalog.ts';
import { indexedArchive, type Archive, type ArchiveResolution } from '../pi-extension/src/source-archive.ts';

type PiSource = NonNullable<Command['archiveLookup']>['piSource'];
const timestamp = /^\d{4}-\d\d-\d\dT\d\d[:-]\d\d[:-]\d\d(?:[.-]\d+)?Z$/;

export type SelectedArchive = Archive & { query(q: ArchiveQuery): unknown; dispose(): void };
export function resolveHostArchive(id: string, cwd: string, source?: PiSource, forMcp = true): ArchiveResolution<SelectedArchive> {
  if (nativeIdentity(id)) {
    if (forMcp) return openIndexedSnapshot(id);
    const result = indexedArchive(id);
    return 'error' in result ? result : { archive: { ...result.archive, query: () => unavailable, dispose() {} } };
  }
  const invalid = { error: 'rejected_archive_source' } as const;
  if (!source || cwd !== source.cwd || !isAbsolute(cwd) || !nativeSessionId.safeParse(id).success) return invalid;
  const { sessionFile } = source;
  const project = `--${cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`;
  const directory = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'), 'sessions', project);
  const file = basename(sessionFile), suffix = `_${id}.jsonl`;
  if (dirname(sessionFile) !== directory || !file.endsWith(suffix) || !timestamp.test(file.slice(0, -suffix.length))) return invalid;

  let fd: number | undefined;
  try {
    if (realpathSync(sessionFile) !== sessionFile) return invalid;
    fd = openSync(sessionFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const version = fstatSync(fd, { bigint: true }).ctimeNs;
    const stat = fstatSync(fd), current = lstatSync(sessionFile);
    if (stat.dev !== current.dev || stat.ino !== current.ino || realpathSync(sessionFile) !== sessionFile || !stat.isFile() ||
        stat.nlink !== 1 || stat.uid !== process.getuid?.() || stat.mode & 0o022 || !Number.isSafeInteger(stat.size)) return invalid;
    if (!stat.size) return { error: 'rejected_archive_empty' };
    const header = Buffer.alloc(Math.min(stat.size, 16 * 1024));
    const end = header.subarray(0, readSync(fd, header, 0, header.length, 0)).indexOf(10);
    if (end < 0) return invalid;
    const metadata = JSON.parse(header.toString('utf8', 0, end));
    if (metadata.type !== 'session' || metadata.id !== id || metadata.cwd !== cwd) return invalid;
    if (end + 1 === stat.size) return { error: 'rejected_archive_empty' };

    // A pinned inode and EOF alone would still expose in-place edits. Clone
    // the verified descriptor (kernel copy on non-CoW filesystems), then keep
    // only a read descriptor, never a discoverable path to the private copy.
    if (forMcp) {
      const dir = mkdtempSync(join(tmpdir(), 'starchoir-source-')), copy = join(dir, 'snapshot');
      try {
        copyFileSync(`/dev/fd/${fd}`, copy, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
        if (fstatSync(fd, { bigint: true }).ctimeNs !== version) return invalid;
        closeSync(fd); fd = undefined;
        fd = openSync(copy, constants.O_RDONLY);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    let selected: number | undefined = fd;
    fd = undefined;
    function page(offset: number, size = archivePageSize()) {
      const unavailable = { kind: 'error', error: 'Pi source page unavailable.' } as const;
      if (selected === undefined || !Number.isSafeInteger(offset) || offset < 0 || offset > stat.size) return unavailable;
      const bytes = Buffer.alloc(Math.min(size + 1, stat.size - offset));
      try {
        if (fstatSync(selected).size < stat.size || readSync(selected, bytes, 0, bytes.length, offset) !== bytes.length) return unavailable;
        let end = Math.min(size, bytes.length);
        // Leave a split UTF-8 code point for the next byte-offset page.
        while (end && (bytes[end] & 0xc0) === 0x80) end--;
        if (!end && bytes.length) return unavailable;
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, end));
        return offset + end < stat.size ? { text, nextOffset: offset + end } : { text };
      } catch { return unavailable; }
    }
    return { archive: { sessionFile, size: stat.size, page,
      async query(q) {
        if (selected === undefined || !forMcp) return unavailable;
        if (q.tool === 'read_source_archive') return page(q.offset ?? 0, archivePageSize(q.size));
        try {
          const result = await piArchiveQuery(() => {
            if (selected === undefined) throw Error();
            return selected;
          }, stat.size, q);
          return selected === undefined ? unavailable : result;
        } catch { return unavailable; }
      },
      dispose() { if (selected !== undefined) { closeSync(selected); selected = undefined; } },
    } };
  } catch { return invalid; }
  finally { if (fd !== undefined) closeSync(fd); }
}
