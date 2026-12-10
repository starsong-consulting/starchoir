interface DropItem { kind: string; getAsFile(): File | null; webkitGetAsEntry?: () => { isDirectory: boolean } | null }
export interface FileTransfer { types?: ArrayLike<string>; items?: ArrayLike<DropItem>; files?: ArrayLike<File> }
export function hasDraggedFiles(data: FileTransfer | null | undefined): boolean {
  return !!data && (Array.from(data.types ?? []).includes('Files') || Array.from(data.items ?? []).some(item => item.kind === 'file') || !!data.files?.length);
}
export function droppedFiles(data: FileTransfer): { files: File[]; skipped: number } {
  const items = Array.from(data.items ?? []).filter(item => item.kind === 'file');
  if (!items.length) return { files: Array.from(data.files ?? []), skipped: 0 };
  const files: File[] = []; let skipped = 0;
  for (const item of items) {
    try {
      if (item.webkitGetAsEntry?.()?.isDirectory) { skipped++; continue; }
      const file = item.getAsFile();
      if (file) files.push(file); else skipped++;
    } catch { skipped++; }
  }
  return { files, skipped };
}
