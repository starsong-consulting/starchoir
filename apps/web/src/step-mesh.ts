export interface StepMesh { name: string; positions: Float32Array; normals?: Float32Array; indices: Uint32Array; color?: [number, number, number]; }
const MAX_VALUES = 3_000_000;
export function stepMeshes(value: unknown): StepMesh[] {
  const result = value as { success?: unknown; meshes?: unknown } | null;
  if (!result?.success || !Array.isArray(result.meshes) || !result.meshes.length || result.meshes.length > 1000) throw new Error('Invalid or empty STEP file.');
  let positions = 0; let indices = 0;
  return result.meshes.map((value: any) => {
    const points = value?.attributes?.position?.array; const normals = value?.attributes?.normal?.array; const triangles = value?.index?.array;
    if (!Array.isArray(points) || !points.length || points.length % 3 || !Array.isArray(triangles) || !triangles.length || triangles.length % 3 || normals !== undefined && (!Array.isArray(normals) || normals.length !== points.length)) throw new Error('Invalid STEP geometry.');
    positions += points.length; indices += triangles.length;
    if (positions > MAX_VALUES || indices > MAX_VALUES || !points.every(Number.isFinite) || normals && !normals.every(Number.isFinite) || !triangles.every((index: unknown) => Number.isSafeInteger(index) && (index as number) >= 0 && (index as number) < points.length / 3)) throw new Error('Invalid or oversized STEP geometry.');
    const color = Array.isArray(value.color) && value.color.length === 3 && value.color.every((number: unknown) => typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= 1) ? value.color as [number, number, number] : undefined;
    return { name: typeof value.name === 'string' ? value.name.slice(0, 120) : '', positions: Float32Array.from(points), ...(normals ? { normals: Float32Array.from(normals) } : {}), indices: Uint32Array.from(triangles), ...(color ? { color } : {}) };
  });
}
