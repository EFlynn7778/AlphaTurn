import assert from 'node:assert/strict';
import test from 'node:test';
import { flipProfile, flippedRearDatum, flipSketchModel } from './flipProfile';
import { buildFlippedOp20StockAndProfile, resolveProfile } from '../engine/camEngine';
import { PART_PRESETS } from '../data/presets';
import type { ProfileVertex } from '../types/cam';
import type { SketchModel } from '../components/ContourSketchEditor';
import { isSketchModel } from '../app/sketchPersistence';

const vertex = (x: number, z: number, extra: Partial<ProfileVertex> = {}): ProfileVertex => ({
  x,
  z,
  type: 'LINE',
  arcR: 0,
  corner: 'NONE',
  cr: 0,
  ...extra,
});

test('flips the actual stepped OD and bore without changing the front setup', () => {
  const od = [vertex(20, 0), vertex(20, -12), vertex(40, -12), vertex(40, -50)];
  const bore = [vertex(10, 0), vertex(10, -20), vertex(6, -20), vertex(6, -50)];
  const before = structuredClone({ od, bore });
  assert.deepEqual(
    flipProfile(od, -50).map(({ x, z }) => [x, z]),
    [
      [40, 0],
      [40, -38],
      [20, -38],
      [20, -50],
    ]
  );
  assert.deepEqual(
    flipProfile(bore, -50).map(({ x, z }) => [x, z]),
    [
      [6, 0],
      [6, -30],
      [10, -30],
      [10, -50],
    ]
  );
  assert.deepEqual({ od, bore }, before);
  assert.deepEqual(flipProfile([], -50), []);
});

test('moves incoming arc metadata to the reversed destination; reflection cancels reversal winding', () => {
  const profile = [
    vertex(20, 0),
    vertex(30, -5, { type: 'CW', arcR: 5 }),
    vertex(30, -15),
    vertex(20, -20, { type: 'CCW', arcR: 5 }),
  ];
  const flipped = flipProfile(profile, -20);
  assert.deepEqual(
    flipped.map((v) => [v.type, v.arcR]),
    [
      ['LINE', 0],
      ['CCW', 5],
      ['LINE', 0],
      ['CW', 5],
    ]
  );
  const original = resolveProfile(profile).poly;
  const mirrored = resolveProfile(flipped).poly;
  assert.equal(original.length, mirrored.length);
  for (let i = 0; i < original.length; i++) {
    const p = original[original.length - 1 - i];
    assert.ok(Math.abs(mirrored[i].z - (-20 - p.z)) < 1e-8);
    assert.ok(Math.abs(mirrored[i].r - p.r) < 1e-8);
  }
});

test('corner treatments stay on their physical vertices for OD and ID', () => {
  for (const corner of ['RADIUS', 'CHAMFER'] as const) {
    const profile = [vertex(10, 0), vertex(10, -10, { corner, cr: 1 }), vertex(20, -10)];
    const mirrored = flipProfile(profile, -30);
    assert.equal(mirrored[1].corner, corner);
    assert.equal(mirrored[1].cr, 1);
    const before = resolveProfile(profile).poly;
    const after = resolveProfile(mirrored).poly;
    assert.equal(after.length, before.length);
    after.forEach((point, index) => {
      const source = before[before.length - 1 - index];
      assert.ok(Math.abs(point.z - (-30 - source.z)) < 1e-8);
      assert.ok(Math.abs(point.r - source.r) < 1e-8);
    });
  }
});

