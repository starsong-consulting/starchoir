import { z } from 'zod';

/** Operator-pinned shortcuts to tool UIs, shown in the Links menu and the jump dialog. */
export const LINK_LIMIT = 100;
const webUrl = z.string().trim().min(1).max(2000).refine(value => {
  try { const url = new URL(value); return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password; } catch { return false; }
}, 'Enter an http or https URL without credentials.');
const fields = {
  name: z.string().trim().min(1).max(60).regex(/^[^\u0000-\u001f\u007f]*$/),
  /** An ActionIcon name. Empty shows a letter tile. */
  icon: z.string().regex(/^[a-z0-9-]{0,40}$/).default(''),
  url: webUrl,
  /** Used instead of `url` when the dashboard is not loaded from localhost. */
  remoteUrl: z.union([webUrl, z.literal('')]).default(''),
};
export const link = z.object({ id: z.string().uuid(), ...fields, position: z.number().int().nonnegative(), revision: z.number().int().min(1) }).strict();
export type Link = z.infer<typeof link>;
export const linkMutation = z.discriminatedUnion('action', [
  // revision 0 creates; otherwise it must match the stored revision.
  z.object({ action: z.literal('save'), id: z.string().uuid(), revision: z.number().int().nonnegative(), ...fields }).strict(),
  z.object({ action: z.literal('delete'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('reorder'), ids: z.array(z.string().uuid()).max(LINK_LIMIT) }).strict(),
]);
export type LinkMutation = z.infer<typeof linkMutation>;
/** GET /api/links and the reply to POST /api/links. */
export interface LinksOverview { links: Link[] }

/** Whether the dashboard was loaded from the coordinator's own machine. */
export function isLocalHost(hostname: string) { return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'; }

/** The address a browser should open: the plain URL on the coordinator's machine, else the remote URL when one is set. */
export function linkHref(item: Pick<Link, 'url' | 'remoteUrl'>, hostname: string) {
  return isLocalHost(hostname) ? item.url : item.remoteUrl || item.url;
}
