import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hash } from '../../../packages/protocol/src/local.ts';
import { control, type Control } from '../../../packages/protocol/src/index.ts';
import { resolveStartupModel, type Conversation } from './threads.ts';
import type { Store } from './store.ts';

export function modelControl(model: string) {
  const cut = model.indexOf('/');
  return control.safeParse({ kind: 'model', provider: model.slice(0, cut), modelId: model.slice(cut + 1) }).data;
}

export class SwitchError extends Error { constructor(readonly status: number) { super('Harness switch unavailable'); } }
export const switchInput = z.object({ handoff: z.string().uuid(), id: z.string().uuid(), text: z.string().min(1).refine(s => !!s.trim()) }).strict();
type Phase = 'waiting' | 'archive' | 'draining' | 'retiring' | 'ending' | 'complete' | 'held' | 'stopped';
interface Switch { id: string; logical: string; source: string; destination: string | null; cwd: string; workspace: string; phase: Phase; reason: string; pointer: string; ending: string; switched: number; hold: number; model: string | null; modelCommand: string | null; }
interface Input { receipt: string | null; id: string; handoff: string; digest: string; text: string; command: string; status: string; }
interface Endpoint { connected: boolean; online: boolean; idleBlocker?: string; end: boolean; archive: boolean; cwd: string; workspace: string; localId: string; launchId?: string; catalog?: (requested: string) => string[] | undefined; }
// Only a receipt for this input at the bound destination can confirm delivery.
const inputRows = `FROM switch_inputs i JOIN harness_switches h ON h.id=i.handoff
  LEFT JOIN commands c ON c.id=i.command AND c.session=h.destination AND c.kind='prompt' AND c.contentHash=i.digest`;
