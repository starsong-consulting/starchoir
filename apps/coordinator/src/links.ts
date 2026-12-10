import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { Store } from './store.ts';
import { LINK_LIMIT, linkMutation, type Link, type LinkMutation, type LinksOverview } from '../../../packages/protocol/src/links.ts';

export class LinkError extends Error { constructor(public status: number, message: string) { super(message); } }

interface Row { id: string; position: number; revision: number; data: string }
type Save = Extract<LinkMutation, { action: 'save' }>;

export class Links {
  constructor(private store: Store) {
    store.db.exec('CREATE TABLE IF NOT EXISTS pinned_links(id TEXT PRIMARY KEY,position INTEGER NOT NULL,revision INTEGER NOT NULL,data TEXT NOT NULL)');
  }
  private rows() { return this.store.db.prepare('SELECT * FROM pinned_links ORDER BY position,id').all() as unknown as Row[]; }
  overview(): LinksOverview {
    return { links: this.rows().map(row => ({ ...JSON.parse(row.data) as Pick<Link, 'name' | 'icon' | 'url' | 'remoteUrl'>, id: row.id, position: row.position, revision: row.revision })) };
  }
  mutate(input: unknown): LinksOverview {
    const data = linkMutation.parse(input);
    this.store.transaction(() => {
      if (data.action === 'save') this.save(data);
      else if (data.action === 'delete') { this.store.db.prepare('DELETE FROM pinned_links WHERE id=?').run(data.id); this.order(this.rows().map(row => row.id)); }
      else {
        const ids = this.rows().map(row => row.id);
        if (data.ids.length !== ids.length || new Set(data.ids).size !== ids.length || !ids.every(id => data.ids.includes(id))) throw new LinkError(409, 'The links changed elsewhere. Reload before reordering.');
        this.order(data.ids);
      }
    });
    return this.overview();
  }
  private order(ids: string[]) {
    const update = this.store.db.prepare('UPDATE pinned_links SET position=? WHERE id=?');
    ids.forEach((id, position) => update.run(position, id));
  }
  private save(data: Save) {
    const rows = this.rows(); const existing = rows.find(row => row.id === data.id);
    if ((existing?.revision ?? 0) !== data.revision) throw new LinkError(409, 'Link changed elsewhere. Reopen it before saving.');
    if (!existing && rows.length >= LINK_LIMIT) throw new LinkError(409, `The limit is ${LINK_LIMIT} links. Remove an unused link first.`);
    const { action: _action, id, revision, ...rest } = data;
    this.store.db.prepare('INSERT INTO pinned_links VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data')
      .run(id, existing?.position ?? rows.length, revision + 1, JSON.stringify(rest));
  }
}

type Respond = (res: ServerResponse, status: number, data: unknown) => void;
export async function linkApi(links: Links, req: IncomingMessage, res: ServerResponse, deps: { permit(permission: 'view' | 'admin'): void; read(limit: number): Promise<unknown>; json: Respond }): Promise<boolean> {
  if (req.url !== '/api/links') return false;
  try {
    if (req.method === 'GET') { deps.permit('view'); deps.json(res, 200, links.overview()); }
    else if (req.method === 'POST') { deps.permit('admin'); deps.json(res, 200, links.mutate(await deps.read(64 * 1024))); }
    else deps.json(res, 405, { status: 'Method not allowed.' });
  } catch (error) {
    if (error instanceof LinkError) deps.json(res, error.status, { status: error.message });
    else if (error instanceof z.ZodError) { const issue = error.issues[0]; deps.json(res, 400, { status: issue ? `${issue.path.join('.') || 'link'}: ${issue.message}` : 'Invalid request.' }); }
    else throw error;
  }
  return true;
}
