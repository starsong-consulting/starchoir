import type { Summary, ActivityEntry, ContentEntry, SessionSearchMatch, SessionSearchResults, SessionSearchSource } from '../../../packages/protocol/src/index.ts';

/** One source's evidence that a conversation matches. `relevance` is a 0..1 full-text score when the source has one. */
export interface SearchCandidate { key: string; at: number; source: SessionSearchSource; excerpt: string; title?: boolean; relevance?: number }
const DAY = 86_400_000;
// Substring matches carry no full-text score; they rank as an average full-text hit of the same age.
const NEUTRAL_RELEVANCE = 0.5;
/** Collapses candidates per key and orders title matches (newest first) above body matches ranked by relevance plus recency. */
export function rankCandidates<T extends SearchCandidate>(candidates: T[], now = Date.now()): T[] {
  const groups = new Map<string, T[]>();
  for (const candidate of candidates) groups.set(candidate.key, [...groups.get(candidate.key) ?? [], candidate]);
  const merged = [...groups.values()].map(group => {
    const newest = (rows: T[]) => rows.reduce((best, row) => row.at > best.at ? row : best);
    const body = group.filter(row => !row.title);
    const shown = newest(body.length ? body : group);
    const scores = group.flatMap(row => row.relevance === undefined ? [] : [row.relevance]);
    const title = group.some(row => row.title);
    return { ...shown, at: Math.max(...group.map(row => row.at)), source: title ? 'title' as const : shown.source, title, relevance: scores.length ? Math.max(...scores) : undefined };
  });
  const score = (row: SearchCandidate) => (row.relevance ?? NEUTRAL_RELEVANCE) + 2 ** (-Math.max(0, now - row.at) / (7 * DAY));
  return merged.sort((a, b) => Number(b.title) - Number(a.title) || (a.title ? b.at - a.at : score(b) - score(a)) || b.at - a.at || a.key.localeCompare(b.key));
}

interface SearchSession { id: string; machine: string; localId: string; summary: Summary; lastSeen: number; controllable: boolean; activity: ActivityEntry[]; }
export function searchRepresentatives(sessions: SearchSession[]) {
  const conversations = new Map<string, SearchSession>();
  for (const session of sessions) {
    const lineage = JSON.stringify([session.machine, session.localId]);
    const previous = conversations.get(lineage);
    if (!previous || Number(session.controllable) > Number(previous.controllable) || session.controllable === previous.controllable && session.lastSeen > previous.lastSeen) conversations.set(lineage, session);
  }
  return [...conversations.values()];
}
export function searchTerms(query: string) { return query.trim().toLowerCase().split(/\s+/).filter(Boolean); }
export function titleMatches(title: string | undefined, terms: string[]) {
  const lower = title?.toLowerCase(); return !!lower && !!terms.length && terms.every(term => lower.includes(term));
}
export function searchSessions(query: string, sessions: SearchSession[], rows: (id: string) => ContentEntry[], labels: Map<string, string>, limit = 50): SessionSearchResults {
  const terms = searchTerms(query);
  if (!terms.length) return { matches: [], hasMore: false };
  const now = Date.now();
  const matches: (SessionSearchMatch & SearchCandidate)[] = [];
  const excerpt = (text: string) => {
    const clean = text.replace(/[\x00-\x1f\x7f]/g, ' ');
    const lower = clean.toLowerCase();
    const position = Math.min(...terms.map(term => lower.indexOf(term)).filter(index => index >= 0));
    const start = Number.isFinite(position) ? Math.max(0, position - 60) : 0;
    return `${start ? '…' : ''}${clean.slice(start, start + 240)}${clean.length > start + 240 ? '…' : ''}`;
  };
  for (const session of searchRepresentatives(sessions)) {
    const metadata = [session.summary.name, session.summary.cwd, session.summary.branch, session.summary.model, labels.get(session.machine)].filter(Boolean).join(' · ');
    const lowerMetadata = metadata.toLowerCase();
    const entries = rows(session.id);
    let latestWork = 0;
    let best: SessionSearchMatch | undefined;
    const consider = (text: string, at: number, source: SessionSearchMatch['source']) => {
      const lower = text.toLowerCase();
      if (!terms.some(term => lower.includes(term)) || !terms.every(term => lower.includes(term) || lowerMetadata.includes(term))) return;
      at = Math.min(at, now);
      if (!best || at > best.at) best = { session: session.id, at, source, excerpt: excerpt(text) };
    };
    for (const entry of entries) {
      latestWork = Math.max(latestWork, Math.min(entry.at, now));
      const row = entry.row;
      consider(row.kind === 'message' ? row.text : [row.name, row.input, row.output, row.details].join('\n'), entry.at, row.kind);
    }
    for (const entry of session.activity) {
      latestWork = Math.max(latestWork, Math.min(entry.at, now));
      consider([entry.event.replaceAll('_', ' '), entry.tool?.name].filter(Boolean).join(' '), entry.at, 'activity');
    }
    const lastWork = latestWork || Math.min(session.lastSeen, now);
    if (titleMatches(session.summary.name, terms)) matches.push({ key: session.id, session: session.id, at: lastWork, source: 'title', excerpt: excerpt(session.summary.name!), title: true });
    if (!best && terms.every(term => lowerMetadata.includes(term))) best = { session: session.id, at: lastWork, source: 'session', excerpt: excerpt(metadata) };
    if (best) matches.push({ ...best, key: session.id });
  }
  const ranked = rankCandidates(matches, now).map(({ session, at, source, excerpt }) => ({ session, at, source, excerpt }));
  return { matches: ranked.slice(0, limit), hasMore: ranked.length > limit };
}
