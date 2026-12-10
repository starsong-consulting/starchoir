import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { nativeTranscriptFile } from '../../../packages/pi-extension/src/source-archive.ts';

/** The first `cwd` a Claude transcript row records, or the one in a Codex rollout's session_meta line. */
export async function transcriptFileDirectory(file: string): Promise<string | undefined> {
  const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      let row: { cwd?: unknown; payload?: { cwd?: unknown } };
      try { row = JSON.parse(line); } catch { continue; }
      const cwd = typeof row.cwd === 'string' ? row.cwd : typeof row.payload?.cwd === 'string' ? row.payload.cwd : undefined;
      if (cwd?.startsWith('/')) return cwd;
    }
  } finally { lines.close(); }
  return undefined;
}

/** Where a conversation on this host ran: ccrider's index first, then the harness's own transcript. */
export async function transcriptDirectory(localId: string, indexed?: (localId: string) => Promise<string | undefined>): Promise<string | undefined> {
  const fromIndex = await indexed?.(localId).catch(() => undefined);
  if (fromIndex) return fromIndex;
  const file = nativeTranscriptFile(localId);
  return file ? transcriptFileDirectory(file).catch(() => undefined) : undefined;
}
