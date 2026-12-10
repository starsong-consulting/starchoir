import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

test('nested projects collapse on their own, and a project without rows in its subtree has no toggle', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example/' });
  const original = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, localStorage: dom.window.localStorage });
  const React = await import('react');
  const library = await import('@testing-library/react');
  const { ProjectGroups } = await import('../apps/web/src/ProjectGroups.tsx');
  const { projectGroups } = await import('../apps/web/src/project-view.ts');
  try {
    const id = (n: number) => `${n}${n}${n}${n}${n}${n}${n}${n}-0000-4000-8000-000000000000`;
    const project = (n: number, name: string, parent: number | null, order: number) => ({ id: id(n), name, parentId: parent === null ? null : id(parent), order, description: '', revision: 1, updated: 1, source: 'manual' as const });
    const projects = [project(1, 'Larkspur', null, 0), project(2, 'Shop', 1, 0), project(3, 'Releases', 1, 1), project(4, 'Summit', null, 1), project(5, 'Assessment', 4, 0)];
    const session = (localId: string, n: number) => ({ row: { id: localId, machine: 'm', localId }, assignment: { machine: 'm', localId, projectId: id(n), source: 'manual' as const, updated: 1 } });
    const assigned = [session('base', 1), session('shop-a', 2), session('shop-b', 2)];
    const groups = projectGroups(assigned.map(item => item.row), projects, assigned.map(item => item.assignment));
    function Sidebar() {
      // Summit was collapsed while it still had sessions; now nothing below it is listed.
      const [collapsed, setCollapsed] = React.useState(new Set([id(4)]));
      return React.createElement(ProjectGroups<{ id: string }>, { groups, projects, revision: 1, renderSession: row => React.createElement('a', { key: row.id, className: 'row' }, row.id), move: async () => {}, onError: () => {}, collapsed, setCollapsed });
    }
    const ui = library.render(React.createElement(Sidebar));
    const doc = dom.window.document;
    const toggles = () => [...doc.querySelectorAll('.sidebar-group-header')].map(header => `${header.querySelector('.sidebar-group-title')!.textContent}:${header.querySelector('button')?.getAttribute('aria-expanded') ?? 'none'}`);
    const rows = () => [...doc.querySelectorAll('.row')].map(row => row.textContent);
    assert.deepEqual(toggles(), ['Larkspur:true', 'Shop:true', 'Releases:none', 'Summit:none', 'Assessment:none']);
    library.fireEvent.click(ui.getByRole('button', { name: /^Shop/ }));
    assert.deepEqual(rows(), ['base']);
    assert.deepEqual(toggles().slice(0, 3), ['Larkspur:true', 'Shop:false', 'Releases:none']);
    library.fireEvent.click(ui.getByRole('button', { name: /^Larkspur/ }));
    assert.deepEqual(toggles(), ['Larkspur:false', 'Summit:none', 'Assessment:none']);
  } finally { library.cleanup(); Object.assign(globalThis, original); dom.window.close(); }
});
