import assert from 'node:assert/strict';
import test from 'node:test';
import { PART_PRESETS, DEFAULT_TOOLS, DEFAULT_POST } from '../data/presets';
import { computeWorkholdingGeometry, validateWorkholdingSetup } from '../data/latheData';
import { compileCamProgram } from '../engine/camEngine';
import { backplotNcProgram } from '../engine/gcodeBackplotter';
import { createKitagawaJawGeometry } from './kitagawaJawGeometry';

const DEFAULT_STOCK = PART_PRESETS.stepped_shaft.stock;

test('B208 body and bore stay at drawing dimensions regardless of stock or custom jaw size', () => {
  for (const od of [20, 52, 100, 210]) {
    const stock = { ...DEFAULT_STOCK, chuckId: 'chuck_200_power', od, stockRunsThrough: true };
    const geometry = computeWorkholdingGeometry(stock);
    assert.equal(geometry.chuckOuterR * 2, 210);
    assert.equal(geometry.chuckBoreR * 2, 52);
    assert.equal(geometry.chuckFaceZ - geometry.chuckBackZ, 91);
    assert.equal(validateWorkholdingSetup(stock, geometry).some((w) => w.msg.includes('through-stock')), od > 52);
  }
  const custom = computeWorkholdingGeometry({
    ...DEFAULT_STOCK, chuckId: 'chuck_200_power', jawsId: 'jaws_custom',
    customJawProfile: {
      id: 'large', name: 'Large Jaw', radialMode: 'ABSOLUTE_RADIUS',
      jawLengthMm: 40, jawWidthMm: 35, shoulderOffsetFromNoseMm: 16,
      gripRadiusOffsetOrAbsMm: 30,
      vertices: [{ z: 0, r: 30 }, { z: 40, r: 30 }, { z: 40, r: 140 }, { z: 0, r: 140 }],
    },
  });
  assert.equal(custom.chuckOuterR, 105, 'top-jaw overhang must not enlarge the chuck');
});

test('HB08A1 retains its fixed physical profile across reachable selected lands', () => {
  for (const [jawAnchor, od, contactEnd, shoulderOffset] of [
    ['nose_grip', 52, -24, -51],
    ['step_2_shoulder', 100, -12, -24],
    ['step_1_shoulder', 150, 0, -12],
  ] as const) {
    const stock = { ...DEFAULT_STOCK, chuckId: 'chuck_200_power', jawsId: 'jaws_kitagawa_hb08a1',
      jawAnchor, od, length: 200, gripMode: 'OUTSIDE' as const, stockRunsThrough: false };
    const geometry = computeWorkholdingGeometry(stock);
    const radii = geometry.jawPolygon2D.map((point) => point.r);
    const zs = geometry.jawPolygon2D.map((point) => point.z);
    assert.equal(Math.max(...radii) - Math.min(...radii), 86);
    assert.equal(Math.max(...zs) - Math.min(...zs), 51);
    assert.equal(geometry.jawWidthMm, 35);
    assert.equal(geometry.clampLandEndZ - geometry.jawNoseZ, contactEnd);
    assert.equal(geometry.shoulderZ - geometry.jawNoseZ, shoulderOffset);
    assert.ok(geometry.jawPolygon2D.some((point) =>
      point.r === od / 2 && point.z === geometry.clampLandEndZ));
    assert.deepEqual(validateWorkholdingSetup(stock, geometry), []);
  }
});

test('SB08B1 pocket uses the physical blank and follows the specified bored depth', () => {
  const stock = { ...DEFAULT_STOCK, chuckId: 'chuck_200_power', jawsId: 'jaws_kitagawa_sb08b1',
    jawAnchor: 'bore_pocket', od: 52, gripMode: 'OUTSIDE' as const, stockRunsThrough: false };
  for (const borePocketDepthMm of [6, 16, 30]) {
    const geometry = computeWorkholdingGeometry({ ...stock, borePocketDepthMm });
    const radii = geometry.jawPolygon2D.map((point) => point.r);
    assert.equal(Math.max(...radii) - Math.min(...radii), 95);
    assert.equal(geometry.jawNoseZ - geometry.chuckFaceZ, 39);
    assert.equal(geometry.jawWidthMm, 35);
    assert.equal(geometry.jawNoseZ - geometry.shoulderZ, borePocketDepthMm);
    assert.equal(geometry.barBackZ, geometry.shoulderZ);
  }
  const invalid = { ...stock, borePocketDepthMm: 40 };
  assert.ok(validateWorkholdingSetup(invalid, computeWorkholdingGeometry(invalid))
    .some((warning) => warning.level === 'error' && warning.msg.includes('38 mm')));
});

