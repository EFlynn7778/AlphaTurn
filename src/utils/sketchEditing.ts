import type {
  SketchArc,
  SketchConstraint,
  SketchModel,
  SketchPiece,
} from '../components/ContourSketchEditor';
import { cleanupRemovedSketchGeometry, sketchGeometryPointIds } from './sketchCleanup';

type Position = { x: number; z: number };
export function getSketchPiece(model: SketchModel, id: number): SketchPiece | undefined {
  if (Object.hasOwn(model.lines, id)) return model.lines[id];
  return model.arcs[id];
}
const distance = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.z - b.z);
export const SKETCH_TOLERANCE_MM = 0.00001;
export const sketchGridSteps = (units: 'MM' | 'INCH') =>
  units === 'INCH'
    ? [0.001, 0.005, 0.01, 0.025, 0.05, 0.1].map((v) => v * 25.4)
    : [0.1, 0.25, 0.5, 1, 2, 5];

export function parseSketchNumber(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export interface SketchGap {
  pA: number;
  pB: number;
  dist: number;
  x: number;
  z: number;
}

export function findSketchGaps(model: SketchModel, tolerance: number): SketchGap[] {
  if (!Number.isFinite(tolerance) || tolerance <= 0) return [];
  const endpoints = new Map<number, { count: number; feature: string; pieceId: number }>();
  const centres = new Set(Object.values(model.arcs).map((arc) => arc.centre));
  const fixed = new Set(
    Object.values(model.constraints)
      .filter((c) => c.kind === 'fixed')
      .flatMap((c) => c.refs)
  );
  for (const piece of [...Object.values(model.lines), ...Object.values(model.arcs)]) {
    if (piece.construction || (piece.kind === 'line' && piece.centre)) continue;
    const ids = piece.kind === 'line' ? [piece.p1, piece.p2] : [piece.start, piece.end];
    for (const id of ids) {
      const current = endpoints.get(id);
      endpoints.set(id, {
        count: (current?.count ?? 0) + 1,
        feature: piece.feature ?? 'OD',
        pieceId: piece.id,
      });
    }
  }
  const candidates = [...endpoints].filter(
    ([id, entry]) =>
      entry.count === 1 &&
      model.points[id] &&
      !centres.has(id) &&
      !fixed.has(id) &&
      !model.points[id].locked
  );
  const pairs: SketchGap[] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const [a, aInfo] = candidates[i];
      const [b, bInfo] = candidates[j];
      if (aInfo.feature !== bInfo.feature || aInfo.pieceId === bInfo.pieceId) continue;
      const p = model.points[a];
      const q = model.points[b];
      const dist = distance(p, q);
      if (dist <= tolerance)
        pairs.push({ pA: a, pB: b, dist, x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 });
    }
  }
  const used = new Set<number>();
  return pairs
    .sort((a, b) => a.dist - b.dist)
    .filter(({ pA, pB }) => {
      if (used.has(pA) || used.has(pB)) return false;
      used.add(pA);
      used.add(pB);
      return true;
    });
}

export function mergeSketchGaps(model: SketchModel, gaps: SketchGap[]): number {
  const previous = sketchGeometryPointIds(model);
  let merged = 0;
  for (const { pA, pB } of gaps) {
    if (!model.points[pA] || !model.points[pB]) continue;
    for (const line of Object.values(model.lines)) {
      if (line.p1 === pB) line.p1 = pA;
      if (line.p2 === pB) line.p2 = pA;
    }
    for (const arc of Object.values(model.arcs)) {
      if (arc.start === pB) arc.start = pA;
      if (arc.end === pB) arc.end = pA;
    }
    for (const c of Object.values(model.constraints))
      c.refs = c.refs.map((id) => (id === pB ? pA : id));
    delete model.points[pB];
    merged++;
  }
  cleanupRemovedSketchGeometry(model, previous);
  return merged;
}

