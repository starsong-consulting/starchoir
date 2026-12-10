import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Use native on-disk formats, not pre-populated ccrider rows. Never sync the
// test runner's home or run provider commands during sync.
export function writePiSource(home: string, cwd: string, pi: string, marker = randomUUID()) {
  const piKey = `2026-01-02T03-04-05-000Z_${pi}`;
  const sessionFile = join(home, '.pi/agent/sessions', `--${cwd.slice(1).replaceAll('/', '-')}--`, `${piKey}.jsonl`);
  mkdirSync(dirname(sessionFile), { recursive: true });
  writeFileSync(sessionFile, [
    { type: 'session', version: 3, id: pi, timestamp: '2026-01-02T03:04:05Z', cwd },
    { type: 'message', id: 'abc123', timestamp: '2026-01-02T03:04:05Z', message: { role: 'user', content: [{ type: 'text', text: `Source archive marker: ${marker}` }] } },
  ].map(row => JSON.stringify(row)).join('\n') + '\n', { mode: 0o600 });
  return { piKey, sessionFile, marker };
}
export function indexSources(home: string, pi: string = randomUUID(), codex: string = randomUUID()) {
  const agy = randomUUID(), marker = randomUUID();
  const at = '2026-01-02T03:04:05Z';
  const { piKey } = writePiSource(home, '/work', pi, marker);
  const codexKey = `rollout-2026-01-02T03-04-05-${codex}`;
  const write = (name: string, ...rows: object[]) => {
    const file = join(home, name); mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  };
  mkdirSync(join(home, '.claude/projects'), { recursive: true });
  write(`.codex/sessions/2026/01/02/${codexKey}.jsonl`, { type: 'session_meta', timestamp: at, payload: { id: codex, cwd: '/work' } },
    { type: 'response_item', timestamp: at, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Codex archive fixture. Source archive marker: ${marker}` }] } });
  write(`.gemini/antigravity-cli/brain/${agy}/.system_generated/logs/transcript.jsonl`, { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: at, content: '<USER_REQUEST>Antigravity archive fixture</USER_REQUEST>' });
  execFileSync(process.env.STARCHOIR_TEST_CCRIDER_BIN!, ['sync'], { cwd: home, env: { HOME: home, PATH: '/usr/bin:/bin' }, stdio: 'ignore', timeout: 15_000 });
  return { pi, piKey, codex, codexKey, agy, marker };
}
