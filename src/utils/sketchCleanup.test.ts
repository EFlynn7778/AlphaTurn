import assert from 'node:assert/strict';
import test from 'node:test';
import type { SketchModel } from '../components/ContourSketchEditor';
import { cleanupRemovedSketchGeometry, removeUnusedSketchPoints, sketchGeometryPointIds } from './sketchCleanup';

function model(): SketchModel {
  return {
    points: {
      1: { id: 1, x: 10, z: 0 },
      2: { id: 2, x: 10, z: -10 },
      3: { id: 3, x: 20, z: -10 },
      4: { id: 4, x: 20, z: 0 },
      5: { id: 5, x: 30, z: 0 },
    },
    lines: {
      6: { id: 6, kind: 'line', p1: 1, p2: 2 },
      7: { id: 7, kind: 'line', p1: 2, p2: 3, construction: true },
    },
    arcs: { 8: { id: 8, kind: 'arc', centre: 4, start: 3, end: 3, ccw: true } },
    constraints: {
      9: { id: 9, kind: 'diameter', refs: [1], value: 20 },
      10: { id: 10, kind: 'distance_z', refs: [-1, 2], value: 10 },
      11: { id: 11, kind: 'horizontal', refs: [6] },
      12: { id: 12, kind: 'tangent', refs: [7, 8] },
      13: { id: 13, kind: 'radius', refs: [8], value: 10 },
      14: { id: 14, kind: 'fixed', refs: [5] },
    },
    nextId: 15,
  };
}

test('deleting a line removes orphan endpoints and their annotations but preserves shared and standalone points', () => {
  const sketch = model();
  const before = sketchGeometryPointIds(sketch);
  delete sketch.lines[6];
  cleanupRemovedSketchGeometry(sketch, before);
  assert.deepEqual(Object.keys(sketch.points), ['2', '3', '4', '5']);
  assert.deepEqual(Object.keys(sketch.constraints), ['10', '12', '13', '14']);
});

test('deleting an arc removes its unused centre and radius/tangent relations, not its shared endpoint', () => {
  const sketch = model();
  const before = sketchGeometryPointIds(sketch);
  delete sketch.arcs[8];
  cleanupRemovedSketchGeometry(sketch, before);
  assert.ok(!sketch.points[4]);
  assert.ok(sketch.points[3]);
  assert.ok(!sketch.constraints[12]);
  assert.ok(!sketch.constraints[13]);
});

test('trimming an end removes the replaced endpoint and old size but preserves orientation', () => {
  const sketch = model();
  const before = sketchGeometryPointIds(sketch);
  const original = { ...sketch.lines[6] };
  sketch.constraints[15] = { id: 15, kind: 'distance', refs: [6], value: 10 };
  sketch.points[16] = { id: 16, x: 10, z: -5 };
  sketch.lines[6].p1 = 16;
  cleanupRemovedSketchGeometry(sketch, before, original);
  assert.ok(!sketch.points[1]);
  assert.ok(!sketch.constraints[9]);
  assert.ok(!sketch.constraints[15]);
  assert.ok(sketch.constraints[11]);
  assert.ok(sketch.constraints[10]);
  assert.ok(sketch.points[16]);
});

test('middle trimming retains both original endpoints but removes the dimension spanning the cut', () => {
  const sketch = model();
  const before = sketchGeometryPointIds(sketch);
  const original = { ...sketch.lines[6] };
  sketch.constraints[15] = { id: 15, kind: 'distance', refs: [1, 2], value: 10 };
  sketch.points[16] = { id: 16, x: 10, z: -3 };
  sketch.points[17] = { id: 17, x: 10, z: -7 };
  sketch.lines[6].p2 = 16;
  sketch.lines[18] = { ...original, id: 18, p1: 17 };
  cleanupRemovedSketchGeometry(sketch, before, original);
  assert.ok(sketch.points[1] && sketch.points[2] && sketch.points[16] && sketch.points[17]);
  assert.ok(!sketch.constraints[15]);
  assert.ok(sketch.constraints[9] && sketch.constraints[10] && sketch.constraints[11]);
});

test('deleting a point and all incident geometry also removes newly orphaned adjacent endpoints', () => {
  const sketch = model();
  const before = sketchGeometryPointIds(sketch);
  delete sketch.points[2];
  delete sketch.lines[6];
  delete sketch.lines[7];
  cleanupRemovedSketchGeometry(sketch, before);
  assert.deepEqual(Object.keys(sketch.points), ['3', '4', '5']);
  assert.deepEqual(Object.keys(sketch.constraints), ['13', '14']);
});

test('explicit cleanup removes legacy floating points and annotations without changing connected geometry', () => {
  const sketch = model();
  sketch.points[5].locked = true;
  sketch.points[15] = { id: 15, x: 0, z: -50 };
  sketch.constraints[16] = { id: 16, kind: 'distance_z', refs: [-1, 15], value: 50 };
  sketch.constraints[17] = { id: 17, kind: 'distance', refs: [1, 5], value: 20 };
  const lines = structuredClone(sketch.lines);
  const arcs = structuredClone(sketch.arcs);
  const connectedPoints = Object.values(sketch.points).filter((point) => point.id < 5);
  assert.equal(removeUnusedSketchPoints(sketch), 2);
  assert.deepEqual(Object.values(sketch.points), connectedPoints);
  assert.deepEqual(sketch.lines, lines);
  assert.deepEqual(sketch.arcs, arcs);
  assert.deepEqual(Object.keys(sketch.constraints), ['9', '10', '11', '12', '13']);
  assert.equal(removeUnusedSketchPoints(sketch), 0);
});
