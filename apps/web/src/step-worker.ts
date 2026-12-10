import initialize from 'occt-import-js';
import wasm from 'occt-import-js/dist/occt-import-js.wasm?url';
import { stepMeshes } from './step-mesh.ts';

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    const occt = await initialize({ locateFile: () => wasm });
    const meshes = stepMeshes(occt.ReadStepFile(new Uint8Array(event.data), null));
    const transfer = meshes.flatMap(mesh => [mesh.positions.buffer, mesh.indices.buffer, ...(mesh.normals ? [mesh.normals.buffer] : [])]);
    self.postMessage({ meshes }, { transfer });
  } catch { self.postMessage({ error: 'Unable to read this STEP file.' }); }
};
