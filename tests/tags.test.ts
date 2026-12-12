import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/coordinator/src/store.ts';
import { Tags, carryTags, copyInheritableTags } from '../apps/coordinator/src/tags.ts';

test('threads inherit only inheritable tags, and a continued conversation keeps all of them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-tags-')); const store = new Store(dir); const tags = new Tags(store);
  try {
    const parent = { machine: 'm', localId: 'parent' }, child = { machine: 'm', localId: 'child' };
    tags.set(parent, 'role', 'dispatcher'); tags.set(parent, 'origin', 'operator', true);
    copyInheritableTags(store, parent, child);
    assert.deepEqual(tags.of(child), { origin: 'operator' });
    carryTags(store, 'm', 'parent', 'successor');
    assert.deepEqual(tags.of({ machine: 'm', localId: 'successor' }), { role: 'dispatcher', origin: 'operator' });
    assert.equal(tags.holder('m', 'role', 'dispatcher')?.localId, 'parent');
    tags.remove(parent, 'role');
    assert.equal(tags.holder('m', 'role', 'dispatcher')?.localId, 'successor');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
