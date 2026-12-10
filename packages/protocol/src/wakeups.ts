import { z } from 'zod';
export const WAKEUP_MAX_ACTIVE = 500;
export const WAKEUP_MAX_PER_CONVERSATION = 20;
export const WAKEUP_MAX_NOTE = 4000;
export const WAKEUP_MAX_AHEAD_MS = 366 * 86_400_000;
export const WAKEUP_EXPIRY_MS = 30 * 86_400_000;
export const WAKEUP_MIN_REPEAT_MS = 60_000;
export const WAKEUP_MAX_REPEAT_COUNT = 1000;
const time = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** Repeat after each delivered run: every interval, for at most count runs in total, none due after until. */
export const wakeupRepeat = z.object({
  everyMs: z.number().int().min(WAKEUP_MIN_REPEAT_MS).max(WAKEUP_MAX_AHEAD_MS),
  count: z.number().int().min(1).max(WAKEUP_MAX_REPEAT_COUNT).optional(),
  until: time.optional(),
}).strict();
export const wakeupStatus = z.enum(['ending', 'waiting', 'resuming', 'delivering', 'done', 'cancelled', 'failed']);
export const wakeup = z.object({
  id: z.string().uuid(),
  session: z.string().min(1).max(400),
  machine: z.string().uuid(),
  localId: z.string().min(1).max(128),
  note: z.string().max(WAKEUP_MAX_NOTE),
  dueAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  end: z.boolean(),
  status: wakeupStatus,
  reason: z.string().max(200).optional(),
  /** Present on repeating wake-ups: dueAt is the next run. left counts the runs still to come, this one included. */
  repeat: z.object({ everyMs: wakeupRepeat.shape.everyMs, runs: z.number().int().nonnegative(), left: z.number().int().positive().optional(), until: time.optional() }).strict().optional(),
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
}).strict();
export const wakeupRequest = z.object({
  id: z.string().uuid(),
  dueAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  note: z.string().max(WAKEUP_MAX_NOTE).optional(),
  end: z.boolean().optional(),
  repeat: wakeupRepeat.optional(),
}).strict();
export const wakeupResponse = z.object({
  id: z.string().uuid(),
  wakeup: wakeup.nullable(),
  active: z.array(wakeup).max(WAKEUP_MAX_PER_CONVERSATION),
  error: z.enum(['invalid', 'limited', 'unavailable']).optional(),
}).strict();
export const wakeupCancelRequest = z.object({
  id: z.string().uuid(),
  ids: z.array(z.string().uuid()).max(WAKEUP_MAX_PER_CONVERSATION).optional(),
  all: z.boolean().optional(),
}).strict();
export const wakeupCancelResponse = z.object({
  id: z.string().uuid(),
  cancelled: z.array(z.string().uuid()).max(WAKEUP_MAX_PER_CONVERSATION),
  active: z.array(wakeup).max(WAKEUP_MAX_PER_CONVERSATION),
  error: z.enum(['invalid', 'limited', 'unavailable']).optional(),
}).strict();
export type Wakeup = z.infer<typeof wakeup>;
export type WakeupStatus = z.infer<typeof wakeupStatus>;
export type WakeupRepeat = z.infer<typeof wakeupRepeat>;
/** The first run after `now` on the schedule that started at `dueAt`: missed runs are not replayed; the next prompt reports them. */
export function nextWakeup(dueAt: number, everyMs: number, now: number) {
  return dueAt + Math.max(1, Math.floor((now - dueAt) / everyMs) + 1) * everyMs;
}
/** The prompt delivered when a suspended session wakes, with the number of repeating runs missed since the last one. */
export function wakeupText(wakeup: Pick<Wakeup, 'note'>, missed = 0) {
  const text = wakeup.note.trim() || 'Scheduled wake-up reached. Continue the task you suspended.';
  return missed > 0 ? `[Starchoir wake-up] ${missed} earlier run${missed === 1 ? '' : 's'} of this repeating wake-up ${missed === 1 ? 'was' : 'were'} missed while the session could not be woken and ${missed === 1 ? 'was' : 'were'} not replayed. Decide whether anything needs catching up.\n\n${text}` : text;
}
