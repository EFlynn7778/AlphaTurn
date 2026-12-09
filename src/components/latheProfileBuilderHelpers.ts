import { resolveProfile, solveArcCenter } from '../engine/camEngine';
import type { ProfileVertex, ResolvedProfile } from '../types/cam';

export type AxialMode = 'ABSOLUTE' | 'RELATIVE';

export interface ProfileBuilderIssue {
  row?: number;
  message: string;
}

export function axialValue(
  vertices: readonly ProfileVertex[],
  index: number,
  mode: AxialMode
): number {
  return mode === 'RELATIVE' && index > 0
    ? vertices[index].z - vertices[index - 1].z
    : vertices[index].z;
}

/** Relative edits retain subsequent step lengths; the first row is always an absolute origin. */
export function editAxialValue(
  vertices: readonly ProfileVertex[],
  index: number,
  value: number,
  mode: AxialMode
): ProfileVertex[] {
  const delta = value - axialValue(vertices, index, mode);
  return vertices.map((vertex, i) => ({
    ...vertex,
    z:
      i === index
        ? mode === 'ABSOLUTE' || index === 0
          ? value
          : vertices[i - 1].z + value
        : mode === 'RELATIVE' && i > index
          ? vertex.z + delta
          : vertex.z,
  }));
}

export function validateBuilderProfile(vertices: readonly ProfileVertex[]): {
  issues: ProfileBuilderIssue[];
  resolved: ResolvedProfile | null;
} {
  const issues: ProfileBuilderIssue[] = [];
  const report = (row: number, message: string) => issues.push({ row, message });
  if (vertices.length < 2) issues.push({ message: 'A profile needs at least two vertices.' });

  vertices.forEach((v, i) => {
    if (!Number.isFinite(v.x) || v.x < 0) report(i, 'Diameter X must be finite and nonnegative.');
    if (!Number.isFinite(v.z)) report(i, 'Axial Z must be finite.');
    if (!Number.isFinite(v.arcR) || v.arcR < 0)
      report(i, 'Arc radius must be finite and nonnegative.');
    if (!Number.isFinite(v.cr) || v.cr < 0)
      report(i, 'Corner size must be finite and nonnegative.');
    if (!['LINE', 'CW', 'CCW'].includes(v.type)) report(i, 'Choose a supported segment type.');
    if (!['NONE', 'CHAMFER', 'RADIUS'].includes(v.corner))
      report(i, 'Choose a supported corner type.');
  });
  if (issues.length) return { issues, resolved: null };

  vertices.forEach((v, i) => {
    if (i > 0) {
      const prev = vertices[i - 1];
      const length = Math.hypot(v.z - prev.z, (v.x - prev.x) / 2);
      if (!Number.isFinite(length) || length < 1e-6) {
        report(i, 'Consecutive vertices must have distinct, finite positions.');
      }
      // resolveProfile falls back to a line for impossible arcs, so reject those explicitly.
      if (
        v.type !== 'LINE' &&
        (v.arcR <= 0 || !solveArcCenter(prev.z, prev.x / 2, v.z, v.x / 2, v.arcR, v.type))
      ) {
        report(i, 'Arc radius must be positive and at least half the chord in the Z/radius plane.');
      }
    }

    if (v.corner === 'NONE') return;
    if (i === 0 || i === vertices.length - 1) {
      report(i, 'Corner treatments require an interior vertex.');
      return;
    }
    const prev = vertices[i - 1];
    const next = vertices[i + 1];
    if (v.type !== 'LINE' || next.type !== 'LINE') {
      report(i, 'Corner treatments require two adjoining LINE segments.');
      return;
    }
    if (v.cr <= 0) {
      report(i, 'Corner size must be positive.');
      return;
    }
    const az = prev.z - v.z;
    const ar = (prev.x - v.x) / 2;
    const bz = next.z - v.z;
    const br = (next.x - v.x) / 2;
    const a = Math.hypot(az, ar);
    const b = Math.hypot(bz, br);
    if (a < 1e-6 || b < 1e-6) return;
    const theta = Math.acos(Math.max(-1, Math.min(1, (az / a) * (bz / b) + (ar / a) * (br / b))));
    if (theta <= 0.02 || theta >= Math.PI - 0.02) {
      report(i, 'Corner treatments need a non-collinear change of direction.');
      return;
    }
    const setback = v.corner === 'RADIUS' ? v.cr / Math.tan(theta / 2) : v.cr;
    if (setback > Math.min(a, b) * 0.45 + 1e-8) {
      report(
        i,
        'Corner is too large; its setback may use at most 45% of either adjoining segment.'
      );
    }
  });
  if (issues.length) return { issues, resolved: null };

  const resolved = resolveProfile(vertices.map((v) => ({ ...v })));
  if (resolved.poly.some((p) => !Number.isFinite(p.z) || !Number.isFinite(p.r))) {
    issues.push({
      message: 'The resolved profile contains non-finite geometry. Reduce the dimensions.',
    });
  }
  if (
    resolved.poly.some((p) => p.r < -1e-6) ||
    resolved.segments.some((segment) => {
      if (!segment.arc) return false;
      const { startA, endA, cr, r } = segment.arc;
      const lo = Math.min(startA, endA);
      const hi = Math.max(startA, endA);
      const bottom = -Math.PI / 2 + Math.ceil((lo + Math.PI / 2) / (2 * Math.PI)) * 2 * Math.PI;
      return bottom <= hi && cr - r < -1e-6;
    })
  ) {
    issues.push({
      message: 'The resolved profile crosses below the spindle axis (negative diameter).',
    });
  }
  return { issues, resolved: issues.length ? null : resolved };
}