test('impossible through-stock and hard-jaw steps are reported by both CAM and NC backplot', () => {
  const stock = { ...DEFAULT_STOCK, chuckId: 'chuck_200_power', od: 60, stockRunsThrough: true };
  for (const result of [
    compileCamProgram(stock, [], [], [], DEFAULT_TOOLS, DEFAULT_POST),
    backplotNcProgram('G21\nG00 X80 Z2', stock, DEFAULT_TOOLS, DEFAULT_POST),
  ]) {
    assert.ok(result.warnings.some((warning) => warning.level === 'error' && warning.msg.includes('52 mm')));
  }
  const impossible = { ...stock, od: 30, jawsId: 'jaws_kitagawa_hb08a1',
    jawAnchor: 'step_1_shoulder', stockRunsThrough: false };
  assert.ok(validateWorkholdingSetup(impossible, computeWorkholdingGeometry(impossible))
    .some((warning) => warning.msg.includes('centreline')));
  const short = { ...impossible, jawAnchor: 'nose_grip', length: 80, stickout: 70 };
  assert.ok(validateWorkholdingSetup(short, computeWorkholdingGeometry(short))
    .some((warning) => warning.msg.includes('too short to seat')));
});

test('Kitagawa gripping lands are circular and resize to the held stock on every selected step', () => {
  for (const [jawsId, jawAnchor, diameters] of [
    ['jaws_kitagawa_sb08b1', 'bore_pocket', [20, 52, 100]],
    ['jaws_kitagawa_hb08a1', 'nose_grip', [4, 20, 52]],
    ['jaws_kitagawa_hb08a1', 'step_2_shoulder', [62.002, 100]],
    ['jaws_kitagawa_hb08a1', 'step_1_shoulder', [98.002, 150]],
  ] as const) {
    for (const od of diameters) {
      const workholding = computeWorkholdingGeometry({
        ...DEFAULT_STOCK, chuckId: 'chuck_200_power', jawsId, jawAnchor, od,
        length: 250, stickout: 85.123, gripMode: 'OUTSIDE', stockRunsThrough: false,
      });
      const geometry = createKitagawaJawGeometry(workholding);
      const positions = geometry.getAttribute('position');
      const radius = od / 2;
      let curvedPoints = 0;
      let boreTriangles = 0;
      for (let i = 0; i < positions.count; i += 3) {
        const points = [0, 1, 2].map((offset) => ({
          x: positions.getX(i + offset),
          y: positions.getY(i + offset),
          z: positions.getZ(i + offset),
        }));
        const u = { x: points[1].x - points[0].x, y: points[1].y - points[0].y, z: points[1].z - points[0].z };
        const v = { x: points[2].x - points[0].x, y: points[2].y - points[0].y, z: points[2].z - points[0].z };
        assert.ok(
          (u.y * v.z - u.z * v.y) ** 2 +
          (u.z * v.x - u.x * v.z) ** 2 +
          (u.x * v.y - u.y * v.x) ** 2 > 1e-12,
          'collapsed bore/sector triangles must not create false mesh seams'
        );
        for (const point of points) {
          assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z));
          if (Math.abs(Math.hypot(point.x, point.y) - radius) < 0.0001 &&
              Math.abs(point.x) > 0.1 && point.y < radius - 0.001 &&
              point.z >= workholding.shoulderZ - 0.0001 &&
              point.z <= workholding.clampLandEndZ + 0.0001) curvedPoints++;
        }
        if (points.every((point) => Math.abs(Math.hypot(point.x, point.y) - radius) < 0.0001) &&
            Math.max(...points.map((point) => point.z)) > Math.min(...points.map((point) => point.z))) {
          const x = points.reduce((sum, point) => sum + point.x, 0) / 3;
          const y = points.reduce((sum, point) => sum + point.y, 0) / 3;
          assert.ok(Math.hypot(x, y) >= radius - 0.0021, 'bore mesh chord error must stay within 2 microns');
          assert.ok((u.y * v.z - u.z * v.y) * x + (u.z * v.x - u.x * v.z) * y < 0,
            'bore faces must point into the hole, not be inside-out');
          boreTriangles++;
        }
      }
      assert.ok(curvedPoints > 0, `${jawsId} ${jawAnchor} must have a curved Ø${od} gripping land`);
      assert.ok(boreTriangles > 0, 'test must exercise the cylindrical surface, not just its end points');
      assert.equal(geometry.boundingBox!.max.x - geometry.boundingBox!.min.x, 35);
      const normals = geometry.getAttribute('normal');
      assert.ok(Array.from(normals.array).every(Number.isFinite));
      geometry.dispose();
    }
  }
});

test('Kitagawa swept clearance includes the jaw width without changing the stock-sized bore', () => {
  const workholding = computeWorkholdingGeometry({
    ...DEFAULT_STOCK, chuckId: 'chuck_200_power', jawsId: 'jaws_kitagawa_sb08b1',
    jawAnchor: 'bore_pocket', od: 52, stockRunsThrough: false,
  });
  const outerRadius = Math.max(...workholding.jawPolygon2D.map((point) => point.r));
  assert.equal(Math.max(...workholding.jawCollisionPolygon2D!.map((point) => point.r)), Math.hypot(outerRadius, 17.5));
  assert.ok(workholding.jawCollisionPolygon2D!.some((point) => point.r === 26 && point.z === workholding.jawNoseZ));
});
