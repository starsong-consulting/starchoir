import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { formatRules, parseRules } from '../apps/web/src/channels.ts';
import type { ChannelOverview } from '../packages/protocol/src/channels.ts';

test('role rules round-trip through their one-line form and reject malformed lines', () => {
  const rules = parseRules('job=stoneway, severity=critical -> mail-admin, summit-ops\n\n team = infra->summit-ops ');
  assert.deepEqual(rules, [{ match: { job: 'stoneway', severity: 'critical' }, roles: ['mail-admin', 'summit-ops'] }, { match: { team: 'infra' }, roles: ['summit-ops'] }]);
  assert.deepEqual(parseRules(formatRules(rules)), rules);
  for (const bad of ['job=stoneway', '-> ops', 'job -> ops', 'job=x -> Ops Team!', 'a=b -> c -> d']) assert.throws(() => parseRules(bad), /Rule 1 is not valid/);
});

test('the channels panel shows the feed, opens an event and issues a source token once', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  const original = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, fetch: globalThis.fetch };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
  dom.window.confirm = () => true;
  const event = { id: '3f2a9c1e-0000-4000-8000-000000000001', channel: 'summit-monitoring', mode: 'claim' as const, status: 'firing' as const, severity: 'critical' as const, title: 'StonewayMetricsDown on host7', roles: ['mail-admin'], firstSeen: 1, lastSeen: 1, revision: 1, claimedBy: { machine: 'm', localId: 'l', name: 'Mail ops', session: 'm/r/l' }, leaseUntil: 2, acked: false, notes: 1 };
  const overview: ChannelOverview = {
    channels: [
      { id: '11111111-1111-4111-8111-111111111111', name: 'starchoir', workspaceId: 'default', mode: 'notify', leaseMinutes: 30, escalateMinutes: 0, defaultRoles: ['starchoir'], rules: [], builtin: true, sources: [] },
      { id: '22222222-2222-4222-8222-222222222222', name: 'summit-monitoring', workspaceId: 'default', mode: 'claim', leaseMinutes: 30, escalateMinutes: 10, defaultRoles: ['summit-ops'], rules: [{ match: { job: 'stoneway' }, roles: ['mail-admin'] }], builtin: false, sources: [] },
    ],
    subscriptions: [{ machine: 'm', localId: 'l', role: 'mail-admin', offline: 'hold', minSeverity: 'warning', name: 'Mail ops', session: 'm/r/l', online: false }],
    events: [event, { ...event, id: '3f2a9c1e-0000-4000-8000-000000000002', title: 'Old alert', status: 'resolved', claimedBy: undefined, resolvedAt: 5 }],
  };
  const posts: Record<string, unknown>[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const reply = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;
    if (init?.method === 'POST') { const body = JSON.parse(String(init.body)); posts.push(body); return reply(body.action === 'create_source' ? { source: { id: 's', token: 'a'.repeat(64), path: '/api/channels/summit-monitoring/events' } } : {}); }
    if (String(url).includes('/events/')) return reply({ event: { ...event, summary: 'Stoneway metrics endpoint is down.', source: { kind: 'source', name: 'alertmanager' }, payload: { links: { runbook: 'https://wiki.example/runbook', bad: 'javascript:alert(1)' } }, noteList: [{ author: { kind: 'session', machine: 'm', localId: 'l', name: 'Mail ops' }, text: 'Restarting the exporter.', at: 3 }], deliveries: [{ to: { machine: 'm', localId: 'l', name: 'Mail ops' }, state: 'done', seen: true, acked: false, relay: false }] } });
    return reply(overview);
  }) as typeof fetch;
  const React = await import('react'); const { render, fireEvent, cleanup, waitFor } = await import('@testing-library/react'); const { ChannelsPanel } = await import('../apps/web/src/ChannelsPanel.tsx');
  try {
    const ui = render(React.createElement(ChannelsPanel, { workspaces: [] }));
    const feed = await ui.findByRole('list', { name: 'Channel events' });
    assert.deepEqual([...feed.querySelectorAll('.workflow-row-title strong')].map(node => node.textContent), ['StonewayMetricsDown on host7'], 'resolved events are hidden until All is chosen');
    assert.equal(feed.querySelector('a')!.getAttribute('href'), '/s/m%2Fr%2Fl');
    assert.match(feed.textContent!, /Claimed/); assert.match(feed.textContent!, /critical/);
    fireEvent.click(ui.getByRole('button', { name: 'Details' }));
    await ui.findByText('Stoneway metrics endpoint is down.');
    assert.match(ui.getByRole('list', { name: 'Notes' }).textContent!, /Mail ops.*Restarting the exporter\./);
    assert.deepEqual([...feed.querySelectorAll('.channel-detail a')].map(link => link.getAttribute('href')), ['https://wiki.example/runbook'], 'only http links from the payload become links');
    fireEvent.click(ui.getByRole('button', { name: 'Release claim' }));
    await waitFor(() => assert.deepEqual(posts.at(-1), { action: 'release', id: event.id }));

    assert.match(ui.getByRole('list', { name: 'Role subscribers' }).textContent!, /mail-admin.*Mail ops.*Ended.*warning and above/);
    fireEvent.click(ui.getByRole('button', { name: 'Add source' }));
    const create = ui.getByRole('button', { name: 'Create token' }) as HTMLButtonElement;
    assert.equal(create.disabled, true);
    fireEvent.change(ui.getByLabelText('Source name'), { target: { value: 'alertmanager' } });
    fireEvent.click(create);
    await ui.findByText('a'.repeat(64));
    assert.deepEqual(posts.at(-1), { action: 'create_source', channelId: overview.channels[1].id, name: 'alertmanager', adapter: 'alertmanager' });
    assert.match(ui.baseElement.textContent!, /POST to https:\/\/coordinator\.example\/api\/channels\/summit-monitoring\/events/);
    assert.equal(ui.getAllByRole('button', { name: 'Delete' }).length, 1, 'the built-in channel cannot be deleted');
  } finally {
    cleanup();
    await new Promise<void>(resolve => setImmediate(resolve));
    dom.window.close();
    Object.assign(globalThis, original);
  }
});
