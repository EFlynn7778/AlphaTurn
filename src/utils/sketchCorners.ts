import type {
  SketchConstraint,
  SketchLine,
  SketchModel,
  SketchPoint,
} from '../components/ContourSketchEditor';
import { getSketchPiece } from './sketchEditing';

export interface SketchCornerFeature {
  kind: 'fillet' | 'chamfer';
  sizeMm: number;
  reversed: boolean;
  point: SketchPoint;
  lines: SketchLine[];
  constraints: SketchConstraint[];
  createdPointIds: number[];
  signature: string;
}

function cornerSignature(model: SketchModel, pieceIds: number[]): string {
  const pieces = pieceIds.map((id) => getSketchPiece(model, id) ?? null);
  const ids = new Set<number>();
  for (const piece of pieces) {
    if (!piece) continue;
    for (const id of piece.kind === 'line'
      ? [piece.p1, piece.p2]
      : [piece.centre, piece.start, piece.end])
      ids.add(id);
  }
  return JSON.stringify([pieces, [...ids].map((id) => model.points[id])]);
}

export function recordSketchCorner(
  before: SketchModel,
  after: SketchModel,
  pieceId: number,
  pointId: number,
  kind: 'fillet' | 'chamfer',
  sizeMm: number,
  reversed: boolean
): void {
  const lines = Object.values(before.lines).filter(
    (line) => line.p1 === pointId || line.p2 === pointId
  );
  const refs = new Set([pointId, ...lines.map((line) => line.id)]);
  const feature: SketchCornerFeature = {
    kind,
    sizeMm,
    reversed,
    point: { ...before.points[pointId] },
    lines: lines.map((line) => ({ ...line })),
    constraints: Object.values(before.constraints)
      .filter((c) => c.refs.some((id) => refs.has(id)))
      .map((c) => ({ ...c, refs: [...c.refs] })),
    createdPointIds: Object.keys(after.points)
      .map(Number)
      .filter((id) => !before.points[id]),
    signature: cornerSignature(after, [...lines.map((line) => line.id), pieceId]),
  };
  (after.cornerFeatures ??= {})[pieceId] = feature;
}

export function canRestoreSketchCorner(model: SketchModel, id: number): boolean {
  const feature = model.cornerFeatures?.[id];
  if (
    !feature ||
    !Array.isArray(feature.lines) ||
    !Array.isArray(feature.createdPointIds) ||
    !Array.isArray(feature.constraints) ||
    !feature.point ||
    !Number.isFinite(feature.point.x) ||
    !Number.isFinite(feature.point.z) ||
    !Number.isFinite(feature.sizeMm)
  )
    return false;
  const ownPieces = new Set([...feature.lines.map((line) => line.id), id]);
  const references = [...Object.values(model.lines), ...Object.values(model.arcs)].some(
    (piece) =>
      !ownPieces.has(piece.id) &&
      (piece.kind === 'line' ? [piece.p1, piece.p2] : [piece.centre, piece.start, piece.end]).some(
        (pid) => feature.createdPointIds.includes(pid)
      )
  );
  return (
    !references &&
    feature.signature === cornerSignature(model, [...feature.lines.map((line) => line.id), id])
  );
}

export function restoreSketchCorner(model: SketchModel, id: number): boolean {
  if (!canRestoreSketchCorner(model, id)) return false;
  const feature = model.cornerFeatures![id];
  delete model.lines[id];
  delete model.arcs[id];
  for (const pid of feature.createdPointIds) delete model.points[pid];
  for (const c of Object.values(model.constraints)) {
    if (c.refs.some((ref) => ref === id || feature.createdPointIds.includes(ref)))
      delete model.constraints[c.id];
  }
  model.points[feature.point.id] = { ...feature.point };
  for (const line of feature.lines) model.lines[line.id] = { ...line };
  for (const c of feature.constraints) model.constraints[c.id] = { ...c, refs: [...c.refs] };
  delete model.cornerFeatures![id];
  return true;
}
