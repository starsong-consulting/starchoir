import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSessionMentionAddress, projectMentions, sessionMentionMarkdown } from '../apps/web/src/session-mentions.ts';

test('session mention links parse in the current and the pre-rename scheme', () => {
  assert.equal(sessionMentionMarkdown('Build (main)', { machine: 'host', localId: 'a:b' }), '[Build (main)](starchoir-session:host/a:b)');
  assert.deepEqual(parseSessionMentionAddress('starchoir-session:host/a%3Ab'), { machine: 'host', localId: 'a:b' });
  assert.deepEqual(parseSessionMentionAddress('pirc-session:host/x'), { machine: 'host', localId: 'x' });
  assert.equal(parseSessionMentionAddress('other-session:host/x'), undefined);
  assert.equal(projectMentions('see [Old](pirc-session:m/one) and [New](starchoir-session:m/two)').text, 'see @Old and @New');
});
