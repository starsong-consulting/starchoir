/** Inspect only the bounded preview, never the full download. A truncated prefix may split a UTF-8 character. */
export async function isTextPreview(sample: Blob, truncated: boolean) {
  if (sample.type.startsWith('text/')) return true;
  if (sample.type.startsWith('image/')) return false;
  const bytes = await sample.arrayBuffer();
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated });
    return !/[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]/.test(text);
  } catch { return false; }
}
