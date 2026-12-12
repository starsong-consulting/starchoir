import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';

// Finds harness CLIs for logins and launches: the STARCHOIR_<NAME>_BIN override, else
// PATH, the directory of this Node.js and ~/.local/bin. Never resolve relative PATH
// entries against a session's project directory.
export function loginBinary(name: 'claude'|'codex'|'agy'|'gemini'|'vibe'|'pi') {
  const override = name === 'pi' ? undefined : process.env[`STARCHOIR_${name.toUpperCase()}_BIN`];
  const dirs = [...(process.env.PATH ?? '').split(delimiter), dirname(process.execPath), join(homedir(), '.local', 'bin')];
  for (const file of override !== undefined ? [override] : dirs.filter(isAbsolute).map(dir => join(dir, name === 'vibe' ? 'vibe-acp' : name))) {
    try { if (isAbsolute(file) && statSync(file).isFile()) { accessSync(file, constants.X_OK); return file; } } catch { /* Not installed here. */ }
  }
}

export function piRuntimePath() {
  const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
  for (const bin of [process.argv[1], process.env.STARCHOIR_PI_EXECUTABLE, loginBinary('pi'), join(agentDir, 'bin', 'pi')]) {
    if (!bin || !isAbsolute(bin)) continue;
    try {
      const file = realpathSync(bin);
      const pkg = '/@earendil-works/pi-coding-agent/';
      const index = file.lastIndexOf(pkg);
      let root: string;
      if (index >= 0) root = file.slice(0, index + pkg.length);
      else {
        if (!file.endsWith('/bin/pi')) continue;
        const install = join(dirname(dirname(file)), 'install');
        const version = readFileSync(join(install, 'current-version'), 'utf8').trim();
        if (!/^[\w-][\w.-]{0,79}$/.test(version)) continue;
        root = join(install, 'releases', version, 'node_modules', pkg);
      }
      const runtime = join(root, 'dist/core/model-runtime.js');
      if (existsSync(runtime)) return runtime;
    } catch { /* Try the next installation. */ }
  }
}
