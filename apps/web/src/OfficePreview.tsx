import React from 'react';
import { PdfViewer } from './PdfViewer.tsx';

const SAFE_LINK = /^(?:https?:|mailto:|#)/i;

/** Word .docx rendered in the page. Embedded HTML chunks stay off and links are limited to web and mail targets. */
export function DocxPreview({ blob }: { blob: Blob }) {
  const body = React.useRef<HTMLDivElement>(null); const styles = React.useRef<HTMLDivElement>(null);
  const [state, setState] = React.useState<'loading' | 'ready' | string>('loading');
  React.useEffect(() => {
    let alive = true; setState('loading');
    void (async () => {
      const { renderAsync } = await import('docx-preview');
      if (!alive || !body.current || !styles.current) return;
      body.current.replaceChildren(); styles.current.replaceChildren();
      await renderAsync(blob, body.current, styles.current, { className: 'docx', inWrapper: true, renderAltChunks: false, useBase64URL: true, ignoreLastRenderedPageBreak: true });
      if (!alive) return;
      for (const link of body.current.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href') ?? '';
        if (!SAFE_LINK.test(href)) link.removeAttribute('href'); else if (!href.startsWith('#')) { link.setAttribute('target', '_blank'); link.setAttribute('rel', 'noopener noreferrer'); }
      }
      setState('ready');
    })().catch(error => { if (alive) setState(error instanceof Error && error.message ? `Could not render this document: ${error.message}` : 'Could not render this document.'); });
    return () => { alive = false; };
  }, [blob]);
  return <div className="office-preview docx-preview">
    {state === 'loading' && <p role="status">Rendering document…</p>}
    {state !== 'loading' && state !== 'ready' && <p role="alert">{state} Download it to open it.</p>}
    <div ref={styles} hidden /><div ref={body} />
  </div>;
}

const MAX_ROWS = 2000, MAX_COLUMNS = 200;
const columnName = (index: number) => { let name = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name; return name; };

/** .xls/.xlsx as one table per sheet, with formatted cell values. */
export function SheetPreview({ blob }: { blob: Blob }) {
  const [book, setBook] = React.useState<{ names: string[]; rows: (index: number) => { cells: string[][]; rows: number; columns: number } }>();
  const [error, setError] = React.useState(''); const [sheet, setSheet] = React.useState(0);
  React.useEffect(() => {
    let alive = true; setBook(undefined); setError(''); setSheet(0);
    void (async () => {
      const XLSX = await import('xlsx');
      const workbook = XLSX.read(await blob.arrayBuffer(), { type: 'array', cellDates: true, dense: true });
      if (!alive) return;
      const cache = new Map<number, { cells: string[][]; rows: number; columns: number }>();
      setBook({ names: workbook.SheetNames, rows: index => {
        if (!cache.has(index)) {
          const ws = workbook.Sheets[workbook.SheetNames[index]];
          const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : undefined;
          const cells = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '', blankrows: true }).slice(0, MAX_ROWS).map(row => row.slice(0, MAX_COLUMNS).map(String));
          cache.set(index, { cells, rows: range ? range.e.r - range.s.r + 1 : 0, columns: range ? range.e.c - range.s.c + 1 : 0 });
        }
        return cache.get(index)!;
      } });
    })().catch(error => { if (alive) setError(error instanceof Error && error.message ? `Could not read this spreadsheet: ${error.message}` : 'Could not read this spreadsheet.'); });
    return () => { alive = false; };
  }, [blob]);
  if (error) return <p role="alert">{error} Download it to open it.</p>;
  if (!book) return <p role="status">Reading spreadsheet…</p>;
  const current = book.rows(sheet); const width = Math.min(MAX_COLUMNS, Math.max(0, ...current.cells.map(row => row.length)));
  return <div className="office-preview sheet-preview">
    {book.names.length > 1 && <div className="sheet-tabs" role="tablist" aria-label="Sheets">{book.names.map((name, index) => <button key={index} type="button" role="tab" aria-selected={index === sheet} onClick={() => setSheet(index)}>{name}</button>)}</div>}
    {current.cells.length ? <div className="sheet-scroll"><table>
      <thead><tr><th />{Array.from({ length: width }, (_, index) => <th key={index} scope="col">{columnName(index)}</th>)}</tr></thead>
      <tbody>{current.cells.map((row, index) => <tr key={index}><th scope="row">{index + 1}</th>{Array.from({ length: width }, (_, column) => <td key={column}>{row[column] ?? ''}</td>)}</tr>)}</tbody>
    </table></div> : <p>This sheet is empty.</p>}
    {(current.rows > MAX_ROWS || current.columns > MAX_COLUMNS) && <small className="sheet-limit">Showing the first {Math.min(current.rows, MAX_ROWS)} rows and {Math.min(current.columns, MAX_COLUMNS)} columns of {current.rows} × {current.columns}.</small>}
  </div>;
}

/** .doc and .rtf: the coordinator converts the bytes to PDF with LibreOffice. */
export function ConvertedPreview({ blob, name }: { blob: Blob; name: string }) {
  const [pdf, setPdf] = React.useState<Blob>(); const [error, setError] = React.useState('');
  React.useEffect(() => {
    const controller = new AbortController(); setPdf(undefined); setError('');
    void (async () => {
      const response = await fetch(`/api/convert-document?${new URLSearchParams({ name })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob, credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(typeof result.error === 'string' ? result.error : 'The document could not be converted.'); }
      setPdf(await response.blob());
    })().catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'The document could not be converted.'); });
    return () => controller.abort();
  }, [blob, name]);
  if (error) return <p role="alert">{error} Download it to open it.</p>;
  if (!pdf) return <p role="status">Converting document…</p>;
  return <PdfViewer blob={pdf} name={name} />;
}
