import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExtensionAPI, ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { SessionFiles } from '../packages/pi-extension/src/files.ts';
import { fileTools } from '../packages/pi-extension/src/file-tools.ts';

test('export_folder grants, lists and revokes only for the invoking conversation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-export-tool-')); const cwd = join(dir, 'work'); const folder = join(dir, 'output'); mkdirSync(cwd); mkdirSync(folder);
  writeFileSync(join(folder, 'report.pdf'), 'report');
  const original = new SessionFiles(join(dir, 'private'), cwd, 'original'); const replacement = new SessionFiles(join(dir, 'private'), cwd, 'replacement');
  let current: SessionFiles | undefined = original;
  let tool: Parameters<ExtensionAPI['registerTool']>[0] | undefined;
  const pi = { registerTool: value => { tool = value as unknown as NonNullable<typeof tool>; } } as Pick<ExtensionAPI, 'registerTool'>;
  fileTools(pi as ExtensionAPI, () => current);
  const context = (id = 'original', mode = 'tui') => ({ mode, sessionManager: { getSessionId: () => id } }) as ExtensionToolContext;
  const invoke = (params: Record<string, unknown>, ctx = context(), signal?: AbortSignal) => tool!.execute('call', params, signal, undefined, ctx);
  try {
    assert.equal(tool!.name, 'export_folder');
    assert.deepEqual((await invoke({ action: 'list' })).details, { action: 'list', directories: [] });
    assert.equal((await invoke({})).isError, true);
    assert.deepEqual((await invoke({ path: '../output' })).details, { action: 'add', directories: [folder] });
    assert.deepEqual((await invoke({ action: 'list' })).details, { action: 'list', directories: [folder] });
    assert.equal((await invoke({ action: 'remove', path: folder }, context('replacement'))).isError, true);
    assert.equal((await invoke({ action: 'remove', path: folder }, context('original', 'rpc'))).isError, true);
    assert.equal((await invoke({ action: 'remove', path: folder }, context(), AbortSignal.abort())).isError, true);
    assert.deepEqual(original.listExports(), [folder]); assert.deepEqual(replacement.listExports(), []);
    assert.deepEqual((await invoke({ action: 'remove', path: folder })).details, { action: 'remove', directories: [] });
    current = replacement;
    assert.equal((await invoke({ path: folder })).isError, true);
    assert.deepEqual((await invoke({ path: folder }, context('replacement'))).details, { action: 'add', directories: [folder] });
    current = undefined; assert.equal((await invoke({ action: 'list' }, context('replacement'))).isError, true);
  } finally { original.dispose(); replacement.dispose(); rmSync(dir, { recursive: true, force: true }); }
});
