import { rasterizePolygonIntervalsAtZ } from '../engine/materialRemovalEngine';
import type { SecondarySetupData, StockConfig } from '../types/cam';

type Point = { z: number; r: number };

export interface RearGripFeature {
  id: number;
  zStart: number;
  zEnd: number;
  radius: number;
}

export interface RearGripPreparation {
  sourceSetup: SecondarySetupData;
  stock: StockConfig;
  rearDatum: number;
  sourceDrawingSignature: string;
}

const END_CLEARANCE = 0.25;
const RADIAL_CLEARANCE = 0.25;
const AXIAL_CLEARANCE = 0.05;
const MAX_CLEARANCE_STEP = 0.5;
const MAX_CLEARANCE_STEPS = 4096;
const MIN_GRIP_LENGTH = 2;

/** Find cylindrical outside surfaces on the simulated, already-flipped blank. */
export function findRearGripFeatures(poly: Point[]): RearGripFeature[] {
  const features: RearGripFeature[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const zStart = Math.min(a.z, b.z);
    const zEnd = Math.min(Math.max(a.z, b.z) - END_CLEARANCE, -2);
    if (zEnd - (zStart + END_CLEARANCE) < MIN_GRIP_LENGTH ||
        Math.abs(a.r - b.r) > 0.02 || Math.min(a.r, b.r) < 1) continue;
    const intervals = rasterizePolygonIntervalsAtZ(poly, (zStart + zEnd) / 2);
    const outside = intervals[intervals.length - 1]?.r1;
    if (outside === undefined || Math.abs(outside - (a.r + b.r) / 2) > 0.03) continue;
    features.push({ id: i, zStart, zEnd: Math.max(a.z, b.z), radius: Math.max(a.r, b.r) });
  }
  return features.sort((a, b) => a.zStart - b.zStart);
}

/**
 * Generates a conceptual OD jaw. Only the chosen land touches the part; the remaining
 * enclosed outside profile receives radial clearance. Dimensions are not a fit certificate.
 */
export function buildRearGripStock(stock: StockConfig, feature: RearGripFeature): StockConfig {
  const poly = stock.customStockPoly;
  if (!poly || poly.length < 3) throw new Error('The simulated rear blank has no usable outline.');
  const actual = findRearGripFeatures(poly).find((candidate) =>
    candidate.id === feature.id &&
    Math.abs(candidate.zStart - feature.zStart) < 0.001 &&
    Math.abs(candidate.zEnd - feature.zEnd) < 0.001 &&
    Math.abs(candidate.radius - feature.radius) < 0.001
  );
  if (!actual) throw new Error('The selected grip surface is no longer available. Select it again.');

  const backZ = Math.min(...poly.map((point) => point.z));
  const contactStart = actual.zStart + END_CLEARANCE;
  const noseZ = Math.min(actual.zEnd - END_CLEARANCE, -2);
  const depth = noseZ - backZ;
  if (depth <= 0 || noseZ - contactStart < MIN_GRIP_LENGTH) {
    throw new Error('The selected surface is too short or too close to the rear face to grip.');
  }

  const gripR = actual.radius + 0.01;
  const jawLength = Math.max(32, Math.ceil(depth + 16));
  const chuckFaceZ = noseZ - jawLength;
  const vertices: Point[] = [];
  const add = (z: number, r: number) => {
    const point = { z: Number(z.toFixed(4)), r: Number(r.toFixed(4)) };
    const prev = vertices[vertices.length - 1];
    if (!prev || Math.abs(point.z - prev.z) > 0.0001 || Math.abs(point.r - prev.r) > 0.0001) {
      vertices.push(point);
    }
  };
  const baseR = Math.max(1, Math.min(gripR - 2, stock.od / 2 - 2));
  add(0, baseR);
  add(backZ - chuckFaceZ, baseR);

  const clearanceLength = contactStart - backZ;
  const steps = Math.min(MAX_CLEARANCE_STEPS, Math.max(1, Math.ceil(clearanceLength / MAX_CLEARANCE_STEP)));
  for (let i = 0; i < steps; i++) {
    const z1 = backZ + clearanceLength * i / steps;
    const z2 = backZ + clearanceLength * (i + 1) / steps;
    const low = Math.max(backZ, z1 - AXIAL_CLEARANCE);
    const high = Math.min(noseZ, z2 + AXIAL_CLEARANCE);
    let maxR = 0;
    for (const point of poly) {
      if (point.z >= low && point.z <= high) maxR = Math.max(maxR, point.r);
    }
    for (const z of [low, (low + high) / 2, high]) {
      const intervals = rasterizePolygonIntervalsAtZ(poly, z);
      if (!intervals.length) throw new Error('The enclosed blank has a gap; a jaw cannot be generated.');
      maxR = Math.max(maxR, intervals[intervals.length - 1].r1);
    }
    add(z1 - chuckFaceZ, maxR + RADIAL_CLEARANCE);
    add(z2 - chuckFaceZ, maxR + RADIAL_CLEARANCE);
  }
  add(contactStart - chuckFaceZ, gripR);
  add(noseZ - chuckFaceZ, gripR);

  const outerR = Math.max(stock.od / 2 + 12, ...vertices.map((p) => p.r + 12));
  add(jawLength, outerR);
  add(0, outerR);
  const pocketDepth = Number(depth.toFixed(3));
  return {
    ...stock,
    stickout: Number((-noseZ).toFixed(3)),
    gripMode: 'OUTSIDE',
    jawsId: 'jaws_custom',
    jawAnchor: 'custom_profile',
    borePocketDepthMm: pocketDepth,
    customJawProfile: {
      id: 'tpl_op20_soft_bored',
      name: `Op 20 OD Grip Ø${(gripR * 2).toFixed(2)}mm`,
      radialMode: 'ABSOLUTE_RADIUS',
      jawLengthMm: jawLength,
      jawWidthMm: Math.round(Math.max(16, Math.min(28, gripR * 0.65 + 6))),
      shoulderOffsetFromNoseMm: pocketDepth,
      gripRadiusOffsetOrAbsMm: Number(gripR.toFixed(4)),
      vertices,
    },
  };
}
