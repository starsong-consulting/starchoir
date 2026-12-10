import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const dist = process.argv[2] ?? 'apps/web/dist'; const assets = join(dist, 'assets');
const index = readFileSync(join(dist, 'index.html'), 'utf8').match(/\/assets\/(index-[\w-]+\.js)/)?.[1];
if (!index) throw new Error('Web entry point is missing');
const worker = readFileSync(join(assets, index), 'utf8').match(/step-worker-[\w-]+\.js/)?.[0];
if (!worker) throw new Error('STEP worker is missing');
const code = readFileSync(join(assets, worker), 'utf8'); const wasm = code.match(/occt-import-js-[\w-]+\.wasm/)?.[0];
if (!wasm) throw new Error('STEP WebAssembly asset is missing');
const binary = readFileSync(join(assets, wasm)); const require = createRequire(import.meta.url);
const fixture = readFileSync(join(dirname(require.resolve('occt-import-js/package.json')), 'test/testfiles/cube-fcstd/cube.step'));
let finish; const result = new Promise(resolve => { finish = resolve; });
const self = { location: { href: 'https://coordinator.example/assets/step-worker.js' }, postMessage: finish };
const context = { self, location: self.location, importScripts() {}, fetch: async () => new Response(binary, { headers: { 'Content-Type': 'application/wasm' } }), Response, WebAssembly, TextDecoder, TextEncoder, URL, console, setTimeout, clearTimeout, performance, ArrayBuffer, Uint8Array, Uint32Array, Float32Array, Int8Array, Int16Array, Uint16Array, Int32Array, Float64Array, DataView, Promise, Math, Date, Error, Map, Set, Symbol };
runInNewContext(code, context, { timeout: 5000 });
if (typeof self.onmessage !== 'function') throw new Error('STEP worker entry point is missing');
self.onmessage({ data: fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.byteLength) });
let timer; const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('STEP worker timed out')), 30000); });
let output; try { output = await Promise.race([result, timeout]); } finally { clearTimeout(timer); }
if (!output.meshes?.length || !output.meshes[0].positions.length) throw new Error('STEP worker did not produce geometry');
console.log(`STEP worker produced ${output.meshes.length} mesh(es)`);
