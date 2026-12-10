import { mkdir, realpath, stat } from 'node:fs/promises';
import { dirname, basename, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { directoryOperation, type DirectoryOperation, type DirectoryResult } from './launch-directory-schema.ts';

export async function inspectLaunchDirectory(operation: DirectoryOperation): Promise<DirectoryResult> {
  try {
    const input = directoryOperation.parse(operation); if (input.cwd !== '~' && !input.cwd.startsWith('~/') && !isAbsolute(input.cwd)) return { status: 'denied' }; const expanded = input.cwd === '~' ? homedir() : input.cwd.startsWith('~/') ? join(homedir(), input.cwd.slice(2)) : input.cwd; const path = resolve(expanded);
    if (path.length > 4096) return { status: 'denied' };
    let parent = path; const missing: string[] = [];
    for (;;) {
      let info;
      try { info = await stat(parent); }
      catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return { status: 'denied', path };
        const next = dirname(parent); if (next === parent || missing.length >= 128) return { status: 'denied', path };
        missing.unshift(basename(parent)); parent = next; continue;
      }
      if (!info.isDirectory()) return { status: 'not_directory', path, ancestor: parent, missing };
      const ancestor = await realpath(parent);
      if (!missing.length) return { status: 'exists', path: ancestor };
      if (!input.create) return { status: 'missing', path, ancestor, missing };
      try { await mkdir(path, { recursive: true }); const created = await realpath(path); if (!(await stat(created)).isDirectory()) return { status: 'not_directory', path }; return { status: 'exists', path: created }; }
      catch { return { status: 'uncertain', path }; }
    }
  } catch { return { status: 'denied' }; }
}
