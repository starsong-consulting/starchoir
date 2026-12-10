const IMAGE_EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/heic': 'heic', 'image/heif': 'heif', 'image/tiff': 'tiff' };
const MIME_BY_EXTENSION = new Map(Object.entries(IMAGE_EXTENSIONS).map(([mime, ext]) => [ext, mime]));
MIME_BY_EXTENSION.set('jpeg', 'image/jpeg'); MIME_BY_EXTENSION.set('tif', 'image/tiff');
export function imageTypeFromName(name: string) {
  return MIME_BY_EXTENSION.get(/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '') ?? '';
}
const isImageFile = (file: File) => file.type.startsWith('image/') || (!file.type && !!imageTypeFromName(file.name));

/** Some webviews only offer the legacy clipboard command. */
export async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) { try { await navigator.clipboard.writeText(text); return; } catch { /* Try the clipboard command. */ } }
  const area = document.createElement('textarea'); area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
  document.body.append(area); area.select();
  try { if (!document.execCommand?.('copy')) throw new Error('Could not write to the clipboard.'); } finally { area.remove(); }
}

// Clipboards that also carry plain text (spreadsheet cells, rich documents) paste as text.
interface ClipboardSource { getData?(type: string): string; items?: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }>; files?: ArrayLike<File> }
export function clipboardImages(data: ClipboardSource | null | undefined): File[] {
  if (!data) return [];
  let text = '';
  try { text = data.getData?.('text/plain') ?? ''; } catch { /* treat unreadable text as absent */ }
  if (text.trim() && !/^(?:content|file):\/\/\S+$/i.test(text.trim())) return [];
  const files: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file' || (item.type && !item.type.startsWith('image/'))) continue;
    const file = item.getAsFile(); if (file && isImageFile(file)) files.push(file);
  }
  if (!files.length) for (const file of Array.from(data.files ?? [])) if (isImageFile(file)) files.push(file);
  return files;
}

export async function readClipboardImages(): Promise<File[]> {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.read !== 'function') throw new Error('Clipboard image paste is not supported in this browser.');
  const items = await navigator.clipboard.read();
  const files: File[] = [];
  for (const item of items) {
    const type = item.types.find(value => value.startsWith('image/'));
    if (!type) continue;
    const blob = await item.getType(type);
    const ext = IMAGE_EXTENSIONS[type] ?? (type.slice(6).replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'png');
    files.push(new File([blob], `image.${ext}`, { type: blob.type || type, lastModified: Date.now() }));
  }
  return files;
}

async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to convert image for clipboard.');
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try { canvas.width = bitmap.width; canvas.height = bitmap.height; context.drawImage(bitmap, 0, 0); }
    finally { bitmap.close?.(); }
  } else {
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image(); element.onload = () => resolve(element); element.onerror = () => reject(new Error('Unable to decode image.')); element.src = url;
      });
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; context.drawImage(image, 0, 0);
    } finally { URL.revokeObjectURL(url); }
  }
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('Unable to encode image for clipboard.');
  return png;
}

export async function copyImageToClipboard(source: Blob | string) {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.write !== 'function' || typeof ClipboardItem !== 'function') {
    throw new Error('Copying images is not supported in this browser.');
  }
  const blob = typeof source === 'string' ? await fetch(source, { credentials: 'same-origin' }).then(response => { if (!response.ok) throw new Error('Could not read image.'); return response.blob(); }) : source;
  const png = await toPngBlob(blob);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

// Screenshot clipboards usually name every image "image.png"; give pasted files a recognizable, timestamped name.
export function pastedImageName(file: File, now = new Date()) {
  const original = file.name.trim();
  if (original && !/^image\.\w+$/i.test(original) && original.length <= 120 && !/[/\\\x00-\x1f\x7f]/.test(original)) return original;
  const mime = file.type || imageTypeFromName(original);
  const extension = IMAGE_EXTENSIONS[mime] ?? (mime.slice(6).replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'png');
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `pasted-image-${stamp}.${extension}`;
}

export function pastedImageFile(file: File, now = new Date()) {
  const name = pastedImageName(file, now);
  return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
}
