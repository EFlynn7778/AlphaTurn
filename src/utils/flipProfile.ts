import type { ProfileVertex, StockConfig } from '../types/cam';
import { computeWorkholdingGeometry } from '../data/latheData';
import type { SketchModel } from '../components/ContourSketchEditor';

/**
 * Reflect the editable drawing without reversing its entity endpoint IDs.
 * The spindle axis survives reflection; the old origin does not. Rebase datum
 * dimensions to the new origin and discard datum relations that cannot survive.
 */
export function flipSketchModel(model: SketchModel, datumZ: number): SketchModel {
  const mirrored = structuredClone(model);
  for (const point of Object.values(mirrored.points)) point.z = datumZ - point.z;
  for (const arc of Object.values(mirrored.arcs)) arc.ccw = !arc.ccw;
  // The actual corner geometry remains; archived restore signatures describe the old frame.
  delete mirrored.cornerFeatures;
  for (const constraint of Object.values(mirrored.constraints)) {
    if (constraint.offsetZ !== undefined) constraint.offsetZ = datumZ - constraint.offsetZ;
    const originBound = constraint.refs.includes(-1);
    if (originBound) {
      const points = constraint.refs.map((ref) =>
        ref === -1 ? { x: 0, z: 0 } : mirrored.points[ref]
      );
      if (
        points.length === 2 &&
        points[0] &&
        points[1] &&
        ['distance', 'distance_x', 'distance_z', 'vertical'].includes(constraint.kind)
      ) {
        const dx = points[1].x - points[0].x;
        const dz = points[1].z - points[0].z;
        if (constraint.kind === 'vertical') constraint.kind = 'distance_z';
        constraint.value =
          constraint.kind === 'distance_z'
            ? Math.abs(dz)
            : constraint.kind === 'distance_x'
              ? Math.abs(dx)
              : Math.hypot(dx, dz);
      } else if (constraint.kind !== 'horizontal') {
        delete mirrored.constraints[constraint.id];
      }
    } else if (
      constraint.kind === 'angle' &&
      (constraint.refs.includes(-2) || constraint.refs.length === 1)
    ) {
      // Axis-angle labels select rays from the frontmost endpoint, which swaps on a flip.
      delete mirrored.constraints[constraint.id];
    }
  }
  return mirrored;
}

/** Match the workpiece selection and rear saw allowance used by the stock flip builder. */
export function flippedRearDatum(
  stock: StockConfig,
  polygons: Array<Array<{ z: number; r: number }>>,
  faceAllow: number
): number {
  let chosen = polygons[0] ?? [];
  let parted = false;
  if (polygons.length >= 2) {
    const { barBackZ } = computeWorkholdingGeometry(stock);
    let bestFront = -Infinity;
    for (const polygon of polygons) {
      const front = Math.max(...polygon.map((p) => p.z));
      const back = Math.min(...polygon.map((p) => p.z));
      if (front > bestFront && back > barBackZ + 2) {
        chosen = polygon;
        bestFront = front;
        parted = true;
      }
    }
  }
  if (chosen.length < 3) return faceAllow - stock.length;
  let back = Math.min(...chosen.map((p) => p.z));
  if (!parted) back = Math.max(back, -(stock.length + faceAllow));
  return faceAllow + back;
}

/**
 * Rear datum in the front setup's coordinates is `datumZ`; Z' = datumZ - Z.
 * Reverse traversal as well as reflecting: the two winding changes cancel.
 * Segment metadata belongs to the destination vertex, corners to the physical vertex.
 */
export function flipProfile(profile: ProfileVertex[], datumZ: number): ProfileVertex[] {
  return profile.map((_, index) => {
    const sourceIndex = profile.length - 1 - index;
    const vertex = profile[sourceIndex];
    const incoming = index === 0 ? undefined : profile[sourceIndex + 1];
    return {
      ...vertex,
      z: datumZ - vertex.z,
      type: incoming?.type ?? 'LINE',
      arcR: incoming?.arcR ?? 0,
      taperDeg: incoming?.taperDeg === undefined ? undefined : -incoming.taperDeg,
    };
  });
}
