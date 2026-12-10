import { z } from 'zod';
import { tiles, type WorkspaceLayout } from './workspace-layout.ts';

const KEY = 'starchoir.tab-workspace.v1';
const tree: z.ZodType<WorkspaceLayout> = z.lazy(() => z.discriminatedUnion('type', [
  z.object({ type: z.literal('tabs'), id: z.string(), active: z.string(), views: z.array(z.string()).min(1) }),
  z.object({ type: z.literal('split'), id: z.string(), axis: z.enum(['horizontal', 'vertical']), ratio: z.number().min(.05).max(.95), first: tree, second: tree }),
]));
const preview = z.object({ id: z.string(), session: z.string(), kind: z.enum(['file', 'folder', 'layout', 'attachment']), path: z.string(), fragment: z.string().optional(), minimized: z.boolean(), expanded: z.boolean(), mini: z.boolean(), floating: z.boolean().optional(), position: z.object({ left: z.number(), top: z.number() }).optional(), size: z.object({ width: z.number().positive().max(10000), height: z.number().positive().max(10000) }).optional() });
export type SavedPreview = z.infer<typeof preview>;
export type PreviewLocation = Pick<SavedPreview, 'kind' | 'path' | 'fragment'>;
const snapshot = z.object({ mainClosed: z.boolean().optional(), route: z.string(), layout: tree, focus: z.string(), previews: z.array(preview) });
export type TabWorkspace = z.infer<typeof snapshot>;
export const workspaceRoute = () => window.location.pathname + window.location.search;
export function readTabWorkspace(): TabWorkspace | undefined {
  try {
    const value = snapshot.parse(JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null'));
    if (value.route !== workspaceRoute()) return;
    const groups = tiles(value.layout), ids = groups.flatMap(group => group.views);
    if (ids.includes('main') && new Set(ids).size === ids.length && groups.every(group => group.views.includes(group.active))) return value;
  } catch { /* Missing or obsolete layouts start with the URL's session. */ }
}
export function writeTabWorkspace(value: TabWorkspace | undefined) {
  try { if (value) window.sessionStorage.setItem(KEY, JSON.stringify(value)); else window.sessionStorage.removeItem(KEY); } catch { /* Still usable without browser storage. */ }
}
