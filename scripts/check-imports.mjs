// Fails when a bare import in the server bundles does not resolve from this checkout.
// A missing dependency otherwise crash-loops the service after restart.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { builtinModules } from "node:module";
const installed = (dir, name) => existsSync(join(dir, "node_modules", name, "package.json")) || (dirname(dir) !== dir && installed(dirname(dir), name));
const missing = [];
for (const file of ["apps/coordinator/dist/cli.js", "apps/coordinator/dist/native-host.js", "packages/pi-extension/dist/index.js"]) {
  const source = readFileSync(file, "utf8");
  for (const m of source.matchAll(/(?:^|[\s;])(?:import|export)\s[^;]*?from\s*["\x27]([^"\x27.\/][^"\x27]*)["\x27]|import\(\s*["\x27]([^"\x27.\/][^"\x27]*)["\x27]\s*\)/gm)) {
    const spec = m[1] ?? m[2];
    if (!spec || spec.startsWith("node:") || builtinModules.includes(spec)) continue;
    const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    if (!installed(dirname(resolve(file)), name)) missing.push(file + ": " + spec);
  }
}
if (missing.length) {
  console.error("Unresolved imports:\n" + [...new Set(missing)].join("\n"));
  process.exit(1);
}
