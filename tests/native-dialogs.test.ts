import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ExtensionRunner, createExtensionRuntime, InteractiveMode, ExtensionSelectorComponent, initTheme, type ExtensionUIContext, type SessionManager, type ModelRegistry } from '@earendil-works/pi-coding-agent';
import { NativeDialogs } from '../packages/pi-extension/src/native-dialogs.ts';
import type { QuestionRequest, QuestionResponse } from '../packages/protocol/src/index.ts';
function fixture() {
  let terminal!: (value: boolean | string | undefined) => void; let aborted = 0; let request: QuestionRequest | undefined; const cleared: string[] = [];
  const prompt = (opts?: { signal?: AbortSignal }) => new Promise<boolean | string | undefined>(resolve => { terminal = resolve; opts?.signal?.addEventListener('abort', () => { aborted++; resolve(undefined); }, { once: true }); });
  const ui = { confirm: (_title: string, _message: string, opts: { signal?: AbortSignal }) => prompt(opts).then(Boolean), select: (_title: string, _choices: string[], opts: { signal?: AbortSignal }) => prompt(opts), input: async () => '', editor: async () => '', custom: async () => undefined } as unknown as ExtensionUIContext;
  const original = ui.confirm; const bridge = new NativeDialogs(ui, value => { request = value; return true; }, id => cleared.push(id));
  const reply = (selected: number): QuestionResponse => ({ id: request!.id, cancelled: false, answers: [{ questionIndex: 0, selected: [selected] }] });
  return { ui, bridge, reply, original, request: () => request!, terminal: (value: boolean | string | undefined) => terminal(value), aborted: () => aborted, cleared };
}
const installed = join(homedir(), '.pi/agent/install/releases/1.5.2/node_modules/@earendil-works/pi-coding-agent/dist/index.js');
test('installed Pi 1.5 native confirmation closes on dashboard approval', { skip: !existsSync(installed) }, async () => {
  const { InteractiveMode: PiInteractiveMode, initTheme: piTheme } = await import(installed);
  piTheme('dark', false);
  const prototype = PiInteractiveMode.prototype;
  let child: unknown;
  const mode = { editor: {}, extensionDialogs: [] as any[], editorContainer: { clear() { child = undefined; }, addChild(value: unknown) { child = value; } }, ui: { setFocus() {}, requestRender() {} }, programStatus: { setBlocked() {} }, disposeActiveSelector() {}, pushExtensionDialog(...args: any[]) { prototype.pushExtensionDialog.apply(mode, args); }, removeExtensionDialog(...args: any[]) { prototype.removeExtensionDialog.apply(mode, args); }, showTopExtensionDialog() { prototype.showTopExtensionDialog.call(mode); }, showExtensionSelector(...args: any[]) { return prototype.showExtensionSelector.apply(mode, args); } };
  const ui = { confirm: (...args: any[]) => prototype.showExtensionConfirm.apply(mode, args), select: (...args: any[]) => mode.showExtensionSelector(...args), input: async () => undefined, editor: async () => undefined, custom: async () => undefined } as unknown as ExtensionUIContext;
  let request!: QuestionRequest; const bridge = new NativeDialogs(ui, value => { request = value; return true; }, () => {});
  const pending = ui.confirm('Synthetic approval', 'Allow one operation?');
  assert.equal(mode.extensionDialogs.length, 1); assert.ok(child);
  assert.equal(bridge.answer({ id: request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [0] }] }), true);
  assert.equal(await pending, true); assert.equal(mode.extensionDialogs.length, 0); assert.equal(child, mode.editor); bridge.dispose();
});
test('real Pi terminal selectors close on web approval and invalidate replies after terminal approval', async () => {
  initTheme('dark', false);
  const prototype = InteractiveMode.prototype as unknown as { showExtensionSelector: (...args: Parameters<ExtensionUIContext['select']>) => Promise<string | undefined>; showExtensionConfirm: ExtensionUIContext['confirm']; hideExtensionSelector: () => void };
  for (const origin of ['web', 'terminal']) {
    let child: unknown; const editor = {}; const mode = { extensionSelector: undefined as ExtensionSelectorComponent | undefined, editor, editorContainer: { clear() { child = undefined; }, addChild(value: unknown) { child = value; } }, ui: { setFocus() {}, requestRender() {} }, disposeActiveSelector() {}, hideExtensionSelector() { prototype.hideExtensionSelector.call(mode); }, showExtensionSelector(...args: Parameters<ExtensionUIContext['select']>) { return prototype.showExtensionSelector.call(mode, ...args); } };
    const ui = { confirm: (...args: Parameters<ExtensionUIContext['confirm']>) => prototype.showExtensionConfirm.call(mode, ...args), select: (...args: Parameters<ExtensionUIContext['select']>) => mode.showExtensionSelector(...args), input: async () => undefined, editor: async () => undefined, custom: async () => undefined } as unknown as ExtensionUIContext;
    let request!: QuestionRequest; const bridge = new NativeDialogs(ui, value => { request = value; return true; }, () => {}); const result = ui.confirm('MCP approval', 'Allow this operation?'); assert.ok(mode.extensionSelector instanceof ExtensionSelectorComponent);
    const response = { id: request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [0] }] };
    if (origin === 'web') assert.equal(bridge.answer(response), true); else mode.extensionSelector!.handleInput('\r');
    assert.equal(await result, true); assert.equal(mode.extensionSelector, undefined); assert.equal(child, editor); assert.equal(bridge.answer(response), false); bridge.dispose();
  }
});
test('the real Pi runner shares the bridged UI across independent extension contexts', async () => {
  const f = fixture(); f.bridge.dispose(); const runner = new ExtensionRunner([], createExtensionRuntime(), '/tmp', {} as SessionManager, {} as ModelRegistry); runner.setUIContext(f.ui, 'tui'); const first = runner.createContext(); const second = runner.createContext(); assert.equal(first.ui, second.ui);
  let request!: QuestionRequest; const bridge = new NativeDialogs(first.ui, value => { request = value; return true; }, () => {}); const result = second.ui.confirm('MCP approval', 'Allow?'); assert.equal(bridge.answer({ id: request.id, cancelled: false, answers: [{ questionIndex: 0, selected: [0] }] }), true); assert.equal(await result, true); assert.equal(f.aborted(), 1); bridge.dispose();
});
test('a read-only or incomplete UI is left unchanged', () => {
  const f = fixture(); f.bridge.dispose();
  const original = f.ui.confirm;
  Object.defineProperty(f.ui, 'confirm', { value: original, writable: false, configurable: true });
  const blocked = new NativeDialogs(f.ui, () => { throw Error('must not publish'); }, () => {});
  assert.equal(f.ui.confirm, original); blocked.dispose();
  Object.defineProperty(f.ui, 'confirm', { value: original, writable: true, configurable: true });
  const incomplete = { ...f.ui, custom: undefined } as unknown as ExtensionUIContext;
  const unsupported = new NativeDialogs(incomplete, () => { throw Error('must not publish'); }, () => {});
  assert.equal(incomplete.confirm, original); unsupported.dispose();
});
test('web confirms the exact native call once and cancels its terminal view', async () => {
  const f = fixture(); const result = f.ui.confirm('MCP request', 'Allow this operation?'); assert.equal(f.request().native?.kind, 'confirm'); assert.match(f.request().questions[0].question, /Allow this operation/);
  assert.equal(f.bridge.answer({ ...f.reply(0), id: 'wrong' }), false); assert.equal(f.bridge.answer(f.reply(0)), true); assert.equal(await result, true); assert.equal(f.aborted(), 1); assert.equal(f.bridge.answer(f.reply(0)), false); assert.deepEqual(f.cleared, [f.request().id]); f.bridge.dispose(); assert.equal(f.ui.confirm, f.original);
});
test('decline and terminal resolution preserve native meanings and invalidate web replies', async () => {
  const f = fixture(); const declined = f.ui.confirm('MCP request', 'Allow?'); f.bridge.answer(f.reply(1)); assert.equal(await declined, false);
  const selected = f.ui.select('MCP access', ['Allow once', 'Deny']); f.terminal('Deny'); assert.equal(await selected, 'Deny'); assert.equal(f.bridge.answer(f.reply(0)), false); f.bridge.dispose();
});
test('invalid replies, caller cancellation and replacing dialogs cannot approve an old call', async () => {
  const f = fixture(); const controller = new AbortController(); const result = f.ui.confirm('MCP request', 'Allow?', { signal: controller.signal }); assert.equal(f.bridge.answer({ ...f.reply(0), answers: [{ questionIndex: 0, selected: [0, 1] }] }), false); controller.abort(); assert.equal(f.bridge.answer(f.reply(0)), false); assert.equal(await result, false);
  const pending = f.ui.confirm('MCP request', 'Allow?'); const terminal = f.terminal; await f.ui.input('Other dialog'); assert.equal(f.bridge.answer(f.reply(0)), false); terminal(false); assert.equal(await pending, false); f.bridge.dispose();
});
test('detaching removes remote approvals without cancelling the original terminal prompt', async () => {
  const f = fixture(); const result = f.ui.confirm('MCP request', 'Allow?'); f.bridge.dispose(); assert.equal(f.aborted(), 0); assert.equal(f.bridge.answer(f.reply(0)), false); f.terminal(true); assert.equal(await result, true);
});
test('persistent trust choices cannot be approved over the web', async () => {
  const f = fixture(); const result = f.ui.select('MCP permission', ['Allow once', 'Deny', 'Always allow']); assert.deepEqual(f.request().native?.blocked, [2]); assert.equal(f.bridge.answer(f.reply(2)), false); assert.equal(f.bridge.answer(f.reply(0)), true); assert.equal(await result, 'Allow once'); f.bridge.dispose();
  const g = fixture(); const trust = g.ui.confirm('Trust this server permanently?', 'All tool calls will be allowed.'); assert.equal(g.request(), undefined); g.terminal(false); assert.equal(await trust, false); g.bridge.dispose();
});
test('publication or clearing failures preserve the original terminal result', async () => {
  const f = fixture(); f.bridge.dispose(); const bridge = new NativeDialogs(f.ui, () => { throw Error('offline'); }, () => { throw Error('offline'); }); const result = f.ui.confirm('MCP request', 'Allow?'); f.terminal(true); assert.equal(await result, true); bridge.dispose();
});
test('oversized and credential-bearing dialogs are terminal-only', async () => {
  for (const message of ['x'.repeat(2049), 'Authorization: Bearer private-value']) { const f = fixture(); const result = f.ui.confirm('Request', message); assert.equal(f.request(), undefined); f.terminal(false); assert.equal(await result, false); f.bridge.dispose(); }
});
