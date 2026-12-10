import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';

export function parse3mf(data: ArrayBuffer) {
  let expanded = 0; let entries = 0;
  unzipSync(new Uint8Array(data), { filter: entry => {
    expanded += entry.originalSize; entries++;
    if (expanded > 128 * 1024 * 1024 || entries > 4096) throw new Error('3MF archive is too large.');
    return false;
  } });
  return new ThreeMFLoader().parse(data);
}
