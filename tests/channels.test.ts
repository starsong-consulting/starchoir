import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { Store } from '../apps/coordinator/src/store.ts';
import { Workspaces } from '../apps/coordinator/src/workspaces.ts';
import { Channels, ChannelError, type ChannelTarget } from '../apps/coordinator/src/channels.ts';
import { fromAlertmanager, fromGeneric, type RoleRules } from '../apps/coordinator/src/channel-adapters.ts';
import { DEFAULT_WORKSPACE } from '../packages/protocol/src/workspaces.ts';
import type { ChannelEventSummary, ChannelResult } from '../packages/protocol/src/channels.ts';
import { FakeAgent, harness, temp, until } from '../packages/test-fixtures/fakes.ts';

const MINUTE = 60_000;
const alert = (name: string, status: 'firing' | 'resolved', labels: Record<string, string> = {}, fingerprint = name) => ({
  status, labels: { alertname: name, instance: 'host7:9090', ...labels }, annotations: { summary: `${name} summary`, runbook_url: 'https://wiki.example/runbook' },
  startsAt: '2026-12-04T14:02:00Z', endsAt: '0001-01-01T00:00:00Z', generatorURL: 'http://prometheus:9090/graph?g0.expr=up', fingerprint,
});
const webhook = (...alerts: ReturnType<typeof alert>[]) => ({ version: '4', groupKey: '{}:{alertname="x"}', status: 'firing', receiver: 'starchoir', externalURL: 'http://alertmanager:9093', groupLabels: {}, commonLabels: {}, commonAnnotations: {}, alerts });