export type ObjectSnapKind = 'END' | 'MID' | 'CEN' | 'ORIGIN' | 'INT' | 'QUAD';
export interface SketchSnapOptions {
  endpoints: boolean;
  midpoints: boolean;
  centres: boolean;
  intersections: boolean;
  quadrants: boolean;
  alignment: boolean;
}
export const DEFAULT_SKETCH_SNAPS: SketchSnapOptions = {
  endpoints: true,
  midpoints: true,
  centres: true,
  intersections: true,
  quadrants: true,
  alignment: true,
};

function onArc(model: SketchModel, arc: SketchArc, p: Position): boolean {
  if (arc.start === arc.end) return true;
  const c = model.points[arc.centre];
  const s = model.points[arc.start];
  const e = model.points[arc.end];
  const tau = Math.PI * 2;
  const normalize = (v: number) => ((v % tau) + tau) % tau;
  const start = Math.atan2(s.x - c.x, s.z - c.z);
  const end = Math.atan2(e.x - c.x, e.z - c.z);
  const angle = Math.atan2(p.x - c.x, p.z - c.z);
  return arc.ccw
    ? normalize(angle - start) <= normalize(end - start) + 1e-8
    : normalize(start - angle) <= normalize(start - end) + 1e-8;
}

function intersections(model: SketchModel, a: SketchPiece, b: SketchPiece): Position[] {
  if (a.kind === 'arc' && b.kind === 'line') return intersections(model, b, a);
  if (a.kind === 'line') {
    const p = model.points[a.p1],
      q = model.points[a.p2];
    const dx = q.x - p.x,
      dz = q.z - p.z;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-16) return [];
    if (b.kind === 'line') {
      const u = model.points[b.p1],
        v = model.points[b.p2];
      const ex = v.x - u.x,
        ez = v.z - u.z;
      const det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-12) return [];
      const t = ((u.x - p.x) * ez - (u.z - p.z) * ex) / det;
      const s = ((u.x - p.x) * dz - (u.z - p.z) * dx) / det;
      return t >= -1e-9 && t <= 1 + 1e-9 && s >= -1e-9 && s <= 1 + 1e-9
        ? [{ x: p.x + t * dx, z: p.z + t * dz }]
        : [];
    }
    const c = model.points[b.centre],
      r = distance(c, model.points[b.start]);
    const fx = p.x - c.x,
      fz = p.z - c.z;
    const dot = fx * dx + fz * dz;
    const disc = dot * dot - len2 * (fx * fx + fz * fz - r * r);
    if (disc < -1e-10) return [];
    return [
      ...new Set([
        (-dot - Math.sqrt(Math.max(0, disc))) / len2,
        (-dot + Math.sqrt(Math.max(0, disc))) / len2,
      ]),
    ]
      .filter((t) => t >= -1e-9 && t <= 1 + 1e-9)
      .map((t) => ({ x: p.x + t * dx, z: p.z + t * dz }))
      .filter((point) => onArc(model, b, point));
  }
  if (b.kind !== 'arc') return [];
  const c = model.points[a.centre],
    d = model.points[b.centre];
  const r = distance(c, model.points[a.start]),
    s = distance(d, model.points[b.start]);
  const l = distance(c, d);
  if (l < 1e-12 || l > r + s + 1e-9 || l < Math.abs(r - s) - 1e-9) return [];
  const along = (r * r - s * s + l * l) / (2 * l);
  const h = Math.sqrt(Math.max(0, r * r - along * along));
  const ux = (d.x - c.x) / l,
    uz = (d.z - c.z) / l;
  return [-1, 1]
    .map((sign) => ({
      x: c.x + along * ux - sign * h * uz,
      z: c.z + along * uz + sign * h * ux,
    }))
    .filter((p) => onArc(model, a, p) && onArc(model, b, p));
}

