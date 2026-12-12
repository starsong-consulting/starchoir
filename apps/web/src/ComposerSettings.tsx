import React from 'react';
import type { Control, Summary } from '../../../packages/protocol/src/index.ts';
import { harnessLabel, nativeIdentity } from '../../../packages/protocol/src/native-harness.ts';
import type { SubagentMeta } from '../../../packages/protocol/src/subagents.ts';
import { THINKING_LEVELS } from '../../../packages/protocol/src/thinking.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { ApprovalMode } from './ApprovalMode.tsx';
import { ClaudeModeControls } from './ClaudeModeControls.tsx';
import { Select } from './CommandControls.tsx';
import { ComposerStatus } from './ComposerStatus.tsx';
import { ContextWindow } from './ContextWindow.tsx';
import { HarnessMark } from './HarnessMark.tsx';
import { ModelChooser } from './ModelChooser.tsx';
import { useModelCatalog, type CatalogRequest } from './model-catalog.ts';
import type { PendingSettings } from './settings.ts';

/** The part of an inventory session the composer settings read. */
export interface SettingsSession {
  id: string; machine: string; localId: string; status: string; controllable: boolean; summary: Summary; question?: unknown; subagents?: SubagentMeta;
  advancedControls?: boolean; thinkingControls?: boolean; thinkingWhileBusy?: boolean; modelWhileBusy?: boolean; claudeBusyModes?: boolean; agySkip?: { requested: boolean; running?: boolean };
}

/** The model and thinking level the session will run once pending settings apply. */
const THINKING_SHORT: Record<string, string> = { off: 'off', minimal: 'min', low: 'L', medium: 'M', high: 'H', xhigh: 'XH', max: 'max' };
export function desiredSettings(session: SettingsSession, pending?: PendingSettings) {
  return {
    model: pending?.model?.value ?? (pending?.flight?.kind === 'model' ? pending.flight.choice.value : session.summary.model),
    thinking: pending?.thinking?.value ?? (pending?.flight?.kind === 'thinking' ? pending.flight.choice.value : session.summary.thinking),
  };
}

/** The status line above the composer while model or thinking changes wait to apply. */
export function PendingSettingsBar({ session, pending, available, clear }: { session: SettingsSession; pending: PendingSettings; available: boolean; clear: () => void }) {
  const native = nativeIdentity(session.localId), harnessName = harnessLabel(native?.harness);
  const notice = pending.flight ? `Sending setting · waiting for ${harnessName} to confirm…` : pending.retryAt !== undefined ? `${harnessName} has not confirmed the setting yet · retrying…` : !available ? `Settings saved in this tab · waiting for ${harnessName} to reconnect.` : session.summary.state === 'idle' && !session.summary.pending ? 'Applying settings to the idle session…' : pending.model ? session.modelWhileBusy ? 'Applying model for subsequent requests. Thinking follows confirmed model selection.' : native ? `Model changes wait until ${harnessName} is idle.` : 'This session has an older extension that waits for idle model changes. Reload it when idle to enable changes during work.' : !session.thinkingWhileBusy ? `Thinking change waits for idle ${harnessName}. Keep this tab open.` : 'Applying thinking level for subsequent model requests…';
  const model = desiredSettings(session, pending).model;
  return <div className="pending-settings" role="status"><span>{notice}{native?.harness === 'claude' && model !== session.summary.model && ` Running: ${session.summary.claudeResolvedModel ?? session.summary.model ?? 'unknown'}; requested: ${model}.`}</span><button type="button" onClick={clear}>Clear pending settings</button></div>;
}

/**
 * The toolbar under a composer: harness, model, thinking, delivery, approvals, activity and context window.
 * Every lane renders it for its own session; changes go to that session.
 */
