import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { CapabilityDefinition } from '@starsong/agentic-toolkit/types';
import { WAKEUP_MAX_AHEAD_MS, WAKEUP_MAX_REPEAT_COUNT, WAKEUP_MIN_REPEAT_MS, type Wakeup } from '../../protocol/src/wakeups.ts';
import { capability, object, text, uuid, TextReply } from '../../protocol/src/tool-definition.ts';
import { starchoirToolkit, registerPiTools } from '../../protocol/src/tool-runtime.ts';
import type { AgentClient } from './client.ts';

export type WakeupError = 'invalid' | 'limited' | 'unavailable';
export type WakeupReply =
  | { wakeup: Wakeup | null; active: Wakeup[]; error?: WakeupError }
  | { cancelled: string[]; active: Wakeup[]; error?: WakeupError };
export const wakeupErrorText: Record<WakeupError, string> = {
  invalid: 'The coordinator rejected the wake-up as invalid or out of range.',
  limited: 'The coordinator hit its wake-up limit. Cancel one you no longer need, or try later.',
  unavailable: 'The coordinator could not record the wake-up. Nothing was scheduled; try again.',
};
export type WakeupClient = Pick<AgentClient, 'wakeups'> & { supportsWakeupRepeat?: boolean };
const UNITS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
/** Parse a compact duration such as `3d`, `36h`, `90m` or `1d12h`. */
export function parseWakeupDelay(value: string): number | undefined {
  const text = value.trim().toLowerCase();
  if (!text) return undefined;
  let total = 0; let index = 0; let groups = 0;
  const pattern = /(\d+)([smhdw])/g; let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index !== index) return undefined;
    total += Number(match[1]) * UNITS[match[2]!]!; index = pattern.lastIndex; groups++;
  }
  return groups && index === text.length && Number.isSafeInteger(total) ? total : undefined;
}
export function parseWakeupTime(value: string): number | undefined {
  const at = Date.parse(value.trim());
  return Number.isFinite(at) ? at : undefined;
}
export function wakeupClock(at: number) { return new Date(at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; }
export function wakeupRemaining(ms: number) {
  if (ms <= 0) return 'due now';
  const parts: string[] = [];
  for (const [unit, span] of [['w', UNITS.w!], ['d', UNITS.d!], ['h', UNITS.h!], ['m', UNITS.m!]] as const) { const count = Math.floor(ms / span); if (count) { parts.push(`${count}${unit}`); ms -= count * span; } }
  return parts.slice(0, 2).join(' ') || 'under a minute';
}
/** How a repeating wake-up continues, e.g. "repeats every 6h, 3 runs left". */
export function wakeupRepeatText(repeat: NonNullable<Wakeup['repeat']>) {
  return `repeats every ${wakeupRemaining(repeat.everyMs)}${repeat.left ? `, ${repeat.left} run${repeat.left === 1 ? '' : 's'} left` : ''}${repeat.until ? `, until ${wakeupClock(repeat.until)}` : ''}`;
}
const describe = (list: Wakeup[], now: number) => list.length ? list.map(row => `- ${row.id} · ${wakeupClock(row.dueAt)} (in ${wakeupRemaining(row.dueAt - now)}) · ${row.status}${row.end ? '' : ' · session stays running'}${row.repeat ? ` · ${wakeupRepeatText(row.repeat)}` : ''}${row.reason ? ` · ${row.reason}` : ''}: ${row.note ? JSON.stringify(row.note) : '(default wake prompt)'}`).join('\n') : '(none)';
/** Steers timed work to the coordinator's scheduler; shared by every harness's guidance. */
export const WAKEUP_GUIDANCE = "For timed or recurring checks, prefer schedule_wakeup (with end: false, and repeat for recurring ones) over the harness's own scheduler or cron, because those runs are visible in Starchoir and survive restarts.";
const DESCRIPTION = `Suspend this session and have the coordinator resume it at a future time. Use this only for waits of several hours or more, or when the user explicitly asks for it: suspending ends the session, and the user cannot interact with it until it wakes. Do not use it for short waits, to yield, or because the user is slow to reply. The session is ended once it is idle and relaunched later on the same machine with the recorded note delivered as a prompt. Give exactly one of delay ("3d", "36h", "90m", "1d12h") or at (ISO-8601). The note is an instruction to your future self and is what the resumed session receives; keep it self-contained because the session is restarted. Scheduling needs another connected Pi on this machine (or the coordinator, when it runs there) to relaunch the session; if none is available the wake-up stays queued until one is. For a recurring check, add repeat (an interval of at least 1 minute, such as "6h"), usually with end: false: the coordinator delivers the note again after each run until you cancel it, or until count runs or the until time are reached. Runs missed while the session could not be woken are not replayed; the next run tells you how many were missed so you can decide whether to catch up. ${WAKEUP_GUIDANCE} Returns the active wake-ups for this conversation.`;

/**
 * `schedule_wakeup` suspends the calling session: the coordinator ends it once idle and relaunches the
 * same conversation at the wake time, delivering the note as the waking prompt. It needs another
 * connected Pi on the machine (or the coordinator itself, when it runs there) to perform the relaunch.
 */
export function wakeupCapabilities(client: () => WakeupClient | undefined): CapabilityDefinition[] {
  const invalid = (message: string) => new TextReply(message, { error: 'invalid' });
  return [
    capability('schedule_wakeup', 'Schedule wake-up', 'write',
      DESCRIPTION,
      object({
        delay: { ...text, description: "Time until the session wakes, e.g. '3d', '36h', '90m', '1d12h'." },
        at: { ...text, description: 'Absolute ISO-8601 wake time. Use instead of delay.' },
        note: { type: 'string', description: 'Prompt delivered to this session when it wakes. Write it as an instruction to your future self.' },
        end: { type: 'boolean', description: 'End this session now and relaunch it at the wake time. Default true; pass false to keep the session running and only be prompted later.' },
        repeat: { ...text, description: "Repeat interval after the first wake-up, e.g. '6h' or '1d'. At least 1 minute. Without delay or at, the first run is one interval from now." },
        count: { type: 'integer', minimum: 1, maximum: WAKEUP_MAX_REPEAT_COUNT, description: 'With repeat: total number of runs. Omit to repeat until cancelled.' },
        until: { ...text, description: 'With repeat: ISO-8601 time after which no further run is scheduled.' },
      }),
      async (params, ctx) => {
        const now = Date.now();
        const delay = params.delay === undefined ? undefined : parseWakeupDelay(params.delay);
        const at = params.at === undefined ? undefined : parseWakeupTime(params.at);
        if (params.delay !== undefined && params.at !== undefined) return invalid('Give either delay or at, not both.');
        if (params.delay !== undefined && delay === undefined) return invalid(`Could not read "${params.delay}" as a duration. Use forms like 3d, 36h, 90m or 1d12h.`);
        if (params.at !== undefined && at === undefined) return invalid(`Could not read "${params.at}" as an ISO-8601 time.`);
        const every = params.repeat === undefined ? undefined : parseWakeupDelay(params.repeat);
        const until = params.until === undefined ? undefined : parseWakeupTime(params.until);
        if (params.repeat !== undefined && (every === undefined || every < WAKEUP_MIN_REPEAT_MS || every > WAKEUP_MAX_AHEAD_MS)) return invalid(`Could not use "${params.repeat}" as a repeat interval. Use forms like 30m, 6h or 1d, between 5 minutes and 366 days.`);
        if (every === undefined && (params.count !== undefined || params.until !== undefined)) return invalid('count and until only apply together with repeat.');
        if (params.until !== undefined && until === undefined) return invalid(`Could not read "${params.until}" as an ISO-8601 time.`);
        const dueAt = at ?? (delay === undefined ? every === undefined ? undefined : now + every : now + delay);
        if (until !== undefined && dueAt !== undefined && until < dueAt) return invalid('until must not be earlier than the first wake-up.');
        if (dueAt === undefined) return invalid('Give a delay or an at time, for example delay "3d".');
        if (dueAt < now + 60_000 || dueAt > now + WAKEUP_MAX_AHEAD_MS) return invalid('Wake-up times must be between one minute and 366 days from now.');
        const connection = client();
        if (!connection) return new TextReply('Wake-up scheduling needs a connected coordinator. Connect this session first.', { error: 'unavailable' });
        if (every !== undefined && !connection.supportsWakeupRepeat) return new TextReply('This coordinator does not support repeating wake-ups. Nothing was scheduled. Schedule a single wake-up and have its note schedule the next one.', { error: 'unavailable' });
        const repeat = every === undefined ? undefined : { everyMs: every, ...(params.count === undefined ? {} : { count: params.count }), ...(until === undefined ? {} : { until }) };
        const reply = await connection.wakeups({ dueAt, ...(params.note === undefined ? {} : { note: params.note }), ...(params.end === undefined ? {} : { end: params.end }), ...(repeat ? { repeat } : {}) }, ctx.signal) as Extract<WakeupReply, { wakeup: Wakeup | null }> | undefined;
        if (!reply) return new TextReply('The coordinator did not answer. Nothing is guaranteed to be scheduled; check before relying on it.', { error: 'unavailable' });
        if (reply.error) return new TextReply(wakeupErrorText[reply.error], { error: reply.error });
        if (!reply.wakeup) return new TextReply('The coordinator did not record the wake-up.', { error: 'unavailable' });
        const row = reply.wakeup;
        const ending = row.end && row.status === 'ending';
        return new TextReply(`Wake-up ${row.id} scheduled for ${wakeupClock(row.dueAt)} (in ${wakeupRemaining(row.dueAt - now)}). ${ending ? 'This session will end as soon as it is idle and be relaunched then.' : 'This session stays running and will be prompted then.'}${row.repeat ? ` It ${wakeupRepeatText(row.repeat)}; cancel it with the wakeups tool when it is no longer needed.` : ''}\nActive wake-ups for this conversation:\n${describe(reply.active, now)}`,
          { id: row.id, dueAt: row.dueAt, status: row.status, active: reply.active.length });
      }),
    capability('wakeups', 'Wake-ups', 'write',
      'List, or cancel, the scheduled wake-ups for this conversation. Without arguments it lists them. Cancel specific ones with ids, or everything not yet delivered with all: true.',
      object({
        ids: { type: 'array', items: uuid, description: 'Wake-up IDs to cancel.' },
        all: { type: 'boolean', description: 'Cancel every wake-up of this conversation that has not woken it yet.' },
      }),
      async (params, ctx) => {
        const connection = client();
        if (!connection) return new TextReply('Wake-up state needs a connected coordinator.', { error: 'unavailable' });
        const reply = await connection.wakeups({ ...(params.ids?.length ? { ids: params.ids } : {}), ...(params.all ? { all: true } : {}) }, ctx.signal) as WakeupReply | undefined;
        if (!reply) return new TextReply('The coordinator did not answer; wake-up state is unknown.', { error: 'unavailable' });
        if (reply.error) return new TextReply(wakeupErrorText[reply.error], { error: reply.error });
        const cancelled = 'cancelled' in reply ? reply.cancelled : [];
        const now = Date.now();
        const head = cancelled.length ? `Cancelled ${cancelled.length} wake-up${cancelled.length === 1 ? '' : 's'}. ` : '';
        return new TextReply(`${head}Active wake-ups for this conversation:\n${describe(reply.active, now)}`, { cancelled: cancelled.length, active: reply.active.length });
      }),
  ];
}

export function wakeupTools(pi: Pick<ExtensionAPI, 'registerTool'>, client: () => AgentClient | undefined) {
  registerPiTools(pi, starchoirToolkit(wakeupCapabilities(client), { harness: 'pi' }));
}