test('rear datum follows stock builder saw/part-off allowances, not contour extent', () => {
  const stock = { ...PART_PRESETS.stepped_shaft.stock, length: 50 };
  const rectangle = (back: number, front: number) => [
    { z: back, r: 0 },
    { z: back, r: 20 },
    { z: front, r: 20 },
    { z: front, r: 0 },
  ];
  for (const polygons of [
    [rectangle(-100, 0)],
    [rectangle(-100, -60), rectangle(-40, 0)],
    [rectangle(-100, -60), rectangle(-40, -2)],
  ]) {
    const result = buildFlippedOp20StockAndProfile(stock, polygons);
    const datum = flippedRearDatum(stock, polygons, result.stock.faceAllow);
    const sourceFront = polygons.length > 1 ? polygons[1][2].z : 0;
    const targetBack = Math.min(...result.stock.customStockPoly!.map((p) => p.z));
    assert.ok(Math.abs(datum - sourceFront - targetBack) < 1e-8);
  }
});

test('reflects the full sketch including construction and re-datumed dimensions without changing IDs', () => {
  const sketch: SketchModel = {
    points: {
      1: { id: 1, x: 10, z: 0, label: 'Nose' },
      2: { id: 2, x: 10, z: -10 },
      3: { id: 3, x: 20, z: -10 },
      4: { id: 4, x: 15, z: -10, locked: true },
    },
    lines: {
      6: { id: 6, kind: 'line', p1: 1, p2: 2, construction: true, centre: true },
      7: { id: 7, kind: 'line', p1: 2, p2: 3, feature: 'ID' },
    },
    arcs: {
      17: { id: 17, kind: 'arc', centre: 4, start: 2, end: 3, ccw: true, construction: true },
    },
    constraints: {
      8: { id: 8, kind: 'horizontal', refs: [6] },
      9: { id: 9, kind: 'vertical', refs: [7] },
      10: { id: 10, kind: 'distance', refs: [6], value: 10 },
      11: { id: 11, kind: 'distance_x', refs: [2, 3], value: 10 },
      12: { id: 12, kind: 'diameter', refs: [1], value: 20 },
      13: { id: 13, kind: 'radius', refs: [17], value: 5 },
      14: {
        id: 14,
        kind: 'distance_z',
        refs: [-1, 2],
        value: 10,
        offsetX: 30,
        offsetZ: 5,
        userMoved: true,
      },
      15: { id: 15, kind: 'vertical', refs: [-1, 1] },
      16: { id: 16, kind: 'distance', refs: [-1, 3], value: Math.hypot(20, -10), driven: true },
      18: { id: 18, kind: 'fixed', refs: [4] },
      19: { id: 19, kind: 'angle', refs: [6, 7], value: 90 },
      20: { id: 20, kind: 'angle', refs: [6, -2], value: 0 },
      21: { id: 21, kind: 'point_on', refs: [-1, 6] },
    },
    nextId: 22,
  };
  const before = structuredClone(sketch);
  const mirrored = flipSketchModel(sketch, -50);
  assert.ok(isSketchModel(mirrored));
  assert.deepEqual(sketch, before);
  assert.equal(mirrored.nextId, sketch.nextId);
  assert.deepEqual(mirrored.lines, sketch.lines);
  assert.equal(mirrored.points[1].z, -50);
  assert.equal(mirrored.points[4].z, -40);
  assert.equal(mirrored.points[4].locked, true);
  assert.equal(mirrored.arcs[17].ccw, false);
  assert.equal(mirrored.arcs[17].construction, true);
  for (const id of [8, 9, 10, 11, 12, 13, 18, 19]) {
    assert.deepEqual(mirrored.constraints[id], sketch.constraints[id]);
  }
  assert.equal(mirrored.constraints[14].value, 40);
  assert.equal(mirrored.constraints[14].offsetZ, -55);
  assert.equal(mirrored.constraints[14].offsetX, 30);
  assert.equal(mirrored.constraints[14].userMoved, true);
  assert.deepEqual(mirrored.constraints[15], {
    id: 15,
    kind: 'distance_z',
    refs: [-1, 1],
    value: 50,
  });
  assert.equal(mirrored.constraints[16].value, Math.hypot(20, -40));
  assert.equal(mirrored.constraints[16].driven, true);
  assert.equal(mirrored.constraints[20], undefined);
  assert.equal(mirrored.constraints[21], undefined);
});
