import test from 'node:test';
import assert from 'node:assert/strict';
import { focusFilter, projectSubtree } from '../apps/web/src/window-focus.ts';
import { familyDisplay } from '../apps/web/src/thread-sidebar.ts';

const project = (id: string, parentId: string | null) => ({ id, name: id, parentId }) as never;
const row = (localId: string, root = localId) => ({ machine: 'm', localId, root });
const key = (r: { machine: string; localId: string }) => JSON.stringify([r.machine, r.localId]);

test('a project focus covers its subprojects and the threads of its sessions; a family focus covers one thread group', () => {
  const projects = [project('a', null), project('b', 'a'), project('c', null)];
  assert.deepEqual([...projectSubtree(projects, 'a')].sort(), ['a', 'b']);
  const assignments = [{ machine: 'm', localId: 'one', projectId: 'b' }, { machine: 'm', localId: 'two', projectId: 'c' }] as never;
  const rootOf = (r: ReturnType<typeof row>) => row(r.root);
  const inProject = focusFilter(({ kind: 'project', id: 'a' }), projects, assignments, key, rootOf);
  assert.deepEqual([row('one'), row('thread', 'one'), row('two')].map(inProject), [true, true, false]);
  const inFamily = focusFilter({ kind: 'family', key: key(row('one')) }, projects, assignments, key, rootOf);
  assert.deepEqual([row('one'), row('thread', 'one'), row('two')].map(inFamily), [true, true, false]);
});

test('a chosen mode overrides the open and attention rule for a thread group', () => {
  const children = ['x', 'y'].map(localId => ({ session: { machine: 'm', localId, thread: {} }, prefix: undefined })) as never[];
  const family = { root: row('r'), children, threads: children.map(child => (child as { session: unknown }).session) } as never;
  const quiet = () => false;
  assert.equal(familyDisplay(family, false, quiet).shown.length, 0);
  assert.equal(familyDisplay(family, false, quiet, 'expanded').shown.length, 2);
  assert.equal(familyDisplay(family, true, quiet, 'collapsed').shown.length, 0);
});
