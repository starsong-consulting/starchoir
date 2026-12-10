import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveStartupModel } from '../apps/coordinator/src/threads.ts';

test('a startup model resolves to the one catalog entry with its model ID, and never to an ambiguous one', () => {
  const claude = ['claude/default', 'claude/opus', 'claude/claude-opus-5-5', 'claude/claude-sonnet-5-5'];
  assert.equal(resolveStartupModel('anthropic/claude-opus-5-5', claude), 'claude/claude-opus-5-5');
  assert.equal(resolveStartupModel('claude/opus', claude), 'claude/opus');
  assert.equal(resolveStartupModel('anthropic/claude-missing', claude), 'anthropic/claude-missing');
  const agy = ['agy/gemini-4-neon', 'agy/gemini-4-carbon'];
  assert.equal(resolveStartupModel('google/gemini-4-neon', agy), 'agy/gemini-4-neon');
  assert.equal(resolveStartupModel('agy/gemini-carbon', agy), 'agy/gemini-4-carbon');
  const ambiguous = ['openrouter/gpt-x', 'azure/gpt-x'];
  assert.equal(resolveStartupModel('openai/gpt-x', ambiguous), 'openai/gpt-x');
  assert.equal(resolveStartupModel('openai/gpt-x', []), 'openai/gpt-x');
});
