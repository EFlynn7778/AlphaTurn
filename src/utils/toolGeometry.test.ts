import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TOOLS, INSERT_CATALOG } from '../data/presets';
import type { IsoTool, InsertShapeCode } from '../types/cam';
import { computeTool2DGeometry, nominalIsoInsertThickness, resolveToolNoseGeometry, type Vec2D } from './toolGeometry';

const base: IsoTool = { ...DEFAULT_TOOLS[0], hand: 'R', tip: 3, kr: 95, nr: 0.2 };
const close = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);

function distanceToSegment(p: Vec2D, a: Vec2D, b: Vec2D): number {
  const dz = b.z - a.z;
  const dr = b.r - a.r;
  const t = Math.max(0, Math.min(1, ((p.z - a.z) * dz + (p.r - a.r) * dr) / (dz * dz + dr * dr)));
  return Math.hypot(p.z - a.z - t * dz, p.r - a.r - t * dr);
}

function inscribedRadius(poly: Vec2D[], center: Vec2D): number {
  return Math.min(...poly.map((p, i) => distanceToSegment(center, p, poly[(i + 1) % poly.length])));
}

function arcRadius(a: Vec2D, b: Vec2D, c: Vec2D): number {
  const ab = Math.hypot(a.z - b.z, a.r - b.r);
  const bc = Math.hypot(b.z - c.z, b.r - c.r);
  const ca = Math.hypot(c.z - a.z, c.r - a.r);
  const twiceArea = Math.abs((b.z - a.z) * (c.r - a.r) - (b.r - a.r) * (c.z - a.z));
  return ab * bc * ca / (2 * twiceArea);
}

test('turning insert IC stays independent of holder diameter for all standard shapes', () => {
  for (const shape of ['C', 'D', 'V', 'W', 'T', 'S'] as InsertShapeCode[]) {
    for (const category of ['OD_TURN', 'ID_BORE'] as const) {
      for (const shank of [6, 25]) {
        const tool: IsoTool = { ...base, category, shape, shank, ic: 4.76, tip: category === 'ID_BORE' ? 2 : 3 };
        const geom = computeTool2DGeometry(tool);
        assert.ok(geom.screwCenter);
        close(inscribedRadius(geom.insertPolygon, geom.screwCenter), tool.ic / 2);
      }
    }
  }
});

test('all indexed turning corners have the configured radius', () => {
  for (const [shape, corners] of [
    ['C', [0, 2]], ['D', [0, 2]], ['V', [0, 2]],
    ['W', [0, 2, 4]], ['T', [0, 1, 2]], ['S', [0, 1, 2, 3]],
  ] as Array<[InsertShapeCode, number[]]>) {
    for (const category of ['OD_TURN', 'ID_BORE'] as const) {
      const tool: IsoTool = { ...base, category, shape, ic: 9.525, nr: 0.8, tip: category === 'ID_BORE' ? 2 : 3 };
      const poly = computeTool2DGeometry(tool).insertPolygon;
      const segments = category === 'ID_BORE' ? 18 : 20;
      for (const corner of corners) {
        const start = corner * (segments + 1);
        close(arcRadius(poly[start], poly[start + segments / 2], poly[start + segments]), 0.8, 1e-7);
      }
    }
  }
});

test('round insert radius matches the selected IC on both OD and ID bars', () => {
  for (const category of ['OD_TURN', 'ID_BORE'] as const) {
    const tool: IsoTool = { ...base, category, shape: 'R', shank: 6, ic: 10, nr: 5, tip: category === 'ID_BORE' ? 2 : 3 };
    const geom = computeTool2DGeometry(tool);
    const nose = resolveToolNoseGeometry(tool);
    close(geom.noseRadius, 5);
    close(nose.noseRadius, 5);
    for (const p of geom.insertPolygon) close(Math.hypot(p.z - nose.noseCenterZ, p.r - nose.noseCenterR), 5);
  }
});

test('grooving widths and small corner radii match configured values across tool families', () => {
  for (const category of ['GROOVE', 'FACE_GROOVE', 'ID_BORE'] as const) {
    const tool: IsoTool = { ...base, category, shape: 'G', shank: 6, ic: 1.5, nr: 0.1 };
    for (const scale of [1, 2]) {
      const geom = computeTool2DGeometry(tool, scale);
      const values = geom.insertPolygon.map((p) => category === 'FACE_GROOVE' ? p.r : p.z);
      close(Math.max(...values) - Math.min(...values), 1.5 * scale);
      close(geom.noseRadius, 0.1 * scale);
    }
  }
});

test('small drills and specified U-drill insert IC are not silently enlarged or shrunk', () => {
  const drill: IsoTool = { ...base, category: 'DRILL', shape: 'DR', ic: 3, drillType: 'TWIST' };
  const geom = computeTool2DGeometry(drill);
  close(Math.max(...geom.insertPolygon.map((p) => p.r)) - Math.min(...geom.insertPolygon.map((p) => p.r)), 3);
  const indexable: IsoTool = { ...drill, shape: 'W', ic: 10, drillType: 'U_DRILL', uDrillInsertIc: 7.94 };
  const uGeom = computeTool2DGeometry(indexable);
  assert.ok(uGeom.screwCenter);
  close(inscribedRadius(uGeom.insertPolygon, uGeom.screwCenter), 7.94 / 2);
});

test('nose resolver reports the actual capped turning radius and follows datum offsets', () => {
  const tool: IsoTool = {
    ...base, shape: 'V', ic: 4.76, nr: 5,
    holderGeometry: { mode: 'PARAMETRIC', insertOffsetZMm: 1, tipOffsetRMm: 0.3 },
  };
  const geom = computeTool2DGeometry(tool);
  const nose = resolveToolNoseGeometry(tool);
  assert.ok(nose.noseRadius < tool.nr);
  close(nose.noseRadius, geom.noseRadius);
  for (const p of geom.insertPolygon.slice(0, 21)) {
    close(Math.hypot(p.z - nose.noseCenterZ, p.r - nose.noseCenterR), nose.noseRadius);
  }
});

test('CoroCut 0200-0002 catalog insert has the specified 0.2 mm corner radius', () => {
  const insert = INSERT_CATALOG.find((item) => item.code === 'N123E2-0200-0002-CM');
  assert.ok(insert);
  close(insert.ic, 2);
  close(insert.nr, 0.2);
});

test('3D insert thickness uses recognized ISO thickness codes, not the IC', () => {
  close(nominalIsoInsertThickness('CCMT 060204-PF')!, 2.38);
  close(nominalIsoInsertThickness('CCMT 04T102-PF')!, 1.98);
  close(nominalIsoInsertThickness('WCMX 050308')!, 3.18);
  close(nominalIsoInsertThickness('CNMG 120408-PM')!, 4.76);
  assert.equal(nominalIsoInsertThickness('16IR AG60'), undefined);
});
