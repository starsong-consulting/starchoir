import test from 'node:test';
import assert from 'node:assert/strict';
import { mailCards, mailSlots } from '../apps/web/src/mail-cards.tsx';

test("a session's Agent Mail activity and approvals become cards in its own timeline, in time order", () => {
  const opened: unknown[] = [];
  const inbox = {
    pending: [{ kind: 'permission' as const, id: 4, created_at: '2026-12-15T10:05:00Z', account: 'shop', session: 'm/sales' }, { kind: 'agent' as const, id: 2, created_at: '2026-12-15T10:00:00Z', account: null, session: null }],
    activity: [
      { id: 9, ts: '2026-12-15T10:03:00Z', agent: 'Starchoir: Sales', operation: 'send', account: 'shop', outcome: 'deny', session: 'm/sales' },
      { id: 8, ts: '2026-12-15T10:01:00Z', agent: 'Starchoir: Sales', operation: 'read', account: 'shop', outcome: 'allow', session: 'm/sales' },
      { id: 7, ts: '2026-12-15T10:02:00Z', agent: 'shared token', operation: 'read', account: 'shop', outcome: 'allow' },
    ],
  };
  const cards = mailCards(inbox, item => opened.push(item));
  assert.deepEqual([...cards.keys()], ['m/sales']);
  const sales = cards.get('m/sales')!;
  assert.deepEqual(sales.map(card => [card.title, card.tone]), [['Read message: Allowed', 'success'], ['Send message: Denied', 'danger'], ['Direct send request waits for your approval', 'warn']]);
  sales[2].open(); sales[0].open();
  assert.deepEqual(opened, [{ kind: 'permission', id: 4 }, undefined]);
  const at = (iso: string) => Date.parse(iso);
  const groups = [{ entries: [{ at: at('2026-12-15T10:00:30Z') }] }, { entries: [{ at: at('2026-12-15T10:02:30Z') }] }];
  const slots = mailSlots(sales, groups, 0);
  assert.deepEqual([...slots].map(([slot, list]) => [slot, list.map(card => card.key)]), [[1, ['mail-activity-8']], [2, ['mail-activity-9', 'mail-permission-4']]]);
  assert.equal(mailSlots(sales, groups, at('2026-12-15T10:04:00Z')).get(2)?.length, 1);
});
