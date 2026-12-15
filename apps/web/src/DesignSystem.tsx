import React from 'react';

export type Tone = 'neutral' | 'info' | 'success' | 'warn' | 'danger' | 'attention';

/** A section owns the label for its region. Counts stay separate from the title. */
export function Section({ title, count, tools, children, className = '' }: React.PropsWithChildren<{
  title: string; count?: number; tools?: React.ReactNode; className?: string;
}>) {
  const id = React.useId();
  return <section aria-labelledby={id} className={`ui-section ${className}`}>
    <header className="ui-section-head"><h3 id={id}>{title}</h3>{count !== undefined && <span className="ui-total">{count}</span>}
      {tools && <div className="ui-tools">{tools}</div>}
    </header>
    {children}
  </section>;
}

/** Use for a result in a list. A live session state has its own StatusDot. */
export function Outcome({ tone, children }: React.PropsWithChildren<{ tone: Tone }>) {
  return <span className="ui-outcome" data-tone={tone}>{children}</span>;
}

export function RecordRow({ title, meta, status, action, children }: React.PropsWithChildren<{
  title: React.ReactNode; meta?: React.ReactNode; status?: React.ReactNode; action?: React.ReactNode;
}>) {
  return <div className="ui-record">
    <div className="ui-record-info"><strong>{title}</strong>{meta && <div className="ui-meta">{meta}</div>}</div>
    {status && <div className="ui-record-status">{status}</div>}{action && <div className="ui-tools">{action}</div>}
    {children && <div className="ui-record-detail">{children}</div>}
  </div>;
}

export function Facts({ entries }: { entries: [string, React.ReactNode][] }) {
  return <dl className="ui-facts">{entries.map(([term, value]) => value != null && value !== '' &&
    <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>;
}

export function DataTable<T>({ label, columns, rows, rowKey }: {
  label: string; rows: T[]; rowKey: (row: T) => string | number;
  columns: { title: string; width?: string; cell: (row: T) => React.ReactNode }[];
}) {
  return <div className="ui-table-wrap"><table className="ui-table" aria-label={label} role="table">
    <colgroup>{columns.map(col => <col key={col.title} style={{ width: col.width }} />)}</colgroup>
    <thead role="rowgroup"><tr role="row">{columns.map(col => <th key={col.title} scope="col" role="columnheader">{col.title}</th>)}</tr></thead>
    <tbody role="rowgroup">{rows.map(row => <tr key={rowKey(row)} role="row">{columns.map(col => <td role="cell" key={col.title}>
      <span className="ui-cell-label" aria-hidden="true">{col.title}</span><div>{col.cell(row)}</div>
    </td>)}</tr>)}</tbody>
  </table></div>;
}
