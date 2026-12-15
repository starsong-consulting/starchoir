import React from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon } from './ActionIcon.tsx';
import { CommandButton, NotificationCard, ToastCard, useToastItems } from './CommandControls.tsx';
import { playNotificationSound, soundEnabled, useUnlockNotificationSound } from './notification-sound.ts';

type Kind = string;
/** reportsToParent: a thread another session started; its parent hears when it is done, so finishing is not announced. */
interface Row { id: string; name: string; kind: Kind; question?: string; reportsToParent?: boolean }
interface Alert { key: string; session: string; title: string; body: string; tone: 'waiting' | 'idle'; at: number }

const LONG_RUN_MS = 2 * 60_000;
const FINISHED_VISIBLE_MS = 60_000;
const busy = (kind: Kind) => kind === 'busy' || kind === 'background' || kind === 'compacting' || kind === 'queued';
const focused = () => document.visibilityState === 'visible' && document.hasFocus();

const SMALL_SCREEN = '(max-width: 700px), (max-height: 480px)';
function useSmallScreen() {
  const query = React.useMemo(() => typeof window.matchMedia === 'function' ? window.matchMedia(SMALL_SCREEN) : undefined, []);
  return React.useSyncExternalStore(
    notify => { query?.addEventListener('change', notify); return () => query?.removeEventListener('change', notify); },
    () => query?.matches ?? false, () => false);
}

/**
 * Alerts for sessions not on screen while this tab is in front: a session starts waiting for input, or a long run
 * finishes. The page reports focus to the coordinator, which holds back web pushes meanwhile.
 */
/** An app-level notice that stays until acted on or dismissed, shown above the session alerts. */
export interface StandingNotice { key: string; title: string; body?: string; dismiss?: () => void; action?: { label: string; run: () => void } }
export function InPageAlerts({ rows, shown, open, target, standing = [], extra }: { extra?: React.ReactNode; rows: Row[]; shown: string[]; open: (session: string) => void; target?: HTMLElement | null; standing?: StandingNotice[] }) {
  const [dismissed, setDismissed] = React.useState<string[]>([]);
  const toasts = useToastItems();
  const notices = standing.filter(notice => !dismissed.includes(notice.key));
  useUnlockNotificationSound();
  const small = useSmallScreen();
  const [position, setPosition] = React.useState(0);
  const [alerts, setAlerts] = React.useState<Alert[]>([]);
  const seen = React.useRef(new Map<string, { kind: Kind; busySince?: number }>());

  React.useEffect(() => {
    let last: boolean | undefined;
    const report = (force = false) => { const now = focused(); if (!force && now === last && !now) return; last = now; void fetch('/api/presence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ focused: now }), credentials: 'same-origin', keepalive: true }).catch(() => {}); };
    const change = () => report(true);
    report(true); const timer = window.setInterval(() => { if (focused()) report(true); }, 20_000);
    window.addEventListener('focus', change); window.addEventListener('blur', change); document.addEventListener('visibilitychange', change);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', change); window.removeEventListener('blur', change); document.removeEventListener('visibilitychange', change); };
  }, []);

  React.useEffect(() => {
    const now = Date.now(); const next: Alert[] = [];
    for (const row of rows) {
      const before = seen.current.get(row.id);
      const busySince = busy(row.kind) ? before?.busySince ?? (before ? now : undefined) : undefined;
      seen.current.set(row.id, { kind: row.kind, busySince });
      if (!before || shown.includes(row.id) || document.visibilityState !== 'visible') continue;
      if (row.kind === 'waiting' && before.kind !== 'waiting') next.push({ key: `${row.id}/waiting/${now}`, session: row.id, title: `${row.name} needs input`, body: row.question ?? 'Open the session to respond.', tone: 'waiting', at: now });
      else if (row.kind === 'idle' && !row.reportsToParent && busy(before.kind) && before.busySince && now - before.busySince >= LONG_RUN_MS) next.push({ key: `${row.id}/idle/${now}`, session: row.id, title: `${row.name} finished`, body: `Done after ${Math.max(1, Math.round((now - before.busySince) / 60_000))} min.`, tone: 'idle', at: now });
    }
    if (next.length && focused() && soundEnabled()) playNotificationSound();
    // Showing a session, or it no longer waiting, settles its alerts.
    setAlerts(previous => {
      const kept = previous.filter(alert => !shown.includes(alert.session) && (alert.tone !== 'waiting' || rows.find(row => row.id === alert.session)?.kind === 'waiting'));
      return next.length || kept.length !== previous.length ? [...kept.filter(alert => !next.some(item => item.session === alert.session)), ...next].slice(-4) : previous;
    });
  }, [rows, shown]);

  React.useEffect(() => {
    const oldest = alerts.find(alert => alert.tone === 'idle');
    if (!oldest) return;
    const timer = window.setTimeout(() => {
      const cutoff = Date.now() - FINISHED_VISIBLE_MS;
      setAlerts(previous => previous.filter(alert => alert.tone !== 'idle' || alert.at > cutoff));
    }, Math.max(0, oldest.at + FINISHED_VISIBLE_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [alerts]);

  if (!alerts.length && !notices.length && !toasts.length && !extra || target === null) return null;
  const cards = [
    ...toasts.map(item => <ToastCard key={item.id} item={item} />),
    ...notices.map(n => <NotificationCard key={n.key} title={n.title} activate={n.action?.run} actions={n.action && <CommandButton size="sm" onClick={n.action.run}>{n.action.label}</CommandButton>} dismiss={n.dismiss ?? (() => setDismissed(previous => [...previous, n.key]))}>{n.body && <span>{n.body}</span>}</NotificationCard>),
    ...alerts.toReversed().map(alert => {
      const dismiss = () => setAlerts(previous => previous.filter(item => item.key !== alert.key));
      return <NotificationCard key={alert.key} title={alert.title} tone={alert.tone} activate={() => { dismiss(); open(alert.session); }} dismiss={dismiss}><span>{alert.body}</span></NotificationCard>;
    }),
  ];
  // On a small screen a stack would cover the content: one card shows, and a button turns to the next.
  const cycling = small && cards.length > 1;
  const current = cycling ? cards[Math.min(position, cards.length - 1)] : undefined;
  const region = <div className={`in-page-alerts${target === document.body ? ' window-alerts' : ''}`} role="region" aria-label="Session alerts" data-cycling={cycling || undefined}>
    {extra}
    {cycling ? <>
      {current}
      <button type="button" className="in-page-alert-cycle" onClick={() => setPosition(value => (Math.min(value, cards.length - 1) + 1) % cards.length)}>
        {Math.min(position, cards.length - 1) + 1} of {cards.length} notifications <ActionIcon name="chevron-right" />
      </button>
    </> : cards}
  </div>;
  return target ? createPortal(region, target) : region;
}