export class HarnessSwitches {
  constructor(private store: Store, private endpoint: (id: string) => Endpoint | undefined, private send: (id: string, session: string, control: Control) => void, private recent: (session: string) => string | undefined = () => undefined,
    private replace?: (source: Conversation, destination: Conversation) => void) {}
  private get db() { return this.store.db; }
  get(id: string) { return this.db.prepare('SELECT * FROM harness_switches WHERE id=?').get(id) as unknown as Switch | undefined; }
  create(id: string, source: string, cwd: string, workspace: string, hold = false, model?: string) {
    // Reloads keep the destination's logical identity, but cannot revive a retired source.
    const parent = this.db.prepare(`SELECT s.*, h.destination=current.localId AS successor FROM sessions current
      JOIN launch_handoffs h ON h.machine=current.machine AND (h.source=current.localId OR h.destination=current.localId)
      JOIN harness_switches s ON s.id=h.id WHERE current.id=? AND (s.phase<>'stopped' OR s.switched=1) ORDER BY s.rowid DESC LIMIT 1`).get(source) as unknown as (Switch & { successor: number }) | undefined;
    const endpoint = this.endpoint(source);
    if ((parent && (!parent.successor || !(parent.phase === 'complete' || parent.switched && parent.phase === 'stopped'))) || !endpoint?.online || !endpoint.end) throw new SwitchError(409);
    this.db.prepare(`INSERT INTO harness_switches(id,logical,source,cwd,workspace,phase,reason,pointer,ending,switched,hold,model) VALUES(?,?,?,?,?,'waiting','',?,?,0,?,?)`).run(id, parent?.logical ?? source, source, cwd, workspace, randomUUID(), randomUUID(), Number(hold), model ?? null);
  }
  enqueue(data: z.infer<typeof switchInput>) {
    const digest = hash(data.text);
    const previous = this.db.prepare(`SELECT i.*,c.status AS receipt ${inputRows} WHERE i.id=?`).get(data.id) as unknown as Input | undefined;
    if (previous) {
      if (previous.handoff !== data.handoff || previous.digest !== digest) throw new SwitchError(409);
      return { id: data.id, status: previous.receipt === 'invoked' ? 'invoked' : previous.status };
    }
    const s = this.get(data.handoff);
    if (!s || ['held','stopped'].includes(s.phase) || s.phase === 'complete' && !s.hold) throw new SwitchError(409);
    if (Number(this.db.prepare('SELECT COUNT(*) n FROM switch_inputs WHERE handoff=?').get(s.id)?.n) >= 100 || Number(this.db.prepare("SELECT COUNT(*) n FROM switch_inputs WHERE text<>''").get()?.n) >= 1000) throw new SwitchError(429);
    this.store.transaction(() => {
      this.db.prepare("INSERT INTO switch_inputs VALUES(?,?,?,?,?,'queued')").run(data.id,s.id,digest,data.text,randomUUID());
      if (s.phase === 'complete') this.phase(s, 'waiting');
    });
    return { id: data.id, status: 'queued' };
  }
  blocks(session: string) {
    return !!this.db.prepare(`SELECT 1 FROM harness_switches WHERE phase<>'stopped' AND (source=? OR (destination=? AND phase<>'complete')) LIMIT 1`).get(session,session);
  }
  private phase(s: Switch, phase: Phase, reason = '') {
    if (phase === s.phase && reason === s.reason) return;
    this.db.prepare('UPDATE harness_switches SET phase=?,reason=? WHERE id=?').run(phase,reason,s.id);
  }
  private receipt(command: string, session: string, kind: 'end' | 'source_archive' | 'model') {
    return this.db.prepare("SELECT CASE WHEN session=? AND kind=? THEN status ELSE 'rejected_scope' END status FROM commands WHERE id=?").get(session,kind,command)?.status as string | undefined;
  }
  private attempt(s: Switch, command: string, session: string, control: Control) {
    // Phase/command identity was committed before dispatch. Missing receipts after a crash are held, never resent.
    try { this.send(command,session,control); } catch { this.phase(s,'held',`Could not dispatch ${control.kind}`); }
  }
  tick(session?: string) {
    const where = session ? ' AND (source=? OR destination=?)' : '';
    const rows = this.db.prepare(`SELECT * FROM harness_switches WHERE phase NOT IN ('complete','stopped','held')${where}`).all(...(session ? [session, session] : [])) as unknown as Switch[];
    for (const s of rows) {
      this.advance(s);
      // Retire immediately if nothing is queued. A new prompt needs a fresh idle observation after dispatch.
      if (session && (s.phase === 'archive' || s.phase === 'draining') &&
          !this.db.prepare("SELECT 1 FROM switch_inputs WHERE handoff=? AND status<>'invoked' LIMIT 1").get(s.id)) {
        const next = this.get(s.id);
        if (next?.phase === 'draining') this.advance(next);
      }
    }
  }
  /** A switch held only because a receipt was uncertain continues once that receipt resolves.
   * advance() never resends an attempted command, so resuming cannot deliver input twice. */
  resume(commands: Set<string>) {
    if (!commands.size) return;
    const input = this.db.prepare("SELECT 1 FROM switch_inputs WHERE handoff=? AND command=? AND status='uncertain'");
    for (const s of this.db.prepare("SELECT * FROM harness_switches WHERE phase='held'").all() as unknown as Switch[]) {
      const phase: Phase | undefined = s.reason === 'Archive: uncertain' && commands.has(s.pointer) ? 'archive'
        : s.reason === 'Model: uncertain' && s.modelCommand && commands.has(s.modelCommand) ? 'waiting'
        : s.reason === 'End: uncertain' && commands.has(s.ending) ? 'ending'
        : s.reason === 'Input: uncertain' && [...commands].some(id => input.get(s.id, id)) ? 'draining' : undefined;
      if (!phase) continue;
      this.phase(s, phase); this.advance({ ...s, phase, reason: '' });
    }
  }
  private advance(s: Switch): void {
    const source = this.endpoint(s.source), target = s.destination ? this.endpoint(s.destination) : undefined;
    if (s.phase === 'waiting' && !target) {
      const launch = this.db.prepare('SELECT status,created FROM launches WHERE id=?').get(s.id);
      if (!launch || String(launch.status).startsWith('rejected') || Date.now()-Number(launch.created)>120_000) this.phase(s,'held','Launch registration not confirmed');
      return;
    }
    if (!source || !target || [source,target].some(e => e.cwd !== s.cwd || e.workspace !== s.workspace)) return this.phase(s,'held','Conversation scope changed');
    if (target.online && (!target.archive || target.launchId !== s.id)) return this.phase(s,'held','Destination identity or archive capability not confirmed');
    if (s.phase === 'waiting') {
      if (!s.switched && !source.online || !target.online) return this.phase(s,'waiting',`Waiting for the ${!target.online ? 'destination' : 'source'} to reconnect.`);
      if (s.modelCommand) {
        const status = this.receipt(s.modelCommand, s.destination!, 'model');
        if (status === 'accepted') return;
        if (status !== 'invoked') return this.phase(s, 'held', `Model: ${status ?? 'unconfirmed'}`);
      }
      if (!s.switched && source.idleBlocker) return this.phase(s,'waiting',`Source: ${source.idleBlocker}`);
      if (target.idleBlocker) return this.phase(s,'waiting',`Destination: ${target.idleBlocker}`);
      if (s.model && !s.modelCommand) {
        const known = target.catalog?.(s.model);
        if (target.catalog && !known) return this.phase(s, 'waiting', 'Waiting for the destination model list.');
        const command = modelControl(resolveStartupModel(s.model, known ?? []));
        if (!command) return this.phase(s, 'held', 'Invalid destination model');
        const id = randomUUID();
        this.db.prepare("UPDATE harness_switches SET modelCommand=?,reason='Setting the destination model.' WHERE id=?").run(id, s.id);
        this.attempt(s, id, s.destination!, command); return;
      }
      // Only the history prompt waits. Ownership and the controls move as soon as the target is ready.
      let instruction = '';
      if (s.hold) {
        const first = this.db.prepare("SELECT id,text FROM switch_inputs WHERE handoff=? AND status='queued' ORDER BY rowid LIMIT 1").get(s.id) as { id: string; text: string } | undefined;
        if (!first) {
          this.cutover(s, true);
          return this.advance({ ...s, phase: 'draining', switched: 1, reason: '' });
        }
        if (first.text.length <= 2000) instruction = first.text;
        this.store.transaction(() => {
          if (instruction) this.db.prepare("UPDATE switch_inputs SET status='carried' WHERE id=?").run(first.id);
          this.phase(s,'archive');
        });
      } else this.phase(s,'archive');
      const recent = this.recent(s.source);
      this.attempt(s,s.pointer,s.destination!,{ kind:'source_archive', source:source.localId, instruction, ...(recent ? { recent } : {}) }); return;
    }
    if (s.phase === 'archive') {
      const status = this.receipt(s.pointer,s.destination!,'source_archive');
      if (status === 'accepted') return;
      if (status !== 'invoked') return this.phase(s,'held',`Archive: ${status ?? 'unconfirmed'}`);
      this.cutover(s, false); return;
    }
    this.drain(s, source, target);
  }
  private cutover(s: Switch, defer: boolean) {
    this.store.transaction(() => {
      if (!s.switched) {
        const source = this.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(s.source);
        const destination = this.db.prepare('SELECT machine,localId FROM sessions WHERE id=?').get(s.destination);
        if (source && destination) {
          this.replace?.({ machine: String(source.machine), localId: String(source.localId) }, { machine: String(destination.machine), localId: String(destination.localId) });
          const pin = this.db.prepare('SELECT position FROM pinned_sessions WHERE machine=? AND localId=?').get(source.machine, source.localId);
          if (pin) {
            this.db.prepare('DELETE FROM pinned_sessions WHERE machine=? AND localId=?').run(source.machine, source.localId);
            this.db.prepare('INSERT OR IGNORE INTO pinned_sessions VALUES (?,?,?)').run(destination.machine, destination.localId, pin.position);
          }
          // The source ends, so its channel roles and peer grants continue with the destination.
          for (const table of ['role_assignments', 'role_subscriptions', 'peer_grants']) {
            this.db.prepare(`INSERT OR IGNORE INTO ${table} SELECT ?,?,${this.columnsAfterIdentity(table)} FROM ${table} WHERE machine=? AND localId=?`).run(destination.machine, destination.localId, source.machine, source.localId);
            this.db.prepare(`DELETE FROM ${table} WHERE machine=? AND localId=?`).run(source.machine, source.localId);
          }
        }
      }
      if (!defer) this.db.prepare("UPDATE switch_inputs SET status='invoked',text='' WHERE handoff=? AND status='carried'").run(s.id);
      this.db.prepare("UPDATE harness_switches SET phase='draining',reason='',switched=1,hold=? WHERE id=?").run(Number(defer),s.id);
    });
  }
  private drain(s: Switch, source: Endpoint, target: Endpoint) {
    const endStatus = this.receipt(s.ending,s.source,'end');
    if (s.phase === 'ending' || endStatus) {
      if (endStatus === 'accepted') return this.phase(s,'ending','Waiting for the source end receipt.');
      if (endStatus !== 'invoked') return this.phase(s,'held',`End: ${endStatus ?? 'unconfirmed'}`);
      if (source.connected) return s.phase === 'ending'
        ? this.phase(s,'ending','End invoked; waiting for the source to disconnect.')
        : this.phase(s,'held','Source reconnected after end');
      // Inputs can arrive during end. Check the FIFO again before declaring completion.
    }
    const input = this.db.prepare(`SELECT i.*,c.status AS receipt ${inputRows} WHERE i.handoff=? AND i.status NOT IN ('invoked','carried') ORDER BY i.rowid LIMIT 1`).get(s.id) as unknown as Input | undefined;
    if (input) {
      // A first message can arrive while the old runtime is disconnecting.
      if (s.hold) { this.phase(s,'waiting'); return this.advance({ ...s, phase: 'waiting', reason: '' }); }
      const status = input.receipt;
      if (status || input.status !== 'queued') {
        if (status === 'accepted') return this.phase(s,'draining','Waiting for the destination prompt receipt.');
        this.db.prepare("UPDATE switch_inputs SET status=?,text=CASE WHEN ?='invoked' THEN '' ELSE text END WHERE id=?").run(status ?? 'unconfirmed',status ?? '',input.id);
        if (status !== 'invoked') this.phase(s,'held',`Input: ${status ?? 'unconfirmed'}`);
        else this.phase(s,'draining');
        return;
      }
      if (!target.online) return this.phase(s,'draining','Waiting for the destination to reconnect.');
      if (target.idleBlocker) return this.phase(s,'draining',`Destination: ${target.idleBlocker}`);
      this.phase(s,'draining');
      this.db.prepare("UPDATE switch_inputs SET status='sending' WHERE id=?").run(input.id);
      this.attempt(s,input.command,s.destination!,{kind:'prompt',text:input.text}); return;
    }
    // A delivered prompt can keep the destination working. Only a new prompt needs its idle fence.
    if (endStatus === 'invoked') return this.phase(s,'complete');
    if (!target.online || !source.online) return this.phase(s,'retiring',`Waiting for the ${!source.online ? 'source' : 'destination'} to reconnect before ending the source.`);
    if (source.idleBlocker) return this.phase(s,'retiring',`Source: ${source.idleBlocker}`);
    if (!source.end) return this.phase(s,'held','Source no longer supports graceful end');
    this.phase(s,'ending'); this.attempt(s,s.ending,s.source,{kind:'end'});
  }
  private columnsAfterIdentity(table: string) {
    return (this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(column => column.name).filter(name => name !== 'machine' && name !== 'localId').join(',');
  }
  retryExpiredModel(id: string) {
    const s = this.get(id);
    if (!s || s.phase !== 'held' || s.switched || s.reason !== 'Model: rejected_expired' || !s.destination || !s.model || !s.modelCommand ||
        this.receipt(s.modelCommand, s.destination, 'model') !== 'rejected_expired') throw new SwitchError(409);
    // Only the expired model choice is replaced. Keep the launch, history and queued input IDs.
    this.db.prepare("UPDATE harness_switches SET modelCommand=NULL,phase='waiting',reason='' WHERE id=?").run(id);
    this.tick(s.destination);
  }
  finish(id: string) {
    const s = this.get(id);
    if (!s || !['waiting', 'complete'].includes(s.phase) || !s.hold) throw new SwitchError(409);
    this.db.prepare("UPDATE harness_switches SET hold=0,phase='waiting',reason='' WHERE id=?").run(id);
    this.tick(s.source);
  }
  stop(id: string) {
    const s = this.get(id); if (!s || s.phase === 'complete') throw new SwitchError(409);
    const status = s.phase === 'archive' ? this.receipt(s.pointer,s.destination!,'source_archive') : undefined;
    const cause = s.phase === 'held' || s.phase === 'stopped' ? s.reason : status?.startsWith('rejected_') ? `Archive: ${status}` : '';
    this.phase(s,'stopped',cause || 'Coordinator stopped; inspect any attempted commands before reusing text');
  }
  inputs(id: string) {
    return this.db.prepare(`SELECT i.id,i.command,CASE WHEN c.status='invoked' THEN '' ELSE i.text END text,
      COALESCE(c.status,i.status) status ${inputRows} WHERE i.handoff=? ORDER BY i.rowid`).all(id);
  }
  inventory() { return this.db.prepare(`SELECT s.id,s.logical,s.source,s.destination,s.phase,s.reason,s.switched,s.hold,
    link.harness,CASE WHEN s.switched THEN json_extract(dest.summary,'$.model') ELSE COALESCE(s.model,json_extract(dest.summary,'$.model')) END AS model,
    (SELECT COUNT(*) ${inputRows} WHERE i.handoff=s.id AND i.status<>'invoked' AND COALESCE(c.status,'')<>'invoked') AS pending
    FROM harness_switches s LEFT JOIN launch_handoffs link ON link.id=s.id LEFT JOIN sessions dest ON dest.id=s.destination ORDER BY s.rowid`).all(); }
}
