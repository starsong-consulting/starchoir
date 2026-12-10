import type { SessionSearchResults } from '../../../packages/protocol/src/index.ts';
export function searchStatus(result: SessionSearchResults | undefined, conversations: number) {
  const summary = result?.hasMore ? 'Showing the 50 best matches.' : `${conversations} matching conversations`;
  if (!result?.partial) return summary;
  const coverage = result.coverage;
  if (!coverage) return `${summary.replace(/\.$/, '')}. Some retained tool previews could not be searched.`;
  const details: string[] = [];
  if (coverage.offline) details.push(`Some tool output was not saved for ${coverage.offline} offline conversation${coverage.offline === 1 ? '' : 's'}.`);
  if (coverage.unavailable) details.push(`${coverage.unavailable} live tool search${coverage.unavailable === 1 ? ' was' : 'es were'} unavailable.`);
  if (coverage.incomplete) details.push(`Tool details were incomplete in ${coverage.incomplete} live conversation${coverage.incomplete === 1 ? '' : 's'}.`);
  if (coverage.historyUnavailable) details.push(`Full session history is unavailable in ${coverage.historyUnavailable} offline or not-fully-indexed conversation${coverage.historyUnavailable === 1 ? '' : 's'}.`);
  if (coverage.omitted) details.push(`${coverage.omitted} live conversation${coverage.omitted === 1 ? ' was' : 's were'} outside this search's limit.`);
  return [summary.replace(/\.$/, '') + '.', ...details].join(' ');
}
