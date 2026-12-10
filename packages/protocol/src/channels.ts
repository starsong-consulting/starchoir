import { z } from 'zod';

export const CHANNEL_SEVERITIES = ['info', 'warning', 'critical'] as const;
export type ChannelSeverity = typeof CHANNEL_SEVERITIES[number];
export const severityRank = (value: ChannelSeverity) => CHANNEL_SEVERITIES.indexOf(value);
export const MAX_CHANNEL_NOTE = 2000;
export const MAX_CHANNEL_TITLE = 160;
export const MAX_CHANNEL_SUMMARY = 1000;
/** The built-in channel and role for Starchoir's own health events. */
export const STARCHOIR_CHANNEL = 'starchoir';

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f]*$/);
export const channelName = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, digits and dashes.');
export const channelRole = z.string().min(1).max(40).regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, digits and dashes.');
export const channelSeverity = z.enum(CHANNEL_SEVERITIES);
export const channelMode = z.enum(['notify', 'claim']);
export const channelAdapter = z.enum(['alertmanager', 'generic']);
export const channelStatus = z.enum(['firing', 'resolved', 'info']);
export type ChannelStatus = z.infer<typeof channelStatus>;
/** A full event id or a unique prefix of at least 8 characters, as printed in notifications. */
const eventRef = z.string().min(8).max(36).regex(/^[0-9a-f-]+$/);
const note = z.string().trim().min(1).max(MAX_CHANNEL_NOTE);

/** Label rule: when every listed label has the given value, the event gets these roles. */
export const channelRule = z.object({ match: z.record(z.string().min(1).max(80), z.string().max(200)).refine(value => Object.keys(value).length >= 1 && Object.keys(value).length <= 8), roles: z.array(channelRole).min(1).max(8) }).strict();
export type ChannelRule = z.infer<typeof channelRule>;

/** The payload of the generic webhook adapter: one event, or { events: [...] }. */
export const genericEvent = z.object({
  key: z.string().min(1).max(200).optional(),
  status: channelStatus.optional(),
  severity: z.string().max(40).optional(),
  title: z.string().min(1).max(400),
  summary: z.string().max(4000).optional(),
  roles: z.array(channelRole).max(8).optional(),
  labels: z.record(z.string().min(1).max(80), z.string().max(400)).optional(),
  links: z.record(z.string().min(1).max(40), z.string().url().max(2000)).optional(),
  data: z.unknown().optional(),
}).strict();
export type GenericEvent = z.infer<typeof genericEvent>;

/** Agent tool operations. The coordinator resolves the caller's conversation from its connection. */
export const channelOperation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('subscribe'), role: channelRole, offline: z.enum(['hold', 'skip']).optional(), minSeverity: channelSeverity.optional() }).strict(),
  z.object({ action: z.literal('unsubscribe'), role: channelRole }).strict(),
  z.object({ action: z.literal('roles') }).strict(),
  z.object({ action: z.literal('events'), channel: channelName.optional(), status: z.enum(['open', 'firing', 'info', 'resolved', 'all']).optional(), limit: z.number().int().min(1).max(50).optional() }).strict(),
  z.object({ action: z.literal('event'), id: eventRef }).strict(),
  z.object({ action: z.literal('claim'), id: eventRef }).strict(),
  z.object({ action: z.literal('release'), id: eventRef, note: note.optional() }).strict(),
  z.object({ action: z.literal('ack'), id: eventRef, note: note.optional() }).strict(),
  z.object({ action: z.literal('resolve'), id: eventRef, note: note.optional() }).strict(),
  z.object({ action: z.literal('note'), id: eventRef, text: note }).strict(),
  z.object({ action: z.literal('publish'), channel: channelName, roles: z.array(channelRole).min(1).max(8), title: line(MAX_CHANNEL_TITLE), text: z.string().trim().max(MAX_CHANNEL_SUMMARY).optional(), severity: channelSeverity.optional(), key: z.string().min(1).max(200).optional() }).strict(),
]);
export type ChannelOperation = z.infer<typeof channelOperation>;

