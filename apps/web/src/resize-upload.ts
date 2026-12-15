const MAX_EDGE = 2048;
const MAX_BYTES = 4 * 1024 * 1024;
const RASTER_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** Prepare only pasted and dropped raster images. Failure leaves the original intact. */
export async function resizeUpload(file: File): Promise<File> {
  if (!RASTER_TYPES.has(file.type)) return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= MAX_EDGE && file.size <= MAX_BYTES) return file;
    const scale = Math.min(1, MAX_EDGE / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, file.type, 0.88));
    if (!blob || blob.type !== file.type || (longest <= MAX_EDGE && blob.size >= file.size)) return file;
    return new File([blob], file.name, { type: blob.type, lastModified: file.lastModified });
  } catch { return file; }
  finally { bitmap?.close(); }
}
