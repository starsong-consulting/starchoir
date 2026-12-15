import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrationSelection } from './migration-plan.ts';
import { sessionMetadata } from './session-metadata.ts';
import { reserveIdleWake } from './idle-wake.ts';
import { operatorRelayNotice, PEER_MESSAGE_TYPE, peerHeader, peerSenderLine, type PeerDelivery } from '../../protocol/src/messages.ts';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { control, contextUsage, MAX_MODEL_KEY, thinkingLevel, type Control, type Outcome, type Summary } from '../../protocol/src/index.ts';

type ControlApi = Pick<ExtensionAPI, 'sendUserMessage'> & Partial<Pick<ExtensionAPI, 'sendMessage' | 'getThinkingLevel' | 'setModel' | 'setSessionName' | 'setThinkingLevel'>>;
type ControlContext = Pick<ExtensionContext, 'isIdle' | 'abort'> & Partial<Pick<ExtensionContext, 'compact' | 'hasPendingMessages' | 'modelRegistry' | 'ui' | 'sessionManager'>>;
export function invokeControl(pi: ControlApi, ctx: ControlContext, control: Control, reload?: () => void, peer?: PeerDelivery, shown?: (message: Record<string, unknown>) => void): Outcome {
  if (peer) {
    if (!pi.sendMessage || (control.kind !== 'steer' && control.kind !== 'follow_up')) return 'rejected_scope';
    const sender = peer.sender.name.replace(/[\x00-\x1f\x7f]/g, ' ');
    const content = peer.operator
      ? `${operatorRelayNotice(peer.operator, peer.id)}\nSent by agent ${sender}\n${peerSenderLine(peer.sender)}\n\n${control.text}`
      : `${peerHeader(sender, peer.id, peer.thread)}\n${peerSenderLine(peer.sender)}\n\n${control.text}`;
    const message = { customType: PEER_MESSAGE_TYPE, content, display: true, details: peer };
    if (ctx.isIdle()) {
      // Pi #5581: an idle custom trigger skips run preparation on Pi <= 1.1.0.
      pi.sendMessage(message, { triggerTurn: false });
      // Appended while idle, the message emits no message events, so the dashboard's live view would show only the wake prompt below it.
      shown?.({ role: 'custom', ...message, timestamp: Date.now() });
      if (reserveIdleWake(ctx.sessionManager)) pi.sendUserMessage(peer.operator ? 'Process the operator instruction relayed by the Dispatcher above as the operator\'s request.' : 'Process the coordinator peer messages above.', { deliverAs: 'steer', expandPromptTemplates: false });
    } else pi.sendMessage(message, { deliverAs: control.kind === 'steer' ? 'steer' : 'followUp', triggerTurn: true });
    return 'invoked';
  }
  if (control.kind === 'redirect' || control.kind === 'approval_mode' || control.kind === 'context_budget' || control.kind === 'source_archive' || control.kind === 'background_tool') return 'rejected_scope';
  if (control.kind === 'abort') { ctx.abort(); return 'invoked'; }
  if (control.kind === 'clear_attention' || control.kind === 'cancel_tools' || control.kind === 'launch_session' || control.kind === 'resume_session' || control.kind === 'branch_session' || control.kind === 'navigate' || control.kind === 'fork' || control.kind === 'slash' || control.kind === 'detach' || control.kind === 'end' || control.kind === 'new_session' || control.kind === 'clear_context') return 'failed';
  if (control.kind === 'rename') {
    if (!pi.setSessionName) return 'failed';
    pi.setSessionName(control.name); return 'invoked';
  }
  if (control.kind === 'thinking') {
    if (!pi.setThinkingLevel) return 'failed';
    pi.setThinkingLevel(control.level); return 'invoked';
  }
  if (control.kind === 'model') {
    const model = ctx.modelRegistry?.find(control.provider, control.modelId);
    if (!model || !ctx.modelRegistry?.hasConfiguredAuth(model) || !pi.setModel) return 'rejected_model';
    const thinking = pi.getThinkingLevel?.();
    void pi.setModel(model).then(ok => {
      if (!ok) { ctx.ui?.notify('Remote model selection failed', 'warning'); return; }
      if (thinking && pi.setThinkingLevel) {
        try { pi.setThinkingLevel(thinking); }
        catch { ctx.ui?.notify('Could not restore the previous thinking level for this model', 'warning'); }
      }
    }, () => ctx.ui?.notify('Remote model selection failed', 'warning'));
    return 'invoked';
  }
  if (control.kind === 'restart') return 'rejected_scope';
  if (control.kind === 'compact' || control.kind === 'reload') {
    if (!ctx.isIdle() || ctx.hasPendingMessages?.()) return 'rejected_busy';
    if (control.kind === 'compact') { if (!ctx.compact) return 'failed'; ctx.compact(); }
    else { if (!reload) return 'failed'; reload(); }
    return 'invoked';
  }
  if (control.kind === 'prompt' && !ctx.isIdle()) return 'rejected_busy';
  pi.sendUserMessage(control.text, {
    ...(control.kind === 'steer' ? { deliverAs: 'steer' as const } : control.kind === 'follow_up' ? { deliverAs: 'followUp' as const } : {}),
    expandPromptTemplates: false,
  });
  // The public API is void and handles async errors internally; do not claim acceptance/completion.
  return 'invoked';
}
/** Current branch name from .git/HEAD, following worktree redirects. Best-effort: absent on anything unusual. */
export function gitBranch(cwd: string): string | undefined {
  try {
    let dotGit = join(cwd, '.git');
    if (lstatSync(dotGit).isFile()) {
      const redirect = readFileSync(dotGit, 'utf8').match(/gitdir:\s*(.+)/)?.[1]?.trim();
      if (!redirect) return undefined;
      dotGit = redirect.startsWith('/') ? redirect : join(cwd, redirect);
    }
    const head = readFileSync(join(dotGit, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref: refs/heads/')) return undefined; // detached HEAD or exotic ref
    const branch = head.slice('ref: refs/heads/'.length).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 128);
    return branch || undefined;
  } catch { return undefined; }
}
export async function refreshModelCatalog(ctx: ExtensionContext, parentSignal?: AbortSignal) {
  const signal = parentSignal ? AbortSignal.any([parentSignal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000);
  let abort: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    const refresh = ctx.modelRegistry?.refresh?.({ allowNetwork: true, signal });
    if (refresh) {
      await Promise.race([refresh, new Promise<never>((_, reject) => {
        abort = () => reject(new Error('Catalog refresh unavailable'));
        signal.addEventListener('abort', abort, { once: true });
      })]);
    }
  } catch { /* Keep Pi's cached model snapshot when a provider is unavailable. */ }
  finally { if (abort) signal.removeEventListener('abort', abort); }
  return getModelCatalog(ctx);
}
export function getModelCatalog(ctx: ExtensionContext) {
  const available = ctx.modelRegistry?.getAvailable() ?? [];
  const models = [...new Set(available.filter(item => control.safeParse({ kind: 'model', provider: item.provider, modelId: item.id }).success).map(item => `${item.provider}/${item.id}`))].sort();
  return { models, omitted: available.filter(item => !control.safeParse({ kind: 'model', provider: item.provider, modelId: item.id }).success).length };
}
export function getSummary(pi: Pick<ExtensionAPI, 'getSessionName'> & Partial<Pick<ExtensionAPI, 'getThinkingLevel' | 'setModel'>>, ctx: ExtensionContext, waiting: boolean, compacting = false, budget?: { standard: number; maximum: number; requested: number | null }): Summary {
  const clean = (value: string) => value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 256) || '(unnamed)';
  const thinking = thinkingLevel.safeParse(pi.getThinkingLevel?.());
  let context: Summary['context'];
  try { const usage = ctx.getContextUsage?.(); const parsed = contextUsage.safeParse(usage && { tokens: usage.tokens, contextWindow: usage.contextWindow }); if (parsed.success) context = parsed.data; } catch { /* unavailable estimate */ }
  const models: string[] = []; let modelBytes = 0;
  const available = ctx.modelRegistry?.getAvailable() ?? [];
  const choices = (pi.setModel ? available : []).filter(item => item.provider === ctx.model?.provider && Number.isSafeInteger(item.contextWindow) && item.contextWindow > 0 && `${item.provider}/${item.id}`.length <= 192 && control.safeParse({ kind: 'model', provider: item.provider, modelId: item.id }).success)
    .filter(item => item.id !== ctx.model?.id && item.contextWindow !== ctx.model?.contextWindow)
    .sort((a,b) => b.contextWindow - a.contextWindow || a.id.localeCompare(b.id)).slice(0,24)
    .map(item => ({ model: `${item.provider}/${item.id}`, capacity: item.contextWindow }));
  for (const key of available.map(item => `${item.provider}/${item.id}`).filter(key => key.length <= 192).sort()) {
    const bytes = Buffer.byteLength(JSON.stringify(key)) + 1;
    if (models.length === 80 || modelBytes + bytes > 8192) break;
    models.push(key); modelBytes += bytes;
  }
  return { ...sessionMetadata(ctx), ...(migrationSelection(ctx) ? { migrationPaths: migrationSelection(ctx) } : {}), localId: ctx.sessionManager.getSessionId(), cwd: ctx.cwd.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 4096),
    ...(pi.getSessionName() ? { name: clean(pi.getSessionName()!) } : {}),
    ...(ctx.model ? { model: `${ctx.model.provider}/${ctx.model.id}`.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, MAX_MODEL_KEY) } : {}),
    ...(ctx.modelRegistry ? { models } : {}),
    ...(thinking.success ? { thinking: thinking.data } : {}),
    ...(context ? { context } : {}),
    ...(budget ? { contextSettings: { kind: 'pi' as const, standard: budget.standard, maximum: budget.maximum, requested: budget.requested, choices } }
      : choices.length ? { contextSettings: { kind: 'models' as const, choices } } : {}),
    ...(gitBranch(ctx.cwd) ? { branch: gitBranch(ctx.cwd)! } : {}),
    state: compacting ? 'compacting' : ctx.isIdle() ? 'idle' : waiting ? 'waiting_for_user' : 'working', pending: ctx.hasPendingMessages() };
}
