import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateCombinedSketch,
  sketchFromCombinedProfiles,
  solveSketchConstraints,
  type SketchModel,
} from './ContourSketchEditor';
import { sketchConstraintIssues } from '../utils/sketchEditing';

const model = (): SketchModel => ({
  points: { 1: { id: 1, x: 0.254, z: 0 }, 2: { id: 2, x: 0.254, z: -1 } },
  lines: { 3: { id: 3, kind: 'line', p1: 1, p2: 2 } },
  arcs: {},
  constraints: { 4: { id: 4, kind: 'horizontal', refs: [3] } },
  nextId: 5,
});

test('solving preserves exact inch-derived geometry instead of rounding it to 0.001 mm', () => {
  const sketch = model();
  sketch.points[1].x = 0.0254;
  sketch.points[2].x = 0.0254;
  solveSketchConstraints(sketch);
  assert.equal(sketch.points[1].x * 2, 0.0508);
  assert.equal(sketch.points[2].x * 2, 0.0508);
});

test('reference dimensions do not drive geometry and inconsistent driving dimensions are reported', () => {
  const sketch = model();
  sketch.constraints[5] = { id: 5, kind: 'diameter', refs: [1, -2], value: 10, driven: true };
  sketch.nextId = 6;
  solveSketchConstraints(sketch);
  assert.equal(sketch.points[1].x, 0.254);
  sketch.constraints[5].driven = false;
  sketch.constraints[6] = { id: 6, kind: 'diameter', refs: [1, -2], value: 20 };
  sketch.nextId = 7;
  solveSketchConstraints(sketch);
  assert.ok(sketchConstraintIssues(sketch).length > 0);
});

test('rebuilding an editable profile preserves small inch-scale shoulders without proximity merging', () => {
  const vertices = [
    { type: 'LINE' as const, x: 20, z: 0, arcR: 0, corner: 'NONE' as const, cr: 0 },
    { type: 'LINE' as const, x: 20, z: -0.00254, arcR: 0, corner: 'NONE' as const, cr: 0 },
    { type: 'LINE' as const, x: 20.001, z: -0.00254, arcR: 0, corner: 'NONE' as const, cr: 0 },
    { type: 'LINE' as const, x: 20.001, z: -1, arcR: 0, corner: 'NONE' as const, cr: 0 },
  ];
  const sketch = sketchFromCombinedProfiles(vertices, []);
  assert.equal(Object.keys(sketch.points).length, 4);
  const result = evaluateCombinedSketch(sketch).od;
  assert.deepEqual(result.problems, []);
  assert.equal(result.orderedVertices.length, 4);
});
