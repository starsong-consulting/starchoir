import { z } from 'zod';
import { hash } from '../../../packages/protocol/src/local.ts';
import { MAX_CHANNEL_SUMMARY, MAX_CHANNEL_TITLE, channelRole, genericEvent, normalizeSeverity, type ChannelRule, type ChannelSeverity, type ChannelStatus } from '../../../packages/protocol/src/channels.ts';

export interface IncomingEvent { key: string; status: ChannelStatus; severity: ChannelSeverity; title: string; summary: string; roles: string[]; payload: Record<string, unknown> }
export interface RoleRules { defaultRoles: string[]; rules: ChannelRule[] }
export const MAX_EVENTS_PER_REQUEST = 100;

const clean = (value: string, max: number) => value.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').trim().slice(0, max);
const oneLine = (value: string, max: number) => clean(value.replace(/\s+/g, ' '), max);

/** Roles named by the event win; otherwise every matching label rule contributes, then the channel default. */
export function rolesFor(explicit: string[], labels: Record<string, string>, config: RoleRules) {
  const valid = (roles: string[]) => [...new Set(roles.filter(role => channelRole.safeParse(role).success))].slice(0, 8);
  if (valid(explicit).length) return valid(explicit);
  const matched = config.rules.filter(rule => Object.entries(rule.match).every(([label, value]) => labels[label] === value)).flatMap(rule => rule.roles);
  return valid(matched.length ? matched : config.defaultRoles);
}

const labelMap = z.record(z.string().max(200), z.string().max(4000));
const alert = z.object({ status: z.enum(['firing', 'resolved']), labels: labelMap.default({}), annotations: labelMap.default({}), startsAt: z.string().max(64).optional(), endsAt: z.string().max(64).optional(), generatorURL: z.string().max(2000).optional(), fingerprint: z.string().max(128).optional() }).passthrough();
const alertmanagerWebhook = z.object({ version: z.string().max(8).optional(), groupKey: z.string().max(2000).optional(), receiver: z.string().max(200).optional(), externalURL: z.string().max(2000).optional(), alerts: z.array(z.unknown()).min(1) }).passthrough();

const httpUrl = (value: string | undefined) => { try { return value && ['http:', 'https:'].includes(new URL(value).protocol) ? value : undefined; } catch { return undefined; } };

/** One event per alert, keyed by its fingerprint, so each alert carries its own roles and resolves on its own. */
export function fromAlertmanager(body: unknown, config: RoleRules): IncomingEvent[] {
  const webhook = alertmanagerWebhook.parse(body);
  return webhook.alerts.map(raw => alert.parse(raw)).map(item => {
    const { labels, annotations } = item;
    const severity = normalizeSeverity(labels.severity);
    const name = labels.alertname || 'Alert';
    const where = labels.instance || labels.job;
    const matchers = ['alertname', 'instance', 'job'].filter(label => labels[label]).map(label => `${label}="${labels[label]}"`).join(',');
    const external = httpUrl(webhook.externalURL);
    const links = {
      generator: httpUrl(item.generatorURL), runbook: httpUrl(annotations.runbook_url), dashboard: httpUrl(annotations.dashboard_url),
      silence: external && `${external.replace(/\/$/, '')}/#/silences/new?filter=${encodeURIComponent(`{${matchers}}`)}`,
    };
    return {
      key: item.fingerprint || hash(JSON.stringify(Object.entries(labels).sort())).slice(0, 32),
      status: item.status, severity,
      title: oneLine(where ? `${name} on ${where}` : name, MAX_CHANNEL_TITLE),
      summary: clean(annotations.summary || annotations.description || '', MAX_CHANNEL_SUMMARY),
      roles: rolesFor((labels.starchoir_role ?? labels.conning_role ?? labels.pirc_role ?? '').split(/[,\s]+/).filter(Boolean), { ...labels, severity }, config),
      payload: { labels, annotations, startsAt: item.startsAt, ...(item.status === 'resolved' ? { endsAt: item.endsAt } : {}), links: Object.fromEntries(Object.entries(links).filter(([, value]) => value)), groupKey: webhook.groupKey, receiver: webhook.receiver },
    };
  });
}

const genericBody = z.union([genericEvent, z.object({ events: z.array(genericEvent).min(1).max(MAX_EVENTS_PER_REQUEST) }).strict()]);
/** Starchoir's own event shape, for CI jobs, cron scripts and anything that can send JSON. */
export function fromGeneric(body: unknown, config: RoleRules): IncomingEvent[] {
  const parsed = genericBody.parse(body);
  return ('events' in parsed ? parsed.events : [parsed]).map(item => {
    const severity = normalizeSeverity(item.severity);
    const title = oneLine(item.title, MAX_CHANNEL_TITLE);
    return {
      key: item.key ?? hash(title).slice(0, 32), status: item.status ?? 'firing', severity, title,
      summary: clean(item.summary ?? '', MAX_CHANNEL_SUMMARY),
      roles: rolesFor(item.roles ?? [], { ...item.labels, severity }, config),
      payload: { ...(item.labels ? { labels: item.labels } : {}), ...(item.links ? { links: item.links } : {}), ...(item.data !== undefined ? { data: item.data } : {}) },
    };
  });
}