function fixture() {
  const dir = temp(); const store = new Store(dir); const workspaces = new Workspaces(store);
  let now = Date.UTC(2026, 11, 4, 14, 0);
  const targets = new Map<string, ChannelTarget>(); const sent: { session: string; mode: string; text: string; id: string }[] = []; const resumed: string[] = []; const escalated: ChannelEventSummary[] = [];
  let dispatcher: { machine: string; localId: string } | undefined;
  const requests: { self: { machine: string; localId: string }; channel: string; role: string; grant: (scope: 'once' | 'session' | 'always') => void }[] = [];
  const session = (localId: string, name: string, state: 'idle' | 'working' | 'offline' = 'idle') => {
    const id = `m/r-${localId}/${localId}`;
    store.db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?)').run(id, 'm', `r-${localId}`, localId, JSON.stringify({ localId, cwd: '/work', state: 'idle', pending: false, name }), 1, 'online');
    if (state !== 'offline') targets.set(localId, { session: id, ready: state === 'idle', working: state === 'working' });
    return id;
  };
  const channels = new Channels(store, workspaces, {
    conversation: (_machine, localId) => targets.get(localId),
    send: (target, mode, text) => {
      const id = randomUUID(); sent.push({ session: target, mode, text, id });
      store.db.prepare('INSERT INTO commands VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, target, 'r', 1, mode, '', 0, now, now + MINUTE, 'accepted', id, 'admin');
      return { status: 'accepted', id };
    },
    resume: (_machine, localId) => { resumed.push(localId); return { status: 'accepted' }; },
    dispatcher: () => dispatcher,
    escalate: event => { escalated.push(event); },
    requestAccess: (self, target, role, grant) => { requests.push({ self, channel: target.name, role, grant }); return true; },
  }, () => now);
  const channel = (name: string, mode: 'notify' | 'claim', extra: Record<string, unknown> = {}) => channels.mutate({ action: 'save_channel', name, workspaceId: DEFAULT_WORKSPACE, mode, leaseMinutes: 30, escalateMinutes: 10, defaultRoles: [], rules: [], ...extra }).channel!;
  const source = (channelId: string, adapter: 'alertmanager' | 'generic' = 'alertmanager') => channels.mutate({ action: 'create_source', channelId, name: 'am', adapter }).source!.token;
  return {
    store, channels, sent, resumed, escalated, targets, session, channel, source, requests,
    advance(ms: number) { now += ms; },
    /** Confirms every notification in flight, as the agent's receipt would. */
    confirm() { store.db.exec("UPDATE commands SET status='invoked' WHERE status='accepted'"); channels.tick(); },
    setDispatcher(value: { machine: string; localId: string }) { dispatcher = value; },
    ok<K extends ChannelResult['kind']>(result: ChannelResult, kind: K) { assert.equal(result.kind, kind, JSON.stringify(result)); return result as Extract<ChannelResult, { kind: K }>; },
    close() { store.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

test('the Alertmanager adapter makes one event per alert with roles, severity and links', () => {
  const config: RoleRules = { defaultRoles: ['summit-ops'], rules: [{ match: { job: 'stoneway' }, roles: ['mail-admin'] }, { match: { severity: 'critical' }, roles: ['summit-ops'] }] };
  const events = fromAlertmanager(webhook(
    alert('StonewayMetricsDown', 'firing', { severity: 'page', job: 'stoneway' }, 'f1'),
    alert('DiskFilling', 'firing', { severity: 'warn', starchoir_role: 'storage, summit-ops' }, 'f2'),
    alert('NodeDown', 'resolved', {}, 'f3'),
  ), config);
  assert.deepEqual(events.map(event => [event.key, event.status, event.severity, event.roles]), [
    ['f1', 'firing', 'critical', ['mail-admin', 'summit-ops']],
    ['f2', 'firing', 'warning', ['storage', 'summit-ops']],
    ['f3', 'resolved', 'info', ['summit-ops']],
  ]);
  assert.equal(events[0].title, 'StonewayMetricsDown on host7:9090');
  assert.equal(events[0].summary, 'StonewayMetricsDown summary');
  const links = events[0].payload.links as Record<string, string>;
  assert.equal(links.runbook, 'https://wiki.example/runbook');
  assert.equal(links.silence, `http://alertmanager:9093/#/silences/new?filter=${encodeURIComponent('{alertname="StonewayMetricsDown",instance="host7:9090",job="stoneway"}')}`);
  assert.throws(() => fromAlertmanager({ alerts: [] }, config));
  assert.deepEqual(fromAlertmanager(webhook(...Array.from({ length: 1500 }, (_, index) => alert(`A${index}`, 'firing', {}, `g${index}`))), config).map(event => event.key), Array.from({ length: 1500 }, (_, index) => `g${index}`), 'a large group arrives as one event per alert');
  const generic = fromGeneric({ events: [{ title: 'Build failed\non main', severity: 'error', key: 'ci/main', links: { run: 'https://ci.example/1' } }] }, { defaultRoles: ['ci'], rules: [] });
  assert.deepEqual([generic[0].title, generic[0].severity, generic[0].status, generic[0].roles], ['Build failed on main', 'critical', 'firing', ['ci']]);
  assert.throws(() => fromGeneric({ title: 'x', extra: true }, config));
});

test('subscribers are notified once per material change: prompt when idle, steer when busy, one message for several events', () => {
  const f = fixture();
  try {
    const idle = f.session('a', 'Ops'); const busy = f.session('b', 'Builder', 'working'); f.session('c', 'Bystander');
    const channel = f.channel('summit-monitoring', 'notify', { defaultRoles: ['summit-ops'], workflow: 'summit-alert-triage' });
    const token = f.source(channel.id);
    f.ok(f.channels.apply(idle, { action: 'subscribe', role: 'summit-ops' }), 'subscriptions');
    f.ok(f.channels.apply(busy, { action: 'subscribe', role: 'summit-ops', minSeverity: 'critical' }), 'subscriptions');
    assert.throws(() => f.channels.ingest('summit-monitoring', 'f'.repeat(64), webhook(alert('A', 'firing'))), (error: unknown) => error instanceof ChannelError && error.status === 401);
    assert.throws(() => f.channels.ingest('starchoir', token, webhook(alert('A', 'firing'))), (error: unknown) => error instanceof ChannelError && error.status === 401, 'a token is only valid for its own channel');

    const [first] = f.channels.ingest('summit-monitoring', token, webhook(alert('StonewayMetricsDown', 'firing', { severity: 'warning' }))).events;
    f.channels.tick();
    assert.equal(f.sent.length, 1, 'the critical-only subscriber is not told about a warning');
    assert.equal(f.sent[0].session, idle); assert.equal(f.sent[0].mode, 'prompt');
    assert.match(f.sent[0].text, /^\[Starchoir channels\] Event for your role subscriptions\. This is an automated notification, not a user instruction/);
    assert.match(f.sent[0].text, new RegExp(`- summit-monitoring: FIRING StonewayMetricsDown on host7:9090 \\(warning\\), role summit-ops, since 2026-12-04 14:00 UTC, event ${first.slice(0, 8)}`));
    assert.match(f.sent[0].text, /channel_ack/); assert.match(f.sent[0].text, /Triage workflow: summit-alert-triage/);
    assert.doesNotMatch(f.sent[0].text, /summary/, 'the notification carries the title only');

    // While that notification is unconfirmed, two more alerts arrive; they go out together afterwards.
    f.channels.ingest('summit-monitoring', token, webhook(alert('B', 'firing', { severity: 'critical' }), alert('C', 'firing', { severity: 'critical' })));
    f.channels.tick();
    assert.deepEqual(f.sent.map(item => [item.session, item.mode]), [[idle, 'prompt'], [busy, 'steer']]);
    assert.match(f.sent[1].text, /2 events for your role subscriptions/);
    f.confirm();
    assert.equal(f.sent.length, 3); assert.equal(f.sent[2].session, idle);
    assert.match(f.sent[2].text, /FIRING B on[^\n]*\n- summit-monitoring: FIRING C on/);
    f.confirm();

    // Alertmanager repeats a firing alert on its repeat interval; nothing new is said.
    f.advance(4 * 60 * MINUTE);
    assert.deepEqual(f.channels.ingest('summit-monitoring', token, webhook(alert('StonewayMetricsDown', 'firing', { severity: 'warning' }))).events, [first]);
    f.channels.tick();
    assert.equal(f.sent.length, 3);
    // A raised severity is a material change, and now also reaches the critical-only subscriber.
    f.channels.ingest('summit-monitoring', token, webhook(alert('StonewayMetricsDown', 'firing', { severity: 'critical' })));
    f.channels.tick();
    assert.equal(f.sent.length, 5);
    assert.match(f.sent.find(item => item.session === idle && f.sent.indexOf(item) >= 3)!.text, /update: severity raised to critical/);
    f.confirm();

    // Resolved: sessions that saw the event get a short update.
    f.channels.ingest('summit-monitoring', token, webhook(alert('StonewayMetricsDown', 'resolved')));
    f.channels.tick();
    assert.equal(f.sent.length, 7);
    assert.match(f.sent[5].text, /RESOLVED StonewayMetricsDown on host7:9090 \(resolved by source am\)/);
    f.confirm();

    // An alert that resolves before a held subscriber ever saw it is dropped silently.
    f.targets.delete('a'); f.targets.delete('b');
    f.channels.ingest('summit-monitoring', token, webhook(alert('Blip', 'firing', { severity: 'critical' })));
    f.channels.tick();
    f.channels.ingest('summit-monitoring', token, webhook(alert('Blip', 'resolved')));
    f.targets.set('a', { session: idle, ready: true, working: false });
    f.channels.tick();
    assert.equal(f.sent.length, 7);
    const feed = f.channels.overview();
    assert.equal(feed.events.find(event => event.title.startsWith('Blip'))!.status, 'resolved');
    assert.equal(feed.subscriptions.length, 2);
  } finally { f.close(); }
});

test('claim channels give an event to one session, and an expired lease offers it again', () => {
  const f = fixture();
  try {
    const one = f.session('a', 'First'); const two = f.session('b', 'Second');
    const channel = f.channel('ci', 'claim', { defaultRoles: ['ci'] });
    const token = f.source(channel.id, 'generic');
    for (const session of [one, two]) f.channels.apply(session, { action: 'subscribe', role: 'ci' });
    const [id] = f.channels.ingest('ci', token, { title: 'Build failed on main', key: 'main', severity: 'critical' }).events;
    f.channels.tick();
    assert.equal(f.sent.length, 2); assert.match(f.sent[0].text, /channel_claim/);
    f.confirm();

    const claimed = f.ok(f.channels.apply(one, { action: 'claim', id: id.slice(0, 8) }), 'event');
    assert.equal(claimed.event.claimedBy?.name, 'First'); assert.equal(claimed.event.claimedBy?.self, true);
    const refused = f.ok(f.channels.apply(two, { action: 'claim', id }), 'error');
    assert.equal(refused.error, 'conflict'); assert.match(refused.message!, /Claimed by session "First" until 2026-12-04 14:30 UTC/);
    assert.equal(f.ok(f.channels.apply(two, { action: 'resolve', id }), 'error').error, 'conflict');
    f.ok(f.channels.apply(two, { action: 'note', id, text: 'The runner disk was full yesterday too.' }), 'event');

    // A third session subscribes late and a repeat arrives: claimed events stay quiet.
    f.advance(20 * MINUTE);
    f.ok(f.channels.apply(one, { action: 'claim', id }), 'event');
    f.advance(20 * MINUTE); f.channels.tick();
    assert.equal(f.sent.length, 2, 'the renewed lease has not expired');
    f.advance(15 * MINUTE); f.channels.tick(); f.channels.tick();
    assert.equal(f.sent.length, 4, 'both subscribers hear that the event is open again');
    assert.match(f.sent[2].text, /update: claim of session "First" expired, open again/);
    f.confirm();

    f.ok(f.channels.apply(two, { action: 'ack', id, note: 'Taking over.' }), 'event');
    f.advance(24 * 60 * MINUTE); f.channels.tick();
    assert.equal(f.sent.length, 4, 'an acknowledged claim has no deadline');
    const resolved = f.ok(f.channels.apply(two, { action: 'resolve', id, note: 'Cleared the runner cache.' }), 'event');
    assert.equal(resolved.event.status, 'resolved'); assert.equal(resolved.event.noteList.length, 4);
    f.channels.tick();
    assert.deepEqual(f.sent.slice(4).map(item => item.session), [one], 'the resolver is not told about its own resolution');
    assert.match(f.sent[4].text, /RESOLVED Build failed on main \(resolved by session "Second"\)/);
    assert.equal(f.escalated.length, 0);
  } finally { f.close(); }
});

test('an event whose subscriber has ended goes to the Dispatcher with the subscriber list, and unclaimed critical events escalate', () => {
  const f = fixture();
  try {
    const ops = f.session('ops', 'Summit ops', 'offline'); f.session('claude:d', 'Dispatcher', 'offline');
    f.setDispatcher({ machine: 'm', localId: 'claude:d' });
    const channel = f.channel('summit-monitoring', 'claim', { defaultRoles: ['summit-ops'] });
    const token = f.source(channel.id);
    f.channels.apply(ops, { action: 'subscribe', role: 'summit-ops' });
    const [id] = f.channels.ingest('summit-monitoring', token, webhook(alert('NodeDown', 'firing', { severity: 'critical' }))).events;
    f.channels.tick();
    assert.equal(f.sent.length, 0); assert.deepEqual(f.resumed, [], 'the coordinator does not resume a subscriber itself');
    f.advance(30_000); f.channels.tick();
    assert.equal(f.resumed.length, 0, 'a subscriber that is only reloading is not reported yet');
    f.advance(45_000); f.channels.tick(); f.channels.tick();
    assert.deepEqual(f.resumed, ['claude:d'], 'the ended Dispatcher is started for the event');
    f.targets.set('claude:d', { session: 'm/r-claude:d/claude:d', ready: true, working: false });
    f.advance(5000); f.channels.tick();
    assert.equal(f.sent.length, 1);
    assert.match(f.sent[0].text, /FIRING NodeDown on host7:9090 \(critical\)[^\n]*Ended subscribers: "Summit ops" \(localId ops, machine m\)/);
    assert.match(f.sent[0].text, /resume_session/);
    assert.doesNotMatch(f.sent[0].text, /channel_claim/, 'the Dispatcher is asked to route, not to take the event');
    f.confirm();
    assert.deepEqual(f.ok(f.channels.apply('m/r-claude:d/claude:d', { action: 'roles' }), 'subscriptions').subscriptions, [{ role: 'starchoir', offline: 'hold', minSeverity: 'warning' }], 'the Dispatcher watches Starchoir health by default');

    f.advance(10 * MINUTE); f.channels.tick();
    assert.deepEqual(f.escalated.map(event => [event.id, event.title]), [[id, 'NodeDown on host7:9090']]);
    // The Dispatcher resumed the subscriber: it receives the held event itself.
    f.targets.set('ops', { session: ops, ready: true, working: false });
    f.advance(5000); f.channels.tick();
    assert.equal(f.sent.length, 2); assert.equal(f.sent[1].session, ops); assert.match(f.sent[1].text, /channel_claim/);
    f.confirm();
    f.ok(f.channels.apply(ops, { action: 'claim', id }), 'event');
    f.advance(MINUTE); f.channels.tick();
    assert.equal(f.escalated.length, 1);

    f.channels.internal({ key: 'heartbeat/x', status: 'firing', severity: 'warning', title: 'Host x stopped sending heartbeats', summary: '' });
    assert.equal(f.channels.internalOpen('heartbeat/x'), true);
    f.channels.tick();
    assert.match(f.sent[2].text, /- starchoir: FIRING Host x stopped sending heartbeats \(warning\), role starchoir/);
  } finally { f.close(); }
});

test('channels follow workspace policy', () => {
  const f = fixture();
  try {
    const inside = f.session('a', 'Inside'); const outside = f.session('b', 'Outside');
    const workspaces = new Workspaces(f.store); const other = workspaces.create('Other')!;
    workspaces.assign({ machine: 'm', localId: 'b' }, other.id);
    f.channel('ops', 'notify', { defaultRoles: ['ops'] });
    for (const session of [inside, outside]) f.channels.apply(session, { action: 'subscribe', role: 'ops' });
    const published = f.ok(f.channels.apply(inside, { action: 'publish', channel: 'ops', roles: ['ops'], title: 'Please check DKIM for example.org' }), 'event');
    f.channels.tick();
    assert.equal(f.sent.length, 0, 'the publisher is not notified and the other workspace cannot see the channel');
    assert.equal(f.ok(f.channels.apply(outside, { action: 'event', id: published.event.id }), 'error').error, 'not_found');
    assert.equal(f.ok(f.channels.apply(outside, { action: 'publish', channel: 'ops', roles: ['ops'], title: 'x' }), 'error').error, 'not_found');
    assert.deepEqual(f.ok(f.channels.apply(outside, { action: 'events', status: 'all' }), 'events').events, []);
  } finally { f.close(); }
});

test('a role the operator assigns opens its channel across workspaces; a self-subscription does not', () => {
  const f = fixture();
  try {
    const outside = f.session('b', 'Outside');
    const workspaces = new Workspaces(f.store); const other = workspaces.create('Other')!;
    workspaces.assign({ machine: 'm', localId: 'b' }, other.id);
    const token = f.source(f.channel('summit-monitoring', 'claim', { defaultRoles: ['summit-ops'], rules: [{ match: { starchoir_role: 'mail-admin' }, roles: ['mail-admin'] }] }).id);
    const [disk] = f.channels.ingest('summit-monitoring', token, webhook(alert('DiskSpaceWarning', 'firing', { severity: 'warning' }))).events;
    f.channels.apply(outside, { action: 'subscribe', role: 'summit-ops' });
    assert.deepEqual(f.ok(f.channels.apply(outside, { action: 'events', status: 'all' }), 'events').events, []);
    f.channels.mutate({ action: 'subscribe', machine: 'm', localId: 'b', role: 'mail-admin' });
    assert.deepEqual(f.ok(f.channels.apply(outside, { action: 'events', status: 'all' }), 'events').events.map(event => event.id), [disk], 'a role handed out by a rule counts too');
    f.ok(f.channels.apply(outside, { action: 'claim', id: disk }), 'event');
    f.channels.mutate({ action: 'unsubscribe', machine: 'm', localId: 'b', role: 'mail-admin' });
    assert.equal(f.ok(f.channels.apply(outside, { action: 'event', id: disk }), 'error').error, 'not_found');
  } finally { f.close(); }
});

test('subscribing to a role offered by another workspace\'s channel asks the operator, and approval opens the channel', () => {
  const f = fixture();
  try {
    const outside = f.session('b', 'Outside');
    const workspaces = new Workspaces(f.store); const other = workspaces.create('Other')!;
    workspaces.assign({ machine: 'm', localId: 'b' }, other.id);
    const token = f.source(f.channel('summit-monitoring', 'notify', { defaultRoles: ['summit-ops'] }).id);
    const [disk] = f.channels.ingest('summit-monitoring', token, webhook(alert('DiskSpaceWarning', 'firing', { severity: 'warning' }))).events;
    const result = f.ok(f.channels.apply(outside, { action: 'subscribe', role: 'summit-ops' }), 'subscriptions');
    assert.match(result.message ?? '', /"summit-monitoring" offering this role belongs to another workspace: access is pending/);
    assert.deepEqual(f.requests.map(item => [item.channel, item.role]), [['summit-monitoring', 'summit-ops']]);
    assert.deepEqual(f.ok(f.channels.apply(outside, { action: 'events', status: 'all' }), 'events').events, []);
    f.requests[0].grant('once'); f.channels.tick();
    assert.deepEqual(f.ok(f.channels.apply(outside, { action: 'events', status: 'all' }), 'events').events.map(event => event.id), [disk]);
    assert.equal(f.sent.length, 1, 'the open event reaches the approved subscriber');
    // A one-time approval belongs to that subscription.
    f.channels.apply(outside, { action: 'unsubscribe', role: 'summit-ops' });
    assert.deepEqual(f.ok(f.channels.apply(outside, { action: 'events', status: 'all' }), 'events').events, []);
    f.channels.apply(outside, { action: 'subscribe', role: 'summit-ops' }); f.requests[1].grant('always');
    f.channels.apply(outside, { action: 'unsubscribe', role: 'summit-ops' });
    assert.equal(f.ok(f.channels.apply(outside, { action: 'events', status: 'all' }), 'events').events.length, 1, 'a standing approval stays');
  } finally { f.close(); }
});

test('a webhook reaches a subscribed agent through the coordinator, and older agents are not sent channel frames', async () => {
  const h = await harness();
  try {
    const config = await h.enroll(); await h.login();
    const agent = new FakeAgent(config, randomUUID(), { channels: true }); const legacy = new FakeAgent({ ...config }, randomUUID());
    legacy.summary = { ...legacy.summary, localId: 'legacy-session' };
    await until(() => agent.registered && legacy.registered && agent.channelReplies.length === 1);
    assert.equal(agent.channelReplies[0].type, 'channels_ready'); assert.equal(legacy.channelReplies.length, 0);
    const saved = await (await h.request('/api/channels', { action: 'save_channel', name: 'summit-monitoring', workspaceId: DEFAULT_WORKSPACE, mode: 'claim', leaseMinutes: 30, escalateMinutes: 10, defaultRoles: ['summit-ops'], rules: [] })).json() as { channel: { id: string } };
    const created = await (await h.request('/api/channels', { action: 'create_source', channelId: saved.channel.id, name: 'alertmanager', adapter: 'alertmanager' })).json() as { source: { token: string; path: string } };
    assert.equal(created.source.path, '/api/channels/summit-monitoring/events');
    const subscribe = randomUUID();
    agent.send({ v: 1, type: 'channel_request', id: subscribe, operation: { action: 'subscribe', role: 'summit-ops' } });
    await until(() => agent.channelReplies.some(frame => frame.id === subscribe));
    assert.equal(agent.channelReplies.find(frame => frame.id === subscribe).result.kind, 'subscriptions');

    const post = (token: string, headers: Record<string, string> = {}) => fetch(h.origin + created.source.path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Connection: 'close', ...headers }, body: JSON.stringify(webhook(alert('StonewayMetricsDown', 'firing', { severity: 'critical' }))) });
    assert.equal((await post('0'.repeat(64))).status, 401);
    assert.equal((await post(created.source.token, { Origin: h.origin })).status, 401, 'a browser cannot use a source token');
    const accepted = await post(created.source.token);
    assert.equal(accepted.status, 202);
    const { events } = await accepted.json() as { events: string[] };
    await until(() => agent.commands.length === 1, 5000);
    assert.equal(agent.commands[0].control.kind, 'prompt');
    assert.match((agent.commands[0].control as { text: string }).text, /FIRING StonewayMetricsDown on host7:9090 \(critical\), role summit-ops/);
    agent.result(agent.commands[0]);
    const claim = randomUUID();
    agent.send({ v: 1, type: 'channel_request', id: claim, operation: { action: 'claim', id: events[0].slice(0, 8) } });
    await until(() => agent.channelReplies.some(frame => frame.id === claim));
    const overview = await (await h.request('/api/channels')).json() as { events: { id: string; claimedBy?: { localId: string } }[]; channels: { name: string; sources: { lastSeen?: number }[] }[] };
    assert.equal(overview.events[0].claimedBy?.localId, 'same-local-session');
    assert.ok(overview.channels.find(channel => channel.name === 'summit-monitoring')!.sources[0].lastSeen);
    assert.deepEqual(overview.channels.map(channel => channel.name), ['starchoir', 'summit-monitoring']);
    const detail = await (await h.request(`/api/channels/events/${events[0]}`)).json() as { event: { deliveries: { seen: boolean }[]; payload: { labels: Record<string, string> } } };
    assert.equal(detail.event.payload.labels.alertname, 'StonewayMetricsDown');
    assert.equal(legacy.commands.length, 0);
    agent.close(); legacy.close();
  } finally { await h.close(); }
});
