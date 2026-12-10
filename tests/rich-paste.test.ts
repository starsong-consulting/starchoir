import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { clipboardMarkdown } from '../apps/web/src/rich-paste.ts';
test('rich paste converts document formatting and strips active content', () => {
  const doc = new JSDOM('').window.document;
  assert.equal(clipboardMarkdown('<h2>Plan</h2><p><strong>Read</strong> <em>this</em></p><ol start="3"><li><a href="https://example.org">Docs</a></li></ol><script>ignore</script>', doc), '## Plan\n\n**Read** *this*\n\n3. [Docs](<https://example.org>)');
  assert.equal(clipboardMarkdown('<blockquote>one<br>two</blockquote>', doc), '> one\n> two');
});
