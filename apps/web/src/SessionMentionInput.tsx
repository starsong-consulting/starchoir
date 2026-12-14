import React from 'react';
import { useAnchored } from './CommandControls.tsx';
import { jumpConversations, jumpSessions, type JumpIdentity } from './jump-search.ts';
import { applyMentionEdit, mentionQuery, projectMentions, rawMentionRange, sessionMentionMarkdown, visibleMentionCaret } from './session-mentions.ts';

interface MentionSession extends JumpIdentity { summary: { name?: string; cwd: string; createdAt?: number } }
export const SessionMentionSource = React.createContext<{
  sessions: MentionSession[]; name: (id: string) => string; machineLabel: (machine: string) => string;
  usage: (row: MentionSession, now: number) => number; connected: boolean;
} | null>(null);

/** The textarea owns editing and selection. Its display offsets are mapped to the Markdown draft. */
export function useSessionMentionInput(input: React.RefObject<HTMLTextAreaElement | null>, raw: string, change: (raw: string) => void, disabled?: boolean, floating = false) {
  const source = React.useContext(SessionMentionSource);
  const id = React.useId();
  const projection = React.useMemo(() => projectMentions(raw), [raw]);
  const [caret, setCaret] = React.useState<number>();
  const [dismissed, setDismissed] = React.useState<string>();
  const [selected, setSelected] = React.useState<{ query: string; index: number }>();
  const pending = React.useRef<number | null>(null);
  const mirror = React.useRef<HTMLDivElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const query = caret !== undefined && !disabled && source ? mentionQuery(projection, caret) : undefined;
  const key = query ? `${query.start}:${query.query}` : undefined;
  const open = !!query && key !== dismissed;
  const surface = React.useRef<HTMLDivElement>(null);
  useAnchored(open && floating, input, surface, 'start', 'suggestions');
  const matches = open && source ? jumpSessions(jumpConversations(source.sessions), query.query, source.machineLabel, source).slice(0, 10) : [];
  const active = selected?.query === key ? Math.min(selected?.index ?? 0, Math.max(0, matches.length - 1)) : 0;
  React.useEffect(() => { if (!key || key !== dismissed) setDismissed(undefined); }, [key, dismissed]);
  React.useEffect(() => { (list.current?.children[active] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' }); }, [active, matches[active]?.id]);

  function syncMirror() {
    const area = input.current, layer = mirror.current;
    if (!area || !layer) return;
    layer.style.width = `${area.clientWidth}px`;
    layer.scrollTop = area.scrollTop; layer.scrollLeft = area.scrollLeft;
  }
  React.useLayoutEffect(() => {
    const area = input.current;
    if (pending.current !== null) { area?.setSelectionRange(pending.current, pending.current); pending.current = null; }
    syncMirror();
  }, [raw]);
  React.useLayoutEffect(() => {
    if (!mirror.current || !input.current || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(syncMirror); observer.observe(input.current);
    return () => observer.disconnect();
  }, [!!projection.spans.length]);

  function updateSelection(area: HTMLTextAreaElement) { setCaret(area.selectionStart === area.selectionEnd ? area.selectionEnd : undefined); }
  function write(text: string, visibleCaret: number) {
    if (text !== raw) { pending.current = visibleCaret; change(text); }
    else input.current?.setSelectionRange(visibleCaret, visibleCaret);
    setCaret(visibleCaret);
  }
  function replace(start: number, end: number, insertion: string) {
    const range = rawMentionRange(projection, start, end);
    const next = raw.slice(0, range.start) + insertion + raw.slice(range.end);
    write(next, visibleMentionCaret(next, range.start + insertion.length));
  }
  function pick(row: MentionSession) {
    if (!query || !source) return;
    const insert = sessionMentionMarkdown(source.name(row.id), row);
    replace(query.start, query.end, `${insert}${/^\s/.test(projection.text.slice(query.end)) ? '' : ' '}`);
    input.current?.focus({ preventScroll: true });
  }
  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false;
    const { key: pressed, altKey, ctrlKey, metaKey, shiftKey, currentTarget: field } = event;
    if (open && !altKey && !ctrlKey && !metaKey && !shiftKey) {
      if (pressed === 'Escape') { setDismissed(key); return true; }
      if (matches.length && (pressed === 'ArrowDown' || pressed === 'ArrowUp')) {
        setSelected({ query: key!, index: (active + (pressed === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length }); return true;
      }
      if (matches.length && (pressed === 'Enter' || pressed === 'Tab')) { pick(matches[active]); return true; }
    }
    if (pressed !== 'Backspace' && pressed !== 'Delete') return false;
    const start = field.selectionStart, end = field.selectionEnd;
    const first = pressed === 'Backspace' && start === end ? start - 1 : start;
    const last = pressed === 'Delete' && start === end ? end + 1 : end;
    if (!projection.spans.some(span => first < span.end && last > span.start)) return false;
    replace(Math.max(0, first), last, ''); return true;
  }
  function copy(event: React.ClipboardEvent<HTMLTextAreaElement>, cut = false) {
    const { selectionStart: start, selectionEnd: end } = event.currentTarget;
    if (start === end || !projection.spans.some(span => start < span.end && end > span.start)) return;
    const range = rawMentionRange(projection, start, end);
    event.clipboardData.setData('text/plain', raw.slice(range.start, range.end)); event.preventDefault();
    if (cut) replace(start, end, '');
  }
  return {
    projection, replace, keyDown, copy, syncMirror,
    fieldProps: {
      'aria-autocomplete': source ? 'list' as const : undefined,
      'aria-controls': open ? id : undefined,
      'aria-activedescendant': open && matches[active] ? `${id}-${active}` : undefined,
      onSelect: (event: React.SyntheticEvent<HTMLTextAreaElement>) => updateSelection(event.currentTarget),
      onFocus: (event: React.FocusEvent<HTMLTextAreaElement>) => updateSelection(event.currentTarget),
      onScroll: syncMirror,
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        const field = event.currentTarget;
        if (!projection.spans.length && !projectMentions(field.value).spans.length) { change(field.value); updateSelection(field); return; }
        const next = applyMentionEdit(raw, projection, field.value, field.selectionEnd);
        write(next.text, next.caret);
      },
    },
    blur: () => { setCaret(undefined); setDismissed(undefined); },
    suggestions: open && source && <div ref={surface} className="slash-suggestions session-mention-suggestions" style={floating ? { position: 'fixed', inset: 'auto', margin: 0, padding: 0, color: 'inherit' } : undefined}>
      <div role="listbox" aria-label="Mention a session" ref={list} id={id}>{matches.map((row, index) => <button type="button" role="option" key={row.id} tabIndex={-1} id={`${id}-${index}`} aria-selected={index === active} onMouseDown={event => event.preventDefault()} onClick={() => pick(row)}>
        <strong>{source.name(row.id)}</strong><small>{source.machineLabel(row.machine)} · {row.summary.cwd}</small>
      </button>)}</div>
      <span className="sr-only" role="status">{matches.length ? `${matches.length} session suggestions` : 'No matching sessions'}</span>
      {!matches.length && <p>No matching sessions.</p>}
    </div>,
    decoration: projection.spans.length ? <div ref={mirror} className="composer-mention-mirror" aria-hidden="true">{projection.spans.map((span, index) => <React.Fragment key={span.start}>{projection.text.slice(projection.spans[index - 1]?.end ?? 0, span.start)}<span className="composer-mention-pill">{span.label}</span></React.Fragment>)}{projection.text.slice(projection.spans.at(-1)!.end)}{'\n'}</div> : null,
  };
}
