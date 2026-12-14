import { z } from 'zod';
import { compileProfile, defaults, effectiveProfile, profileLibrary, type ProfileLibrary } from '../../../packages/protocol/src/agent-profiles.ts';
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
    const worker = row && this.threads.get(row)?.workerRole || undefined;
    if (worker) selected = this.library.routes[worker].profile;
    return { revision: this.revision, library: this.library, assignments, worker, selected };
  }
  save(input: z.infer<typeof profileUpdate>, row?: Conversation) {
    const key = this.scopes(row)[input.scope];
    if (!key || input.revision !== this.revision) return false;
    const valid = (name: string) => !name || input.library.profiles.some(p => p.name === name);
    if (!valid(input.selected ?? '') || this.store.db.prepare('SELECT DISTINCT profile FROM profile_assignments WHERE scope<>?').all(key).some(r => !valid(String(r.profile)))) return false;
    this.store.transaction(() => {
      this.store.db.prepare('INSERT OR REPLACE INTO profile_library VALUES (1,?,?)').run(this.revision + 1, JSON.stringify(input.library));
      if (input.selected === null) this.store.db.prepare('DELETE FROM profile_assignments WHERE scope=?').run(key);
      else this.store.db.prepare('INSERT OR REPLACE INTO profile_assignments VALUES (?,?)').run(key, input.selected);
    });
    this.library = input.library; this.revision++; return true;
  }
  resolve(row: Conversation, model?: string) {
    if (!this.revision) return;
    const { selected, worker, library } = this.read(row);
    if (!selected) return;
    const context = compileProfile(library, selected, worker);
    const profile = library.profiles.find(p => p.name === selected)!;
    return { context, worker, limit: effectiveProfile(context, model)?.solo ? 0 : profile.parallel };
  }
  occupied(row: Conversation) {
    const active = this.store.db.prepare(`SELECT count(*) n FROM threads t WHERE parentMachine=? AND parentLocalId=? AND workerRole IS NOT NULL AND archived=0 AND done=0 AND startupModelError IS NULL AND EXISTS
      (SELECT 1 FROM sessions s WHERE s.machine=t.machine AND s.localId=t.localId AND s.status='online')`).get(row.machine, row.localId);
    return Number(active?.n) + this.threads.starting(row, Date.now() - 10 * 60_000);
  }
}
