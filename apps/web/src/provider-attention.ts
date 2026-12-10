import type { Summary } from '../../../packages/protocol/src/index.ts';
const KEY = 'starchoir-seen-provider-errors';
type Session = { machine: string; localId: string; summary: Pick<Summary, 'providerIssue'> };
export function providerAttentionKey(session: Session) {
  const issue = session.summary.providerIssue;
  return issue ? JSON.stringify([session.machine, session.localId, issue.provider, issue.model, issue.kind, issue.at]) : '';
}
export function readSeenProviderErrors() {
  try { const value = JSON.parse(window.localStorage.getItem(KEY) ?? '[]'); return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-200) : []; } catch { return []; }
}
export function rememberProviderError(values: string[], key: string) {
  const next = [...values.filter(value => value !== key), key].slice(-200);
  try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* Keep acknowledgments for this tab. */ }
  return next;
}
