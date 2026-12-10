import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSessionNotice, parseTaskNotifications } from '../apps/web/src/task-notification.ts';

test('task notifications are parsed out of Claude user turns, with or without a system reminder', () => {
  const one = '<task-notification>\n<task-id>b56o3am03</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<status>stopped</status>\n<summary>Background shell command didn\'t finish</summary>\n<note>Check the output file.</note>\n</task-notification>';
  assert.deepEqual(parseTaskNotifications(one), { rest: '', notifications: [{ id: 'b56o3am03', tool: 'toolu_1', status: 'stopped', summary: "Background shell command didn't finish", note: 'Check the output file.', output: undefined, result: undefined }] });
  const wrapped = parseTaskNotifications(`<system-reminder>\n${one}\n${one.replace('stopped', 'completed').replace('<note>Check the output file.</note>\n', '<output-file>/tmp/x.out</output-file>')}\n</system-reminder>\nAlso this`);
  assert.deepEqual(wrapped?.notifications.map(n => [n.status, n.output]), [['stopped', undefined], ['completed', '/tmp/x.out']]); assert.equal(wrapped?.rest, 'Also this');
  assert.equal(parseTaskNotifications('<task-notification><status>failed</status></task-notification>')?.notifications[0].summary, 'Background task update');
  assert.equal(parseTaskNotifications('plain text'), undefined);
});

test('Claude cross-session notices are recognized by their prefix', () => {
  assert.deepEqual(parseSessionNotice('[Cross-session delivery notice] Your message was held. NOT delivered.'), { kind: 'delivery', text: 'Your message was held. NOT delivered.' });
  assert.deepEqual(parseSessionNotice('  [Cross-session idle notice] merch-26 is idle'), { kind: 'idle', text: 'merch-26 is idle' });
  assert.equal(parseSessionNotice('Please see [Cross-session delivery notice] above'), undefined);
});
