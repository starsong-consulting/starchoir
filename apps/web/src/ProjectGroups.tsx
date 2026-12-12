import React from 'react';
import type { Project, ProjectMutation } from '../../../packages/protocol/src/projects.ts';
import { projectOrder, type ProjectGroup } from './project-view.ts';
import { ActionIcon } from './ActionIcon.tsx';
import { Chip } from './CommandControls.tsx';
import { SidebarGroupHeader } from './SidebarGroupHeader.tsx';
import { hasSessionDrag } from './thread-sidebar.ts';

type Drop = { id: string; zone: 'before' | 'inside' | 'after' };
const COLLAPSED_KEY = 'starchoir-collapsed-projects';
export function readCollapsedProjects() { try { const value = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'); return new Set<string>(Array.isArray(value) ? value.filter(item => typeof item === 'string') : []); } catch { return new Set<string>(); } }

export function visibleProjectGroups<T>(groups: ProjectGroup<T>[], collapsed: Set<string>) {
  const hiddenDepths: number[] = [];
  return groups.filter(group => {
    while (hiddenDepths.length && group.depth <= hiddenDepths[hiddenDepths.length - 1]) hiddenDepths.pop();
    const visible = hiddenDepths.length === 0;
    if (collapsed.has(group.id)) hiddenDepths.push(group.depth);
    return visible;
  });
}

export function projectMove(projects: Project[], id: string, drop: Drop, revision: number): ProjectMutation | null {
  const ordered = projectOrder(projects).map(row => row.project);
  const source = ordered.find(project => project.id === id); const target = ordered.find(project => project.id === drop.id);
  if (!source || !target || id === target.id) return null;
  let ancestor: Project | undefined = target;
  while (ancestor) { if (ancestor.id === id) return null; ancestor = ordered.find(project => project.id === ancestor?.parentId); }
  const parentId = drop.zone === 'inside' ? target.id : target.parentId;
  const siblings = ordered.filter(project => project.parentId === parentId && project.id !== id);
  const index = siblings.findIndex(project => project.id === target.id);
  const beforeId = drop.zone === 'inside' ? null : drop.zone === 'before' ? target.id : siblings[index + 1]?.id ?? null;
  return { action: 'move', id, parentId, beforeId, revision };
}

export function ProjectGroups<T>({ groups, projects, revision, renderSession, needsAttention, move, onError, collapsed, setCollapsed, focus }: {
  groups: ProjectGroup<T>[]; projects: Project[]; revision: number; renderSession: (session: T) => React.ReactNode; needsAttention?: (session: T) => boolean;
  move: (mutation: ProjectMutation) => Promise<void>; onError: (message: string) => void; collapsed: Set<string>; setCollapsed: React.Dispatch<React.SetStateAction<Set<string>>>; focus?: (id: string) => void;
}) {
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [drop, setDrop] = React.useState<Drop | null>(null);
  const touch = React.useRef<{ id: string; x: number; y: number; timer: ReturnType<typeof setTimeout>; active: boolean } | null>(null);
  // A project with no rows anywhere in its subtree has nothing to collapse: its header has no toggle, and a stored collapse does not hide its subprojects.
  const filled = new Set<string>();
  groups.forEach((group, index) => {
    for (let next = index; next < groups.length && (next === index || groups[next].depth > group.depth); next++) if (groups[next].sessions.length) { filled.add(group.id); break; }
  });
  const visible = visibleProjectGroups(groups, new Set([...collapsed].filter(id => filled.has(id))));
  const attentionCounts = new Map<string, number>();
  if (needsAttention) for (let i = 0; i < groups.length; i++) {
    let count = groups[i].sessions.filter(needsAttention).length;
    for (let j = i + 1; j < groups.length && groups[j].depth > groups[i].depth; j++) count += groups[j].sessions.filter(needsAttention).length;
    attentionCounts.set(groups[i].id, count);
  }
  React.useEffect(() => {
    const preventScroll = (event: TouchEvent) => { if (touch.current?.active) event.preventDefault(); };
    document.addEventListener('touchmove', preventScroll, { passive: false });
    return () => { document.removeEventListener('touchmove', preventScroll); if (touch.current) clearTimeout(touch.current.timer); };
  }, []);
  function toggle(id: string) { setCollapsed(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next])); } catch {} return next; }); }
  function targetAt(element: Element, y: number): Drop | null {
    const heading = element.closest<HTMLElement>('[data-project-drop]'); if (!heading) return null;
    const rect = heading.getBoundingClientRect(); const fraction = rect.height ? (y - rect.top) / rect.height : .5;
    return { id: heading.dataset.projectDrop!, zone: fraction < .25 ? 'before' : fraction > .75 ? 'after' : 'inside' };
  }
  function finish(id: string, target: Drop | null) { const mutation = target && projectMove(projects, id, target, revision); setDragging(null); setDrop(null); if (mutation) void move(mutation).catch(reason => onError((reason as Error).message || 'Could not move project.')); }
  return <>{visible.map(group => <section className="project-session-group" key={group.id || 'unassigned'} aria-label={group.project?.name ?? 'Unassigned'} style={{ '--project-depth': group.depth } as React.CSSProperties}>
    <SidebarGroupHeader title={group.project?.name ?? 'Unassigned'} count={group.sessions.length} depth={group.depth} expanded={filled.has(group.id) ? !collapsed.has(group.id) : undefined} onToggle={filled.has(group.id) ? () => toggle(group.id) : undefined} lead={!filled.has(group.id) && <span className="project-toggle-spacer" aria-hidden="true" />}
      badge={!!attentionCounts.get(group.id) && <span className="session-badge" role="img" aria-label={`${attentionCounts.get(group.id)} ${attentionCounts.get(group.id) === 1 ? 'session needs' : 'sessions need'} attention`} title="Sessions need attention"><Chip tone="danger">!</Chip></span>}
      data-project-drop={group.project?.id} data-drop-zone={drop?.id === group.id ? drop.zone : undefined} onDragOver={event => { if (!dragging || !group.project || hasSessionDrag(event.dataTransfer)) return; event.preventDefault(); setDrop(targetAt(event.currentTarget, event.clientY)); }} onDrop={event => { if (hasSessionDrag(event.dataTransfer)) return; event.preventDefault(); if (dragging) finish(dragging, targetAt(event.currentTarget, event.clientY)); }}
      onTouchStart={event => { if (!group.project || event.touches.length !== 1) return; const point = event.touches[0]; const item = { id: group.id, x: point.clientX, y: point.clientY, active: false, timer: setTimeout(() => { item.active = true; setDragging(item.id); }, 500) }; touch.current = item; }}
      onTouchMove={event => { const item = touch.current; if (!item) return; const point = event.touches[0]; if (!point) return; if (!item.active && Math.hypot(point.clientX - item.x, point.clientY - item.y) > 10) { clearTimeout(item.timer); touch.current = null; return; } if (item.active) { event.preventDefault(); const element = document.elementFromPoint(point.clientX, point.clientY); setDrop(element ? targetAt(element, point.clientY) : null); } }}
      onTouchEnd={event => { const item = touch.current; if (!item) return; clearTimeout(item.timer); touch.current = null; if (item.active) { event.preventDefault(); const point = event.changedTouches[0]; const element = point && document.elementFromPoint(point.clientX, point.clientY); finish(item.id, element && point ? targetAt(element, point.clientY) : null); } }} onTouchCancel={() => { if (touch.current) clearTimeout(touch.current.timer); touch.current = null; setDragging(null); setDrop(null); }}>
      {group.project && <span className="project-drag-handle" role="button" tabIndex={0} draggable="true" aria-label={`Drag ${group.project.name} to rearrange`} title="Drag to move; arrow keys reorder, left and right change nesting" onKeyDown={event => {
        const siblings = projectOrder(projects).map(row => row.project).filter(project => project.parentId === group.project!.parentId);
        const index = siblings.findIndex(project => project.id === group.id); let target: Drop | null = null;
        if (event.key === 'ArrowUp' && index > 0) target = { id: siblings[index - 1].id, zone: 'before' };
        if (event.key === 'ArrowDown' && index < siblings.length - 1) target = { id: siblings[index + 1].id, zone: 'after' };
        if (event.key === 'ArrowRight' && index > 0) target = { id: siblings[index - 1].id, zone: 'inside' };
        if (event.key === 'ArrowLeft' && group.project!.parentId) target = { id: group.project!.parentId, zone: 'after' };
        if (target) { event.preventDefault(); finish(group.id, target); }
      }} onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', group.id); setDragging(group.id); }} onDragEnd={() => { setDragging(null); setDrop(null); }}><ActionIcon name="drag" /></span>}
      {group.project && focus && <button type="button" className="project-focus icon-button" aria-label={`Focus this window on ${group.project.name}`} title="Focus this window on this project" onClick={() => focus(group.id)}><ActionIcon name="open" /></button>}
    </SidebarGroupHeader>
    {!collapsed.has(group.id) && group.sessions.map(renderSession)}
  </section>)}</>;
}
