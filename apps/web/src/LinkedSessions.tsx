import React, { useEffect, useState } from 'react';
import { ActionIcon } from './ActionIcon.tsx';
export function RemoteMark({ host }: { host: string }) {
  return <span className="sidebar-remote-mark" role="img" aria-label={`Remote machine: ${host}`} title={`Remote machine: ${host}`}><ActionIcon name="remote" /></span>;
}
import { sessionPath } from './router.tsx';
import { matchesSessionFilters, type SessionFilters } from './session-filters.ts';
interface Entry { session: string; machine: string; machineName: string; name: string; state: string; localId?: string; pending?: boolean; }
interface Link { origin: string; result: { entries: Entry[]; nextOffset?: number }; }
export function LinkedSessions({ request, localMachine, lowData = false, query = '', machine = '', filters = { connection: '', activity: '' }, onCount, onMachines }: { localMachine?: string; request: (offset: number, signal: AbortSignal) => Promise<{ links: Link[]; unavailable: number }>; lowData?: boolean; query?: string; machine?: string; filters?: SessionFilters; onCount?: (count: number) => void; onMachines?: (machines: { id: string; label: string }[]) => void }) {
  const [links, setLinks] = useState<Link[]>([]); const [unavailable, setUnavailable] = useState(0);
  useEffect(() => { const controller = new AbortController(); let busy = false; const refresh = async () => { if (busy) return; busy = true; try { const value = await request(0, controller.signal); if (!controller.signal.aborted) { setLinks(Array.isArray(value.links) ? value.links.filter(link => { try { return new URL(link.origin).protocol === 'https:' && Array.isArray(link.result?.entries); } catch { return false; } }) : []); setUnavailable(value.unavailable ?? 0); } } catch { if (!controller.signal.aborted) setUnavailable(1); } finally { busy = false; } }; void refresh(); const timer = setInterval(refresh, lowData ? 60000 : 15000); return () => { controller.abort(); clearInterval(timer); }; }, [request, lowData]);
  const groups = links.map(link => ({ link, entries: link.result.entries.filter(entry => (!machine || entry.machine === machine) && (!query || `${entry.name} ${entry.machineName} ${entry.localId ?? ''}`.toLowerCase().includes(query.toLowerCase())) && matchesSessionFilters(filters, 'connected', entry.state === 'working' ? 'busy' : entry.state === 'waiting_for_user' ? 'waiting' : entry.pending ? 'queued' : 'idle')) }));
  const count = groups.reduce((total, group) => total + group.entries.length, 0);
  const machines = JSON.stringify([...new Map(links.flatMap(link => link.result.entries).map(entry => [entry.machine, { id: entry.machine, label: `${entry.machineName} (linked)` }])).values()]);
  useEffect(() => { onCount?.(count); return () => onCount?.(0); }, [count, onCount]);
  useEffect(() => { onMachines?.(JSON.parse(machines)); return () => onMachines?.([]); }, [machines, onMachines]);
  return <>{unavailable > 0 && <p className="sidebar-empty" role="status">A linked coordinator is unavailable.</p>}{groups.map(({ link, entries }) => {
    if (!entries.length) return null;
    return <section className="linked-session-group" aria-label={`Sessions on ${new URL(link.origin).hostname}`} key={link.origin}><div className="linked-session-heading"><span>Linked sessions</span><a href={link.origin} target="_blank" rel="noopener noreferrer" title="Open linked coordinator">{new URL(link.origin).hostname}</a></div>{entries.map(entry => <a className="session-row" key={entry.session} href={link.origin + sessionPath(entry.machine, entry.session)} target="_blank" rel="noopener noreferrer" title={`${entry.name || 'Unnamed session'} · ${entry.machineName} · Open on linked coordinator`}><span className="sidebar-row-line"><span className={`status-dot ${entry.state === 'working' ? 'busy' : entry.state === 'waiting_for_user' ? 'waiting' : entry.pending ? 'queued' : 'idle'}`} aria-hidden="true" /><strong>{entry.name || 'Unnamed session'}</strong>{entry.machine !== localMachine && <RemoteMark host={entry.machineName} />}<span className="sr-only">{entry.state} · {entry.machineName} · opens linked coordinator</span></span></a>)}{link.result.nextOffset !== undefined && !query && !machine && !filters.connection && !filters.activity && <a className="linked-session-more" href={link.origin} target="_blank" rel="noopener noreferrer">View more on linked coordinator</a>}</section>;
  })}</>;
}
