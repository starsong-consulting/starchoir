import React from 'react';
import type { SubagentMeta, SubagentView } from '../../../packages/protocol/src/subagents.ts';
type Meta = SubagentMeta & { confirmedAt?: number };
export function liveSubagentCount(meta: Meta | undefined, online: boolean, now: number) {
  return online && meta?.status === 'live' && now - (meta.confirmedAt ?? meta.receivedAt) <= 15_000 ? meta.totalActive : undefined;
}
export function Subagents({ session, supported, online, meta, now, load }: { session: string; supported: boolean; online: boolean; meta?: Meta; now: number; load: (signal: AbortSignal) => Promise<SubagentView> }) {
  const [view, setView] = React.useState<SubagentView>(); const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (!supported || !online) return; const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try { const value = await load(AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])); if (!controller.signal.aborted) { setView(value); setFailed(false); } } catch { if (!controller.signal.aborted) setFailed(true); }
      finally { if (!controller.signal.aborted) timer = setTimeout(refresh, 5000); }
    };
    void refresh(); return () => { controller.abort(); clearTimeout(timer); };
  }, [session, supported, online, meta?.receivedAt]);
  if (!supported && !view) return null;
  const current = meta && liveSubagentCount(meta, online, now) !== undefined && view?.available && view.snapshot?.status === 'live' && view.receivedAt !== undefined && view.receivedAt >= meta.receivedAt && now - view.receivedAt <= 15_000 && !failed;
  return <div className="dialog-stack"><p>Active subagents for this session. Completed work and unrelated Pi sessions are not shown. This view is read-only.</p>{!current ? <p role="status">{!online ? 'Offline. Subagent activity is not currently confirmed.' : failed ? 'Subagent status could not be loaded.' : meta?.status === 'unavailable' ? 'pi-subagents live status unavailable. Install/update that extension and reload Pi.' : 'Waiting for updated subagent status…'}</p> : <>{!view.snapshot!.totalActive && <p>No active subagents reported by Pi.</p>}<ul>{view.snapshot!.entries.map(entry => <li key={entry.key}><strong>{entry.agent}</strong>{entry.role && <span> · {entry.role}</span>}{entry.goal && <p>{entry.goal}</p>}<small>{[entry.model, entry.effort, entry.startedAt === undefined ? '' : `${Math.max(0, Math.floor((now - entry.startedAt) / 1000))}s`, entry.tokens ? `${entry.tokens.total.toLocaleString()} tokens` : ''].filter(Boolean).join(' · ')}</small></li>)}</ul>{view.snapshot!.omitted > 0 && <p>{view.snapshot!.omitted} more active subagents are not shown.</p>}</>}</div>;
}
