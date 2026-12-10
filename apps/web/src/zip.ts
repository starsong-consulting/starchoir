/** A ZIP archive built in the browser from files fetched through the existing authorized download route. Entries are stored, not compressed. */
export const MAX_ZIP_FILES = 500;
export const MAX_ZIP_BYTES = 1024 ** 3;

const table = (() => {
  const values = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; values[n] = c >>> 0; }
  return values;
})();
async function crc32(blob: Blob) {
  let crc = 0xffffffff; const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    for (let index = 0; index < value.length; index++) crc = table[(crc ^ value[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function dosTime(at: number) {
  const date = new Date(Math.max(at, Date.UTC(1980, 0, 1)));
  return { time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), day: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate() };
}
/** Entry names for a list of paths: the file name, with " (2)" before the extension where names repeat. */
export function zipNames(paths: readonly string[]) {
  const used = new Set<string>();
  return paths.map(path => {
    const base = path.split(/[\\/]/).filter(Boolean).at(-1) || 'file';
    const dot = base.lastIndexOf('.'); const stem = dot > 0 ? base.slice(0, dot) : base, extension = dot > 0 ? base.slice(dot) : '';
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} (${n})${extension}`;
    used.add(name.toLowerCase()); return name;
  });
}

export interface ZipEntry { name: string; blob: Blob; modified?: number }
export async function buildZip(entries: readonly ZipEntry[]) {
  if (entries.length > 0xffff) throw new Error('Too many files for one ZIP.');
  const encoder = new TextEncoder(); const parts: BlobPart[] = []; const central: Uint8Array[] = []; let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name), crc = await crc32(entry.blob), { time, day } = dosTime(entry.modified ?? Date.now());
    if (entry.blob.size >= 0xffffffff || offset >= 0xffffffff) throw new Error('A file is too large for a ZIP.');
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, day, true);
    local.setUint32(14, crc, true); local.setUint32(18, entry.blob.size, true); local.setUint32(22, entry.blob.size, true); local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true); header.setUint16(4, 20, true); header.setUint16(6, 20, true); header.setUint16(8, 0x0800, true); header.setUint16(10, 0, true); header.setUint16(12, time, true); header.setUint16(14, day, true);
    header.setUint32(16, crc, true); header.setUint32(20, entry.blob.size, true); header.setUint32(24, entry.blob.size, true); header.setUint16(28, name.length, true);
    header.setUint32(42, offset, true);
    parts.push(local.buffer, name, entry.blob);
    central.push(new Uint8Array(header.buffer), name);
    offset += 30 + name.length + entry.blob.size;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central as BlobPart[], end.buffer], { type: 'application/zip' });
}

/** Fetches each path through `/api/download` and saves them as one archive. Reports how many files were fetched. */
export async function downloadZip(session: string, paths: readonly string[], archive: string, progress?: (done: number) => void, signal?: AbortSignal) {
  if (!paths.length) return;
  if (paths.length > MAX_ZIP_FILES) throw new Error(`Select at most ${MAX_ZIP_FILES} files for one ZIP.`);
  const names = zipNames(paths); const entries: ZipEntry[] = []; let total = 0;
  for (const [index, path] of paths.entries()) {
    const response = await fetch(`/api/download?${new URLSearchParams({ session, path })}`, { credentials: 'same-origin', signal });
    if (!response.ok) throw new Error(`Could not read ${names[index]}.`);
    const blob = await response.blob(); total += blob.size;
    if (total > MAX_ZIP_BYTES) throw new Error('The selected files are larger than 1 GiB. Select fewer files.');
    const modified = Date.parse(response.headers.get('last-modified') ?? '');
    entries.push({ name: names[index], blob, ...(Number.isFinite(modified) ? { modified } : {}) });
    progress?.(index + 1);
  }
  const url = URL.createObjectURL(await buildZip(entries));
  const link = document.createElement('a'); link.href = url; link.download = `${archive.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_') || 'files'}.zip`;
  document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
