import React from 'react';
import { useFilePreviewHost } from './FilePreviewDialog.tsx';
import { distinctNames } from './preview-layout.ts';

export interface DetachedPreview { navigation: PreviewNavigation; close: () => void; }
interface Entry { path?: string; detached?: (props: DetachedPreview) => React.ReactNode; id: string; owner: object; label: string; thumbnail?: string; modified?: number; node: () => HTMLElement | null; open: (replaceOwner?: object) => boolean; close: () => void; }
export interface PreviewNavigation { index: number; total: number; previous?: () => void; next?: () => void; items?: { index: number; label: string; path?: string; thumbnail?: string; modified?: number; active: boolean; select: () => void }[]; }
interface Group { subscribe: (listener: () => void) => () => void; revision: () => number; register: (entry: Entry) => () => void; begin: (node: HTMLElement) => void; navigation: (id: string, detached?: boolean) => PreviewNavigation | undefined; origin: React.RefObject<HTMLElement | null>; expanded: React.RefObject<boolean>; }
const Context = React.createContext<Group | null>(null);
export function PreviewGroup({ children }: { children: React.ReactNode }) {
  const host = useFilePreviewHost();
  const entries = React.useRef(new Map<string, Entry>()); const origin = React.useRef<HTMLElement | null>(null); const expanded = React.useRef(false);
  const listeners = React.useRef(new Set<() => void>()); const revision = React.useRef(0);
  const group = React.useMemo<Group>(() => ({
    origin, expanded,
    revision: () => revision.current,
    subscribe: listener => { listeners.current.add(listener); return () => { listeners.current.delete(listener); }; },
    register: entry => {
      const changed = () => { revision.current++; for (const listener of listeners.current) listener(); };
      entries.current.set(entry.id, entry); changed();
      return () => { if (entries.current.get(entry.id) === entry) { entries.current.delete(entry.id); changed(); } };
    },
    begin: node => { origin.current = node; expanded.current = false; },
    navigation: (id, detach = false) => {
      const rows = [...entries.current.values()].filter(entry => entry.node()?.isConnected).sort((a, b) => { const left = a.node(); const right = b.node(); if (!left || !right || left === right) return 0; return left.compareDocumentPosition(right) & (left.ownerDocument.defaultView?.Node.DOCUMENT_POSITION_FOLLOWING ?? 4) ? -1 : 1; });
      const index = rows.findIndex(entry => entry.id === id); if (index < 0 || rows.length < 2) return;
      // Files of one name in different folders show enough of the path to tell them apart.
      const names = distinctNames(rows.flatMap(row => row.path ? [row.path] : []));
      const owner = rows[index].owner;
      const navigation = (at: number, detached = false): PreviewNavigation => {
        const select = (to: number) => {
          if (to === at) return;
          const source = rows[at], target = rows[to];
          if (!detached && target.node()?.isConnected) { if (target.open(source.owner)) source.close(); return; }
          if (!host || !target.detached) return;
          const close = () => host.dismiss(owner);
          if (!detached) source.close();
          host.present(owner, <React.Fragment key={target.id}>{target.detached({ navigation: navigation(to, true), close })}</React.Fragment>, () => {});
        };
        return { index: at + 1, total: rows.length, previous: at ? () => select(at-1) : undefined, next: at+1 < rows.length ? () => select(at+1) : undefined, items: rows.map((r,i) => ({ index:i+1,label:r.path && names.get(r.path) || r.label,path:r.path,thumbnail:r.thumbnail,modified:r.modified,active:i===at,select:()=>select(i) })) };
      };
      return navigation(index, detach);
    },
  }), [host]);
  return <Context.Provider value={group}>{children}</Context.Provider>;
}
const ignoreChanges = () => () => {};
const noRevision = () => 0;
export function usePreviewGroupItem(trigger: React.RefObject<HTMLElement | null>, enabled: boolean, open: (replaceOwner?: object) => boolean, close: () => void, label = 'File', owner?: object, thumbnail?: string, detached?: Entry['detached'], watch = false, modified?: number, path?: string) {
  const group = React.useContext(Context); const id = React.useId(); const ownerRef = React.useRef<object>({}); const previewOwner = owner ?? ownerRef.current; const handlers = React.useRef({ open, close }); handlers.current = { open, close };
  // A preview opened on the first page gains navigation as later tiles register.
  React.useSyncExternalStore(watch && group ? group.subscribe : ignoreChanges, watch && group ? group.revision : noRevision, noRevision);
  React.useLayoutEffect(() => { if (!group || !enabled) return; return group.register({ id, path, detached, owner: previewOwner, label, thumbnail, modified, node: () => trigger.current, open: replaceOwner => handlers.current.open(replaceOwner), close: () => handlers.current.close() }); }, [group, id, trigger, enabled, label, previewOwner, thumbnail, modified, path]);
  return { begin: () => { if (trigger.current) group?.begin(trigger.current); }, navigation: () => group?.navigation(id),
    // Navigation that outlives the group: each step presents the target's detached preview in the same window.
    detachedNavigation: () => group?.navigation(id, true), restoreFocus: group?.origin ?? trigger, expanded: group?.expanded };
}
