import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/coordinator/src/store.ts';
import { SessionLabels } from '../apps/coordinator/src/labels.ts';
import { Projects } from '../apps/coordinator/src/projects.ts';
import { isNewSessionReplacement, preserveSessionMetadata } from '../apps/coordinator/src/preserve-session-metadata.ts';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'starchoir-session-metadata-')); const store = new Store(dir);
  new SessionLabels(store); const projects = new Projects(store);
  const machine = randomUUID(); const source = 'source-session'; const target = 'fresh-session'; const runtime = randomUUID(); const oldSession = `${machine}/${runtime}/${source}`;
  store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run(oldSession, machine, runtime, source, JSON.stringify({ localId: source }), Date.now(), 'offline');
  const commandId = randomUUID();
  store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(commandId, oldSession, runtime, 1, 'new_session', 'hash', 0, Date.now(), Date.now() + 60_000, 'invoked', 'request', 'owner');
  store.db.prepare("INSERT INTO project_meta(key,value) VALUES('revision','0')").run();
  const labelId = randomUUID(); store.db.prepare('INSERT INTO labels VALUES (?,?,?,1)').run(labelId, 'Important', '#008080');
  store.db.prepare('INSERT INTO conversation_labels VALUES (?,?,?)').run(machine, source, labelId);
  const projectId = projects.create('Navigation'); projects.assign(machine, source, projectId);
  store.db.prepare('INSERT INTO session_recency VALUES (?,?,?)').run(machine, source, '{"at":123}');
  store.db.prepare('INSERT INTO resume_tmux_names VALUES (?,?,?)').run(machine, source, 'pi-session');
  store.db.prepare('INSERT INTO service_conversations VALUES (?,?)').run(machine, source);
  return { dir, store, machine, source, target, oldSession, commandId, labelId, projectId };
}

test('a confirmed clear replacement carries conversation metadata without copying contents', () => {
  const f = fixture();
  try {
    assert.equal(isNewSessionReplacement(f.store, f.machine, f.source, f.commandId), true);
    const sourceScope = `session:${JSON.stringify([f.machine, f.source])}`;
    const targetScope = `session:${JSON.stringify([f.machine, f.target])}`;
    f.store.db.prepare('INSERT INTO profile_assignments VALUES (?,?)').run(sourceScope, 'repository:web');
    f.store.db.prepare('INSERT INTO repo_profile_assignments VALUES (?,?)').run(sourceScope, '{"key":"web"}');
    preserveSessionMetadata(f.store, f.machine, f.source, f.target);
    preserveSessionMetadata(f.store, f.machine, f.source, f.target);
    assert.equal(f.store.db.prepare('SELECT snapshot FROM repo_profile_assignments WHERE scope=?').get(targetScope)?.snapshot, '{"key":"web"}');
    assert.equal((f.store.db.prepare('SELECT label FROM conversation_labels WHERE machine=? AND localId=?').get(f.machine, f.target) as { label: string }).label, f.labelId);
    assert.equal((f.store.db.prepare('SELECT projectId FROM project_assignments WHERE machine=? AND localId=?').get(f.machine, f.target) as { projectId: string }).projectId, f.projectId);
    assert.equal((f.store.db.prepare('SELECT entry FROM session_recency WHERE machine=? AND localId=?').get(f.machine, f.target) as { entry: string }).entry, '{"at":123}');
    assert.equal((f.store.db.prepare('SELECT name FROM resume_tmux_names WHERE machine=? AND localId=?').get(f.machine, f.target) as { name: string }).name, 'pi-session');
    assert.ok(f.store.db.prepare('SELECT 1 FROM service_conversations WHERE machine=? AND localId=?').get(f.machine, f.target));
    assert.equal((f.store.db.prepare('SELECT version FROM labels_clock WHERE id=1').get() as { version: number }).version, 1);
    assert.equal((f.store.db.prepare("SELECT value FROM project_meta WHERE key='revision'").get() as { value: string }).value, '3');
    assert.equal(f.store.loadLineage(`${f.machine}/${f.target}`), undefined);
    assert.equal((f.store.db.prepare('SELECT count(*) AS n FROM project_assignments WHERE machine=?').get(f.machine) as { n: number }).n, 2);
  } finally { f.store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test('only the originating new-session command authorizes metadata transfer', () => {
  const f = fixture();
  try {
    const otherId = randomUUID();
    f.store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(otherId, f.oldSession, randomUUID(), 2, 'prompt', 'hash', 0, Date.now(), Date.now() + 60_000, 'invoked', 'request', 'owner');
    assert.equal(isNewSessionReplacement(f.store, f.machine, f.source, otherId), false);
    assert.equal(isNewSessionReplacement(f.store, randomUUID(), f.source, f.commandId), false);
    assert.equal(isNewSessionReplacement(f.store, f.machine, 'another-session', f.commandId), false);
    // A forced reload of a never-saved native conversation restarts it fresh in its place.
    const reloadId = randomUUID();
    f.store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(reloadId, f.oldSession, randomUUID(), 3, 'reload', 'hash', 0, Date.now(), Date.now() + 60_000, 'invoked', 'request', 'owner');
    assert.equal(isNewSessionReplacement(f.store, f.machine, f.source, reloadId), true);
    assert.equal(isNewSessionReplacement(f.store, f.machine, f.source, reloadId, 'fork'), false);
  } finally { f.store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});