export function nearestSketchSnap(
  model: SketchModel,
  cursor: Position,
  tolerance: number,
  options: SketchSnapOptions
): (Position & { pointId: number | null; snapKind: ObjectSnapKind }) | null {
  const candidates: Array<Position & { pointId: number | null; snapKind: ObjectSnapKind }> = [];
  const add = (p: Position, snapKind: ObjectSnapKind, pointId: number | null = null) => {
    if (distance(p, cursor) <= tolerance) candidates.push({ ...p, pointId, snapKind });
  };
  const centres = new Set(Object.values(model.arcs).map((arc) => arc.centre));
  for (const point of Object.values(model.points)) {
    if (centres.has(point.id) ? options.centres : options.endpoints)
      add(point, centres.has(point.id) ? 'CEN' : 'END', point.id);
  }
  if (options.endpoints) add({ x: 0, z: 0 }, 'ORIGIN');
  if (options.midpoints) {
    for (const line of Object.values(model.lines)) {
      const p = model.points[line.p1],
        q = model.points[line.p2];
      add({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, 'MID');
    }
  }
  if (options.quadrants) {
    for (const arc of Object.values(model.arcs)) {
      const c = model.points[arc.centre],
        r = distance(c, model.points[arc.start]);
      for (const p of [
        { x: c.x + r, z: c.z },
        { x: c.x - r, z: c.z },
        { x: c.x, z: c.z + r },
        { x: c.x, z: c.z - r },
      ]) {
        if (onArc(model, arc, p)) add(p, 'QUAD');
      }
    }
  }
  if (options.intersections) {
    const pieces = [...Object.values(model.lines), ...Object.values(model.arcs)];
    for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        for (const p of intersections(model, pieces[i], pieces[j])) add(p, 'INT');
      }
    }
  }
  return candidates.sort((a, b) => distance(a, cursor) - distance(b, cursor))[0] ?? null;
}

