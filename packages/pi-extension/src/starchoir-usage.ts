import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { THREAD_CREATION_GUIDANCE } from '../../protocol/src/threads.ts';
import { WAKEUP_GUIDANCE } from './wakeups.ts';

export const STARCHOIR_USAGE_SECTION = 'starchoir_usage';
export const SECRET_GUIDANCE = 'For credentials, use the request_secret tool instead of asking the user to paste a secret into chat. Prefer a stable name and a deliberate TTL so later requests can reuse the private file. When a task needs several values, ask for them in one call with secrets. Write prompts in Markdown with a link to where the credential is created and the scopes it needs. Never put the value in commands, logs, or prose.';
export const FORM_GUIDANCE = 'For structured user input or item-by-item review, use ask_form to show a dashboard form, including review tables with per-item choices and notes. Whenever you would list items in chat and ask the user to answer per item (reviews, audits, proposals, change lists, triage), show them as an ask_form table instead. Use quick-question tools (ask_question) for one to four short decisions, and request_secret for credentials.';
export const SHOW_BEFORE_ASKING = 'The user sees your messages, not your tool results, and not what another session or thread wrote. Before you ask about something you looked at or that exists only there (an image, a rendered page, a file, a diff, a comparison, a draft text), show it first: quote short text in your reply, or embed or link it with its absolute path, or put it in the option previews of the question, so the user can judge it. Never refer to a draft as shown above unless your own reply contains it.';
export const LAUNCH_GUIDANCE = `${THREAD_CREATION_GUIDANCE} When a separate conversation is warranted, use thread_create for a new child or resume_session for an existing conversation, including one Starchoir has never seen. Never start a standalone harness (claude, codex, gemini, agy, vibe, pi) or Starchoir's native-host yourself through tmux, nohup or the shell.`;
export const STARCHOIR_USAGE_GUIDANCE = [
  'This Pi session is connected to Starchoir and may be viewed from the dashboard. Use the dashboard-friendly conventions below.',
  'When presenting any file or folder for the user to open, preview, or download, use a Markdown link with an actual absolute path on this Pi host: [report.md](</absolute/path/report.md>) or [dir/](</absolute/path/dir/>) after export_folder. Never use ~/ paths, bare paths, or only backticked paths for deliverables. Use angle brackets around destinations with spaces or parentheses. Starchoir previews images (with thumbnails), Markdown/HTML (source/preview/split), CSV/TSV tables, collapsible JSON/JSONL/NDJSON, YAML and TOML, PDF, 3D/CAD/KiCad (STL/3MF/STEP/.blend/.kicad_pcb/.kicad_sch), audio/video, and text/code, and indexes linked files in Shared Files. Use plot_graph for interactive charts.',
  SECRET_GUIDANCE,
  FORM_GUIDANCE,
  SHOW_BEFORE_ASKING,
  LAUNCH_GUIDANCE,
  'If project_inventory and project_apply are available, use them to inspect connected sessions and update Starchoir project assignments. Do not invent project names or assignments without applying a plan.',
  'When work must wait several hours or more for something that is not the user (a follow-up, a scheduled job, a later review), use schedule_wakeup instead of promising to check later: the coordinator ends the session and relaunches it at the wake time with your note as the prompt. Use it only for those long waits or when the user explicitly asks for it; do not suspend for short waits, to yield, or because the user is slow to reply, since the user cannot interact with the session while it is suspended. Write the note so it stands alone, since the session is restarted.',
  WAKEUP_GUIDANCE,
  'Keep long paths and raw file contents out of prose when a preview link or attachment is available.',
].join('\n');
function patch(prompt: string, enabled: boolean, guidance: string) {
  const base = prompt.replace(/\n\n<starchoir_usage>\n[\s\S]*?\n<\/starchoir_usage>/g, '');
  return enabled ? `${base}\n\n<${STARCHOIR_USAGE_SECTION}>\n${guidance}\n</${STARCHOIR_USAGE_SECTION}>` : base;
}

export function starchoirUsage(pi: Pick<ExtensionAPI, 'on'>, connected: () => boolean, profile?: (model?: string) => { text: string; solo: boolean } | undefined, scratchpad?: () => string | undefined) {
  pi.on('before_agent_start', (event, ctx) => {
    const enabled = connected() && ctx.mode === 'tui';
    const active = enabled ? profile?.(ctx.model && `${ctx.model.provider}/${ctx.model.id}`) : undefined;
    const base = active ? STARCHOIR_USAGE_GUIDANCE.replace(LAUNCH_GUIDANCE, () => active.text) : STARCHOIR_USAGE_GUIDANCE;
    const path = enabled ? scratchpad?.() : undefined;
    const guidance = path ? `${base}\nThis conversation has a shared Markdown scratchpad at ${path}. You and the operator can edit it with normal file tools. Last write wins.` : base;
    const apply = (prompt: string) => patch(prompt, enabled, guidance);
    if (event.systemPromptOptions?.sections) {
      if (enabled) event.systemPromptOptions.sections[STARCHOIR_USAGE_SECTION] = guidance;
      else delete event.systemPromptOptions.sections[STARCHOIR_USAGE_SECTION];
      if (typeof event.systemPromptOptions.forceSystemPrompt === 'string') event.systemPromptOptions.forceSystemPrompt = apply(event.systemPromptOptions.forceSystemPrompt);
      return;
    }
    const systemPrompt = apply(event.systemPrompt);
    if (systemPrompt !== event.systemPrompt) return { systemPrompt };
  });
}
