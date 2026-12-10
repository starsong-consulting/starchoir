// Runs test files one at a time with a heap cap, optionally a shard of them (--shard 1/4). The suite is memory heavy.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const arg = process.argv.indexOf('--shard');
const [index, count] = arg < 0 ? [0, 1] : process.argv[arg + 1].split('/').map(Number);
const files = readdirSync('tests').filter(name => name.endsWith('.test.ts')).sort().filter((_, i) => i % count === index);
const failed = [];
for (const file of files) {
  const result = spawnSync('npx', ['tsx', '--test', '--test-concurrency=1', `tests/${file}`], { stdio: 'inherit', env: { ...process.env, DEBUG_PRINT_LIMIT: '2000', NODE_OPTIONS: '--max-old-space-size=3072' } });
  if (result.status !== 0) failed.push(file);
}
console.log(failed.length ? `Failed: ${failed.join(', ')}` : `All ${files.length} test files passed.`);
process.exitCode = failed.length ? 1 : 0;