const party = z.object({ machine: z.string().max(100), localId: z.string().max(300), name: z.string().max(200), session: z.string().max(400).optional(), self: z.boolean().optional() }).strict();
export type ChannelParty = z.infer<typeof party>;
/** Who produced an event or note. */
export const channelAuthor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('source'), name: z.string().max(80) }).strict(),
  z.object({ kind: z.literal('session'), machine: z.string().max(100), localId: z.string().max(300), name: z.string().max(200) }).strict(),
  z.object({ kind: z.literal('coordinator') }).strict(),
  z.object({ kind: z.literal('user') }).strict(),
]);
export type ChannelAuthor = z.infer<typeof channelAuthor>;
export const channelEventSummary = z.object({
  id: z.string().uuid(), channel: channelName, mode: channelMode, status: channelStatus, severity: channelSeverity, title: z.string(), roles: z.array(z.string()),
  firstSeen: z.number().int(), lastSeen: z.number().int(), resolvedAt: z.number().int().optional(), revision: z.number().int(),
  claimedBy: party.optional(), leaseUntil: z.number().int().optional(), acked: z.boolean(), escalated: z.boolean().optional(), notes: z.number().int(),
}).strict();
export type ChannelEventSummary = z.infer<typeof channelEventSummary>;
export const channelNote = z.object({ author: channelAuthor, text: z.string(), at: z.number().int() }).strict();
export const channelEventDetail = channelEventSummary.extend({
  summary: z.string(), source: channelAuthor, workflow: z.string().optional(), payload: z.unknown(), payloadTruncated: z.boolean().optional(),
  noteList: z.array(channelNote),
  deliveries: z.array(z.object({ to: party, state: z.string(), seen: z.boolean(), acked: z.boolean(), relay: z.boolean(), lastStatus: z.string().optional() }).strict()).optional(),
}).strict();
export type ChannelEventDetail = z.infer<typeof channelEventDetail>;
export const channelSubscription = z.object({ role: channelRole, offline: z.enum(['hold', 'skip']), minSeverity: channelSeverity }).strict();
export const channelResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('subscriptions'), subscriptions: z.array(channelSubscription), roles: z.array(z.object({ role: z.string(), channels: z.array(z.string()), subscribers: z.number().int() }).strict()).optional(), open: z.number().int().optional(), message: z.string().max(500).optional() }).strict(),
  z.object({ kind: z.literal('events'), events: z.array(channelEventSummary).max(50) }).strict(),
  z.object({ kind: z.literal('event'), event: channelEventDetail, message: z.string().max(500).optional() }).strict(),
  z.object({ kind: z.literal('error'), error: z.enum(['invalid', 'conflict', 'not_found', 'denied', 'limited', 'unavailable', 'uncertain']), message: z.string().max(500).optional() }).strict(),
]);
export type ChannelResult = z.infer<typeof channelResult>;

/** Dashboard views and mutations. */
export interface ChannelView { id: string; name: string; workspaceId: string; mode: 'notify' | 'claim'; leaseMinutes: number; escalateMinutes: number; workflow?: string; defaultRoles: string[]; rules: ChannelRule[]; builtin: boolean; sources: { id: string; name: string; adapter: 'alertmanager' | 'generic'; created: number; lastSeen?: number }[] }
export interface ChannelSubscriberView { machine: string; localId: string; role: string; offline: 'hold' | 'skip'; minSeverity: ChannelSeverity; name: string; session?: string; online: boolean }
export interface ChannelOverview { channels: ChannelView[]; subscriptions: ChannelSubscriberView[]; events: ChannelEventSummary[] }
export const channelMutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save_channel'), id: z.string().uuid().optional(), name: channelName, workspaceId: z.string().min(1).max(100), mode: channelMode, leaseMinutes: z.number().int().min(1).max(1440), escalateMinutes: z.number().int().min(0).max(1440), workflow: z.string().max(64).regex(/^[a-z0-9][a-z0-9-]*$/).optional(), defaultRoles: z.array(channelRole).max(8), rules: z.array(channelRule).max(32) }).strict(),
  z.object({ action: z.literal('delete_channel'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('create_source'), channelId: z.string().uuid(), name: channelName, adapter: channelAdapter }).strict(),
  z.object({ action: z.literal('delete_source'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('unsubscribe'), machine: z.string().min(1).max(100), localId: z.string().min(1).max(300), role: channelRole }).strict(),
  z.object({ action: z.literal('subscribe'), machine: z.string().min(1).max(100), localId: z.string().min(1).max(300), role: channelRole }).strict(),
  z.object({ action: z.literal('note'), id: z.string().uuid(), text: note }).strict(),
  z.object({ action: z.literal('resolve'), id: z.string().uuid(), note: note.optional() }).strict(),
  z.object({ action: z.literal('ack'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('release'), id: z.string().uuid() }).strict(),
]);
export type ChannelMutation = z.infer<typeof channelMutation>;

const SEVERITY_WORDS: Record<string, ChannelSeverity> = { critical: 'critical', crit: 'critical', error: 'critical', page: 'critical', emergency: 'critical', fatal: 'critical', high: 'critical', warning: 'warning', warn: 'warning', medium: 'warning' };
export function normalizeSeverity(value: unknown): ChannelSeverity { return typeof value === 'string' ? SEVERITY_WORDS[value.trim().toLowerCase()] ?? 'info' : 'info'; }
