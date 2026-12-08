import type { ProfileVertex } from '../types/cam';

export type CadAxis = 'X' | 'Y' | 'Z';
export interface CadMesh {
  name: string;
  attributes: { position: { array: number[] } };
  index: { array: number[] };
}
type Point = [number, number, number];
type SectionSegment = { z1: number; r1: number; z2: number; r2: number };

export async function readCadFile(file: File): Promise<CadMesh[]> {
  const [{ default: createOcct }, { default: wasmUrl }] = await Promise.all([
    import('occt-import-js'),
    import('occt-import-js/dist/occt-import-js.wasm?url'),
  ]);
  const occt = await createOcct({ locateFile: () => wasmUrl });
  const content = new Uint8Array(await file.arrayBuffer());
  const parameters = {
    linearUnit: 'millimeter' as const,
    linearDeflectionType: 'absolute_value' as const,
    linearDeflection: 0.01,
    angularDeflection: 0.15,
  };
  const result = /\.st(ep|p)$/i.test(file.name)
    ? occt.ReadStepFile(content, parameters)
    : occt.ReadIgesFile(content, parameters);
  if (!result.success || !Array.isArray(result.meshes) || !result.meshes.length) {
    throw new Error('No triangulated surfaces could be read from this file.');
  }
  return result.meshes;
}

export function cadBounds(mesh: CadMesh): { min: Point; max: Point } {
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  const positions = mesh.attributes.position.array;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const value = positions[i + j];
      if (!Number.isFinite(value)) throw new Error('The model contains invalid coordinates.');
      min[j] = Math.min(min[j], value);
      max[j] = Math.max(max[j], value);
    }
  }
  if (!Number.isFinite(min[0])) throw new Error('The selected body has no vertices.');
  return { min, max };
}

const vertex = (z: number, r: number): ProfileVertex => ({
  z, x: r * 2, type: 'LINE', arcR: 0, corner: 'NONE', cr: 0,
});

/**
 * Intersects a triangulated body with an axial plane, then extracts radial
 * envelopes. Multiple radial intervals are rejected rather than merged.
 */
export function sectionCadMesh(
  mesh: CadMesh,
  axis: CadAxis,
  radialCenter: number,
  planeCenter: number,
  side: 1 | -1,
  reverse: boolean
): { od: ProfileVertex[]; id: ProfileVertex[] } {
  if (!Number.isFinite(radialCenter) || !Number.isFinite(planeCenter)) {
    throw new Error('Enter finite center coordinates.');
  }
  const axial = { X: 0, Y: 1, Z: 2 }[axis];
  const radial = (axial + 1) % 3;
  const normal = (axial + 2) % 3;
  const positions = mesh.attributes.position.array;
  const indices = mesh.index.array;
  const segments: SectionSegment[] = [];
  const epsilon = 1e-7;
  const point = (index: number): Point => [
    positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2],
  ];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const triangle = [point(indices[i]), point(indices[i + 1]), point(indices[i + 2])];
    if (triangle.some((p) => p.some((v) => !Number.isFinite(v)))) {
      throw new Error('The model has invalid triangle indices.');
    }
    if (triangle.every((p) => Math.abs(p[normal] - planeCenter) < epsilon)) continue;
    const hits: Point[] = [];
    for (let j = 0; j < 3; j++) {
      const a = triangle[j];
      const b = triangle[(j + 1) % 3];
      const da = a[normal] - planeCenter;
      const db = b[normal] - planeCenter;
      if (Math.abs(da) < epsilon && Math.abs(db) < epsilon) {
        hits.push(a, b);
        continue;
      }
      if (Math.abs(da) < epsilon) hits.push(a);
      else if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = da / (da - db);
        hits.push([
          a[0] + t * (b[0] - a[0]),
          a[1] + t * (b[1] - a[1]),
          a[2] + t * (b[2] - a[2]),
        ]);
      }
    }
    const unique = hits.filter((p, index) =>
      hits.findIndex((q) => Math.hypot(p[axial] - q[axial], p[radial] - q[radial]) < epsilon) === index
    );
    if (unique.length !== 2) continue;
    let z1 = unique[0][axial] * (reverse ? -1 : 1);
    let z2 = unique[1][axial] * (reverse ? -1 : 1);
    let r1 = (unique[0][radial] - radialCenter) * side;
    let r2 = (unique[1][radial] - radialCenter) * side;
    if (r1 < 0 && r2 < 0) continue;
    if (r1 < 0 || r2 < 0) {
      const t = r1 / (r1 - r2);
      const z = z1 + t * (z2 - z1);
      if (r1 < 0) { z1 = z; r1 = 0; } else { z2 = z; r2 = 0; }
    }
    if (Math.hypot(z2 - z1, r2 - r1) > epsilon) segments.push({ z1, r1, z2, r2 });
  }

  const longitudinal = segments.filter((s) => Math.abs(s.z2 - s.z1) > epsilon);
  const levels = [...new Set(longitudinal.flatMap((s) => [s.z1, s.z2]).map((z) => Math.round(z * 1e6) / 1e6))]
    .sort((a, b) => b - a);
  if (levels.length < 2) throw new Error('The selected plane does not produce a usable section.');
  if (levels.length > 5000) throw new Error('This section is too complex to import reliably.');
  const od: ProfileVertex[] = [];
  const id: ProfileVertex[] = [];
  let seenGap = false;
  let seenBore = false;
  let endedBore = false;
  const append = (profile: ProfileVertex[], z: number, r: number) => {
    const last = profile[profile.length - 1];
    if (!last || Math.hypot(last.z - z, last.x / 2 - r) > 1e-6) profile.push(vertex(z, r));
  };
  const radiusAt = (s: SectionSegment, z: number) =>
    s.r1 + (s.r2 - s.r1) * (z - s.z1) / (s.z2 - s.z1);
  const datum = levels[0];
  for (let i = 0; i + 1 < levels.length; i++) {
    const high = levels[i];
    const low = levels[i + 1];
    if (high - low < epsilon) continue;
    const middle = (high + low) / 2;
    const crossings = longitudinal
      .filter((s) => middle > Math.min(s.z1, s.z2) && middle < Math.max(s.z1, s.z2))
      .map((s) => ({ segment: s, radius: radiusAt(s, middle) }))
      .sort((a, b) => a.radius - b.radius)
      .filter((c, index, all) => index === 0 || Math.abs(c.radius - all[index - 1].radius) > 1e-5);
    if (!crossings.length) { seenGap = true; continue; }
    if (seenGap && od.length) throw new Error('The section contains disconnected axial regions. Import one body at a time.');
    if (crossings.length > 2) throw new Error('The section has multiple radial regions and cannot be represented as one OD and ID contour.');
    const outer = crossings[crossings.length - 1].segment;
    append(od, high - datum, Math.max(0, radiusAt(outer, high)));
    append(od, low - datum, Math.max(0, radiusAt(outer, low)));
    if (crossings.length === 2) {
      if (endedBore) throw new Error('The section has separate bore regions that cannot be represented as one ID contour.');
      if (!seenBore && od.length > 2) append(id, high - datum, 0);
      seenBore = true;
      const inner = crossings[0].segment;
      append(id, high - datum, Math.max(0, radiusAt(inner, high)));
      append(id, low - datum, Math.max(0, radiusAt(inner, low)));
    } else if (seenBore) {
      if (!endedBore) append(id, high - datum, 0);
      endedBore = true;
    }
  }
  if (od.length < 2) throw new Error('No usable outside contour was found in the selected section.');
  return { od, id };
}
