import assert from 'node:assert/strict';
import test from 'node:test';
import type { SketchModel } from '../components/ContourSketchEditor';
import {
  DEFAULT_SKETCH_SNAPS,
  duplicateSketchSelection,
  findSketchGaps,
  fixedSketchPointsMoved,
  mergeSketchGaps,
  nearestSketchSnap,
  parseSketchNumber,
  replaceSketchFeature,
  sketchConstraintIssues,
  sketchGridSteps,
} from './sketchEditing';
import { canRestoreSketchCorner, recordSketchCorner, restoreSketchCorner } from './sketchCorners';

const sample = (): SketchModel => ({
  points: {
    1: { id: 1, x: 10, z: 0 },
    2: { id: 2, x: 10, z: -5 },
    3: { id: 3, x: 10, z: -5.005 },
    4: { id: 4, x: 15, z: -5.005 },
  },
  lines: {
    5: { id: 5, kind: 'line', p1: 1, p2: 2, feature: 'OD' },
    6: { id: 6, kind: 'line', p1: 3, p2: 4, feature: 'OD' },
  },
  arcs: {},
  constraints: {},
  nextId: 7,
});

test('repair previews only close, compatible free endpoints and merges one pair', () => {
  const model = sample();
  const gaps = findSketchGaps(model, 0.01);
  assert.equal(gaps.length, 1);
  assert.deepEqual([gaps[0].pA, gaps[0].pB], [2, 3]);
  assert.equal(mergeSketchGaps(model, gaps), 1);
  assert.equal(model.lines[6].p1, 2);
  assert.equal(model.points[3], undefined);
  assert.equal(findSketchGaps(model, 0.01).length, 0);
});

test('repair protects small features, different machining roles and fixed endpoints', () => {
  const model = sample();
  model.points[2].z = -0.005;
  assert.equal(findSketchGaps(model, 0.01).length, 0, 'short edge itself is not a gap');
  const other = sample();
  other.lines[6].feature = 'ID';
  assert.equal(findSketchGaps(other, 0.01).length, 0);
  other.lines[6].feature = 'OD';
  other.points[3].locked = true;
  assert.equal(findSketchGaps(other, 0.01).length, 0);
});

test('inch grid steps are exact inch conversions and strict input rejects partial numbers', () => {
  assert.equal(sketchGridSteps('INCH')[2], 0.254);
  assert.equal(parseSketchNumber('1,25'), 1.25);
  for (const text of ['3junk', 'Infinity', '', '1/2', 'NaN'])
    assert.equal(parseSketchNumber(text), null);
});

test('object snaps choose nearest enabled target rather than insertion order', () => {
  const model = sample();
  const options = { ...DEFAULT_SKETCH_SNAPS, intersections: false, quadrants: false };
  const result = nearestSketchSnap(model, { x: 10, z: -4.999 }, 0.5, options);
  assert.equal(result?.pointId, 2);
  assert.equal(nearestSketchSnap(model, { x: 10, z: -2.5 }, 0.01, options)?.snapKind, 'MID');
  assert.equal(
    nearestSketchSnap(model, { x: 10, z: -2.5 }, 0.01, { ...options, midpoints: false }),
    null
  );
});

test('intersection snaps include line-circle and circle-circle intersections', () => {
  const model: SketchModel = {
    points: {
      1: { id: 1, x: 0, z: 0 },
      2: { id: 2, x: 0, z: 5 },
      3: { id: 3, x: -10, z: 3 },
      4: { id: 4, x: 10, z: 3 },
      5: { id: 5, x: 0, z: 6 },
      6: { id: 6, x: 0, z: 11 },
    },
    lines: { 7: { id: 7, kind: 'line', p1: 3, p2: 4 } },
    arcs: {
      8: { id: 8, kind: 'arc', centre: 1, start: 2, end: 2, ccw: true },
      9: { id: 9, kind: 'arc', centre: 5, start: 6, end: 6, ccw: true },
    },
    constraints: {},
    nextId: 10,
  };
  const options = {
    endpoints: false,
    centres: false,
    midpoints: false,
    quadrants: false,
    alignment: false,
    intersections: true,
  };
  const snap = nearestSketchSnap(model, { x: 4.001, z: 3.001 }, 0.01, options);
  assert.equal(snap?.snapKind, 'INT');
  assert.ok(Math.abs(snap!.x - 4) < 1e-10);
  delete model.lines[7];
  assert.equal(nearestSketchSnap(model, { x: -4, z: 3 }, 0.01, options)?.snapKind, 'INT');
});

