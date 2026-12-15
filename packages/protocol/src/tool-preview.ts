/** File tools display the end of their path. Other tools need the start of the command or query. */
export const isFileTool = (name: unknown) => typeof name === 'string' && /^(?:(?:read|write|edit)(?:_?file)?|multiedit|remote_read_file|view_image)$/i.test(name);

export function fileArgument(args: Record<string, unknown>) {
  const path = args.path ?? args.file_path ?? args.filePath;
  return typeof path === 'string' ? path.split(/\r?\n/, 1)[0].trim() : '';
}

export function toolArgumentPreview(name: unknown, args: unknown) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return;
  const record = args as Record<string, unknown>;
  if (isFileTool(name)) {
    const path = fileArgument(record);
    if (path) return path.length <= 160 ? path : `…${path.slice(-159).replace(/^[\uDC00-\uDFFF]/, '')}`;
  }
  for (const key of ['command', 'path', 'pattern', 'query', 'url', 'to', 'action']) {
    const value = record[key];
    if (typeof value !== 'string') continue;
    const line = value.split(/\r?\n/, 1)[0].replace(/\s+/g, ' ').trim();
    if (line) return line.slice(0, 160);
  }
}
