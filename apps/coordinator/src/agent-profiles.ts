import { z } from 'zod';
import { compileProfile, compileRepoProfile, defaults, effectiveProfile, profileLibrary, repoSnapshot, type ProfileLibrary, type RepoProfile, type RepoSnapshot } from '../../../packages/protocol/src/agent-profiles.ts';
import { threadKey, type Conversation, type Threads } from './threads.ts';
import type { Store } from './store.ts';
import type { Workspaces } from './workspaces.ts';

export const profileUpdate = z.object({ revision: z.number().int().nonnegative(), library: profileLibrary,
  scope: z.enum(['global', 'workspace', 'project', 'session']), session: z.string().optional(), selected: z.string().nullable() }).strict();
export class AgentProfiles {
  library: ProfileLibrary;
  revision: number;
  constructor(private store: Store, private threads: Threads, private workspaces: Workspaces) {
    const row = store.db.prepare('SELECT * FROM profile_library WHERE id=1').get();
    this.library = row ? profileLibrary.parse(JSON.parse(String(row.library))) : defaults;
    this.revision = Number(row?.revision ?? 0);
  }
  scopes(row?: Conversation) {
    const project = row && this.store.db.prepare('SELECT projectId FROM project_assignments WHERE machine=? AND localId=?').get(row.machine, row.localId)?.projectId;
    return { global: 'global', workspace: row && `workspace:${this.workspaces.get(row)}`, project: project ? `project:${project}` : undefined, session: row && `session:${threadKey(row)}` };
  }
  read(row?: Conversation) {
    const assignments: Record<string, string | null> = {};
    let selected: string | undefined;
    for (const [scope, key] of Object.entries(this.scopes(row))) {
      if (!key) continue;
      const value = this.store.db.prepare('SELECT profile FROM profile_assignments WHERE scope=?').get(key)?.profile;
      assignments[scope] = value == null ? null : String(value);
      if (value != null) selected = String(value);
    }
    const thread = row && this.threads.get(row);
    const worker = thread?.workerRole || undefined;
    if (worker) selected = this.library.routes[worker].profile;
    const scope = row && this.scopes(row).session;
    const stored = scope && this.store.db.prepare('SELECT snapshot FROM repo_profile_assignments WHERE scope=?').get(scope)?.snapshot;
    const snapshot = thread?.repoProfile ? repoSnapshot.parse(JSON.parse(thread.repoProfile)) : stored ? repoSnapshot.parse(JSON.parse(String(stored))) : undefined;
    if (thread?.repoProfile && snapshot) selected = `repository:${snapshot.key}`;
    return { revision: this.revision, library: this.library, assignments, worker, repositoryWorker: !!thread?.repoProfile, selected, snapshot };
  }
  save(input: z.infer<typeof profileUpdate>, row?: Conversation, repo: RepoProfile[] = []) {
    const key = this.scopes(row)[input.scope];
    if (!key || input.revision !== this.revision) return false;
    const previous = this.store.db.prepare('SELECT profile FROM profile_assignments WHERE scope=?').get(key)?.profile;
    const saved = this.store.db.prepare('SELECT snapshot FROM repo_profile_assignments WHERE scope=?').get(key)?.snapshot;
    const unchanged = input.scope === 'session' && input.selected === previous && saved ? repoSnapshot.parse(JSON.parse(String(saved))) : undefined;
    const chosen = input.scope === 'session' && input.selected?.startsWith('repository:') ? unchanged ?? repo.find(p => `repository:${p.key}` === input.selected) : undefined;
    const valid = (name: string) => !name || input.library.profiles.some(p => p.name === name);
    if (!chosen && !valid(input.selected ?? '') || this.store.db.prepare('SELECT DISTINCT profile FROM profile_assignments WHERE scope<>?').all(key).some(r => !String(r.profile).startsWith('repository:') && !valid(String(r.profile)))) return false;
    this.store.transaction(() => {
      this.store.db.prepare('INSERT OR REPLACE INTO profile_library VALUES (1,?,?)').run(this.revision + 1, JSON.stringify(input.library));
      if (chosen) this.store.db.prepare('INSERT OR REPLACE INTO repo_profile_assignments VALUES (?,?)').run(key, JSON.stringify({ ...chosen, source: 'repository' }));
      else this.store.db.prepare('DELETE FROM repo_profile_assignments WHERE scope=?').run(key);
      if (input.selected === null) this.store.db.prepare('DELETE FROM profile_assignments WHERE scope=?').run(key);
      else this.store.db.prepare('INSERT OR REPLACE INTO profile_assignments VALUES (?,?)').run(key, input.selected);
    });
    this.library = input.library; this.revision++; return true;
  }
  resolve(row: Conversation, model?: string, repo: RepoProfile[] = []) {
    const { selected, worker, library, snapshot } = this.read(row);
    if (!selected) return;
    const isRepo = selected.startsWith('repository:') && snapshot;
    if (!isRepo && !this.revision) return;
    const context = isRepo ? compileRepoProfile(snapshot as RepoSnapshot) : compileProfile(library, selected, worker);
    if (row && this.threads.get(row)?.repoProfile) { context.text += '\nReturn findings, changes and checks with thread_report(done=true). Do not publish or deploy.'; context.compact = context.text; }
    if (!context.solo && repo.length) context.text += `\nRepository profiles (prefer a fitting profile when starting a thread; use profile, not role):\n${repo.map(p => `- ${p.key}: ${p.description}`).join('\n')}`;
    const parallel = isRepo ? snapshot?.parallel ?? 4 : library.profiles.find(p => p.name === selected)!.parallel;
    return { context, worker, limit: effectiveProfile(context, model)?.solo ? 0 : parallel };
  }
  occupied(row: Conversation) {
    const active = this.store.db.prepare(`SELECT count(*) n FROM threads t WHERE parentMachine=? AND parentLocalId=? AND (workerRole IS NOT NULL OR repoProfile IS NOT NULL) AND archived=0 AND done=0 AND startupModelError IS NULL AND EXISTS
      (SELECT 1 FROM sessions s WHERE s.machine=t.machine AND s.localId=t.localId AND s.status='online')`).get(row.machine, row.localId);
    return Number(active?.n) + this.threads.starting(row, Date.now() - 10 * 60_000);
  }
}
