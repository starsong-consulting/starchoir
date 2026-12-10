import React, { useEffect, useId, useRef, useState } from 'react';
import type { Summary } from '../../../packages/protocol/src/index.ts';
import { CommandDialog } from './CommandControls.tsx';
import { CopyIdentifier } from './CopyIdentifier.tsx';
import { HarnessMark, displayTitle } from './HarnessMark.tsx';
import { nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import { fileTime } from './file-time.ts';
import { sessionActivity } from './ComposerStatus.tsx';
import { jumpConversations, jumpSessions, shortJumpId, type JumpIdentity } from './jump-search.ts';
import { jumpLinks, type JumpLink } from './links.ts';

interface JumpSession extends JumpIdentity { summary: Pick<Summary, 'name' | 'cwd' | 'state' | 'pending' | 'createdAt'>; }
export function JumpDialog({ sessions, current, stale, usage, activityFor, machineLabel, disabled, choose, close, title = 'Jump to session', links = [], openLink }: { title?: string; sessions: JumpSession[]; current: string; stale: boolean; usage?: (session: JumpSession, now: number) => number; activityFor: (session: JumpSession) => ReturnType<typeof sessionActivity>; machineLabel: (id: string) => string; disabled: boolean; choose: (id: string) => void; close: () => void; links?: JumpLink[]; openLink?: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null); const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(''); const [selection, setSelection] = useState(() => sessions.find(session => session.id === current)); const id = useId();
  const conversations = jumpConversations(sessions); const results = jumpSessions(conversations, query, machineLabel, { usage, connected: !stale }); const matches = results.slice(0, 50);
  const linkMatches = openLink ? jumpLinks(links, query).slice(0, 8) : [];
  const exact = matches.findIndex(session => session.id === selection?.id);
  const sameConversation = matches.filter(session => session.machine === selection?.machine && session.localId === selection.localId);
  const active = Math.max(0, exact >= 0 ? exact : sameConversation.length === 1 ? matches.indexOf(sameConversation[0]) : -1);
  const currentSession = sessions.find(session => session.id === current);
  const currentConversation = conversations.filter(session => session.machine === currentSession?.machine && session.localId === currentSession.localId);
  const currentEntry = conversations.find(session => session.id === current) ?? (currentConversation.length === 1 ? currentConversation[0] : undefined);
  useEffect(() => {
    const viewport = list.current; const row = viewport?.children[active] as HTMLElement | undefined;
    if (!viewport || !row) return;
    if (row.offsetTop < viewport.scrollTop) viewport.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = row.offsetTop + row.offsetHeight - viewport.clientHeight;
  }, [matches[active]?.id, active, query]);
  function move(event: React.KeyboardEvent, inResults = false) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); if (matches.length) setSelection(matches[(active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length]);
      if (inResults) input.current?.focus({ preventScroll: true });
    } else if (!inResults && event.key === 'Enter' && matches[active] && !disabled) { event.preventDefault(); choose(matches[active].id); }
    else if (!inResults && event.key === 'Enter' && !matches.length && linkMatches[0]) { event.preventDefault(); openLink!(linkMatches[0].id); }
  }
  const summary = `${matches.length < results.length ? `${matches.length} of ${results.length}` : results.length} sessions · recent, online and often opened first`;
  return <CommandDialog title={title} onClose={close} className="jump-dialog" footer={<small>{summary}</small>}>
    <input ref={input} data-initial-focus className="command-field" aria-label={title} role="combobox" aria-haspopup="grid" aria-expanded="true" aria-controls={`${id}-results`} aria-autocomplete="list" aria-activedescendant={matches[active] ? `${id}-${active}` : undefined} autoComplete="off" maxLength={160} placeholder="Name, ID, directory or machine…" value={query} onChange={event => { setQuery(event.target.value); setSelection(undefined); }} onKeyDown={event => move(event)} />
    <div ref={list} role="grid" id={`${id}-results`} aria-label="Matching sessions" className="jump-results" onKeyDown={event => move(event, true)}>{matches.map((session, index) => {
      const activity = activityFor(session); const connection = stale ? 'unknown' : session.status;
      const state = connection === 'online' ? activity.kind === 'offline' || activity.kind === 'unknown' ? 'Online · Unavailable' : `Online · ${activity.label}` : connection === 'stale' ? 'Connection stale' : connection === 'offline' ? 'Offline' : 'Connection unknown';
      const isCurrent = currentEntry?.id === session.id;
      const multiple = conversations.filter(other => other.machine === session.machine && other.localId === session.localId).length > 1;
      const identity = multiple ? session.runtime : session.localId; const label = multiple ? 'Runtime ID' : 'Conversation ID';
      const short = shortJumpId(identity, matches.map(other => multiple ? other.runtime : other.localId));
      const at = session.orderAt ?? session.summary.createdAt ?? session.lastSeen;
      return <div key={session.id} role="row" aria-selected={index === active} className="jump-result" data-session={session.id} onMouseMove={event => { if (event.movementX || event.movementY) setSelection(session); }} onFocus={() => setSelection(session)}>
        <div role="gridcell" id={`${id}-${index}`} aria-describedby={`${id}-identity-${index}`}><button className="jump-result-main" type="button" tabIndex={index === active ? 0 : -1} aria-current={isCurrent ? 'page' : undefined} disabled={disabled} onClick={() => choose(session.id)}>
          <span className="jump-heading"><span className={`status-dot ${connection === 'online' ? activity.kind : 'offline'}`} title={`${state}. ${activity.hint}`} aria-label={state} role="img" /><HarnessMark harness={nativeIdentity(session.localId)?.harness} /><strong>{displayTitle(session.summary.name) || session.summary.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') || 'Untitled session'}</strong>{isCurrent && <span className="jump-current">Current</span>}{at ? <time dateTime={new Date(at).toJSON() ?? undefined} title={`${session.orderAt !== undefined ? 'Last activity' : session.summary.createdAt === undefined ? 'Last seen' : 'Created'} ${new Date(at).toLocaleString()}`}>{fileTime(at)}</time> : null}</span>
          <small className="jump-location" title={`${machineLabel(session.machine)} · ${session.summary.cwd}`}>{machineLabel(session.machine)} · {session.summary.cwd.replace(/^\/(?:home|Users)\/[^/]+(?=\/|$)/, '~')}</small>
        </button></div>
        <div role="gridcell" id={`${id}-identity-${index}`} className="jump-identity" aria-label={`${label}: ${identity}`}><CopyIdentifier label={label} value={identity} display={multiple ? `run ${short}` : short} tabIndex={index === active ? 0 : -1} /></div>
      </div>;
    })}</div>{!matches.length && <p className="jump-empty">No matching session names, IDs, directories or machines.</p>}
    {linkMatches.length > 0 && <div className="jump-links" role="group" aria-label="Links"><span aria-hidden="true">Links</span>
      {linkMatches.map(link => <button key={link.id} type="button" className="command-button" data-variant="ghost" data-size="sm" onClick={() => openLink!(link.id)}>{link.name} <small>{link.address}</small></button>)}
    </div>}
  </CommandDialog>;
}
