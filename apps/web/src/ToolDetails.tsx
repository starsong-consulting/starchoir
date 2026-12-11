import React from 'react';
import type { ContentRow } from '../../../packages/protocol/src/index.ts';
import { PLOT_TOOL, parsePlotSpec } from '../../../packages/protocol/src/plot.ts';
import { GraphView } from './GraphView.tsx';
export type ToolRow = Extract<ContentRow, { kind: 'tool' }>;
type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => !!value && typeof value === 'object' && !Array.isArray(value);
export function parseToolJson(text: string): { value: unknown } | undefined {
  if (!text.trim()) return undefined;
  try { return { value: JSON.parse(text) }; } catch { return undefined; }
}
export function toolArguments(text: string): RecordValue | undefined {
  const parsed = parseToolJson(text);
  return parsed && record(parsed.value) ? parsed.value : undefined;
}
const labels: Record<string, string> = {
  cwd: 'Working directory', workdir: 'Working directory', path: 'Path', file_path: 'Path',
  command: 'Command', pattern: 'Pattern', query: 'Search', offset: 'Start line', limit: 'Limit',
  exitCode: 'Exit code', exit_code: 'Exit code', returncode: 'Exit code', stdout: 'Standard output', stderr: 'Standard error', durationMs: 'Duration (ms)', timeout: 'Timeout (seconds)',
  timeout_ms: 'Timeout (ms)', oldText: 'Before', newText: 'After', caseSensitive: 'Case sensitive',
};
function label(key: string) { return labels[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').replace(/^./, value => value.toUpperCase()); }
function primitive(value: unknown) { return value === null || ['string', 'number', 'boolean'].includes(typeof value); }
function scalar(value: unknown) { return value === null ? '—' : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value); }
function limitNotice() { return <small className="tool-limit">Preview limited. Open Raw data for the captured value.</small>; }
function structured(value: unknown, budget: { left: number }, depth = 0): React.ReactNode {
  if (budget.left-- <= 0 || depth > 4) return limitNotice();
  if (primitive(value)) return typeof value === 'string' && (value.includes('\n') || value.length > 160) ? <pre>{value}</pre> : <span>{scalar(value)}</span>;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="muted">Empty list</span>;
    const rows = value.slice(0, Math.min(30, Math.max(0, budget.left)));
    const columns = rows.every(record) ? [...new Set(rows.flatMap(row => Object.keys(row)))] : [];
    if (columns.length && columns.length <= 8 && rows.every(row => Object.values(row).every(primitive)) && rows.length * columns.length <= budget.left) {
      budget.left -= rows.length * columns.length;
      return <><div className="tool-table"><table><thead><tr>{columns.map(key => <th key={key}>{label(key)}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{columns.map(key => <td key={key}>{key in row ? scalar(row[key]) : '—'}</td>)}</tr>)}</tbody></table></div>{rows.length < value.length && limitNotice()}</>;
    }
    return <><ol className="tool-values">{rows.map((item, index) => <li key={index}>{structured(item, budget, depth + 1)}</li>)}</ol>{rows.length < value.length && limitNotice()}</>;
  }
  if (record(value)) {
    const entries = Object.entries(value); const shown = entries.slice(0, Math.min(24, Math.max(0, budget.left)));
    if (!entries.length) return <span className="muted">No fields</span>;
    return <><dl className="tool-fields">{shown.map(([key, item]) => <React.Fragment key={key}><dt>{label(key)}</dt><dd>{key === 'diff' && typeof item === 'string' ? <Diff text={item} /> : /json$/i.test(key) && typeof item === 'string' && parseToolJson(item) ? structured(parseToolJson(item)!.value, budget, depth + 1) : depth > 0 && !primitive(item) ? <details className="tool-nested"><summary>{Array.isArray(item) ? `${item.length} items` : 'Show fields'}</summary>{structured(item, budget, depth + 1)}</details> : structured(item, budget, depth + 1)}</dd></React.Fragment>)}</dl>{shown.length < entries.length && limitNotice()}</>;
  }
  return <span>{String(value)}</span>;
}
/** A message whose whole text is a JSON object or list, such as a form answer an agent passed on. */
export function jsonMessage(text: string): { value: unknown } | undefined {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed) || !/[\]}]$/.test(trimmed)) return undefined;
  const parsed = parseToolJson(trimmed);
  return parsed && typeof parsed.value === 'object' && parsed.value !== null ? parsed : undefined;
}
/** Fields and tables for a JSON message; an ask_form answer ({action, values}) leads with what was chosen. */
export function JsonMessage({ value }: { value: unknown }) {
  const form = record(value) && typeof value.action === 'string' && record(value.values) ? value as { action: string; values: RecordValue } : undefined;
  return <div className="json-message">{form ? <><p className="json-message-lead">{form.action === 'submit' ? 'Form submitted' : `Form answered: ${label(form.action)}`}</p>{structured(form.values, { left: 240 })}</> : structured(value, { left: 240 })}</div>;
}
function Diff({ text }: { text: string }) {
  return <pre className="tool-diff">{text.split('\n').map((line, index) => <span key={index} data-change={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : line.startsWith('@@') ? 'context' : undefined}>{line}{'\n'}</span>)}</pre>;
}
function ParsedValue({ text, empty }: { text: string; empty: string }) {
  if (!text) return <p className="tool-empty">{empty}</p>;
  const parsed = parseToolJson(text);
  return parsed ? <>{structured(parsed.value, { left: 240 })}</> : <pre>{text}</pre>;
}
function Arguments({ row }: { row: ToolRow }) {
  const args = toolArguments(row.input);
  if (!args) return <ParsedValue text={row.input} empty="No arguments." />;
  const kind = row.name.split('.').at(-1);
  const remaining = { ...args }; const sections: React.ReactNode[] = [];
  if (kind === 'bash' && typeof args.command === 'string') {
    sections.push(<div className="tool-command" key="command"><span aria-hidden="true">$</span><pre>{args.command}</pre></div>); delete remaining.command;
  }
  if (kind === 'write' && typeof args.content === 'string') {
    sections.push(<section key="content"><h5>File content</h5><pre>{args.content}</pre></section>); delete remaining.content;
  }
  if (kind === 'edit') {
    const changes = Array.isArray(args.edits) ? args.edits : 'oldText' in args && 'newText' in args ? [{ oldText: args.oldText, newText: args.newText }] : undefined;
    if (changes?.length && changes.every(change => record(change) && typeof change.oldText === 'string' && typeof change.newText === 'string' && Object.keys(change).every(key => key === 'oldText' || key === 'newText'))) {
      sections.push(<section className="tool-edits" key="changes"><h5>Requested changes · {changes.length}</h5>{changes.slice(0, 20).map((change, index) => <div className="tool-edit" key={index}><div><h6>Before</h6><pre>{change.oldText || '(empty)'}</pre></div><div><h6>After</h6><pre>{change.newText || '(empty)'}</pre></div></div>)}{changes.length > 20 && limitNotice()}</section>);
      if (Array.isArray(args.edits)) delete remaining.edits; else { delete remaining.oldText; delete remaining.newText; }
    }
  }
  return <>{Object.keys(remaining).length > 0 && structured(remaining, { left: 160 })}{sections}{!sections.length && !Object.keys(remaining).length && <p className="tool-empty">No arguments.</p>}</>;
}
export function ToolDetails({ row }: { row: ToolRow }) {
  const [raw, setRaw] = React.useState(false);
  const graph = React.useMemo(() => row.name === PLOT_TOOL && row.state === 'success' ? parsePlotSpec(row.input) : undefined, [row.name, row.state, row.input]);
  if (graph) return <GraphView spec={graph} />;
  return <div className="tool-details"><section><h4>Arguments</h4><Arguments row={row} /></section>{!!row.output && <section><h4>Output</h4><ParsedValue text={row.output} empty="No text output." /></section>}{row.details && <section><h4>Result details</h4><ParsedValue text={row.details} empty="No additional details." /></section>}<details className="tool-raw" onToggle={event => setRaw(event.currentTarget.open)}><summary>Raw data</summary>{raw && <><h5>Arguments</h5><pre>{row.input || '(none)'}</pre><h5>Output</h5><pre>{row.output || '(none)'}</pre>{row.details && <><h5>Result details</h5><pre>{row.details}</pre></>}</>}</details></div>;
}