test('constraint checks detect precise unsatisfied dimensions and ignore reference dimensions', () => {
  const model = sample();
  model.constraints[7] = { id: 7, kind: 'diameter', refs: [1, -2], value: 20.0001 };
  model.constraints[8] = { id: 8, kind: 'distance_z', refs: [-1, 2], value: 10, driven: true };
  model.nextId = 9;
  assert.deepEqual(
    sketchConstraintIssues(model).map((issue) => issue.id),
    [7]
  );
  model.constraints[7].value = 20;
  assert.equal(sketchConstraintIssues(model).length, 0);
});

test('copies remap shared points and internal relations without copying datum locks', () => {
  const model = sample();
  model.lines[6].p1 = 2;
  delete model.points[3];
  model.constraints[7] = { id: 7, kind: 'horizontal', refs: [5] };
  model.constraints[8] = { id: 8, kind: 'diameter', refs: [1, -2], value: 20 };
  model.nextId = 9;
  const result = duplicateSketchSelection(model, new Set(), new Set([5, 6]), 2, -3);
  assert.equal(result.points.length, 3);
  assert.equal(model.lines[result.pieces[0]].p2, model.lines[result.pieces[1]].p1);
  assert.equal(Object.values(model.constraints).filter((c) => c.kind === 'horizontal').length, 2);
  assert.equal(Object.values(model.constraints).filter((c) => c.kind === 'diameter').length, 1);
  assert.equal(model.points[result.points[0]].x, 12);
});

test('profile table replacement preserves unrelated ID and construction geometry', () => {
  const model = sample();
  model.lines[6].feature = 'ID';
  const replacement = sample();
  delete replacement.lines[6];
  delete replacement.points[3];
  delete replacement.points[4];
  replacement.points[1].x = 20;
  replaceSketchFeature(model, replacement, 'OD');
  assert.equal(model.lines[6].feature, 'ID');
  assert.equal(model.points[3].x, 10);
  assert.ok(Object.values(model.points).some((p) => p.x === 20));
});

test('fixed-point edit checks prevent movement but allow an explicit unlock', () => {
  const before = sample();
  before.constraints[7] = { id: 7, kind: 'fixed', refs: [1] };
  before.nextId = 8;
  const after = structuredClone(before);
  after.points[1].x += 1;
  assert.ok(fixedSketchPointsMoved(before, after));
  delete after.constraints[7];
  assert.ok(!fixedSketchPointsMoved(before, after));
});

test('corner metadata restores the original corner and rejects changed adjacent geometry', () => {
  const before = sample();
  before.lines[6].p1 = 2;
  delete before.points[3];
  const after = structuredClone(before);
  after.points[7] = { id: 7, x: 10, z: -4 };
  after.points[8] = { id: 8, x: 11, z: -5 };
  after.lines[5].p2 = 7;
  after.lines[6].p1 = 8;
  after.lines[9] = { id: 9, kind: 'line', p1: 7, p2: 8 };
  delete after.points[2];
  after.nextId = 10;
  recordSketchCorner(before, after, 9, 2, 'chamfer', 1, false);
  assert.ok(canRestoreSketchCorner(after, 9));
  const changed = structuredClone(after);
  changed.points[1].z = 1;
  assert.ok(!restoreSketchCorner(changed, 9));
  assert.ok(restoreSketchCorner(after, 9));
  assert.deepEqual(after.lines[5], before.lines[5]);
  assert.deepEqual(after.points[2], before.points[2]);
  assert.equal(after.points[7], undefined);
});
