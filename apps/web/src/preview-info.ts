const LABELS: Record<string, string> = { jpg: 'JPEG', jpeg: 'JPEG', tif: 'TIFF', tiff: 'TIFF', svg: 'SVG', mp4: 'MP4', m4v: 'MP4', m4a: 'M4A', mov: 'MOV', webm: 'WebM', mkv: 'MKV', ogv: 'Ogg video', ogg: 'Ogg', oga: 'Ogg', opus: 'Opus', mp3: 'MP3', wav: 'WAV', flac: 'FLAC', aac: 'AAC' };
/** The file format as its extension names it: "PNG", "JPEG", "WebM". */
export function formatLabel(name: string) {
  const extension = /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase();
  return extension ? LABELS[extension] ?? extension.toUpperCase() : undefined;
}
export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return undefined;
  const units = ['B', 'KB', 'MB', 'GB']; let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${unit && value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
export function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  const total = Math.round(seconds), hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), rest = total % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${minutes}:${String(rest).padStart(2, '0')}`;
}
/** Joins the facts that are known, in order, with a middle dot. */
export const joinInfo = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(' · ');
/** Format and size of a file for the preview header. */
export const fileDetails = (name: string, size?: number) => joinInfo(formatLabel(name), size ? formatBytes(size) : undefined);
