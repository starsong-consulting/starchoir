import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const dir = mkdtempSync(join(tmpdir(), 'starchoir-package-'));
try {
  const packed = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dir], { cwd: resolve('packages/pi-extension'), encoding: 'utf8' }))[0];
  for (const file of ['dist/index.js', 'dist/index.ts', 'dist/enroll.js', 'dist/native-host.js', 'README.md', 'LICENSE', 'package.json']) assert.ok(packed.files.some(entry => entry.path === file), `Missing ${file}`);
  assert.ok(!packed.files.some(entry => /sqlite|machine\.json|node_modules/.test(entry.path)));
  writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
  // Isolated local install only: does not touch Pi settings, user installs or services.
  execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', join(dir, packed.filename), '@earendil-works/pi-coding-agent@0.87.1'], { cwd: dir, stdio: 'pipe' });
  const manifest = JSON.parse(readFileSync(join(dir, 'node_modules/@starsong/starchoir-agent/package.json'), 'utf8'));
  assert.deepEqual(manifest.pi.extensions, ['./dist/index.ts']);
  assert.equal(readFileSync(join(dir, 'node_modules/@starsong/starchoir-agent/dist/index.ts'), 'utf8'), readFileSync(join(dir, 'node_modules/@starsong/starchoir-agent/dist/index.js'), 'utf8'));
  writeFileSync(join(dir, 'check.mjs'), `import extension from './node_modules/@starsong/starchoir-agent/dist/index.js';\nlet hooks=0; extension({on(){hooks++},registerCommand(){},events:{on(){return ()=>{}},emit(){}}}); if(hooks<10) throw Error('Missing lifecycle hooks');\n`);
  execFileSync(process.execPath, ['check.mjs'], { cwd: dir, stdio: 'pipe' });
  // Through the bin symlink, enrollment must reach its usage check rather than exiting silently.
  assert.throws(() => execFileSync(join(dir, 'node_modules/.bin/starchoir-enroll'), [], { cwd: dir, stdio: 'pipe' }), error => /Usage: starchoir-enroll/.test(String(error.stderr)));
  console.log(`Agent package check passed: ${packed.files.length} files, isolated production dependency install and passive extension import.`);

  // Coordinator: packed from the workspace so its prepack step adds the web build.
  const coordinator = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dir, '-w', '@starsong/starchoir'], { encoding: 'utf8' }))[0];
  for (const file of ['dist/cli.js', 'dist/native-host.js', 'dist/web/index.html', 'README.md', 'LICENSE', 'package.json']) assert.ok(coordinator.files.some(entry => entry.path === file), `Missing ${file}`);
  assert.ok(!coordinator.files.some(entry => /sqlite|admin-token|node_modules|\.map$/.test(entry.path)));
  const server = join(dir, 'server'); execFileSync('mkdir', ['-p', server]);
  writeFileSync(join(server, 'package.json'), '{"private":true,"type":"module"}');
  execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', join(dir, coordinator.filename)], { cwd: server, stdio: 'pipe' });
  const bin = join(server, 'node_modules/.bin/starchoir');
  assert.match(execFileSync(bin, ['--help'], { encoding: 'utf8' }), /starchoir serve|serve +Run the coordinator/);
  const state = join(dir, 'state'), port = String(20000 + Math.floor(Math.random() * 20000));
  const child = spawn(bin, ['serve'], { cwd: dir, env: { ...process.env, STARCHOIR_STATE_DIR: state, STARCHOIR_PORT: port, STARCHOIR_ORIGIN: `http://localhost:${port}` }, stdio: 'pipe' });
  try {
    let page = '';
    for (let i = 0; i < 50 && !page.includes('<div id="root">'); i++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      page = await fetch(`http://localhost:${port}/`).then(response => response.text(), () => '');
    }
    assert.ok(page.includes('<div id="root">'), 'Packaged coordinator did not serve its web build');
  } finally { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); }
  console.log(`Coordinator package check passed: ${coordinator.files.length} files, isolated install, --help and a served dashboard.`);
} finally { rmSync(dir, { recursive: true, force: true }); }
