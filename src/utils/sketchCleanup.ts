import type { SketchLine, SketchModel } from '../components/ContourSketchEditor';

export function sketchGeometryPointIds(model: SketchModel): Set<number> {
  const ids = new Set<number>();
  for (const line of Object.values(model.lines)) {
    ids.add(line.p1);
    ids.add(line.p2);
  }
  for (const arc of Object.values(model.arcs)) {
    ids.add(arc.centre);
    ids.add(arc.start);
    ids.add(arc.end);
  }
  return ids;
}

export function cleanupRemovedSketchGeometry(
  model: SketchModel,
  previousGeometryPoints: ReadonlySet<number>,
  trimmedLine?: SketchLine
): void {
  const usedPoints = sketchGeometryPointIds(model);
  for (const id of previousGeometryPoints) {
    if (id > 0 && !usedPoints.has(id)) delete model.points[id];
  }
  for (const constraint of Object.values(model.constraints)) {
    const dead = constraint.refs.some(
      (id) => id > 0 && !model.points[id] && !model.lines[id] && !model.arcs[id]
    );
    // The old segment's size no longer describes either retained trim fragment.
    const oldSize = trimmedLine &&
      ['distance', 'distance_x', 'distance_z'].includes(constraint.kind) &&
      ((constraint.refs.length === 1 && constraint.refs[0] === trimmedLine.id) ||
        (constraint.refs.length === 2 &&
          constraint.refs.includes(trimmedLine.p1) && constraint.refs.includes(trimmedLine.p2)));
    if (dead || oldSize) delete model.constraints[constraint.id];
  }
}

export function removeUnusedSketchPoints(model: SketchModel): number {
  const pointIds = new Set(Object.values(model.points).map((point) => point.id));
  const before = Object.keys(model.points).length;
  cleanupRemovedSketchGeometry(model, pointIds);
  return before - Object.keys(model.points).length;
}