export interface ConstraintIssue {
  id: number;
  msg: string;
  x: number;
  z: number;
}
export function sketchConstraintIssues(model: SketchModel): ConstraintIssue[] {
  const issues: ConstraintIssue[] = [];
  const point = (id: number) => (id === -1 ? { x: 0, z: 0 } : model.points[id]);
  const linePoints = (id: number) => {
    const line = model.lines[id];
    return line ? [point(line.p1), point(line.p2)] : undefined;
  };
  for (const c of Object.values(model.constraints)) {
    if (c.driven || c.kind === 'fixed') continue;
    const [a, b] =
      c.refs.length === 1 && model.lines[c.refs[0]]
        ? linePoints(c.refs[0])!
        : [point(c.refs[0]), point(c.refs[1])];
    let error = 0;
    let tolerance = SKETCH_TOLERANCE_MM;
    if (a && b) {
      if (c.kind === 'horizontal') error = Math.abs(b.x - a.x);
      if (c.kind === 'vertical') error = Math.abs(b.z - a.z);
      if (c.kind === 'distance') error = Math.abs(distance(a, b) - (c.value ?? 0));
      if (c.kind === 'distance_x') error = Math.abs(Math.abs(b.x - a.x) - (c.value ?? 0));
      if (c.kind === 'distance_z') error = Math.abs(Math.abs(b.z - a.z) - (c.value ?? 0));
    }
    if (c.kind === 'diameter' && a) error = Math.abs(Math.abs(a.x) * 2 - (c.value ?? 0));
    if (c.kind === 'radius') {
      const arc = model.arcs[c.refs[0]];
      if (arc) error = Math.abs(distance(point(arc.centre), point(arc.start)) - (c.value ?? 0));
    }
    const l1 = linePoints(c.refs[0]),
      l2 = linePoints(c.refs[1]);
    if (l1 && l2) {
      const [p, q] = l1,
        [r, s] = l2;
      const len1 = distance(p, q),
        len2 = distance(r, s);
      const cross = (q.x - p.x) * (s.z - r.z) - (q.z - p.z) * (s.x - r.x);
      const dot = (q.x - p.x) * (s.x - r.x) + (q.z - p.z) * (s.z - r.z);
      if (c.kind === 'equal') error = Math.abs(len1 - len2);
      if (c.kind === 'parallel' || c.kind === 'collinear')
        error = Math.abs(cross) / Math.max(len1, len2, 1e-12);
      if (c.kind === 'collinear')
        error = Math.max(
          error,
          Math.abs((r.x - p.x) * (q.z - p.z) - (r.z - p.z) * (q.x - p.x)) / Math.max(len1, 1e-12)
        );
      if (c.kind === 'perpendicular') error = Math.abs(dot) / Math.max(len1, len2, 1e-12);
    }
    if (c.kind === 'angle') {
      const first =
        c.refs.length === 1 || c.refs.includes(-2)
          ? [
              { x: 0, z: 0 },
              { x: 0, z: 1 },
            ]
          : l1;
      const second =
        c.refs.length === 1
          ? linePoints(c.refs[0])
          : c.refs[0] === -2
            ? l2
            : c.refs[1] === -2
              ? l1
              : l2;
      if (first && second) {
        const [p, q] = first,
          [r, s] = second;
        const dot = (q.x - p.x) * (s.x - r.x) + (q.z - p.z) * (s.z - r.z);
        const angle =
          (Math.acos(
            Math.max(-1, Math.min(1, dot / Math.max(1e-12, distance(p, q) * distance(r, s))))
          ) *
            180) /
          Math.PI;
        error = Math.min(Math.abs(angle - (c.value ?? 0)), Math.abs(180 - angle - (c.value ?? 0)));
        tolerance = 0.001;
      }
    }
    if ((c.kind === 'point_on' || c.kind === 'midpoint') && a) {
      const line = linePoints(c.refs[1]);
      const arc = model.arcs[c.refs[1]];
      if (line) {
        const [p, q] = line;
        if (c.kind === 'midpoint') error = distance(a, { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 });
        else
          error =
            Math.abs((a.x - p.x) * (q.z - p.z) - (a.z - p.z) * (q.x - p.x)) /
            Math.max(distance(p, q), 1e-12);
      } else if (arc)
        error = Math.abs(
          distance(a, point(arc.centre)) - distance(point(arc.start), point(arc.centre))
        );
    }
    if (c.kind === 'equal' && model.arcs[c.refs[0]] && model.arcs[c.refs[1]]) {
      const first = model.arcs[c.refs[0]],
        second = model.arcs[c.refs[1]];
      error = Math.abs(
        distance(point(first.centre), point(first.start)) -
          distance(point(second.centre), point(second.start))
      );
    }
    if (c.kind === 'tangent') {
      const line = l1 ?? l2;
      const arc = model.arcs[c.refs[0]] ?? model.arcs[c.refs[1]];
      if (line && arc) {
        const [p, q] = line,
          centre = point(arc.centre);
        const toLine =
          Math.abs((centre.x - p.x) * (q.z - p.z) - (centre.z - p.z) * (q.x - p.x)) /
          Math.max(distance(p, q), 1e-12);
        error = Math.abs(toLine - distance(centre, point(arc.start)));
      } else {
        const first = model.arcs[c.refs[0]],
          second = model.arcs[c.refs[1]];
        if (first && second) {
          const r = distance(point(first.centre), point(first.start)),
            s = distance(point(second.centre), point(second.start));
          const d = distance(point(first.centre), point(second.centre));
          error = Math.min(Math.abs(d - r - s), Math.abs(d - Math.abs(r - s)));
        }
      }
    }
    if (!Number.isFinite(error) || error > tolerance) {
      const location = a ?? (l1 ? l1[0] : undefined) ?? { x: 0, z: 0 };
      issues.push({
        id: c.id,
        msg: `${c.kind} #${c.id} is not satisfied`,
        x: location.x,
        z: location.z,
      });
    }
  }
  return issues;
}

