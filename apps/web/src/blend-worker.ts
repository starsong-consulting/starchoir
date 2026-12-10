import * as THREE from 'three';
import { createObjects, parseBlend } from './vendor/blend/index.ts';
import { decompressBlend } from './blend-decompress.ts';

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    const bytes = await decompressBlend(new Uint8Array(event.data));
    if (new TextDecoder().decode(bytes.subarray(0, 7)) !== 'BLENDER') throw new Error('Invalid Blender file.');
    const file = await parseBlend(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const group = new THREE.Group(); group.add(...createObjects(file));
    let vertices = 0;
    group.traverse(object => { if (object instanceof THREE.Mesh) vertices += object.geometry.getAttribute('position')?.count ?? 0; });
    if (!vertices || vertices > 1_000_000) throw new Error('The model is empty or too large to preview.');
    self.postMessage({ model: group.toJSON() });
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : 'Unable to parse Blender file.' }); }
};
