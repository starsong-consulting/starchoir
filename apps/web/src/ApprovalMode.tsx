import React from 'react';
import { Select } from './CommandControls.tsx';
import type { Summary } from '../../../packages/protocol/src/index.ts';

type Harness = 'claude' | 'codex' | 'agy' | string | undefined;
type Level = { id: string; name: string; hint: string; native: Partial<Record<'claude' | 'codex' | 'agy', string>> };
/** One vocabulary for every harness; each shows the levels it supports, with its native mode in the hint. */
const LEVELS: Level[] = [
  { id: 'ask', name: 'Ask', hint: 'Ask before actions the harness rules flag', native: { claude: 'default', agy: 'default', codex: 'on-request' } },
  { id: 'ask-more', name: 'Ask for every command', hint: 'Ask before any command outside a trusted set', native: { codex: 'untrusted' } },
  { id: 'accept-edits', name: 'Accept edits', hint: 'Allow file edits without asking; ask for the rest', native: { claude: 'acceptEdits', agy: 'accept-edits' } },
  { id: 'auto', name: 'Auto-review', hint: 'The harness reviews requests itself and escalates doubtful ones', native: { claude: 'auto', agy: 'auto', codex: 'auto-review' } },
  { id: 'plan', name: 'Plan only', hint: 'Plan before executing anything', native: { claude: 'plan', agy: 'plan' } },
  { id: 'deny', name: 'Deny unless allowed', hint: 'Never ask; deny anything not already allowed', native: { claude: 'dontAsk' } },
  { id: 'pirc-reads', name: 'Ask, allow Starchoir reads', hint: 'Ask as usual, but always allow Starchoir\'s checked read tools', native: { agy: 'pirc-reads' } },
  // Antigravity's native skip flag only exists at launch; Starchoir approving every tool request gives the same effect live.
  { id: 'skip', name: 'YOLO', hint: 'Run everything without asking', native: { claude: 'bypassPermissions', codex: 'never', agy: 'pirc-tools' } },
];
const NATIVE_NAMES: Record<string, string> = { default: 'Default', acceptEdits: 'acceptEdits', 'accept-edits': 'Accept edits', auto: 'Auto', plan: 'Plan', dontAsk: 'dontAsk', bypassPermissions: 'bypassPermissions', 'on-request': 'on-request', untrusted: 'untrusted', 'auto-review': 'auto-review', never: 'never, full access', 'pirc-reads': 'Starchoir reads', 'pirc-tools': 'Starchoir approves every tool request' };
const kindOf = (harness: Harness) => harness === 'claude' || harness === 'codex' || harness === 'agy' ? harness : undefined;

export interface SkipFlag { requested: boolean; running?: boolean }
export function ApprovalMode({ settings, disabled, choose, harness, skip, chooseSkip, status }: {
  harness?: Harness; settings?: NonNullable<Summary['approvalModes']>; disabled: boolean; choose(mode: string): void;
  /** Antigravity's native skip launch flag (takes effect on the next start); shown as YOLO while requested. */
  skip?: SkipFlag; chooseSkip?(enabled: boolean): void; status?: string;
}) {
  const kind = kindOf(harness);
  const levelOf = (native?: string) => LEVELS.find(level => kind && level.native[kind] === native);
  const offered = LEVELS.filter(level => kind && settings?.choices.includes(level.native[kind] ?? ''));
  const extra = (settings?.choices ?? []).filter(id => !levelOf(id)).map(id => ({ value: `native:${id}`, label: settings?.nativeLabels?.find(option => option.id === id)?.name ?? id, hint: `Native mode ${id}` }));
  if (!offered.length && !extra.length) return null;
  const intended = settings?.pending ?? settings?.current;
  const value = kind === 'agy' && skip?.requested ? 'skip' : levelOf(intended)?.id ?? (intended ? `native:${intended}` : '');
  const hintFor = (level: Level) => {
    const native = kind && level.native[kind];
    return native ? `${level.hint} (${kind === 'claude' ? 'Claude' : kind === 'codex' ? 'Codex' : 'Antigravity'}: ${NATIVE_NAMES[native] ?? native})` : level.hint;
  };
  const options = [...offered.map(level => ({ value: level.id, label: level.name, hint: hintFor(level) })), ...extra];
  const active = kind === 'agy' && skip?.running ? 'YOLO' : levelOf(settings?.current)?.name ?? settings?.current;
  const pending = [
    settings?.pending && settings.pending !== settings.current ? `${levelOf(settings.pending)?.name ?? settings.pending} applies when idle` : '',
    kind === 'agy' && skip && skip.running !== undefined && skip.requested !== skip.running ? skip.requested ? 'Native skip flag applies on next start' : 'Native skip flag ends on next start' : '',
  ].filter(Boolean).join(' · ');
  function apply(next: string) {
    if (next.startsWith('native:')) { choose(next.slice(7)); return; }
    const level = LEVELS.find(entry => entry.id === next); if (!level || !kind) return;
    if (kind === 'agy' && skip?.requested && level.id !== 'skip') chooseSkip?.(false);
    const native = level.native[kind];
    if (native && native !== intended) choose(native);
  }
  return <span className="setting-select approval-mode" data-kind="approval" data-mode={value === 'skip' ? 'skip' : value}>
    <Select variant="ghost" icon={value === 'skip' ? 'yolo' : 'approval'} aria-label="Approvals" title={`Approvals: ${active}${pending ? ` · ${pending}` : ''}`} value={value} disabled={disabled} options={options} onChange={event => apply(event.target.value)} />
    {(status || pending) && <small className="setting-pending" role="status">{status || pending}</small>}
  </span>;
}