export function ComposerSettings({ session, stale, closing = false, busy = false, navigating = false, pending, queueSetting, send, request, commands, claudeTarget, claudeAvailable, modelLists, pinnedModels, onPinnedChange, stageAgySkip, delivery, threadMenu }: {
  session: SettingsSession; stale: boolean;
  /** The session is being ended or replaced. */
  closing?: boolean;
  /** A control request of this lane is in flight. */
  busy?: boolean;
  navigating?: boolean;
  pending?: PendingSettings;
  queueSetting: (kind: 'model' | 'thinking', value: string) => void;
  send: (control: Control) => unknown;
  request: CatalogRequest;
  commands: { id: string; session: string; status: string }[];
  /** The Claude session whose mode the controls change; the session itself unless a switch targets another one. */
  claudeTarget?: SettingsSession; claudeAvailable?: boolean;
  modelLists?: Record<string, string[]>; pinnedModels?: string[]; onPinnedChange?: (models: string[]) => Promise<void>;
  stageAgySkip?: (enabled: boolean) => void;
  delivery?: React.ReactNode; threadMenu?: React.ReactNode;
}) {
  const native = nativeIdentity(session.localId), harnessName = harnessLabel(native?.harness);
  const available = session.controllable && !stale && !closing;
  const canManage = available && !!session.advancedControls;
  const [open, setOpen] = React.useState(false);
  const { catalog: current, error: catalogError } = useModelCatalog(session.id, open && available, request);
  const catalogNote = catalogError || (current?.available ? current.complete ? current.omitted ? `${current.omitted} models exceed supported identifier/catalog limits.` : undefined : 'Loading full model list…' : current && native ? `${harnessName} has not provided a model list.` : current ? 'Reload Pi to enable the full model list.' : undefined);
  const desired = desiredSettings(session, pending);
  const thinkingHint = native && !session.summary.thinkingLevels?.length ? `${harnessName} reported no thinking levels for this model.` : !session.thinkingControls || !session.advancedControls ? native ? `Thinking changes are unavailable for this ${harnessName} session.` : 'Update or reload the coordinator extension in Pi to enable thinking changes.'
    : !available ? `Saved in this tab until ${harnessName} reconnects. Keep this tab open.`
    : pending?.model || pending?.flight?.kind === 'model' ? 'Thinking applies after the pending model change is confirmed.'
    : !session.thinkingWhileBusy && (session.summary.state !== 'idle' || session.summary.pending) ? native ? `Thinking changes wait until ${harnessName} is idle.` : 'This extension waits for idle Pi with no queued messages. Reload it when idle to enable thinking changes during work.'
    : 'Applies to subsequent model requests.';
  const thinkingTitle = `Thinking: ${session.summary.thinking ?? 'unknown'}${desired.thinking && desired.thinking !== session.summary.thinking ? ` · Requested: ${desired.thinking}` : ''} · ${thinkingHint}`;
  const claude = claudeTarget ?? (native?.harness === 'claude' ? session : undefined);
  const mode = claude ? <ClaudeModeControls key={`policy/${claude.id}`} target={claude} available={claudeAvailable ?? (available && !!claude.advancedControls)} destination={claude.id !== session.id} request={request} commands={commands} />
    : session.summary.approvalModes ? <ApprovalMode harness={native?.harness} settings={session.summary.approvalModes} skip={session.agySkip} chooseSkip={session.agySkip && stageAgySkip ? stageAgySkip : undefined} disabled={!canManage || busy || closing || (session.agySkip?.running === undefined && (session.summary.state !== 'idle' || session.summary.pending)) || navigating} choose={value => void send({ kind: 'approval_mode', mode: value })} />
    : session.summary.harnessMode === 'auto' ? <span className="composer-flag" role="img" aria-label="Auto mode" title="Auto mode"><ActionIcon name="auto-mode" /></span>
    : session.summary.harnessMode && <small className="composer-flag" title="Native harness execution mode">Mode: {session.summary.harnessMode}</small>;
  return <div className="composer-toolbar" role="group" aria-label="Session metadata">
    <div className="composer-settings">
      <HarnessMark harness={native?.harness} />
      <ModelChooser key={session.id} model={desired.model} models={current?.available ? current.models : session.summary.models ?? modelLists?.[`${session.machine}/${native?.harness ?? 'pi'}`] ?? []} pinnedModels={pinnedModels} onPinnedChange={onPinnedChange}
        note={[session.summary.claudeResolvedModel && `Running: ${session.summary.claudeResolvedModel}`, catalogNote].filter(Boolean).join(' · ')} onOpenChange={setOpen}
        disabled={closing || native?.harness === 'claude' && !session.summary.models?.length && !session.summary.claudeResolvedModel} onSelect={value => queueSetting('model', value)} />
      <span className="setting-select" data-level={session.summary.thinking ?? 'unknown'}><Select variant="ghost" icon="thinking" aria-label="Thinking" aria-description={thinkingHint} title={thinkingTitle} placeholder="Thinking" value={desired.thinking ?? ''}
        disabled={closing || !!native && (!session.summary.thinkingLevels?.length || available && !session.thinkingControls)} options={(session.summary.thinkingLevels ?? (native ? [] : THINKING_LEVELS)).map(level => ({ value: level, label: level, short: THINKING_SHORT[level] ?? level }))}
        onChange={event => { const level = THINKING_LEVELS.find(value => value === event.target.value); if (level) queueSetting('thinking', level); }} /></span>
      {delivery}
      {mode}
    </div>
    <div className="composer-readout">{threadMenu}<ComposerStatus question={!!session.question} summary={session.summary} available={available} stale={stale} status={session.status} subagents={session.subagents} />
      <ContextWindow key={session.id} summary={session.summary} harness={harnessName} confirmed={available} disabled={!canManage || busy || !!pending || navigating} onModel={value => queueSetting('model', value)} onBudget={(model, tokens) => void send({ kind: 'context_budget', model, tokens })} /></div>
  </div>;
}
