import type { ExternalSearchMatch } from '../../../packages/protocol/src/index.ts';
import { Chip } from './CommandControls.tsx';
import { CopyIdentifier } from './CopyIdentifier.tsx';

const PROVIDERS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi', antigravity: 'Antigravity', copilot: 'Copilot CLI', opencode: 'OpenCode', amp: 'Amp' };
const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

export function SearchMatchMeta({ title, at }: { title: boolean; at: number }) {
  return <span className="search-match-meta">{title && <Chip tone="accent" title="The session title matches every search term">Title match</Chip>}<time>{when(at)}</time></span>;
}

/** Sessions in this host's harness logs that the coordinator does not track. They open in their own harness. */
export function ExternalSearchResults({ matches }: { matches: ExternalSearchMatch[] }) {
  if (!matches.length) return null;
  return <section className="external-search-group" aria-label="Other sessions on this host">
    <div className="linked-session-heading"><span>Other sessions on this host</span><span>{matches.length}</span></div>
    {matches.map(match => <div className="external-search-row" key={`${match.provider}:${match.id}`} title={`${PROVIDERS[match.provider] ?? match.provider} · ${match.cwd || 'unknown directory'} · ${match.id}`}>
      <span className="sidebar-row-line"><Chip>{PROVIDERS[match.provider] ?? match.provider}</Chip><strong>{match.title || match.id}</strong><CopyIdentifier size="sm" label="Copy session ID" value={match.id} icon="copy" /></span>
      <span className="session-match">{match.source !== 'title' || match.excerpt !== match.title ? <span className="search-excerpt">{match.excerpt}</span> : null}<SearchMatchMeta title={match.source === 'title'} at={match.at} /></span>
    </div>)}
  </section>;
}