export function duplicateSketchSelection(
  model: SketchModel,
  pointIds: ReadonlySet<number>,
  pieceIds: ReadonlySet<number>,
  dx: number,
  dz: number,
  source: SketchModel = model,
  preserveDatum = false
): { points: number[]; pieces: number[] } {
  const mapping = new Map<number, number>();
  const pieces = [...pieceIds]
    .map((id) => getSketchPiece(source, id))
    .filter((p): p is SketchPiece => Boolean(p));
  const ids = new Set(pointIds);
  for (const p of pieces)
    for (const id of p.kind === 'line' ? [p.p1, p.p2] : [p.centre, p.start, p.end]) ids.add(id);
  const points: number[] = [];
  for (const id of ids) {
    if (!source.points[id]) continue;
    const newId = model.nextId++;
    mapping.set(id, newId);
    model.points[newId] = {
      ...source.points[id],
      id: newId,
      x: source.points[id].x + dx,
      z: source.points[id].z + dz,
      locked: preserveDatum ? source.points[id].locked : false,
    };
    points.push(newId);
  }
  const newPieces: number[] = [];
  for (const piece of pieces) {
    const id = model.nextId++;
    mapping.set(piece.id, id);
    if (piece.kind === 'line')
      model.lines[id] = { ...piece, id, p1: mapping.get(piece.p1)!, p2: mapping.get(piece.p2)! };
    else
      model.arcs[id] = {
        ...piece,
        id,
        centre: mapping.get(piece.centre)!,
        start: mapping.get(piece.start)!,
        end: mapping.get(piece.end)!,
      };
    newPieces.push(id);
  }
  const constraints = Object.values(source.constraints);
  for (const c of constraints) {
    // Do not copy origin/axis dimensions or fixed constraints: they would pull the copy back.
    if (
      (!preserveDatum && c.kind === 'fixed') ||
      c.refs.some((id) => !(preserveDatum && id < 0) && !mapping.has(id))
    )
      continue;
    const id = model.nextId++;
    const copiedConstraint: SketchConstraint = {
      ...c,
      id,
      refs: c.refs.map((ref) => (ref < 0 ? ref : mapping.get(ref)!)),
    };
    if (copiedConstraint.offsetX !== undefined) copiedConstraint.offsetX += dx;
    if (copiedConstraint.offsetZ !== undefined) copiedConstraint.offsetZ += dz;
    model.constraints[id] = copiedConstraint;
  }
  return { points, pieces: newPieces };
}

export function fixedSketchPointIds(model: SketchModel): Set<number> {
  const fixed = new Set(
    Object.values(model.points)
      .filter((p) => p.locked)
      .map((p) => p.id)
  );
  for (const c of Object.values(model.constraints))
    if (c.kind === 'fixed') {
      for (const id of c.refs) {
        if (model.points[id]) fixed.add(id);
        const piece = getSketchPiece(model, id);
        if (piece)
          for (const pid of piece.kind === 'line'
            ? [piece.p1, piece.p2]
            : [piece.centre, piece.start, piece.end])
            fixed.add(pid);
      }
    }
  return fixed;
}

export function fixedSketchPointsMoved(before: SketchModel, after: SketchModel): boolean {
  return [...fixedSketchPointIds(after)].some(
    (id) =>
      before.points[id] &&
      after.points[id] &&
      distance(before.points[id], after.points[id]) > SKETCH_TOLERANCE_MM
  );
}

export function replaceSketchFeature(
  model: SketchModel,
  replacement: SketchModel,
  feature: 'OD' | 'ID'
): void {
  const previous = sketchGeometryPointIds(model);
  for (const p of [...Object.values(model.lines), ...Object.values(model.arcs)]) {
    if (!p.construction && !(p.kind === 'line' && p.centre) && (p.feature ?? 'OD') === feature) {
      if (p.kind === 'line') delete model.lines[p.id];
      else delete model.arcs[p.id];
    }
  }
  cleanupRemovedSketchGeometry(model, previous);
  const ids = new Set(
    [...Object.values(replacement.lines), ...Object.values(replacement.arcs)]
      .filter((p) => (p.feature ?? 'OD') === feature)
      .map((p) => p.id)
  );
  duplicateSketchSelection(model, new Set(), ids, 0, 0, replacement, true);
}
