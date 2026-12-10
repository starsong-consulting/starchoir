export const CONVERSATION_MIN = 420;
export const PREVIEW_MIN = 380;
export type LanePreview = 'conversation' | 'split' | 'full';
export type LaneArrangement = 'main-thread' | 'main-thread-preview' | 'conversation-preview';
export type LaneName = 'main' | 'thread' | 'preview';
export interface LaneLayout {
  lanes: 1 | 2 | 3;
  conversation: 'both' | 'main' | 'thread';
  /** The side by side arrangement whose shares apply; undefined while a single lane has the full width. */
  arrangement?: LaneArrangement;
  /** One conversation lane is shown only because the preview takes a slot: both would fit without it. */
  squeezed: boolean;
}
const TWO = CONVERSATION_MIN * 2, THREE = TWO + PREVIEW_MIN + 20;

/** Which lanes sit side by side at this width of `.preview-workspace`. A stacked viewport (1000px and below) keeps one conversation lane. */
export function laneLayout({ width, thread, preview, stacked, prefer = 'main' }: { width: number; thread: boolean; preview: LanePreview; stacked: boolean; prefer?: 'main' | 'thread' }): LaneLayout {
  const docked = preview === 'split' && !stacked;
  if (!thread) return { lanes: docked ? 2 : 1, conversation: 'main', arrangement: docked ? 'conversation-preview' : undefined, squeezed: false };
  const pair = !stacked && width >= TWO;
  if (preview === 'full' || stacked || !docked && !pair) return { lanes: 1, conversation: prefer, arrangement: undefined, squeezed: pair };
  if (!docked) return { lanes: 2, conversation: 'both', arrangement: 'main-thread', squeezed: false };
  if (width >= THREE) return { lanes: 3, conversation: 'both', arrangement: 'main-thread-preview', squeezed: false };
  return { lanes: 2, conversation: prefer, arrangement: 'conversation-preview', squeezed: pair };
}

export const defaultShares: Record<LaneArrangement, number[]> = { 'main-thread': [1, 1], 'main-thread-preview': [4, 4, 3], 'conversation-preview': [6, 5] };
const minimums: Record<LaneArrangement, number[]> = { 'main-thread': [CONVERSATION_MIN, CONVERSATION_MIN], 'main-thread-preview': [CONVERSATION_MIN, CONVERSATION_MIN, PREVIEW_MIN], 'conversation-preview': [CONVERSATION_MIN, PREVIEW_MIN] };
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
// The smallest fraction each lane keeps. A container narrower than the minimums together scales them down in proportion.
const floors = (arrangement: LaneArrangement, width: number) => { const mins = minimums[arrangement]; const room = Math.max(width, sum(mins)); return mins.map(min => min / room); };

/** Shares as fractions of the container that add up to 1, with every lane at or above its minimum width. */
export function clampShares(arrangement: LaneArrangement, shares: number[] | undefined, width: number): number[] {
  const floor = floors(arrangement, width);
  const valid = shares?.length === floor.length && shares.every(share => Number.isFinite(share) && share > 0);
  const wanted = valid ? shares! : defaultShares[arrangement];
  const pinned = new Set<number>();
  for (;;) {
    const room = 1 - sum(floor.filter((_, index) => pinned.has(index)));
    const total = sum(wanted.filter((_, index) => !pinned.has(index)));
    const result = wanted.map((share, index) => pinned.has(index) ? floor[index] : share / total * room);
    const short = result.findIndex((share, index) => !pinned.has(index) && share < floor[index] - 1e-9);
    if (short < 0 || pinned.size === floor.length - 1) return result;
    pinned.add(short);
  }
}

/** Move the divider after lane `index` by `delta` (a fraction of the container). The two lanes beside it trade width; -1 and 1 reach the limits. */
export function moveDivider(arrangement: LaneArrangement, shares: number[] | undefined, index: number, delta: number, width: number): number[] {
  const next = clampShares(arrangement, shares, width); const floor = floors(arrangement, width);
  const pair = next[index] + next[index + 1];
  next[index] = Math.max(floor[index], Math.min(pair - floor[index + 1], next[index] + delta)); next[index + 1] = pair - next[index];
  return next;
}
/** Give the two lanes beside the divider the same width, as far as their minimums allow. */
export function equalizeDivider(arrangement: LaneArrangement, shares: number[] | undefined, index: number, width: number): number[] {
  const next = clampShares(arrangement, shares, width);
  return moveDivider(arrangement, next, index, (next[index + 1] - next[index]) / 2, width);
}
export const laneColumns = (shares: number[]) => shares.map(share => `minmax(0,${Math.round(share * 10000) / 100}fr)`).join(' ');

export type LaneShares = Partial<Record<LaneArrangement, number[]>>;
const SHARES_KEY = 'starchoir.lanes.v1';
const OPEN_KEY = 'starchoir.threads.open.v1';
function readRecord(key: string): Record<string, unknown> {
  try { const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; } catch { return {}; }
}
function writeRecord(key: string, value: Record<string, unknown>) {
  try { if (Object.keys(value).length) window.localStorage.setItem(key, JSON.stringify(value)); else window.localStorage.removeItem(key); } catch { /* The value still applies to this page. */ }
}
export function readLaneShares(): LaneShares {
  const stored = readRecord(SHARES_KEY); const shares: LaneShares = {};
  for (const arrangement of Object.keys(defaultShares) as LaneArrangement[]) {
    const value = stored[arrangement];
    if (Array.isArray(value) && value.length === defaultShares[arrangement].length && value.every(share => typeof share === 'number' && Number.isFinite(share) && share > 0)) shares[arrangement] = value;
  }
  return shares;
}
/** Store the shares of one arrangement; `undefined` returns it to its default. */
export function writeLaneShares(arrangement: LaneArrangement, shares: number[] | undefined) {
  const stored = readRecord(SHARES_KEY);
  if (shares) stored[arrangement] = shares.map(share => Math.round(share * 10000) / 10000); else delete stored[arrangement];
  writeRecord(SHARES_KEY, stored);
}
/** The thread that was open in the child lane of a root conversation. */
export function readOpenThread(root: string): string | undefined { const value = readRecord(OPEN_KEY)[root]; return typeof value === 'string' && value ? value : undefined; }
export function writeOpenThread(root: string, thread: string | undefined) {
  const stored = readRecord(OPEN_KEY);
  if (thread) stored[root] = thread; else delete stored[root];
  writeRecord(OPEN_KEY, stored);
}
