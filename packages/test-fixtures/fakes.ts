import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import WebSocket from 'ws';
import { createCoordinator } from '../../apps/coordinator/src/server.ts';
import { signaturePayload, type Command, type Summary, type QuestionResponse } from '../protocol/src/index.ts';

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
export async function until(predicate: () => boolean | Promise<boolean>, timeout = 3000) {
  const start = Date.now();
  while (!(await predicate())) { if (Date.now() - start > timeout) throw new Error('Condition timed out'); await sleep(10); }
}
export function temp() { return mkdtempSync(join(tmpdir(), 'starchoir-test-')); }
export async function harness(heartbeatMs = 500, options: { launchSessions?: boolean; localLaunchSessions?: boolean; localAgentDir?: string; tmuxExecutable?: string; piExecutable?: string; localAgentLoopback?: boolean; voiceOrigin?: string; agentMail?: import('../../apps/coordinator/src/agent-mail.ts').MailOptions; pushSender?: typeof import('web-push').sendNotification; ccrider?: import('../../apps/coordinator/src/ccrider.ts').CcriderOptions } = {}) {
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const dir = temp();
  const origin = `http://127.0.0.1:${port}`;
  const { localAgentLoopback, ...coordinatorOptions } = options;
  const app = createCoordinator({ dir, origin, port, heartbeatMs, ...coordinatorOptions, ...(localAgentLoopback ? { localAgentOrigin: origin } : {}) });
  await app.listen();
  let cookie = '';
  async function request(path: string, data?: unknown, headers: Record<string, string> = {}) {
    // `connection: close` keeps the harness off undici's keep-alive pool. Reusing a pooled
    // socket across a coordinator restart/reset otherwise fails with UND_ERR_SOCKET, which is a
    // transport artifact of the tests rather than coordinator behavior.
    return fetch(origin + path, { method: data === undefined ? 'GET' : 'POST', headers: { Origin: origin, Connection: 'close', ...(cookie ? { Cookie: cookie } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
  }
  async function login() {
    const response = await request('/api/login', { token: readFileSync(join(dir, 'admin-token'), 'utf8').trim() });
    if (response.status !== 200) throw new Error('Test login failed');
    cookie = response.headers.get('set-cookie')!.split(';')[0]; return response;
  }
  async function enroll(label = 'test machine') {
    const output = join(dir, randomUUID()); app.store.enrollmentToken(output);
    const token = readFileSync(output, 'utf8').trim();
    const keys = generateKeyPairSync('ed25519');
    const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    const response = await fetch(origin + '/api/enroll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, label, publicKey }) });
    if (response.status !== 201) throw new Error('Test enrollment failed');
    const { machine } = await response.json() as { machine: string };
    return { machine, privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicKey, token, url: origin };
  }
  return { app, origin, dir, login, request, enroll, get cookie() { return cookie; }, async close() { await app.close(); rmSync(dir, { recursive: true, force: true }); } };
}
export class FakeAgent {
  ws: WebSocket;
  commands: Command[] = [];
  questionAnswers: QuestionResponse[] = [];
  historyRequests: { id: string; before: string | null; compact?: boolean }[] = [];
  toolRequests: { id: string; rowId: string }[] = [];
  wakeupReplies: any[] = [];
  modelRequests = 0;
  channelReplies: any[] = [];
  registered = false;
  closed = false;
  signature = '';
  heartbeats?: ReturnType<typeof setInterval>;
  captureGeneration?: string;
  summary: Summary = { localId: 'same-local-session', cwd: '/full/workspace', state: 'idle', pending: false };
  constructor(config: { machine: string; privateKey: string; url: string }, public runtime = randomUUID(), options: { peers?: boolean; modelCatalog?: string[]; headers?: Record<string, string>; records?: boolean; channels?: boolean; messageChannels?: boolean; sourceArchive?: boolean; autoHeartbeat?: boolean; origin?: string; badSignature?: boolean; signatureOverride?: string; content?: boolean; files?: boolean; providerUsage?: boolean; resumeSessions?: boolean; branchSessions?: boolean; launchSessions?: boolean; namedLaunchSessions?: boolean; descriptiveTmux?: boolean; history?: boolean; toolDetails?: boolean; wakeups?: boolean; wakeupRepeat?: boolean; lifecycle?: { detach: boolean; end: boolean; newSession?: boolean; restart?: boolean }; advancedControls?: boolean; thinkingControls?: boolean; thinkingWhileBusy?: boolean; slashCommands?: import('zod').infer<typeof import('../protocol/src/index.ts').slashDescriptor>[] } = {}) {
    this.ws = new WebSocket(config.url.replace('http', 'ws') + '/agent', { headers: { ...options.headers, ...(options.records ? { 'x-starchoir-records': '1' } : {}), ...(options.channels ? { 'x-starchoir-channels': '1' } : {}), ...(options.origin ? { Origin: options.origin } : {}), ...(options.sourceArchive ? {'x-starchoir-source-archive':'1'} : {}), ...(options.wakeupRepeat ? { 'x-starchoir-wakeup-repeat': '1' } : {}) } });
    this.ws.on('error', () => {});
    this.ws.on('close', () => { this.closed = true; clearInterval(this.heartbeats); });
    this.ws.on('message', data => {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'challenge') {
        this.signature = options.signatureOverride ?? (options.badSignature ? 'invalid' : sign(null, Buffer.from(signaturePayload(frame.nonce, config.machine, runtime)), config.privateKey).toString('base64'));
        this.send({ v: 1, type: 'hello', machine: config.machine, runtime, signature: this.signature, piVersion: '0.85.1', summary: this.summary, ...(options.messageChannels ? { messageChannels: true } : {}), ...(options.peers ? { peers: true } : {}), ...(options.providerUsage ? { providerUsage: true } : {}), ...(options.content === undefined ? {} : { content: options.content }), ...(options.files === undefined ? {} : { files: options.files }), ...(options.advancedControls === undefined ? {} : { advancedControls: options.advancedControls }), ...(options.resumeSessions === undefined ? {} : { resumeSessions: options.resumeSessions }), ...(options.launchSessions === undefined ? {} : { launchSessions: options.launchSessions }), ...(options.branchSessions ? { branchSessions: true } : {}), ...(options.namedLaunchSessions ? { namedLaunchSessions: true } : {}), ...(options.descriptiveTmux ? { descriptiveTmux: true } : {}), ...(options.history ? { history: true } : {}), ...(options.toolDetails ? { toolDetails: true } : {}), ...(options.wakeups ? { wakeups: true } : {}), ...(options.lifecycle ? { lifecycle: options.lifecycle } : {}), ...(options.thinkingControls === undefined ? {} : { thinkingControls: options.thinkingControls }), ...(options.thinkingWhileBusy === undefined ? {} : { thinkingWhileBusy: options.thinkingWhileBusy }), ...(options.slashCommands ? { slashCommands: options.slashCommands } : {}), ...(options.modelCatalog ? { modelCatalog: true } : {}) });
      }
      if (frame.type === 'registered') { this.registered = true; this.captureGeneration = frame.capture?.generation; if (options.autoHeartbeat !== false) this.heartbeats = setInterval(() => this.beat(), frame.heartbeatMs / 2); }
      if (frame.type === 'command') this.commands.push(frame);
      if (frame.type === 'models_request' && options.modelCatalog) { this.modelRequests++; this.send({ v: 1, type: 'models', revision: randomUUID(), offset: 0, models: options.modelCatalog, complete: true, omitted: 0 }); }
      if (frame.type === 'history_request') this.historyRequests.push(frame);
      if (frame.type === 'tool_request') this.toolRequests.push(frame);
      if (frame.type === 'wakeup_response' || frame.type === 'wakeup_cancel_response') this.wakeupReplies.push(frame);
      if (frame.type === 'question_answer') this.questionAnswers.push(frame.response);
      if (frame.type === 'channel_response' || frame.type === 'channels_ready') this.channelReplies.push(frame);
    });
  }
  send(frame: unknown) { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(frame)); }
  beat() { this.send({ v: 1, type: 'heartbeat', summary: this.summary }); }
  result(command: Command, outcome = 'invoked') { this.send({ v: 1, type: 'result', id: command.id, seq: command.seq, outcome }); }
  media(rowId: string, mime: string, data: string, options: { generation?: string; seq?: number } = {}) { this.send({ v: 1, type: 'media', generation: options.generation ?? this.captureGeneration, rowId, seq: options.seq ?? 1, mime, data }); }
  content(sequence: number, row: unknown, options: { generation?: string; dropped?: number; history?: boolean; at?: number } = {}) { this.send({ v: 1, type: 'content', generation: options.generation ?? this.captureGeneration, seq: sequence, dropped: options.dropped ?? 0, row, ...(options.history ? { history: true } : {}), ...(options.at === undefined ? {} : { at: options.at }) }); }
  close() { clearInterval(this.heartbeats); this.ws.terminate(); }
}
