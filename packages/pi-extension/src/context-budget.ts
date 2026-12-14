import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Outcome } from '../../protocol/src/index.ts';

type Range = { model: string; standard: number; maximum: number; requested: number | null };

// Pi only advertises a single window. Use the same model's Codex metadata, never a sibling model's limit.
function range(ctx: ExtensionContext, home: string) {
  const active = ctx.model;
  if (active?.provider !== 'openai-codex' || active.api !== 'openai-codex-responses' || active.baseUrl !== 'https://chatgpt.com/backend-api') return;
  const base = ctx.modelRegistry.find(active.provider, active.id);
  if (!base) return;
  try {
    const catalog = JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8'));
    const row = catalog.models.find((m: { slug: string }) => m.slug === active.id);
    if (row?.context_window !== base.contextWindow || !Number.isSafeInteger(row.max_context_window) || row.max_context_window <= base.contextWindow) return;
    return { model: `${active.provider}/${active.id}`, standard: base.contextWindow, maximum: Number(row.max_context_window) };
  } catch { return; }
}

export class PiBudgets {
  private current?: Range;
  private applying = false;
  constructor(private pi: ExtensionAPI, private db: DatabaseSync, private session: string,
    private home = process.env.CODEX_HOME ?? join(homedir(), '.codex')) {}

  settings(ctx: ExtensionContext) {
    const row = this.current;
    if (row && ctx.model && row.model === `${ctx.model.provider}/${ctx.model.id}`) return row;
  }
  async selected(ctx: ExtensionContext) {
    if (this.applying) return;
    this.current = undefined;
    const limits = range(ctx, this.home);
    if (!limits) return;
    const saved = this.db.prepare('SELECT tokens FROM pi_context WHERE session=? AND model=?').get(this.session, limits.model)?.tokens;
    this.current = { ...limits, requested: null };
    if (saved === limits.maximum || saved === limits.standard) {
      if (!await this.apply(ctx, saved)) ctx.ui.notify('Pi could not restore the saved context budget.', 'warning');
      else this.current.requested = saved;
    }
  }
  private async apply(ctx: ExtensionContext, tokens: number) {
    const model = ctx.model;
    if (!model || this.applying) return false;
    if (model.contextWindow === tokens) return true;
    this.applying = true;
    const thinking = this.pi.getThinkingLevel();
    try {
      if (!await this.pi.setModel({ ...model, contextWindow: tokens })) return false;
      if (this.pi.getThinkingLevel() !== thinking) this.pi.setThinkingLevel(thinking);
      return ctx.model?.contextWindow === tokens && ctx.model.id === model.id && ctx.model.provider === model.provider;
    } finally { this.applying = false; }
  }
  async change(ctx: ExtensionContext, model: string, tokens: number | null): Promise<Outcome> {
    const row = this.settings(ctx);
    if (!row || row.model !== model || ctx.sessionManager.getSessionId() !== this.session ||
      tokens !== null && tokens !== row.standard && tokens !== row.maximum) return 'rejected_scope';
    if (this.applying || !ctx.isIdle() || ctx.hasPendingMessages()) return 'rejected_busy';
    if (!await this.apply(ctx, tokens ?? row.standard)) return 'rejected_model';
    if (tokens === null) this.db.prepare('DELETE FROM pi_context WHERE session=? AND model=?').run(this.session, model);
    else this.db.prepare('INSERT OR REPLACE INTO pi_context VALUES (?,?,?)').run(this.session, model, tokens);
    row.requested = tokens;
    return 'invoked';
  }
}
