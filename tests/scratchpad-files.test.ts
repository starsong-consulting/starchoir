import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';

test('scratchpad is conversation-scoped and shared with normal file writes', () => {
  const root = mkdtempSync(join(tmpdir(), 'scratchpad-test-'));
  try {
    const first = new SessionFiles(root, root, 'first');
    const second = new SessionFiles(root, root, 'second');
    assert.notEqual(first.scratchpadPath, second.scratchpadPath);
    assert.deepEqual(first.execute({ kind: 'scratchpad_read' }), { text: '' });
    assert.deepEqual(first.execute({ kind: 'scratchpad_write', text: '# Operator' }), { complete: true });
    assert.equal(readFileSync(first.scratchpadPath, 'utf8'), '# Operator');
    writeFileSync(first.scratchpadPath, '# Agent');
    assert.deepEqual(first.execute({ kind: 'scratchpad_read' }), { text: '# Agent' });
    assert.deepEqual(second.execute({ kind: 'scratchpad_read' }), { text: '' });
    first.dispose(); second.dispose();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
