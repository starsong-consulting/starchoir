import webpush from 'web-push';
import { request as httpsRequest } from 'node:https';
const boundedSend: typeof webpush.sendNotification = async (subscription, payload, options) => {
  const details = webpush.generateRequestDetails(subscription, payload ?? undefined, options);
  return new Promise((resolve, reject) => {
    const request = httpsRequest(details.endpoint, { method: details.method, headers: details.headers }, response => {
      response.on('error', () => { clearTimeout(timer); reject(new Error('Push unavailable')); });
      response.resume(); response.on('end', () => { clearTimeout(timer); const statusCode = response.statusCode ?? 500; if (statusCode < 200 || statusCode >= 300) reject({ statusCode }); else resolve({ statusCode, headers: {}, body: '' }); });
    });
    const timer = setTimeout(() => request.destroy(new Error('Push timed out')), 7000);
    request.on('error', () => { clearTimeout(timer); reject(new Error('Push unavailable')); });
    request.end(details.body);
  });
};
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Store } from './store.ts';
import { hash, readPrivate, writePrivate } from '../../../packages/protocol/src/local.ts';
export function pushEndpoint(value: string) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.port && (['fcm.googleapis.com', 'web.push.apple.com', 'updates.push.services.mozilla.com'].includes(url.hostname) || url.hostname.endsWith('.push.services.mozilla.com') || url.hostname.endsWith('.notify.windows.com')); } catch { return false; }
}
export const pushSubscription = z.object({ endpoint: z.string().url().max(2048).refine(pushEndpoint), expirationTime: z.number().nullable().optional(), keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}=?$/), auth: z.string().regex(/^[A-Za-z0-9_-]{22}={0,2}$/) }).strict() }).strict();
export type Privacy = 'generic' | 'name' | 'preview';
interface Alert { mail?: string; key: string; session: string; name: string; question?: string; browser?: string; current: () => boolean; finished?: { body: string }; message?: string }
interface Subscription { hash: string; browser: string; data: string; privacy: Privacy; finished: number; channels: number; mail: number; }
export class PushAlerts {
  private queue: Alert[] = []; private active = 0; private stopped = false; private jobs = new Set<Promise<void>>();
  constructor(private store: Store, private origin: string, private sender: typeof webpush.sendNotification = boundedSend) {
    store.db.exec('CREATE TABLE IF NOT EXISTS push_subscriptions(hash TEXT PRIMARY KEY,browser TEXT NOT NULL,data TEXT NOT NULL,privacy TEXT NOT NULL,updated INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS push_events(hash TEXT PRIMARY KEY,created INTEGER NOT NULL);');
    if (!(store.db.prepare('PRAGMA table_info(push_subscriptions)').all() as { name: string }[]).some(column => column.name === 'finished')) store.db.exec('ALTER TABLE push_subscriptions ADD COLUMN finished INTEGER NOT NULL DEFAULT 0');
    if (!(store.db.prepare('PRAGMA table_info(push_subscriptions)').all() as { name: string }[]).some(column => column.name === 'mail')) store.db.exec('ALTER TABLE push_subscriptions ADD COLUMN mail INTEGER NOT NULL DEFAULT 0');
    if (!(store.db.prepare('PRAGMA table_info(push_subscriptions)').all() as { name: string }[]).some(column => column.name === 'channels')) store.db.exec('ALTER TABLE push_subscriptions ADD COLUMN channels INTEGER NOT NULL DEFAULT 0');
  }
  private vapid() { const path = join(this.store.dir, 'push-vapid.json'); if (!existsSync(path)) writePrivate(path, JSON.stringify(webpush.generateVAPIDKeys()), true); return z.object({ publicKey: z.string(), privateKey: z.string() }).parse(JSON.parse(readPrivate(path))); }
  config(browser: string) { const row = this.store.db.prepare('SELECT privacy,finished,channels,mail FROM push_subscriptions WHERE browser=? ORDER BY updated DESC LIMIT 1').get(browser) as { privacy: Privacy; finished: number; channels: number; mail: number } | undefined; return { publicKey: this.vapid().publicKey, enabled: !!row, privacy: row?.privacy ?? 'preview', finished: !!row?.finished, channels: !!row?.channels, mail: !!row?.mail }; }
  restore(browser: string, raw: unknown) {
    const subscription = pushSubscription.parse(raw); const id = hash(subscription.endpoint);
    const row = this.store.db.prepare('SELECT data FROM push_subscriptions WHERE hash=?').get(id) as { data: string } | undefined;
    if (row) { const saved = JSON.parse(row.data); if (saved.keys.auth === subscription.keys.auth && saved.keys.p256dh === subscription.keys.p256dh) this.store.db.prepare('UPDATE push_subscriptions SET browser=?,updated=? WHERE hash=?').run(browser, Date.now(), id); }
    return this.config(browser);
  }
  subscribe(browser: string, raw: unknown, privacy: Privacy, finished = false, channels = false, mail = false) {
    this.store.db.prepare('DELETE FROM push_subscriptions WHERE updated<?').run(Date.now() - 90 * 86400_000);
    const subscription = pushSubscription.parse(raw); const id = hash(subscription.endpoint);
    webpush.generateRequestDetails(subscription, 'validate', { vapidDetails: { subject: this.origin.startsWith('https:') ? this.origin : 'mailto:admin@localhost', ...this.vapid() } });
    if (!this.store.db.prepare('SELECT hash FROM push_subscriptions WHERE hash=?').get(id) && (this.store.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get() as { n: number }).n >= 20) throw new Error('Capacity');
    this.store.db.prepare('INSERT INTO push_subscriptions(hash,browser,data,privacy,updated,finished,channels,mail) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET browser=excluded.browser,data=excluded.data,privacy=excluded.privacy,updated=excluded.updated,finished=excluded.finished,channels=excluded.channels,mail=excluded.mail').run(id, browser, JSON.stringify(subscription), privacy, Date.now(), finished ? 1 : 0, channels ? 1 : 0, mail ? 1 : 0);
  }
  unsubscribe(browser: string, endpoint?: string) { if (endpoint) this.store.db.prepare('DELETE FROM push_subscriptions WHERE hash=?').run(hash(endpoint)); else this.store.db.prepare('DELETE FROM push_subscriptions WHERE browser=?').run(browser); }
  // Dashboards in the foreground show alerts in the page, so pushes wait while one has reported focus recently.
  private foreground = new Map<string, number>();
  presence(browser: string, focused: boolean) { if (focused) this.foreground.set(browser, Date.now()); else this.foreground.delete(browser); }
  private watched() { const since = Date.now() - 30_000; for (const [browser, at] of this.foreground) if (at < since) this.foreground.delete(browser); return this.foreground.size > 0; }
  /** A session's notification for the user; pushed only while no dashboard is in front. Returns whether it goes out as a push. */
  message(alert: Alert & { message: string }) {
    if (this.watched() || !this.store.db.prepare('SELECT hash FROM push_subscriptions LIMIT 1').get()) return false;
    this.notify(alert); return true;
  }
  notify(alert: Alert) {
    if (this.stopped || this.queue.length >= 32 || !this.store.db.prepare('SELECT hash FROM push_subscriptions LIMIT 1').get()) return;
    const id = hash(alert.key);
    this.store.db.prepare('DELETE FROM push_events WHERE created<?').run(Date.now() - 7 * 86400_000);
    if (this.store.db.prepare('SELECT hash FROM push_events WHERE hash=?').get(id)) return;
    this.store.db.prepare('INSERT INTO push_events VALUES (?,?)').run(id, Date.now());
    this.store.db.exec('DELETE FROM push_events WHERE hash NOT IN (SELECT hash FROM push_events ORDER BY created DESC LIMIT 1000)');
    this.queue.push(alert); this.drain();
  }
  private drain() {
    while (!this.stopped && this.active < 2 && this.queue.length) {
      const alert = this.queue.shift()!; if (!alert.current() || !alert.browser && !alert.mail && this.watched()) continue;
      this.active++; const job = this.send(alert).finally(() => { this.active--; this.jobs.delete(job); this.drain(); }); this.jobs.add(job);
    }
  }
  private async send(alert: Alert) {
    const rows = this.store.db.prepare('SELECT * FROM push_subscriptions WHERE updated>? AND (? IS NULL OR browser=?) LIMIT 20').all(Date.now() - 90 * 86400_000, alert.browser ?? null, alert.browser ?? null) as unknown as Subscription[];
    for (const row of rows) {
      if ((alert.finished && !row.finished) || (alert.mail && !row.mail)) continue;
      if (this.stopped || !alert.current() || !this.store.db.prepare('SELECT hash FROM push_subscriptions WHERE hash=?').get(row.hash)) continue;
      const clean = (value: string, length: number) => value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, length);
      const title = alert.message !== undefined ? row.privacy === 'generic' ? 'Starchoir notification' : clean(alert.name, 80) || 'Starchoir' : alert.finished ? row.privacy === 'generic' ? 'A session finished' : `${clean(alert.name, 80) || 'Session'} finished` : row.privacy === 'generic' ? 'A session needs your input' : `${clean(alert.name, 80) || 'Session'} needs input`;
      const body = alert.message !== undefined ? row.privacy === 'preview' ? clean(alert.message, 240) : 'Open Starchoir to see it.' : alert.finished ? alert.finished.body : row.privacy === 'preview' && alert.question ? clean(alert.question, 240) : 'Open the session to respond.';
      try { await this.sender(JSON.parse(row.data), JSON.stringify({ title, body, url: alert.mail ? `/?mail=${alert.mail}` : alert.session ? `/s/${encodeURIComponent(alert.session)}` : "/", tag: `pi-${hash(alert.key).slice(0, 24)}` }), { vapidDetails: { subject: this.origin.startsWith('https:') ? this.origin : 'mailto:admin@localhost', ...this.vapid() }, TTL: 300, urgency: 'high', timeout: 5000 }); }
      catch (error) { if ([404, 410].includes((error as { statusCode?: number }).statusCode ?? 0)) this.store.db.prepare('DELETE FROM push_subscriptions WHERE hash=?').run(row.hash); }
    }
  }
  /** A channel event nobody took: sent to browsers that opted in, whether or not a dashboard is in front. */
  announce(event: { key: string; title: string; body: string }) {
    if (this.stopped || this.jobs.size >= 8) return;
    const clean = (value: string, length: number) => value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, length);
    const rows = this.store.db.prepare('SELECT * FROM push_subscriptions WHERE updated>? AND channels=1 LIMIT 20').all(Date.now() - 90 * 86400_000) as unknown as Subscription[];
    const job = (async () => {
      for (const row of rows) {
        if (this.stopped) return;
        const payload = { title: row.privacy === 'generic' ? 'A channel event needs attention' : clean(event.title, 120), body: row.privacy === 'preview' ? clean(event.body, 240) : 'Open Starchoir to see it.', url: '/', tag: `pi-${hash(event.key).slice(0, 24)}` };
        try { await this.sender(JSON.parse(row.data), JSON.stringify(payload), { vapidDetails: { subject: this.origin.startsWith('https:') ? this.origin : 'mailto:admin@localhost', ...this.vapid() }, TTL: 3600, urgency: 'high', timeout: 5000 }); }
        catch (error) { if ([404, 410].includes((error as { statusCode?: number }).statusCode ?? 0)) this.store.db.prepare('DELETE FROM push_subscriptions WHERE hash=?').run(row.hash); }
      }
    })().finally(() => { this.jobs.delete(job); });
    this.jobs.add(job);
  }
  async close() { this.stopped = true; this.queue = []; await Promise.all(this.jobs); }
}
