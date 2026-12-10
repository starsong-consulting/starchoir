import { requestFailure } from './network.ts';
import { channelRole, type ChannelEventDetail, type ChannelMutation, type ChannelOverview, type ChannelRule, type ChannelView } from '../../../packages/protocol/src/channels.ts';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/channels${path}`, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal: AbortSignal.timeout(20_000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(requestFailure(response.status, result)), { status: response.status });
  return result as T;
}
export const channelOverview = () => request<ChannelOverview>('');
export const channelEvent = async (id: string) => (await request<{ event: ChannelEventDetail }>(`/events/${id}`)).event;
export const mutateChannels = (mutation: ChannelMutation) => request<{ channel?: ChannelView; source?: { id: string; token: string; path: string }; event?: ChannelEventDetail }>('', mutation);

export const parseRoles = (value: string) => [...new Set(value.split(/[,\s]+/).filter(Boolean))];
/** One rule per line: `label=value, other=value -> role, role`. */
export const formatRules = (rules: ChannelRule[]) => rules.map(rule => `${Object.entries(rule.match).map(([label, value]) => `${label}=${value}`).join(', ')} -> ${rule.roles.join(', ')}`).join('\n');
export function parseRules(text: string): ChannelRule[] {
  return text.split('\n').map(line => line.trim()).filter(Boolean).map((line, index) => {
    const [left, right, ...rest] = line.split('->');
    const pairs = (left ?? '').split(',').map(pair => pair.trim()).filter(Boolean).map(pair => { const at = pair.indexOf('='); return at > 0 ? [pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as const : undefined; });
    const roles = parseRoles(right ?? '');
    if (rest.length || !pairs.length || pairs.some(pair => !pair) || !roles.length || roles.some(role => !channelRole.safeParse(role).success)) throw new Error(`Rule ${index + 1} is not valid. Write it as label=value -> role.`);
    return { match: Object.fromEntries(pairs as (readonly [string, string])[]), roles };
  });
}
