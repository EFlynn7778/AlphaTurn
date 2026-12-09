import type { SketchModel } from '../components/ContourSketchEditor';

const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const id = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const kinds = new Set([
  'horizontal',
  'vertical',
  'parallel',
  'perpendicular',
  'collinear',
  'equal',
  'tangent',
  'fixed',
  'point_on',
  'midpoint',
  'distance',
  'distance_x',
  'distance_z',
  'diameter',
  'radius',
  'angle',
]);

/** Accept unfinished/invalid contours, but never dangling or non-finite persisted entities. */
export function isSketchModel(value: unknown): value is SketchModel {
  if (!record(value) || !id(value.nextId)) return false;
  const nextId = value.nextId;
  const { points, lines, arcs, constraints } = value;
  if (!record(points) || !record(lines) || !record(arcs) || !record(constraints)) return false;
  const ids = new Set<number>();
  for (const table of [points, lines, arcs, constraints]) {
    for (const [key, entity] of Object.entries(table)) {
      if (
        !record(entity) ||
        !id(entity.id) ||
        String(entity.id) !== key ||
        entity.id >= value.nextId ||
        ids.has(entity.id)
      )
        return false;
      ids.add(entity.id);
      for (const flag of ['locked', 'construction', 'cutting', 'rapid', 'userMoved', 'driven']) {
        if (entity[flag] !== undefined && typeof entity[flag] !== 'boolean') return false;
      }
    }
  }
  const pointRef = (v: unknown) => id(v) && Object.hasOwn(points, v);
  for (const p of Object.values(points)) {
    if (
      !record(p) ||
      !finite(p.x) ||
      !finite(p.z) ||
      (p.label !== undefined && typeof p.label !== 'string')
    )
      return false;
  }
  for (const [table, kind] of [
    [lines, 'line'],
    [arcs, 'arc'],
  ] as const) {
    for (const piece of Object.values(table)) {
      if (
        !record(piece) ||
        piece.kind !== kind ||
        (piece.feature !== undefined && piece.feature !== 'OD' && piece.feature !== 'ID')
      )
        return false;
      if (kind === 'line') {
        if (
          !pointRef(piece.p1) ||
          !pointRef(piece.p2) ||
          (piece.centre !== undefined && typeof piece.centre !== 'boolean')
        )
          return false;
      } else if (
        !pointRef(piece.centre) ||
        !pointRef(piece.start) ||
        !pointRef(piece.end) ||
        typeof piece.ccw !== 'boolean'
      )
        return false;
    }
  }
  for (const c of Object.values(constraints)) {
    if (
      !record(c) ||
      typeof c.kind !== 'string' ||
      !kinds.has(c.kind) ||
      !Array.isArray(c.refs) ||
      c.refs.length === 0 ||
      !c.refs.every(
        (ref) =>
          ref === -1 ||
          ref === -2 ||
          (id(ref) &&
            (Object.hasOwn(points, ref) || Object.hasOwn(lines, ref) || Object.hasOwn(arcs, ref)))
      )
    )
      return false;
    for (const field of ['value', 'offsetX', 'offsetZ']) {
      if (c[field] !== undefined && !finite(c[field])) return false;
    }
  }
  if (value.cornerFeatures !== undefined) {
    if (!record(value.cornerFeatures)) return false;
    for (const [key, feature] of Object.entries(value.cornerFeatures)) {
      const pieceId = Number(key);
      if (
        !id(pieceId) ||
        String(pieceId) !== key ||
        pieceId >= value.nextId ||
        (!Object.hasOwn(lines, pieceId) && !Object.hasOwn(arcs, pieceId)) ||
        !record(feature) ||
        (feature.kind !== 'fillet' && feature.kind !== 'chamfer') ||
        !finite(feature.sizeMm) ||
        feature.sizeMm <= 0 ||
        typeof feature.reversed !== 'boolean' ||
        typeof feature.signature !== 'string' ||
        !record(feature.point) ||
        !id(feature.point.id) ||
        feature.point.id >= value.nextId ||
        !Array.isArray(feature.lines) ||
        feature.lines.length !== 2 ||
        !Array.isArray(feature.constraints) ||
        !Array.isArray(feature.createdPointIds) ||
        !feature.createdPointIds.every((pid) => id(pid) && pid < nextId) ||
        new Set(feature.createdPointIds).size !== feature.createdPointIds.length ||
        feature.createdPointIds.includes(feature.point.id)
      )
        return false;

      // Check the archived entities as the helper would restore them, not against the
      // trimmed topology (the original corner and its constraints may no longer exist).
      const createdPointIds = feature.createdPointIds;
      const restored: Record<
        'points' | 'lines' | 'arcs' | 'constraints',
        Record<string, unknown>
      > & { nextId: number } = {
        points: { ...points, [feature.point.id]: feature.point },
        lines: { ...lines },
        arcs: { ...arcs },
        constraints: { ...constraints },
        nextId: value.nextId,
      };
      delete restored.lines[pieceId];
      delete restored.arcs[pieceId];
      for (const pid of feature.createdPointIds) delete restored.points[pid];
      for (const [constraintId, c] of Object.entries(restored.constraints)) {
        if (
          record(c) &&
          Array.isArray(c.refs) &&
          c.refs.some((ref) => ref === pieceId || createdPointIds.includes(ref))
        ) {
          delete restored.constraints[constraintId];
        }
      }
      for (const [entities, target] of [
        [feature.lines, restored.lines],
        [feature.constraints, restored.constraints],
      ] as const) {
        const archivedIds = new Set<number>();
        for (const entity of entities) {
          if (
            !record(entity) ||
            !id(entity.id) ||
            archivedIds.has(entity.id) ||
            (target === restored.lines && entity.id === pieceId)
          )
            return false;
          archivedIds.add(entity.id);
          target[entity.id] = entity;
        }
      }
      if (!isSketchModel(restored)) return false;
    }
  }
  return true;
}

export function cloneSketchModel(value: unknown): SketchModel | undefined {
  return isSketchModel(value) ? structuredClone(value) : undefined;
}
