import React from 'react';
import { Callout, CommandButton, CommandCheck, Segmented } from './CommandControls.tsx';
import { PreviewTools } from './FilePreviewDialog.tsx';
import { delimitedRows, looksLikeHeader, prettyJson, RECORD_LIMIT } from './structured-data.ts';

import { configTree, type DataNode } from './config-tree.ts';

function Branch({ node, initial = false }: { node: DataNode; initial?: boolean }) {
  const [open, setOpen] = React.useState(initial);
  const label = node.label !== undefined && <span data-tone="key">{node.label}: </span>;
  if (!node.children) return <div>{label}<span data-tone={node.tone}>{node.text}</span></div>;
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary>{label}{node.text} ({node.children.length})</summary>
    {open && <div className="data-children">{node.children.map((child, i) => <Branch node={child} key={i} />)}</div>}</details>;
}

type Mode = 'preview' | 'source' | 'split';
const PAGE = 50, COLUMN_LIMIT = 100;
function TablePreview({ rows, truncated }: { rows: string[][]; truncated: boolean }) {
  const [header, setHeader] = React.useState(() => looksLikeHeader(rows[0]));
  const [page, setPage] = React.useState(0);
  const start = Number(header), count = Math.max(0, rows.length - start), columns = Math.max(0, ...rows.map(row => row.length));
  const width = Math.min(columns, COLUMN_LIMIT), names = Array.from({ length: width }, (_, i) => (header && rows[0]?.[i]) || `Column ${i + 1}`);
  const first = page * PAGE, end = Math.min(first + PAGE, count);
  function navigate(event: React.KeyboardEvent<HTMLTableElement>) {
    const cell = (event.target as Element).closest('td,th') as HTMLTableCellElement | null; if (!cell) return;
    const grid = event.currentTarget.rows, r = (cell.parentElement as HTMLTableRowElement).rowIndex, c = cell.cellIndex;
    const target = event.key === 'ArrowDown' ? grid[r + 1]?.cells[c] : event.key === 'ArrowUp' ? grid[r - 1]?.cells[c]
      : event.key === 'ArrowRight' ? grid[r].cells[c + 1] : event.key === 'ArrowLeft' ? grid[r].cells[c - 1]
      : event.key === 'Home' ? grid[r].cells[0] : event.key === 'End' ? grid[r].cells[width - 1] : undefined;
    if (target) { event.preventDefault(); target.focus(); }
  }
  return <section className="data-table"><label className="data-header-toggle"><CommandCheck checked={header} onChange={event => { setHeader(event.target.checked); setPage(0); }} />First row is a header</label>
    {truncated && <Callout>Preview limited to the first {rows.length} complete records (up to {RECORD_LIMIT}). Download for all records.</Callout>}
    {columns > width && <Callout>Showing the first {width} of {columns} columns.</Callout>}
    {count > PAGE && <div className="data-pages"><CommandButton size="sm" disabled={!page} onClick={() => setPage(page - 1)}>Previous</CommandButton> Rows {first + 1} to {end} of {count} <CommandButton size="sm" disabled={end >= count} onClick={() => setPage(page + 1)}>Next</CommandButton></div>}
    <div className="data-grid"><table aria-label="File data" onKeyDown={navigate}><thead><tr>{names.map((name, i) => <th key={i} scope="col" tabIndex={i ? -1 : 0}>{name}</th>)}</tr></thead>
      <tbody>{rows.slice(start + first, start + end).map((row, i) => <tr key={first + i}>{names.map((_, c) => <td key={c} tabIndex={-1}>{row[c] ?? ''}</td>)}</tr>)}</tbody></table></div>
  </section>;
}

export function StructuredPreview({ format, text, partial, view, choose }: { format: string; text: string; partial: boolean; view?: Mode; choose?: (mode: Mode) => void }) {
  const [local, setLocal] = React.useState<Mode>('preview'); const mode = view ?? local;
  const table = format === 'csv' || format === 'tsv';
  const jsonLines = format === 'jsonl' || format === 'ndjson';
  const parsed = React.useMemo(() => table ? delimitedRows(text, format === 'csv' ? ',' : '\t', partial) : format === 'json' || jsonLines ? prettyJson(text, jsonLines, partial) : configTree(format, text, partial), [table, format, jsonLines, partial, text]);
  const source = <pre className="data-source">{text}</pre>;
  const formatted = 'rows' in parsed ? <TablePreview rows={parsed.rows} truncated={parsed.truncated} /> : <section className="data-json" aria-label={`${format.toUpperCase()} sections`}>{parsed.nodes.map((node, i) => <Branch node={node} initial={parsed.nodes.length === 1} key={i} />)}</section>;
  return <><PreviewTools><Segmented size="sm" label={`${format.toUpperCase()} view`} value={mode} onChange={choose ?? setLocal} options={[{ value: 'source', label: 'Source' }, { value: 'preview', label: table ? 'Table' : 'Formatted' }, { value: 'split', label: 'Both' }]} /></PreviewTools>
    {partial && <Callout>Only the first 64 KiB were read. Download for the complete file.</Callout>}
    {parsed.error && <Callout tone="warn">{parsed.error} Showing source.</Callout>}
    {parsed.error || mode === 'source' || (partial && !table && !jsonLines) ? source : mode === 'split' ? <div className="markdown-split">{source}{formatted}</div> : formatted}
  </>;
}
