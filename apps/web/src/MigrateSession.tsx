import { useEffect, useId, useRef, useState } from 'react';
import type { MigrationResult } from '../../../packages/protocol/src/migration.ts';
interface Status { id: string; status: string; progress: number; preview?: MigrationResult; error?: string; machine?: string; cwd?: string; }
interface Props { session: string; machine: string; enabled: boolean; ready: boolean; suggestedPaths?: string[]; targets: { id: string; label: string; migration?: boolean }[]; call: (method: string, body: unknown) => Promise<Status>; onRequest: (id: string) => void; }
const selection = (paths?: string[]) => paths?.length === 0 ? 'history' : !paths || paths.length === 1 && paths[0] === '.' ? 'all' : 'paths';
export function MigrateSession({ session, machine, enabled, ready, suggestedPaths, targets, call, onRequest }: Props) {
  const destinations = targets.filter(target => target.id !== machine && target.migration);
  const id = useId(); const edited = useRef(false);
  const [destination, setDestination] = useState(''); const [cwd, setCwd] = useState('');
  const [paths, setPaths] = useState(suggestedPaths?.join('\n') ?? '.'); const [include, setInclude] = useState(selection(suggestedPaths));
  const [status, setStatus] = useState<Status>(); const [sending, setSending] = useState(false); const [notice, setNotice] = useState('');
  useEffect(() => { if (!status && !edited.current && suggestedPaths) { setPaths(suggestedPaths.join('\n')); setInclude(selection(suggestedPaths)); } }, [suggestedPaths?.join('\n')]);
  const callRef = useRef(call); callRef.current = call;
  const key = `pi-migration/${session}`;
  useEffect(() => {
    let alive = true; let saved: string | null = null;
    try { saved = window.localStorage.getItem(key); } catch { /* Storage is optional for migration status. */ }
    if (saved) void callRef.current('migration-status', { id: saved }).then(result => { if (alive) { setStatus(result); if (result.machine) setDestination(result.machine); if (result.cwd) setCwd(result.cwd); } }, () => {});
    return () => { alive = false; };
  }, [key]);
  useEffect(() => {
    if (!status || !['transferring', 'previewing'].includes(status.status)) return;
    let alive = true; let waiting = false;
    const timer = setInterval(() => {
      if (waiting) return; waiting = true;
      void callRef.current('migration-status', { id: status.id }).then(result => { if (alive) setStatus(result); }, () => { if (alive) setNotice('Lost touch. Check migration status before starting another copy.'); }).finally(() => { waiting = false; });
    }, 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [status?.id, status?.status]);
  if (!enabled) return <section className="sheet-section"><h3>Move session</h3><p className="muted">Reload the source and destination extensions to enable migration.</p></section>;
  const locked = sending || !!status; const connected = destinations.some(target => target.id === destination);
  const chosen = include === 'history' ? [] : include === 'all' ? ['.'] : paths.split('\n').map(value => value.trim()).filter(Boolean);
  const valid = ready && connected && !!cwd.trim() && (include !== 'paths' || chosen.length > 0);
  const stage = !status ? 0 : ['previewing', 'ready'].includes(status.status) ? 1 : 2;
  const target = status?.machine ?? destination; const directory = status?.cwd ?? cwd;
  return <section className="sheet-section migration-section"><h3>Move session</h3><p className="muted">Copy conversation history and optional workspace files to another machine. The source stays intact.</p>
    <ol className="migration-steps" aria-label="Migration steps">{['Prepare', 'Review', 'Move'].map((label, index) => <li key={label} aria-current={stage === index ? 'step' : undefined}><span>{index + 1}</span>{label}</li>)}</ol>
    <form hidden={!!status} onSubmit={async event => {
      event.preventDefault(); if (!valid || sending || status) return;
      setSending(true); setNotice(''); const request = crypto.randomUUID();
      try {
        const result = await call('migration-preview', { id: request, session, machine: destination, cwd, paths: chosen });
        setStatus(result); try { window.localStorage.setItem(key, request); } catch { /* The mounted form retains status without storage. */ }
      } catch { setNotice('Preview unavailable. Check that both clients are connected, the source is idle, and paths are inside its workspace.'); }
      finally { setSending(false); }
    }}>
      <fieldset><legend>Destination</legend>
        <label>Machine<select aria-label="Migration destination" value={destination} disabled={locked} onChange={event => setDestination(event.target.value)}><option value="">Choose a connected machine...</option>{destination && !connected && <option value={destination}>Destination unavailable</option>}{destinations.map(target => <option key={target.id} value={target.id}>{target.label}</option>)}</select></label>
        {!destinations.length && <p className="muted">No other migration-capable machine is connected.</p>}
        <label>New directory<input aria-label="Migration directory" value={cwd} disabled={locked} placeholder="~/src/project-copy" autoComplete="off" onChange={event => setCwd(event.target.value)} required /></label>
        <small className="muted">Use a new directory. Its parent must already exist.</small>
      </fieldset>
      <fieldset><legend>What to copy</legend><p className="muted">The complete conversation history is always included.</p>
        <div className="migration-choices">{[['all', 'Workspace'], ['paths', 'Choose paths'], ['history', 'History only']].map(([value, label]) => <label key={value}><input type="radio" name={`${id}-include`} value={value} checked={include === value} disabled={locked} onChange={() => { edited.current = true; setInclude(value as typeof include); }} />{label}</label>)}</div>
        <label hidden={include !== 'paths'}>Relative paths<textarea aria-label="Migration paths" value={paths} disabled={locked} rows={4} required={include === 'paths'} onChange={event => { edited.current = true; setPaths(event.target.value); }} /><small className="muted">One file or directory per line, relative to the current workspace.</small></label>
        {include !== 'history' && <details className="migration-rules"><summary>File rules</summary><p>Dependencies, caches, symlinks and special files are excluded. Hidden regular files are included. A single "." selects the workspace.</p></details>}
      </fieldset>
      <button type="submit" className="primary" disabled={!valid || locked}>{sending ? 'Preparing...' : 'Preview migration'}</button>
    </form>
    {status?.preview && <section className="migration-preview" aria-label="Migration review"><h4>Review copy</h4><dl><dt>Machine</dt><dd>{targets.find(row => row.id === target)?.label || target || 'Saved destination'}</dd><dt>Directory</dt><dd><code>{directory || 'Saved destination directory'}</code></dd><dt>Copy size</dt><dd>{Math.ceil((status.preview.size ?? 0) / 1024)} KiB including history</dd></dl>
      <details open><summary>{status.preview.count ?? 0} workspace files</summary><ul>{status.preview.files?.map(file => <li key={file.path}><code>{file.path}</code> · {file.size} bytes{file.executable ? ' · executable' : ''}</li>)}</ul>{!!status.preview.omitted && <p>{status.preview.omitted} more files. Narrow the selection to review every filename.</p>}</details>
      {!!status.preview.skipped?.length && <p className="muted">Excluded: {status.preview.skipped.join(', ')}</p>}
    </section>}
    {status?.status === 'ready' && <p className="muted">Review the files and full transcript before copying. Host credentials and global settings stay here.</p>}
    <div className="migration-controls">
      {status?.status === 'ready' && <button type="button" className="primary" disabled={sending || !ready} onClick={async () => {
        setSending(true); onRequest(status.id);
        try { setStatus(await call('migration-start', { id: status.id, approved: true })); }
        catch { setNotice('Start not confirmed. Check this migration\'s status before creating another request.'); try { setStatus(await call('migration-status', { id: status.id })); } catch { /* Do not retry the mutation. */ } }
        finally { setSending(false); }
      }}>Approve copy and resume</button>}
      {status && !['transferring', 'previewing'].includes(status.status) && <button type="button" disabled={sending} onClick={async () => {
        if (status.status === 'ready') { try { await call('migration-cancel', { id: status.id }); } catch { setNotice('Could not release the preview. Check the client connection.'); return; } }
        setStatus(undefined); setNotice(''); try { window.localStorage.removeItem(key); } catch { /* Optional recovery pointer. */ }
      }}>{status.status === 'ready' ? 'Change selection' : 'New migration'}</button>}
    </div>
    {status?.status === 'transferring' && <progress aria-label="Migration progress" value={status.progress} max={status.preview?.size || 1} />}
    {status && <p role="status">Migration: {status.status}{status.status === 'transferring' && status.preview?.size ? ` · ${Math.round(status.progress / status.preview.size * 100)}%` : ''}{status.error ? ` · ${status.error}` : ''}{status.status === 'launched' ? '. Opening when the destination connects; end the source when ready.' : ''}</p>}
    {!ready && <p className="muted">The source must be idle with no queued messages or pending questions.</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
