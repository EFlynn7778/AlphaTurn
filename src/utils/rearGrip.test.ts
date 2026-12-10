import assert from 'node:assert/strict';
import test from 'node:test';
import { PART_PRESETS } from '../data/presets';
import { computeWorkholdingGeometry } from '../data/latheData';
import { rasterizePolygonIntervalsAtZ } from '../engine/materialRemovalEngine';
import { buildRearGripStock, findRearGripFeatures } from './rearGrip';

const poly = [
  { z: -80, r: 0 }, { z: -80, r: 12 },
  { z: -60, r: 12 }, { z: -60, r: 20 },
  { z: -40, r: 20 }, { z: -40, r: 15 },
  { z: 0, r: 15 }, { z: 0, r: 0 },
];
const stock = { ...PART_PRESETS.stepped_shaft.stock, customStockPoly: poly, od: 40, length: 80 };

test('selects only outside cylindrical lands, not bore, end faces or tapers', () => {
  const withBore = poly.map((point) => point.r === 0 ? { ...point, r: 5 } : point);
  const features = findRearGripFeatures(withBore);
  assert.deepEqual(features.map((f) => [f.zStart, f.zEnd, f.radius]), [
    [-80, -60, 12], [-60, -40, 20], [-40, 0, 15],
  ]);
  assert.equal(findRearGripFeatures([
    { z: -20, r: 0 }, { z: -20, r: 10 },
    { z: 0, r: 12 }, { z: 0, r: 0 },
  ]).length, 0);
});

test('selected land determines jaw grip and other enclosed steps receive radial clearance', () => {
  const feature = findRearGripFeatures(poly)[2];
  const result = buildRearGripStock(stock, feature);
  const jaw = computeWorkholdingGeometry(result);
  assert.equal(result.gripMode, 'OUTSIDE');
  assert.equal(jaw.jawNoseZ, -2);
  assert.equal(jaw.shoulderZ, -80);
  assert.ok(Math.abs(jaw.gripR - 15.01) < 0.001);
  for (const [z, expectedRadius] of [[-70, 12.25], [-50, 20.25], [-30, 15.01], [-5, 15.01]]) {
    const intervals = rasterizePolygonIntervalsAtZ(jaw.jawPolygon2D, z);
    assert.ok(intervals.length > 0, `jaw missing at Z${z}`);
    assert.ok(Math.abs(intervals[0].r0 - expectedRadius) < 0.01, `incorrect clearance at Z${z}`);
  }
  assert.deepEqual(stock.customStockPoly, poly);
});

test('different lands change jaw location and invalid or stale selections are rejected', () => {
  const [first, second] = findRearGripFeatures(poly);
  const a = buildRearGripStock(stock, first);
  const b = buildRearGripStock(stock, second);
  assert.ok(a.stickout > b.stickout);
  assert.ok(a.borePocketDepthMm! < b.borePocketDepthMm!);
  assert.throws(() => buildRearGripStock(stock, { ...first, radius: 99 }), /no longer available/);
  assert.throws(() => buildRearGripStock({ ...stock, customStockPoly: [] }, first), /no usable outline/);
});

test('jaw rounding leaves clearance at a tightly spaced shoulder', () => {
  const stepped = [
    { z: -50, r: 0 }, { z: -50, r: 26 },
    { z: -26.5672, r: 26.18 }, { z: -26.5672, r: 28 },
    { z: 0, r: 28 }, { z: 0, r: 0 },
  ];
  const selected = findRearGripFeatures(stepped)[0];
  const result = buildRearGripStock({ ...stock, od: 56, customStockPoly: stepped }, selected);
  const jaw = computeWorkholdingGeometry(result).jawPolygon2D;
  for (const z of [-26.5673, -26.5671, -26.55]) {
    const partR = rasterizePolygonIntervalsAtZ(stepped, z).at(-1)!.r1;
    const jawR = rasterizePolygonIntervalsAtZ(jaw, z)[0].r0;
    assert.ok(jawR >= partR + 0.24, `insufficient clearance at Z${z}`);
  }
});
