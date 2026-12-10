import { LABEL_COLOR_HEX, type SessionLabel } from '../../../packages/protocol/src/labels.ts';
export function labelHex(color: string) { return Object.hasOwn(LABEL_COLOR_HEX, color) ? LABEL_COLOR_HEX[color as keyof typeof LABEL_COLOR_HEX] : /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : LABEL_COLOR_HEX.gray; }
/** Pills and chips tint themselves from --label-color; only solid swatches need labelStyle's text color. */
export function labelVars(color: string) { return { '--label-color': labelHex(color) } as Record<string, string>; }
export function labelStyle(color: string) {
  const hex = labelHex(color); const [r, g, b] = [1, 3, 5].map(index => { const value = parseInt(hex.slice(index, index + 2), 16) / 255; return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4; });
  const luminance = .2126 * r + .7152 * g + .0722 * b;
  const blackContrast = (luminance + .05) / .05, whiteContrast = 1.05 / (luminance + .05);
  // Prefer light lettering for tiny text on saturated colors when both pass WCAG AA.
  return { '--label-color': hex, color: whiteContrast >= 4.5 || blackContrast < 4.5 ? '#ffffff' : '#000000' };
}
export const SIDEBAR_VIEW_KEY = 'starchoir-sidebar-view-v1';
export const COLLAPSED_LABELS_KEY = 'starchoir-collapsed-labels-v1';
export function readCollapsedLabels(): Set<string> { try { const value: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_LABELS_KEY) ?? '[]'); return new Set(Array.isArray(value) ? value.slice(0, 1000).filter((id): id is string => typeof id === 'string' && id.length <= 128) : []); } catch { return new Set(); } }
export type SidebarView = 'recent' | 'labels' | 'projects';
interface LabeledConversation { machine: string; localId: string; labelId?: string; }
interface LabelInventory { sessions: LabeledConversation[]; labels?: SessionLabel[]; labelsVersion?: number; }
export interface LabelState { labels: SessionLabel[]; labelsVersion: number; assignments: { machine: string; localId: string; label: string }[] }
/** Applies a label mutation response; an older response than the current inventory is ignored. */
export function applyLabelState<T extends LabelInventory>(previous: T, state: LabelState): T {
  if (state.labelsVersion < (previous.labelsVersion ?? 0)) return previous;
  const assigned = new Map(state.assignments.map(row => [JSON.stringify([row.machine, row.localId]), row.label]));
  return { ...previous, labels: state.labels, labelsVersion: state.labelsVersion, sessions: previous.sessions.map(row => ({ ...row, labelId: assigned.get(JSON.stringify([row.machine, row.localId])) })) };
}
export function reconcileLabelInventory<T extends LabelInventory>(previous: T, next: T): T {
  if ((next.labelsVersion ?? 0) >= (previous.labelsVersion ?? 0)) return next;
  const assignments = new Map(previous.sessions.map(row => [JSON.stringify([row.machine, row.localId]), row.labelId]));
  return { ...next, labels: previous.labels, labelsVersion: previous.labelsVersion, sessions: next.sessions.map(row => ({ ...row, labelId: assignments.get(JSON.stringify([row.machine, row.localId])) })) };
}
export function labelGroups<T extends { labelId?: string }>(sessions: T[], labels: SessionLabel[]) {
  const catalog = new Map(labels.map(label => [label.id, label])); const groups = new Map<string, T[]>();
  for (const session of sessions) { const id = session.labelId && catalog.has(session.labelId) ? session.labelId : ''; const rows = groups.get(id) ?? []; rows.push(session); groups.set(id, rows); }
  return [...groups].sort(([a], [b]) => !a ? -1 : !b ? 1 : catalog.get(a)!.name.localeCompare(catalog.get(b)!.name, undefined, { sensitivity: 'base' }) || a.localeCompare(b)).map(([id, sessions]) => ({ id, label: catalog.get(id), sessions }));
}
export function readSidebarView(): SidebarView { try { const value = window.localStorage.getItem(SIDEBAR_VIEW_KEY); return value === 'labels' || value === 'projects' ? value : 'recent'; } catch { return 'recent'; } }
