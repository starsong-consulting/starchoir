import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { Store } from '../apps/coordinator/src/store.ts';
import { Projects } from '../apps/coordinator/src/projects.ts';
import { BrettoSync, brettoBoard } from '../apps/coordinator/src/bretto.ts';
import { temp } from '../packages/test-fixtures/fakes.ts';

test('Bretto board URLs are strict and sync pushes project and session cards', async () => {
  assert.deepEqual(brettoBoard('https://bretto.org/workspace/boards/board'), { boardId: 'board', boardUrl: 'https://bretto.org/workspace/boards/board' });
  assert.equal(brettoBoard('https://bretto.org/workspace/boards/board?x=1'), undefined);
  assert.equal(brettoBoard('https://evil.example/workspace/boards/board'), undefined);
  const dir = temp(); const store = new Store(dir); const projects = new Projects(store); const sync = new BrettoSync(projects);
  const oldFetch = globalThis.fetch; const calls: string[] = []; let card = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string> };
    calls.push(body.query);
    if (body.query.includes('board(id:')) return Response.json({ data: { board: { id: 'board', name: 'Projects', workspaceId: 'w', lists: [{ id: 'projects', name: 'Projects', cards: [] }, { id: 'sessions', name: 'Sessions', cards: [] }] } } });
    if (body.query.includes('createCard')) { const id = `card-${++card}`; return Response.json({ data: { createCard: { id, title: body.variables.title, description: null, listId: body.variables.listId, parentId: null, position: 'a', updatedAt: new Date().toISOString(), archived: false } } }); }
    if (body.query.includes('updateCard')) return Response.json({ data: { updateCard: { id: body.variables.id, title: body.variables.title ?? '', description: body.variables.description ?? null, parentId: null, updatedAt: new Date().toISOString() } } });
    return Response.json({ data: { setCardParent: { id: body.variables.cardId, parentId: body.variables.parentId ?? null, updatedAt: new Date().toISOString() } } });
  };
  try {
    const project = projects.create('Project'); projects.assign('machine', 'local', project); assert.equal(projects.assignments().length, 1);
    projects.setBrettoConfig('personal-token-value', 'board', 'https://bretto.org/workspace/boards/board');
    await sync.sync();
    const linked = projects.projects()[0]; assert.ok(linked.brettoCardId); assert.equal(linked.syncState, 'synced');
    assert.ok(calls.some(query => query.includes('createCard'))); assert.ok(calls.some(query => query.includes('setCardParent')));
    assert.equal(projects.state().bretto.lastPushed, 2);
  } finally { globalThis.fetch = oldFetch; store.close(); rmSync(dir, { recursive: true, force: true }); }
});
