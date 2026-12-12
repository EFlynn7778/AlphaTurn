import {
  computeToolBackClearance,
  doesExternalToolMirrorZ,
  doesIdToolBackBore,
  resolveRearTurretToolMounting,
  resolveRequiredSpindleDir,
} from '../data/presets';
import {
  BLOCK_COLORS,
  computeWorkholdingGeometry,
  validateWorkholdingSetup,
  POST_CONCEPTS,
  WORK_MATERIALS,
} from '../data/latheData';
import {
  ArcGeometry,
  CamOperation,
  CamWarning,
  CompiledCamResult,
  CompiledLine,
  CustomPathMove,
  IsoTool,
  LeadMoveType,
  PostConfig,
  ProfileVertex,
  ResolvedProfile,
  ResolvedProfileSegment,
  SegmentMotionType,
  StockConfig,
  ToolCollisionInfo,
  ToolpathExtensionMode,
  ToolpathMoveType,
  ToolpathSegment,
} from '../types/cam';
import { computeTool2DGeometry, findBackTurningSegments, getDefaultHolderGeometryParams, resolveToolNoseGeometry } from '../utils/toolGeometry';
import { resolveOpToolStation } from '../utils/toolStation';
import {
  buildDexelCheckpointSession,
  buildFlippedOp20StockAndProfile,
  computeLiveWorkpieceState,
  DexelCheckpointSession,
  evaluateDexelSession,
  FlippedOp20Result,
  LiveWorkpieceResult,
  probeWorkpieceAtZ,
  RadialInterval,
  rasterizePolygonIntervalsAtZ,
  WorkpieceProbeSample,
} from './materialRemovalEngine';

export {
  buildDexelCheckpointSession,
  buildFlippedOp20StockAndProfile,
  computeLiveWorkpieceState,
  evaluateDexelSession,
  probeWorkpieceAtZ,
  rasterizePolygonIntervalsAtZ,
};
export type { DexelCheckpointSession, FlippedOp20Result, LiveWorkpieceResult, WorkpieceProbeSample };

export function dist2D(z1: number, r1: number, z2: number, r2: number): number {
  return Math.hypot(z2 - z1, r2 - r1);
}

export function classifyFanuc0tG71(profile: ResolvedProfile, isId: boolean) {
  let previous: { z: number; r: number } | undefined;
  let radialDirection = 0;
  let reversals = 0;
  let pockets = 0;
  let zReversal = false;
  const accept = (point: { z: number; r: number }) => {
    if (previous) {
      if (point.z > previous.z + 1e-5) zReversal = true;
      const dr = point.r - previous.r;
      const direction = Math.abs(dr) > 1e-5 ? Math.sign(dr) : 0;
      if (direction && radialDirection && direction !== radialDirection) {
        reversals++;
      }
      if (direction === (isId ? 1 : -1) && direction !== radialDirection) pockets++;
      if (direction) radialDirection = direction;
    }
    previous = point;
  };
  for (const seg of profile.segments) {
    accept({ z: seg.z1, r: seg.r1 });
    if (seg.arc) {
      const { startA, endA, cz, cr, r } = seg.arc;
      const lo = Math.min(startA, endA);
      const hi = Math.max(startA, endA);
      const extrema: number[] = [];
      for (let k = Math.ceil(lo / (Math.PI / 2)); k <= Math.floor(hi / (Math.PI / 2)); k++) {
        const a = k * Math.PI / 2;
        if (a > lo + 1e-9 && a < hi - 1e-9) extrema.push(a);
      }
      extrema.sort((a, b) => startA < endA ? a - b : b - a);
      for (const a of extrema) accept({ z: cz + r * Math.cos(a), r: cr + r * Math.sin(a) });
    }
    accept({ z: seg.z2, r: seg.r2 });
  }
  return { zReversal, type2: reversals > 0, pockets };
}

export function solveArcCenter(
  z1: number,
  r1: number,
  z2: number,
  r2: number,
  R: number,
  dir: 'CW' | 'CCW'
): ArcGeometry | null {
  const dz = z2 - z1;
  const dr = r2 - r1;
  const d = Math.hypot(dz, dr);
  if (d < 1e-6 || d > 2 * R + 1e-4) return null;
  const rClamped = Math.max(R, d * 0.5);
  const h = Math.sqrt(Math.max(0, rClamped * rClamped - d * 0.5 * (d * 0.5)));
  const mz = (z1 + z2) * 0.5;
  const mr = (r1 + r2) * 0.5;
  const nz = -dr / d;
  const nr = dz / d;
  const sign = dir === 'CCW' ? 1 : -1;
  const cz = mz + sign * h * nz;
  const cr = mr + sign * h * nr;
  const startA = Math.atan2(r1 - cr, z1 - cz);
  let endA = Math.atan2(r2 - cr, z2 - cz);
  if (dir === 'CCW') {
    while (endA <= startA) endA += Math.PI * 2;
  } else {
    while (endA >= startA) endA -= Math.PI * 2;
  }
  return { cz, cr, r: rClamped, startA, endA, ccw: dir === 'CCW' };
}

export function resolveProfile(rawVerts: ProfileVertex[]): ResolvedProfile {
  if (!rawVerts || rawVerts.length === 0) return { segments: [], poly: [] };
  const pts = rawVerts.map((v) => ({
    r: v.x * 0.5,
    x: v.x,
    z: v.z,
    type: (v.type || 'LINE') as SegmentMotionType,
    arcR: Number(v.arcR) || 0,
    corner: v.corner || 'NONE',
    cr: Number(v.cr) || 0,
  }));

  const expanded: Array<{ z: number; r: number; type: SegmentMotionType; arcR: number }> = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (
      i > 0 &&
      i < pts.length - 1 &&
      p.corner !== 'NONE' &&
      p.cr > 0 &&
      p.type === 'LINE' &&
      pts[i + 1].type === 'LINE'
    ) {
      const prev = pts[i - 1];
      const next = pts[i + 1];
      const v1z = prev.z - p.z;
      const v1r = prev.r - p.r;
      const v2z = next.z - p.z;
      const v2r = next.r - p.r;
      const l1 = Math.hypot(v1z, v1r);
      const l2 = Math.hypot(v2z, v2r);
      if (l1 > 1e-4 && l2 > 1e-4) {
        const u1z = v1z / l1;
        const u1r = v1r / l1;
        const u2z = v2z / l2;
        const u2r = v2r / l2;
        const dot = Math.max(-0.999, Math.min(0.999, u1z * u2z + u1r * u2r));
        const theta = Math.acos(dot);
        let setback = p.cr;
        if (p.corner === 'RADIUS') {
          setback = p.cr / Math.tan(theta * 0.5);
        }
        setback = Math.min(setback, l1 * 0.45, l2 * 0.45);
        const pA = {
          z: p.z + u1z * setback,
          r: p.r + u1r * setback,
          type: 'LINE' as SegmentMotionType,
          arcR: 0,
        };
        let segType: SegmentMotionType = 'LINE';
        let arcR = 0;
        if (p.corner === 'RADIUS' && theta > 0.02 && theta < Math.PI - 0.02) {
          const cross = -u1z * u2r - -u1r * u2z;
          segType = cross > 0 ? 'CCW' : 'CW';
          arcR = setback * Math.tan(theta * 0.5);
        }
        const pB = {
          z: p.z + u2z * setback,
          r: p.r + u2r * setback,
          type: segType,
          arcR,
        };
        expanded.push(pA, pB);
        continue;
      }
    }
    expanded.push({ z: p.z, r: p.r, type: p.type, arcR: p.arcR });
  }

  const segments: ResolvedProfileSegment[] = [];
  const poly: Array<{ z: number; r: number }> = [];
  if (expanded.length > 0) {
    poly.push({ z: expanded[0].z, r: expanded[0].r });
  }
  for (let i = 1; i < expanded.length; i++) {
    const a = expanded[i - 1];
    const b = expanded[i];
    if ((b.type === 'CW' || b.type === 'CCW') && b.arcR > 0) {
      const arc = solveArcCenter(a.z, a.r, b.z, b.r, b.arcR, b.type);
      if (arc) {
        segments.push({ z1: a.z, r1: a.r, z2: b.z, r2: b.r, type: b.type, arc });
        const steps = 16;
        for (let s = 1; s <= steps; s++) {
          const ang = arc.startA + (arc.endA - arc.startA) * (s / steps);
          poly.push({
            z: arc.cz + arc.r * Math.cos(ang),
            r: arc.cr + arc.r * Math.sin(ang),
          });
        }
        continue;
      }
    }
    segments.push({ z1: a.z, r1: a.r, z2: b.z, r2: b.r, type: 'LINE' });
    poly.push({ z: b.z, r: b.r });
  }
  return { segments, poly };
}

/** Maximum OD over a fully covered Z interval, including exact arc extrema. */
export function maxProfileDiameterInZRange(
  profile: ResolvedProfile,
  z1: number,
  z2: number
): number | undefined {
  const lo = Math.min(z1, z2);
  const hi = Math.max(z1, z2);
  const intervals: Array<[number, number]> = [];
  let maxRadius = -Infinity;

  for (const seg of profile.segments) {
    if (seg.arc) {
      const { startA, endA, cz, cr, r } = seg.arc;
      const aLo = Math.min(startA, endA);
      const aHi = Math.max(startA, endA);
      const angles = [startA, endA];
      const addPeriodic = (base: number, period: number) => {
        for (let k = Math.ceil((aLo - base) / period); k <= Math.floor((aHi - base) / period); k++) {
          angles.push(base + k * period);
        }
      };
      addPeriodic(0, Math.PI);
      addPeriodic(Math.PI / 2, Math.PI);
      for (const z of [lo, hi]) {
        const ratio = (z - cz) / r;
        if (ratio >= -1 && ratio <= 1) {
          const angle = Math.acos(ratio);
          addPeriodic(angle, Math.PI * 2);
          addPeriodic(-angle, Math.PI * 2);
        }
      }
      let segLo = Infinity;
      let segHi = -Infinity;
      for (const angle of angles) {
        const z = cz + r * Math.cos(angle);
        segLo = Math.min(segLo, z);
        segHi = Math.max(segHi, z);
        if (z >= lo - 1e-8 && z <= hi + 1e-8) {
          maxRadius = Math.max(maxRadius, cr + r * Math.sin(angle));
        }
      }
      if (segHi >= lo && segLo <= hi) intervals.push([Math.max(lo, segLo), Math.min(hi, segHi)]);
    } else {
      const segLo = Math.min(seg.z1, seg.z2);
      const segHi = Math.max(seg.z1, seg.z2);
      if (segHi < lo || segLo > hi) continue;
      const from = Math.max(lo, segLo);
      const to = Math.min(hi, segHi);
      intervals.push([from, to]);
      if (Math.abs(seg.z2 - seg.z1) < 1e-9) {
        maxRadius = Math.max(maxRadius, seg.r1, seg.r2);
      } else {
        for (const z of [from, to]) {
          const t = (z - seg.z1) / (seg.z2 - seg.z1);
          maxRadius = Math.max(maxRadius, seg.r1 + t * (seg.r2 - seg.r1));
        }
      }
    }
  }

  intervals.sort((a, b) => a[0] - b[0]);
  let covered = lo;
  for (const [from, to] of intervals) {
    if (from > covered + 1e-7) return undefined;
    covered = Math.max(covered, to);
  }
  return covered >= hi - 1e-7 && Number.isFinite(maxRadius) ? maxRadius * 2 : undefined;
}

export interface RadialOdRoughLane {
  /** Programmed Z (the tool's reference edge). */
  z: number;
  /** Z of the cutting edge that leads in the stepping direction. */
  lead: number;
  /** Z span whose stock this plunge removes. */
  zLo: number;
  zHi: number;
  targetDia: number;
  /** Stepping direction along Z: -1 toward the chuck, +1 toward the tailstock. */
  direction: 1 | -1;
  /** True when the contour under the leading edge, not another part of the tool, sets the depth. */
  leadExact: boolean;
  regionIndex: number;
  index: number;
}

export interface RadialOdRoughRegion {
  zMin: number;
  zMax: number;
  direction: 1 | -1;
}

export interface RadialOdRoughPlan {
  lanes: RadialOdRoughLane[];
  regions: RadialOdRoughRegion[];
  skippedSpans: number;
  /** Z where a turning insert had to stop because the contour drops behind a shoulder. */
  truncatedAtZ?: number;
}

export interface RadialOdRoughOptions {
  /** AUTO limits the cut to regions the turning tool cannot reach; CONTOUR covers the contour or Z range. */
  mode: 'AUTO' | 'CONTOUR';
  zDirection?: CamOperation['radialZDirection'];
  turret: 'REAR' | 'FRONT';
  turningTool?: IsoTool;
  minFreeAngleDeg?: number;
  axialStepMm?: number;
  allowXDia?: number;
  allowZ?: number;
  zStart?: number;
  zEnd?: number;
}

/** Keeps the leading edge an insignificant distance off a wall so the wall top does not set the depth. */
export const RADIAL_LEAD_EPS = 5e-4;

/** OD regions a forward turning tool cannot reach, continued down the contour to where it rises again. */
export function findInaccessibleOdRegions(
  profile: ResolvedProfile,
  turningTool: IsoTool | undefined,
  turret: 'REAR' | 'FRONT',
  minFreeAngleDeg = 2
): Array<{ zMin: number; zMax: number }> {
  if (
    !turningTool ||
    turningTool.category !== 'OD_TURN' ||
    doesExternalToolMirrorZ(turningTool, turret) ||
    profile.poly.length < 2
  ) {
    return [];
  }
  const clearance = Math.max(
    0,
    resolveToolNoseGeometry(turningTool, turret).rightFlankDeg - minFreeAngleDeg
  );
  const poly = profile.poly;
  const isSteep = (i: number) => {
    const dz = poly[i - 1].z - poly[i].z;
    const drop = poly[i - 1].r - poly[i].r;
    const angle = (Math.atan2(Math.max(0, drop), Math.max(0, dz)) * 180) / Math.PI;
    return dz >= -0.01 && drop > 1e-6 && angle > clearance + 0.5;
  };
  const regions: Array<{ zMin: number; zMax: number }> = [];
  let i = 1;
  while (i < poly.length) {
    if (!isSteep(i)) {
      i++;
      continue;
    }
    const first = i - 1;
    let last = i;
    while (last + 1 < poly.length && isSteep(last + 1)) last++;
    if (poly[first].r - poly[last].r >= 0.1) {
      let end = last;
      while (
        end + 1 < poly.length &&
        poly[end + 1].r <= poly[end].r + 1e-6 &&
        poly[end + 1].z <= poly[end].z + 0.01
      ) {
        end++;
      }
      if (poly[first].z - poly[end].z > 1e-3) {
        regions.push({ zMin: poly[end].z, zMax: poly[first].z });
      }
      i = end + 1;
    } else {
      i = last + 1;
    }
  }
  return regions;
}

/**
 * Splits a Z range of the contour where its radius changes between rising and falling, and gives each
 * piece the stepping direction that starts at its deep end. Flat pieces use the fallback direction.
 */
function splitRadialRegions(
  profile: ResolvedProfile,
  zMin: number,
  zMax: number,
  fallback: 1 | -1
): RadialOdRoughRegion[] {
  const clip = clipResolvedProfileToRegion(
    profile,
    { regionEnabled: true, regionZStart: zMax, regionZEnd: zMin } as CamOperation,
    false
  );
  const points: Array<{ z: number; r: number }> = [];
  for (const seg of clip.segments) {
    if (!points.length) points.push({ z: seg.z1, r: seg.r1 });
    if (seg.arc) {
      const { startA, endA, cz, cr, r } = seg.arc;
      const lo = Math.min(startA, endA);
      const hi = Math.max(startA, endA);
      const extrema: number[] = [];
      for (let k = Math.ceil(lo / (Math.PI / 2)); k <= Math.floor(hi / (Math.PI / 2)); k++) {
        const angle = (k * Math.PI) / 2;
        if (angle > lo + 1e-9 && angle < hi - 1e-9) extrema.push(angle);
      }
      extrema.sort((p, q) => (startA < endA ? p - q : q - p));
      for (const angle of extrema) {
        points.push({ z: cz + r * Math.cos(angle), r: cr + r * Math.sin(angle) });
      }
    }
    points.push({ z: seg.z2, r: seg.r2 });
  }
  if (points.length < 2 || points.some((p, i) => i > 0 && p.z > points[i - 1].z + 1e-5)) {
    return zMax - zMin > 1e-3 ? [{ zMin, zMax, direction: fallback }] : [];
  }
  const regions: RadialOdRoughRegion[] = [];
  let startZ = points[0].z;
  let trend = 0;
  const close = (endZ: number) => {
    if (startZ - endZ > 1e-3) {
      // Radius rising toward the chuck means the deep end is at the front, so step toward the chuck.
      regions.push({
        zMin: endZ,
        zMax: startZ,
        direction: trend > 0 ? -1 : trend < 0 ? 1 : fallback,
      });
    }
    startZ = endZ;
  };
  for (let i = 1; i < points.length; i++) {
    const dr = points[i].r - points[i - 1].r;
    const sign = Math.abs(dr) > 1e-6 ? Math.sign(dr) : 0;
    if (sign && trend && sign !== trend) {
      close(points[i - 1].z);
      trend = sign;
    } else if (sign) {
      trend = sign;
    }
  }
  close(points[points.length - 1].z);
  return regions;
}

/**
 * Plans X-direction roughing plunges for an OD grooving or turning tool. Each target is the highest
 * contour point under the whole cutting width, so no plunge can cut below the contour plus allowance.
 */
export function planRadialOdRoughing(
  profile: ResolvedProfile,
  tool: IsoTool,
  options: RadialOdRoughOptions
): RadialOdRoughPlan {
  const plan: RadialOdRoughPlan = { lanes: [], regions: [], skippedSpans: 0 };
  const isGroove = tool.category === 'GROOVE';
  if ((!isGroove && tool.category !== 'OD_TURN') || profile.poly.length < 2) return plan;
  const width = isGroove ? tool.ic : 0;
  if (isGroove && (!Number.isFinite(width) || width <= 0)) return plan;

  const mirrored = doesExternalToolMirrorZ(tool, options.turret);
  const handDirection: 1 | -1 = mirrored ? 1 : -1;
  const step = Math.max(
    0.2,
    Math.min(isGroove ? width : 50, options.axialStepMm ?? (isGroove ? width * 0.75 : 1))
  );
  const allowR = Math.max(0, options.allowXDia ?? 0) / 2;
  const allowZ = Math.max(0, options.allowZ ?? 0);
  const front = Math.max(...profile.poly.map((p) => p.z));
  const back = Math.min(...profile.poly.map((p) => p.z));
  // Beyond the front of the contour is open air; beyond its back end is unknown and never entered.
  const envelope = (zA: number, zB: number): number | undefined => {
    const lo = Math.min(zA, zB);
    const hi = Math.max(zA, zB);
    if (lo < back - 1e-6) return undefined;
    if (lo >= front) return 0;
    const dia = maxProfileDiameterInZRange(profile, lo, Math.min(hi, front));
    return dia === undefined ? undefined : dia / 2;
  };

  let ranges: Array<{ zMin: number; zMax: number }>;
  if (options.mode === 'AUTO') {
    ranges = findInaccessibleOdRegions(
      profile,
      options.turningTool,
      options.turret,
      options.minFreeAngleDeg
    );
  } else {
    const limits = [options.zStart, options.zEnd].filter(
      (z): z is number => z !== undefined && Number.isFinite(z)
    );
    const hi = limits.length === 2 ? Math.min(front, Math.max(...limits)) : front;
    const lo = limits.length === 2 ? Math.max(back, Math.min(...limits)) : back;
    ranges = hi - lo > 1e-3 ? [{ zMin: lo, zMax: hi }] : [];
  }
  // A grooving insert cuts on both sides, so each piece can start at its deep end. A turning insert
  // cuts toward one side only and keeps the direction its hand allows.
  for (const range of ranges) {
    plan.regions.push(
      ...(isGroove
        ? splitRadialRegions(profile, range.zMin, range.zMax, handDirection)
        : [{ ...range, direction: handDirection }])
    );
  }
  if (options.zDirection === 'NEGATIVE' || options.zDirection === 'POSITIVE') {
    const direction = options.zDirection === 'NEGATIVE' ? -1 : 1;
    plan.regions = plan.regions.map((region) => ({ ...region, direction }));
    plan.regions.sort((a, b) =>
      direction < 0 ? b.zMax - a.zMax : a.zMin - b.zMin
    );
  }

  // Counts every candidate position, so a gap in lane indices marks a position that was left out.
  let positionIndex = 0;
  plan.regions.forEach((region, regionIndex) => {
    const direction = region.direction;
    const zStart = direction > 0 ? region.zMin : region.zMax;
    const zEnd = direction > 0 ? region.zMax : region.zMin;
    const last = zEnd - direction * allowZ;
    if (direction * (last - zStart) <= 0.01) return;
    // Offset from the programmed reference edge to the edge that leads in this direction.
    const leadOffset = !isGroove
      ? 0
      : mirrored
      ? direction > 0 ? 0 : -width
      : direction > 0 ? width : 0;

    const targetAt = (lead: number) => {
      const reach = allowZ - RADIAL_LEAD_EPS;
      const leadZ = lead + direction * reach;
      const bladeTrail = lead - direction * width;
      // The wall allowance behind the tool may reach past the modeled contour; the tool itself may not.
      const trailZ =
        direction > 0
          ? Math.max(bladeTrail - reach, Math.min(back, bladeTrail))
          : bladeTrail + reach;
      return { envelopeR: envelope(leadZ, trailZ), leadR: envelope(leadZ, leadZ) };
    };
    const leads: number[] = [];
    let position = zStart + direction * (isGroove ? width : step);
    if (isGroove && allowZ > 0) {
      // Where the range starts against a wall, begin one wall allowance away from it.
      const clearOfWall = position + direction * allowZ;
      const here = targetAt(position).envelopeR;
      const there = targetAt(clearOfWall).envelopeR;
      if (here !== undefined && there !== undefined && there < here - 1e-6) position = clearOfWall;
    }
    while (direction * (last - position) > 0.01 && leads.length < 400) {
      leads.push(position);
      position += direction * step;
    }
    if (direction * (last - position) > 0.01) plan.skippedSpans++;
    leads.push(last);

    let deepestAllowed = -Infinity;
    for (const lead of leads) {
      const index = positionIndex++;
      const { envelopeR, leadR } = targetAt(lead);
      if (envelopeR === undefined || leadR === undefined) {
        plan.skippedSpans++;
        continue;
      }
      const leadExact = Math.abs(envelopeR - leadR) <= 1e-6;
      // A turning insert cannot drop behind material it has left standing.
      if (!isGroove && (!leadExact || envelopeR < deepestAllowed - 1e-6)) {
        plan.truncatedAtZ = lead;
        break;
      }
      deepestAllowed = Math.max(deepestAllowed, envelopeR);
      const trailEdge = lead - direction * (isGroove ? width : step);
      plan.lanes.push({
        z: lead - leadOffset,
        lead,
        zLo: Math.min(lead, trailEdge),
        zHi: Math.max(lead, trailEdge),
        targetDia: (envelopeR + allowR) * 2,
        direction,
        leadExact,
        regionIndex,
        index,
      });
    }
    positionIndex++;
  });

  return plan;
}

/**
 * Reverses an ordered `ProfileVertex[]` chain while preserving exact line/arc geometry
 * (`CW` <-> `CCW` and `arcR` transferred onto each reversed segment's destination vertex).
 */
export function reverseProfileVertices(vertices: ProfileVertex[]): ProfileVertex[] {
  if (vertices.length <= 1) return vertices.map((v) => ({ ...v }));
  const n = vertices.length - 1;
  const out: ProfileVertex[] = [];
  out.push({
    type: 'LINE',
    x: vertices[n].x,
    z: vertices[n].z,
    arcR: 0,
    corner: 'NONE',
    cr: 0,
  });
  for (let k = 1; k <= n; k++) {
    const dest = vertices[n - k];
    const origSeg = vertices[n - k + 1];
    const revType: SegmentMotionType =
      origSeg.type === 'CW' ? 'CCW' : origSeg.type === 'CCW' ? 'CW' : 'LINE';
    out.push({
      type: revType,
      x: dest.x,
      z: dest.z,
      arcR: revType === 'LINE' ? 0 : origSeg.arcR,
      corner: k < n ? dest.corner : 'NONE',
      cr: k < n ? dest.cr : 0,
      taperDeg: origSeg.taperDeg,
    });
  }
  return out;
}

/**
 * Reverses a `ResolvedProfile` so finishing passes can traverse a compensated contour back-to-front.
 */
export function reverseResolvedProfile(prof: ResolvedProfile): ResolvedProfile {
  if (prof.segments.length === 0) {
    return { segments: [], poly: [...prof.poly].reverse() };
  }
  const revSegs: ResolvedProfileSegment[] = [...prof.segments].reverse().map((seg) => ({
    z1: seg.z2,
    r1: seg.r2,
    z2: seg.z1,
    r2: seg.r1,
    type: seg.type === 'CW' ? 'CCW' : seg.type === 'CCW' ? 'CW' : 'LINE',
    arc: seg.arc
      ? {
          ...seg.arc,
          startA: seg.arc.endA,
          endA: seg.arc.startA,
          ccw: !seg.arc.ccw,
        }
      : undefined,
  }));
  return {
    segments: revSegs,
    poly: [...prof.poly].reverse(),
  };
}

/**
 * Derives parametric geometry fields (or Custom Path moves) for an operation from a user-selected
 * sketch chain. Contour operations (`OD_ROUGH`, `OD_FINISH`, `ID_ROUGH`, `ID_FINISH`) machine
 * `op.customChain` directly in `compileCamProgram`, while feature operations also sync their
 * coordinate bounds from the selected chain.
 */
export function deriveOpGeometryFromChain(
  op: CamOperation,
  chain: ProfileVertex[],
  stock: StockConfig,
  tool?: IsoTool
): Partial<CamOperation> {
  if (!chain || chain.length < 2) return {};
  const zs = chain.map((v) => v.z);
  const xs = chain.map((v) => v.x);
  const maxZ = Math.max(...zs);
  const minZ = Math.min(...zs);
  const maxX = Math.max(...xs);
  const minX = Math.min(...xs);
  const zSpan = maxZ - minZ;
  const xSpan = maxX - minX;

  // Front-most (+Z) and back-most (-Z) vertices for taper detection
  let vFront = chain[0];
  let vBack = chain[chain.length - 1];
  for (const v of chain) {
    if (v.z > vFront.z + 1e-4) vFront = v;
    if (v.z < vBack.z - 1e-4) vBack = v;
  }

  switch (op.type) {
    case 'OD_ROUGH':
    case 'OD_RADIAL_ROUGH':
    case 'OD_FINISH':
    case 'ID_ROUGH':
    case 'ID_FINISH':
      return {};

    case 'FACE': {
      const targetZ = Number(minZ.toFixed(3));
      const startZ =
        zSpan >= 0.05
          ? Number(maxZ.toFixed(3))
          : Number(Math.max(targetZ + Math.max(0.5, stock.faceAllow || 1.0), op.startZ ?? stock.faceAllow).toFixed(3));
      return {
        startZ,
        endZ: targetZ,
        startDia: Number((maxX > 0.5 ? maxX : stock.od).toFixed(3)),
        targetDia: Number(minX.toFixed(3)),
      };
    }

    case 'STRAIGHT_TURN': {
      if (zSpan > 0.05 && Math.abs(vBack.x - vFront.x) > 0.03 && chain.length === 2) {
        const halfTaperDeg = (Math.atan2((vBack.x - vFront.x) * 0.5, zSpan) * 180) / Math.PI;
        return {
          startZ: Number(maxZ.toFixed(3)),
          endZ: Number(minZ.toFixed(3)),
          startDia: Number(Math.max(stock.od, maxX).toFixed(3)),
          targetDia: Number(vFront.x.toFixed(3)),
          taperDeg: Number(halfTaperDeg.toFixed(3)),
        };
      }
      return {
        startZ: Number(maxZ.toFixed(3)),
        endZ: Number((zSpan > 0.05 ? minZ : op.endZ ?? minZ - 10).toFixed(3)),
        startDia: Number((xSpan > 0.25 ? maxX : Math.max(stock.od, maxX)).toFixed(3)),
        targetDia: Number(minX.toFixed(3)),
        taperDeg: 0,
      };
    }

    case 'OD_GROOVE': {
      const wTool = Math.max(0.5, tool?.ic || 3.0);
      return {
        zStart: Number(maxZ.toFixed(3)),
        width: Number(Math.max(wTool, zSpan > 0.05 ? zSpan : op.width ?? wTool).toFixed(3)),
        startDia: Number((xSpan > 0.25 ? maxX : stock.od).toFixed(3)),
        targetDia: Number(minX.toFixed(3)),
      };
    }

    case 'ID_GROOVE': {
      const wTool = Math.max(0.5, tool?.ic || 3.0);
      const patch: Partial<CamOperation> = {
        zStart: Number(maxZ.toFixed(3)),
        width: Number(Math.max(wTool, zSpan > 0.05 ? zSpan : op.width ?? wTool).toFixed(3)),
        targetDia: Number(maxX.toFixed(3)),
      };
      if (minX > 0.5 && xSpan > 0.25) {
        patch.startDia = Number(minX.toFixed(3));
        patch.pilotDia = Number(minX.toFixed(3));
      }
      return patch;
    }

    case 'FACE_GROOVE': {
      return {
        startDia: Number(maxX.toFixed(3)),
        targetDia: Number(minX.toFixed(3)),
        startZ: Number(maxZ.toFixed(3)),
        zStart: Number(maxZ.toFixed(3)),
        endZ: Number((zSpan > 0.1 ? minZ : op.endZ ?? maxZ - 5.0).toFixed(3)),
      };
    }

    case 'OD_THREAD':
    case 'ID_THREAD': {
      const isId = op.type === 'ID_THREAD';
      let taperDeg = op.threadTaperDeg ?? 0;
      if (zSpan > 0.5 && Math.abs(vBack.x - vFront.x) > 0.05 && chain.length === 2) {
        const radialDelta = isId ? (vFront.x - vBack.x) * 0.5 : (vBack.x - vFront.x) * 0.5;
        taperDeg = Number(((Math.atan2(radialDelta, zSpan) * 180) / Math.PI).toFixed(4));
      } else {
        taperDeg = 0;
      }
      return {
        zStart: Number(maxZ.toFixed(3)),
        endZ: Number(minZ.toFixed(3)),
        zEnd: Number(minZ.toFixed(3)),
        majorDia: Number((maxX > 0.5 ? maxX : op.majorDia ?? 24.0).toFixed(3)),
        threadTaperDeg: taperDeg,
      };
    }

    case 'CENTER_DRILL': {
      const patch: Partial<CamOperation> = {
        endZ: Number(minZ.toFixed(3)),
      };
      if (zSpan > 0.2) {
        patch.startZ = Number((maxZ + 2.0).toFixed(3));
      }
      if (op.cycle === 'COUNTERSINK_DIA' && maxX >= 1.0) {
        patch.targetDia = Number(maxX.toFixed(3));
      }
      return patch;
    }

    case 'DRILL': {
      const patch: Partial<CamOperation> = {
        endZ: Number(minZ.toFixed(3)),
      };
      if (zSpan > 0.2) {
        patch.startZ = Number((maxZ + 2.0).toFixed(3));
      }
      return patch;
    }

    case 'TAP': {
      const patch: Partial<CamOperation> = {
        endZ: Number(minZ.toFixed(3)),
      };
      if (zSpan > 0.2) {
        patch.startZ = Number((maxZ + 3.0).toFixed(3));
      }
      if (maxX >= 2.0) {
        patch.majorDia = Number(maxX.toFixed(3));
      }
      return patch;
    }

    case 'PART_OFF': {
      return {
        zCut: Number(minZ.toFixed(3)),
        startDia: Number((xSpan > 0.5 ? maxX : stock.od).toFixed(3)),
        endDia: Number((xSpan > 0.5 ? minX : op.endDia ?? 0).toFixed(3)),
      };
    }

    case 'CUSTOM_PATH': {
      const resolved = resolveProfile(chain);
      if (resolved.segments.length === 0) return {};
      const firstSeg = resolved.segments[0];
      const lastSeg = resolved.segments[resolved.segments.length - 1];
      const moves: CustomPathMove[] = [];
      const approachX = Number(Math.max(0, firstSeg.r1 * 2 + 2.0).toFixed(3));
      const approachZ = Number((firstSeg.z1 + 2.0).toFixed(3));
      moves.push({
        id: 'cm_app',
        kind: 'RAPID',
        x: approachX,
        z: approachZ,
      });
      moves.push({
        id: 'cm_entry',
        kind: 'FEED',
        x: Number((firstSeg.r1 * 2).toFixed(3)),
        z: Number(firstSeg.z1.toFixed(3)),
      });
      resolved.segments.forEach((seg, idx) => {
        if ((seg.type === 'CW' || seg.type === 'CCW') && seg.arc) {
          moves.push({
            id: `cm_seg_${idx + 1}`,
            kind: seg.type,
            x: Number((seg.r2 * 2).toFixed(3)),
            z: Number(seg.z2.toFixed(3)),
            r: Number(seg.arc.r.toFixed(3)),
          });
        } else {
          moves.push({
            id: `cm_seg_${idx + 1}`,
            kind: 'FEED',
            x: Number((seg.r2 * 2).toFixed(3)),
            z: Number(seg.z2.toFixed(3)),
          });
        }
      });
      moves.push({
        id: 'cm_ret',
        kind: 'RAPID',
        x: Number(Math.max(stock.od + 4, lastSeg.r2 * 2 + 4).toFixed(3)),
        z: Number((Math.max(firstSeg.z1, lastSeg.z2) + 3.0).toFixed(3)),
      });
      return { customMoves: moves };
    }

    default:
      return {};
  }
}

/**
 * Extends a resolved contour profile ahead of its start vertex (`startExtMm`) and/or
 * past its end vertex (`endExtMm`) either tangentially along the entry/exit segment
 * or axially along the spindle Z axis (`+Z` at entry, `-Z` at exit).
 */
export function extendResolvedProfile(
  base: ResolvedProfile,
  startExtMm: number,
  endExtMm: number,
  mode: ToolpathExtensionMode = 'TANGENTIAL',
  opts?: { minR?: number; maxR?: number }
): ResolvedProfile {
  const sExt = Math.max(0, Number(startExtMm) || 0);
  const eExt = Math.max(0, Number(endExtMm) || 0);
  if (base.segments.length === 0 || (sExt <= 1e-4 && eExt <= 1e-4)) {
    return base;
  }

  const minR = opts?.minR ?? 0;
  const maxR = opts?.maxR ?? Infinity;
  const segs: ResolvedProfileSegment[] = [...base.segments];
  const poly: Array<{ z: number; r: number }> = [...base.poly];

  if (sExt > 1e-4) {
    const first = segs[0];
    let z0: number;
    let r0: number;
    if (mode === 'AXIAL') {
      z0 = first.z1 + sExt;
      r0 = Math.max(minR, Math.min(maxR, first.r1));
    } else {
      let tz = -1;
      let tr = 0;
      if (first.arc) {
        const s = first.arc.ccw ? 1 : -1;
        tz = -s * Math.sin(first.arc.startA);
        tr = s * Math.cos(first.arc.startA);
      } else {
        const dz = first.z2 - first.z1;
        const dr = first.r2 - first.r1;
        const len = Math.hypot(dz, dr);
        if (len > 1e-6) {
          tz = dz / len;
          tr = dr / len;
        }
      }
      z0 = first.z1 - tz * sExt;
      r0 = Math.max(minR, Math.min(maxR, first.r1 - tr * sExt));
      // If radial clamping collapsed a vertical segment at minR/maxR, extend axially in +Z
      if (Math.hypot(z0 - first.z1, r0 - first.r1) < 1e-4) {
        z0 = first.z1 + sExt;
        r0 = first.r1;
      }
    }
    segs.unshift({ z1: z0, r1: r0, z2: first.z1, r2: first.r1, type: 'LINE' });
    poly.unshift({ z: z0, r: r0 });
  }

  if (eExt > 1e-4) {
    const last = segs[segs.length - 1];
    let z3: number;
    let r3: number;
    if (mode === 'AXIAL') {
      z3 = last.z2 - eExt;
      r3 = Math.max(minR, Math.min(maxR, last.r2));
    } else {
      let tz = -1;
      let tr = 0;
      if (last.arc) {
        const s = last.arc.ccw ? 1 : -1;
        tz = -s * Math.sin(last.arc.endA);
        tr = s * Math.cos(last.arc.endA);
      } else {
        const dz = last.z2 - last.z1;
        const dr = last.r2 - last.r1;
        const len = Math.hypot(dz, dr);
        if (len > 1e-6) {
          tz = dz / len;
          tr = dr / len;
        }
      }
      z3 = last.z2 + tz * eExt;
      r3 = Math.max(minR, Math.min(maxR, last.r2 + tr * eExt));
      if (Math.hypot(z3 - last.z2, r3 - last.r2) < 1e-4) {
        z3 = last.z2 - eExt;
        r3 = last.r2;
      }
    }
    segs.push({ z1: last.z2, r1: last.r2, z2: z3, r2: r3, type: 'LINE' });
    poly.push({ z: z3, r: r3 });
  }

  return { segments: segs, poly };
}

/**
 * Clips a resolved contour profile to an axial `[zEnd, zStart]` and radial `[xMin/2, xMax/2]` machining region,
 * analytically preserving native `CW`/`CCW` `ArcGeometry` (`G02`/`G03`) instead of chord-linearizing arcs.
 */
export function clipResolvedProfileToRegion(
  base: ResolvedProfile,
  op: CamOperation,
  isIdBore: boolean
): ResolvedProfile {
  if (!op.regionEnabled || base.segments.length === 0) return base;

  const hasZStart = op.regionZStart !== undefined && Number.isFinite(op.regionZStart);
  const hasZEnd = op.regionZEnd !== undefined && Number.isFinite(op.regionZEnd);
  const zA = hasZStart ? Number(op.regionZStart) : Infinity;
  const zB = hasZEnd ? Number(op.regionZEnd) : -Infinity;
  const zHi = Math.max(zA, zB);
  const zLo = Math.min(zA, zB);

  const rMin =
    op.regionXMin !== undefined && Number.isFinite(op.regionXMin)
      ? Math.max(0, Number(op.regionXMin) * 0.5)
      : 0;
  const rMax =
    op.regionXMax !== undefined && Number.isFinite(op.regionXMax)
      ? Math.max(rMin + 0.05, Number(op.regionXMax) * 0.5)
      : Infinity;

  const clampR = (r: number) =>
    isIdBore ? Math.min(rMax, Math.max(0, r)) : Math.max(rMin, r);

  const segs: ResolvedProfileSegment[] = [];
  const appendSeg = (s: ResolvedProfileSegment) => {
    if (Math.hypot(s.z2 - s.z1, s.r2 - s.r1) < 1e-4 && !s.arc) return;
    if (s.arc && Math.abs(s.arc.endA - s.arc.startA) * s.arc.r < 1e-4) return;
    const prev = segs[segs.length - 1];
    if (prev && Math.hypot(s.z1 - prev.z2, s.r1 - prev.r2) > 1e-3) {
      segs.push({
        z1: prev.z2,
        r1: prev.r2,
        z2: s.z1,
        r2: s.r1,
        type: 'LINE',
      });
    }
    segs.push(s);
  };

  const pushClippedLine = (z1: number, r1: number, z2: number, r2: number) => {
    const segMinZ = Math.min(z1, z2);
    const segMaxZ = Math.max(z1, z2);
    if (segMaxZ < zLo - 1e-4 || segMinZ > zHi + 1e-4) return;

    const dz = z2 - z1;
    let t0 = 0;
    let t1 = 1;
    if (Math.abs(dz) > 1e-6) {
      if (z1 > zHi) t0 = Math.max(t0, (zHi - z1) / dz);
      if (z1 < zLo) t0 = Math.max(t0, (zLo - z1) / dz);
      if (z2 > zHi) t1 = Math.min(t1, (zHi - z1) / dz);
      if (z2 < zLo) t1 = Math.min(t1, (zLo - z1) / dz);
    } else if (z1 < zLo - 1e-4 || z1 > zHi + 1e-4) {
      return;
    }
    if (t1 < t0 - 1e-5) return;
    t0 = Math.max(0, Math.min(1, t0));
    t1 = Math.max(0, Math.min(1, t1));

    const za = z1 + dz * t0;
    const raRaw = r1 + (r2 - r1) * t0;
    const zb = z1 + dz * t1;
    const rbRaw = r1 + (r2 - r1) * t1;

    if (!isIdBore && raRaw > rMax + 1e-3 && rbRaw > rMax + 1e-3) return;
    if (isIdBore && raRaw < rMin - 1e-3 && rbRaw < rMin - 1e-3) return;

    // Collect radial boundary split parameters u in [0, 1] along (za, raRaw) -> (zb, rbRaw)
    const drRaw = rbRaw - raRaw;
    const uCuts = [0, 1];
    if (Math.abs(drRaw) > 1e-6) {
      for (const rBound of [rMin, rMax]) {
        if (!Number.isFinite(rBound)) continue;
        const u = (rBound - raRaw) / drRaw;
        if (u > 1e-4 && u < 1 - 1e-4) uCuts.push(u);
      }
    }
    uCuts.sort((a, b) => a - b);

    for (let i = 0; i < uCuts.length - 1; i++) {
      const uA = uCuts[i];
      const uB = uCuts[i + 1];
      if (uB - uA < 1e-5) continue;
      const uMid = 0.5 * (uA + uB);
      const rMid = raRaw + drRaw * uMid;
      if (!isIdBore && rMid > rMax + 1e-3) continue;
      if (isIdBore && rMid < rMin - 1e-3) continue;

      const zSubA = za + (zb - za) * uA;
      const rSubA = clampR(raRaw + drRaw * uA);
      const zSubB = za + (zb - za) * uB;
      const rSubB = clampR(raRaw + drRaw * uB);
      appendSeg({
        z1: zSubA,
        r1: rSubA,
        z2: zSubB,
        r2: rSubB,
        type: 'LINE',
      });
    }
  };

  const addAngleRoots = (
    startA: number,
    dA: number,
    candAngles: number[],
    uOut: number[]
  ) => {
    if (Math.abs(dA) < 1e-7) return;
    const aMin = Math.min(startA, startA + dA);
    const aMax = Math.max(startA, startA + dA);
    for (const rawAng of candAngles) {
      for (let k = -2; k <= 2; k++) {
        const ang = rawAng + k * Math.PI * 2;
        if (ang > aMin + 1e-5 && ang < aMax - 1e-5) {
          const u = (ang - startA) / dA;
          if (u > 1e-4 && u < 1 - 1e-4) uOut.push(u);
        }
      }
    }
  };

  for (const seg of base.segments) {
    if (seg.arc && (seg.type === 'CW' || seg.type === 'CCW') && seg.arc.r > 1e-4) {
      const { cz, cr, r: R, startA, endA } = seg.arc;
      const dA = endA - startA;
      const uSplits: number[] = [0, 1];

      for (const zBound of [zLo, zHi]) {
        if (!Number.isFinite(zBound)) continue;
        const c = (zBound - cz) / R;
        if (Math.abs(c) < 1 - 1e-7) {
          const ac = Math.acos(c);
          addAngleRoots(startA, dA, [ac, -ac], uSplits);
        }
      }
      for (const rBound of [rMin, rMax]) {
        if (!Number.isFinite(rBound)) continue;
        const s = (rBound - cr) / R;
        if (Math.abs(s) < 1 - 1e-7) {
          const as = Math.asin(s);
          addAngleRoots(startA, dA, [as, Math.PI - as], uSplits);
        }
      }

      uSplits.sort((a, b) => a - b);
      const uniqueU: number[] = [uSplits[0]];
      for (let i = 1; i < uSplits.length; i++) {
        if (uSplits[i] - uniqueU[uniqueU.length - 1] > 1e-4) {
          uniqueU.push(uSplits[i]);
        }
      }

      for (let i = 0; i < uniqueU.length - 1; i++) {
        const u0 = uniqueU[i];
        const u1 = uniqueU[i + 1];
        const a0 = startA + dA * u0;
        const a1 = startA + dA * u1;
        const aMid = 0.5 * (a0 + a1);
        const zMid = cz + R * Math.cos(aMid);
        const rMid = cr + R * Math.sin(aMid);

        if (zMid < zLo - 1e-3 || zMid > zHi + 1e-3) continue;
        if (!isIdBore && rMid > rMax + 1e-3) continue;
        if (isIdBore && rMid < rMin - 1e-3) continue;

        const zSub0 = cz + R * Math.cos(a0);
        const rSub0 = cr + R * Math.sin(a0);
        const zSub1 = cz + R * Math.cos(a1);
        const rSub1 = cr + R * Math.sin(a1);

        const insideFloor = isIdBore ? rMid <= rMax + 1e-4 : rMid >= rMin - 1e-4;
        if (insideFloor) {
          appendSeg({
            z1: zSub0,
            r1: clampR(rSub0),
            z2: zSub1,
            r2: clampR(rSub1),
            type: seg.type,
            arc: {
              cz,
              cr,
              r: R,
              startA: a0,
              endA: a1,
              ccw: seg.arc.ccw,
            },
          });
        } else {
          appendSeg({
            z1: zSub0,
            r1: clampR(rSub0),
            z2: zSub1,
            r2: clampR(rSub1),
            type: 'LINE',
          });
        }
      }
    } else {
      pushClippedLine(seg.z1, seg.r1, seg.z2, seg.r2);
    }
  }

  if (segs.length === 0) return { segments: [], poly: [] };

  const poly: Array<{ z: number; r: number }> = [{ z: segs[0].z1, r: segs[0].r1 }];
  for (const s of segs) {
    if (s.arc) {
      const steps = 16;
      for (let k = 1; k <= steps; k++) {
        const ang = s.arc.startA + (s.arc.endA - s.arc.startA) * (k / steps);
        poly.push({
          z: s.arc.cz + s.arc.r * Math.cos(ang),
          r: s.arc.cr + s.arc.r * Math.sin(ang),
        });
      }
    } else {
      const last = poly[poly.length - 1];
      if (!last || Math.hypot(s.z2 - last.z, s.r2 - last.r) > 1e-5) {
        poly.push({ z: s.z2, r: s.r2 });
      }
    }
  }

  return { segments: segs, poly };
}

export function buildContourLeadInSegment(
  firstSeg: ResolvedProfileSegment,
  leadType: LeadMoveType | undefined,
  leadLenMm: number,
  isIdBore: boolean,
  minClearR = 0.5
): ResolvedProfileSegment | null {
  if (!leadType || leadType === 'NONE' || leadLenMm <= 0.05) return null;
  const L = Math.max(0.25, leadLenMm);
  const z1 = firstSeg.z1;
  const r1 = firstSeg.r1;

  if (leadType === 'LINEAR_45') {
    const d = L * Math.SQRT1_2;
    const z0 = z1 + d;
    const r0 = isIdBore ? Math.max(minClearR, r1 - d) : r1 + d;
    return { z1: z0, r1: r0, z2: z1, r2: r1, type: 'LINE' };
  }

  // TANGENT_ARC: quarter-circle arc tangent to firstSeg at (z1, r1)
  let tz = -1;
  let tr = 0;
  if (firstSeg.arc) {
    const s = firstSeg.arc.ccw ? 1 : -1;
    tz = -s * Math.sin(firstSeg.arc.startA);
    tr = s * Math.cos(firstSeg.arc.startA);
  } else {
    const dz = firstSeg.z2 - firstSeg.z1;
    const dr = firstSeg.r2 - firstSeg.r1;
    const len = Math.hypot(dz, dr);
    if (len > 1e-5) {
      tz = dz / len;
      tr = dr / len;
    }
  }

  // Choose outward unit normal pointing away from material (+r for OD, -r for ID, +z on pure radial face)
  let nz = -tr;
  let nr = tz;
  const wantRSign = isIdBore ? -1 : 1;
  if (Math.abs(nr) > 1e-3) {
    if (nr * wantRSign < 0) {
      nz = -nz;
      nr = -nr;
    }
  } else if (nz < 0) {
    nz = -nz;
    nr = -nr;
  }

  const rArc = isIdBore ? Math.min(L, Math.max(0.25, (r1 - minClearR) * 0.85)) : L;
  const z0 = z1 + (nz - tz) * rArc;
  const r0 = Math.max(isIdBore ? minClearR : 0, r1 + (nr - tr) * rArc);
  const cross = tz * nr - tr * nz; // < 0 => CW, > 0 => CCW in (z, r)
  const dir: 'CW' | 'CCW' = cross >= 0 ? 'CCW' : 'CW';
  const arc = solveArcCenter(z0, r0, z1, r1, rArc, dir);
  if (!arc) {
    const d = rArc * Math.SQRT1_2;
    return {
      z1: z1 + d,
      r1: isIdBore ? Math.max(minClearR, r1 - d) : r1 + d,
      z2: z1,
      r2: r1,
      type: 'LINE',
    };
  }
  return { z1: z0, r1: r0, z2: z1, r2: r1, type: dir, arc };
}

export function buildContourLeadOutSegment(
  lastSeg: ResolvedProfileSegment,
  leadType: LeadMoveType | undefined,
  leadLenMm: number,
  isIdBore: boolean,
  shoulderBlockedAhead: boolean,
  minClearR = 0.5
): ResolvedProfileSegment | null {
  if (!leadType || leadType === 'NONE' || leadLenMm <= 0.05) return null;
  const L = Math.max(0.25, leadLenMm);
  const z2 = lastSeg.z2;
  const r2 = lastSeg.r2;

  if (leadType === 'LINEAR_45' || shoulderBlockedAhead) {
    const d = L * Math.SQRT1_2;
    const z3 = z2 + d;
    const r3 = isIdBore ? Math.max(minClearR, r2 - d) : r2 + d;
    return { z1: z2, r1: r2, z2: z3, r2: r3, type: 'LINE' };
  }

  let tz = -1;
  let tr = 0;
  if (lastSeg.arc) {
    const s = lastSeg.arc.ccw ? 1 : -1;
    tz = -s * Math.sin(lastSeg.arc.endA);
    tr = s * Math.cos(lastSeg.arc.endA);
  } else {
    const dz = lastSeg.z2 - lastSeg.z1;
    const dr = lastSeg.r2 - lastSeg.r1;
    const len = Math.hypot(dz, dr);
    if (len > 1e-5) {
      tz = dz / len;
      tr = dr / len;
    }
  }

  let nz = -tr;
  let nr = tz;
  const wantRSign = isIdBore ? -1 : 1;
  if (Math.abs(nr) > 1e-3) {
    if (nr * wantRSign < 0) {
      nz = -nz;
      nr = -nr;
    }
  } else if (nz < 0) {
    nz = -nz;
    nr = -nr;
  }

  const rArc = isIdBore ? Math.min(L, Math.max(0.25, (r2 - minClearR) * 0.85)) : L;
  const z3 = z2 + (nz + tz) * rArc;
  const r3 = Math.max(isIdBore ? minClearR : 0, r2 + (nr + tr) * rArc);
  const cross = tz * nr - tr * nz; // tangent t turning toward +n: cross > 0 => CCW, cross < 0 => CW
  const dir: 'CW' | 'CCW' = cross >= 0 ? 'CCW' : 'CW';
  const arc = solveArcCenter(z2, r2, z3, r3, rArc, dir);
  if (!arc) {
    const d = rArc * Math.SQRT1_2;
    return {
      z1: z2,
      r1: r2,
      z2: z2 + d,
      r2: isIdBore ? Math.max(minClearR, r2 - d) : r2 + d,
      type: 'LINE',
    };
  }
  return { z1: z2, r1: r2, z2: z3, r2: r3, type: dir, arc };
}

function simplifyPolylineDP(
  pts: Array<{ z: number; r: number }>,
  tol: number
): Array<{ z: number; r: number }> {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    if (last <= first + 1) continue;
    const pA = pts[first];
    const pB = pts[last];
    const dz = pB.z - pA.z;
    const dr = pB.r - pA.r;
    const lenSq = dz * dz + dr * dr;

    let maxDistSq = -1;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const p = pts[i];
      let dSq: number;
      if (lenSq < 1e-10) {
        dSq = (p.z - pA.z) ** 2 + (p.r - pA.r) ** 2;
      } else {
        const t = Math.max(0, Math.min(1, ((p.z - pA.z) * dz + (p.r - pA.r) * dr) / lenSq));
        const projZ = pA.z + t * dz;
        const projR = pA.r + t * dr;
        dSq = (p.z - projZ) ** 2 + (p.r - projR) ** 2;
      }
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        index = i;
      }
    }

    if (maxDistSq > tol * tol && index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const out: Array<{ z: number; r: number }> = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

function sameProfileSegments(a: ResolvedProfile, b: ResolvedProfile): boolean {
  if (a.segments.length !== b.segments.length) return false;
  const same = (x: number, y: number) => Math.abs(x - y) < 1e-8;
  return a.segments.every((s, i) => {
    const t = b.segments[i];
    if (s.type !== t.type || !same(s.z1, t.z1) || !same(s.r1, t.r1) ||
        !same(s.z2, t.z2) || !same(s.r2, t.r2)) return false;
    if (!s.arc || !t.arc) return !s.arc && !t.arc;
    return s.arc.ccw === t.arc.ccw &&
      same(s.arc.cz, t.arc.cz) && same(s.arc.cr, t.arc.cr) &&
      same(s.arc.r, t.arc.r) && same(s.arc.startA, t.arc.startA) &&
      same(s.arc.endA, t.arc.endA);
  });
}

export interface CutterSafeProfileResult {
  profile: ResolvedProfile;
  hasInterference: boolean;
  maxUncutDepth: number;
  uncutAreaMm2: number;
  uncutZ: number;
  uncutR: number;
}

/**
 * Approximates a cutter-geometry toolpath envelope
 * for any turning, profiling, grooving, or boring tool (`tool`) against a target contour (`resolved`).
 * using the insert polygon, nose radius, and flank geometry.
 */
/**
 * Computes an analytical 2D normal-offset + Tool Nose Radius Compensated contour for profiles containing
 * reachable reverse-Z radial undercuts / back-chamfers (which a 1D single-valued Z-heightmap would collapse).
 */
function compute2DUndercutOffsetProfile(
  resolved: ResolvedProfile,
  options: {
    allowR: number;
    allowZ: number;
    nrSigned: number;
    czShift: number;
    crShift: number;
    isIdBore: boolean;
    minBoreR: number;
  }
): ResolvedProfile {
  const { allowR, allowZ, nrSigned, czShift, crShift, isIdBore, minBoreR } = options;
  const clampR = (r: number) => (isIdBore ? Math.max(minBoreR, r) : Math.max(0, r));

  const segNormalAt = (seg: ResolvedProfileSegment, atEnd: boolean): { nz: number; nr: number } => {
    let tz: number;
    let tr: number;
    if (seg.arc) {
      const ang = atEnd ? seg.arc.endA : seg.arc.startA;
      const sign = seg.arc.endA >= seg.arc.startA ? 1 : -1;
      tz = -Math.sin(ang) * sign;
      tr = Math.cos(ang) * sign;
    } else {
      const dz = seg.z2 - seg.z1;
      const dr = seg.r2 - seg.r1;
      const len = Math.hypot(dz, dr) || 1;
      tz = dz / len;
      tr = dr / len;
    }
    return isIdBore ? { nz: -tr, nr: tz } : { nz: tr, nr: -tz };
  };

  const offsetSegs: ResolvedProfileSegment[] = [];
  for (const seg of resolved.segments) {
    if (seg.arc && (seg.type === 'CW' || seg.type === 'CCW') && seg.arc.r > 1e-4) {
      const midA = 0.5 * (seg.arc.startA + seg.arc.endA);
      const rMid = seg.arc.cr + seg.arc.r * Math.sin(midA);
      const isConvexTowardsTool = isIdBore ? rMid < seg.arc.cr : rMid > seg.arc.cr;
      const nMid = segNormalAt(seg, false);
      const dAllow = Math.hypot(allowZ * nMid.nz, allowR * nMid.nr);
      const rNew = isConvexTowardsTool
        ? seg.arc.r + dAllow + nrSigned
        : seg.arc.r - dAllow - nrSigned;
      if (rNew > 0.05) {
        const czNew = seg.arc.cz - czShift;
        const crNew = seg.arc.cr - crShift;
        const z1 = czNew + rNew * Math.cos(seg.arc.startA);
        const r1 = clampR(crNew + rNew * Math.sin(seg.arc.startA));
        const z2 = czNew + rNew * Math.cos(seg.arc.endA);
        const r2 = clampR(crNew + rNew * Math.sin(seg.arc.endA));
        offsetSegs.push({
          z1,
          r1,
          z2,
          r2,
          type: seg.type,
          arc: {
            cz: czNew,
            cr: crNew,
            r: rNew,
            startA: seg.arc.startA,
            endA: seg.arc.endA,
            ccw: seg.arc.ccw,
          },
        });
      }
    } else {
      const n = segNormalAt(seg, false);
      const dzOff = allowZ * n.nz + nrSigned * n.nz - czShift;
      const drOff = allowR * n.nr + nrSigned * n.nr - crShift;
      offsetSegs.push({
        z1: seg.z1 + dzOff,
        r1: clampR(seg.r1 + drOff),
        z2: seg.z2 + dzOff,
        r2: clampR(seg.r2 + drOff),
        type: 'LINE',
      });
    }
  }

  if (offsetSegs.length === 0) return resolved;

  // Join/trim adjacent linear segments at intersections so corners remain C0 continuous without self-loops
  const joined: ResolvedProfileSegment[] = [];
  for (let i = 0; i < offsetSegs.length; i++) {
    const cur = { ...offsetSegs[i] };
    if (joined.length > 0) {
      const prev = joined[joined.length - 1];
      const gap = Math.hypot(cur.z1 - prev.z2, cur.r1 - prev.r2);
      if (gap > 1e-4) {
        if (!prev.arc && !cur.arc) {
          const d1z = prev.z2 - prev.z1;
          const d1r = prev.r2 - prev.r1;
          const d2z = cur.z2 - cur.z1;
          const d2r = cur.r2 - cur.r1;
          const det = d1z * d2r - d1r * d2z;
          const l1 = Math.hypot(d1z, d1r);
          const l2 = Math.hypot(d2z, d2r);
          if (Math.abs(det) > 1e-5 * l1 * l2) {
            const t = ((cur.z1 - prev.z1) * d2r - (cur.r1 - prev.r1) * d2z) / det;
            const s = ((cur.z1 - prev.z1) * d1r - (cur.r1 - prev.r1) * d1z) / det;
            const iz = prev.z1 + t * d1z;
            const ir = clampR(prev.r1 + t * d1r);
            if (
              Math.hypot(iz - prev.z2, ir - prev.r2) <= Math.max(2.5, Math.abs(nrSigned) * 3.2) &&
              t > -0.25 &&
              s < 1.25
            ) {
              prev.z2 = iz;
              prev.r2 = ir;
              cur.z1 = iz;
              cur.r1 = ir;
            } else {
              joined.push({
                z1: prev.z2,
                r1: prev.r2,
                z2: cur.z1,
                r2: cur.r1,
                type: 'LINE',
              });
            }
          } else {
            joined.push({
              z1: prev.z2,
              r1: prev.r2,
              z2: cur.z1,
              r2: cur.r1,
              type: 'LINE',
            });
          }
        } else {
          joined.push({
            z1: prev.z2,
            r1: prev.r2,
            z2: cur.z1,
            r2: cur.r1,
            type: 'LINE',
          });
        }
      }
    }
    joined.push(cur);
  }

  const poly: Array<{ z: number; r: number }> = [{ z: joined[0].z1, r: joined[0].r1 }];
  for (const s of joined) {
    if (s.arc) {
      const steps = 16;
      for (let k = 1; k <= steps; k++) {
        const ang = s.arc.startA + (s.arc.endA - s.arc.startA) * (k / steps);
        poly.push({
          z: s.arc.cz + s.arc.r * Math.cos(ang),
          r: clampR(s.arc.cr + s.arc.r * Math.sin(ang)),
        });
      }
    } else {
      const last = poly[poly.length - 1];
      if (!last || Math.hypot(s.z2 - last.z, s.r2 - last.r) > 1e-5) {
        poly.push({ z: s.z2, r: s.r2 });
      }
    }
  }

  return { segments: joined, poly };
}

/**
 * Approximates a cutter-geometry toolpath envelope
 * for any turning, profiling, grooving, round-insert, or boring tool (`tool`) against a target contour (`resolved`).
 * Honors turret orientation (`REAR`/`FRONT`), tool handedness (`R`/`L`/`N`), ISO `T1–T9` imaginary tool nose datums,
 * true elliptical stock allowances (`allowX`/`allowZ`), and reachable 2D radial undercuts.
 */
export function computeCutterSafeProfile(
  resolved: ResolvedProfile,
  tool: IsoTool,
  options: {
    allowX?: number;
    allowZ?: number;
    minFreeAngleDeg?: number;
    gougeProtect?: boolean;
    isIdBore?: boolean;
    minBoreR?: number;
    compensateNoseRadius?: boolean;
    reverseNoseComp?: boolean;
    turret?: 'REAR' | 'FRONT';
  } = {}
): CutterSafeProfileResult {
  const allowR = Math.abs(options.allowX ?? 0) * 0.5;
  const allowZ = Math.abs(options.allowZ ?? 0);
  const minFreeAngleDeg = options.minFreeAngleDeg ?? 2.0;
  const gougeProtect = options.gougeProtect !== false;
  const isIdBore = Boolean(options.isIdBore || tool.category === 'ID_BORE');
  const minBoreR = options.minBoreR ?? 0;
  const compensateNoseRadius = options.compensateNoseRadius !== false;
  const reverseNoseComp = Boolean(options.reverseNoseComp);
  const turret = options.turret ?? 'REAR';

  if (!resolved.poly || resolved.poly.length < 2) {
    return {
      profile: resolved,
      hasInterference: false,
      maxUncutDepth: 0,
      uncutAreaMm2: 0,
      uncutZ: 0,
      uncutR: 0,
    };
  }

  const noseGeom = resolveToolNoseGeometry(tool, turret);
  const nr = noseGeom.noseRadius;
  const czNose = compensateNoseRadius ? noseGeom.noseCenterZ : 0;
  const crNose = compensateNoseRadius ? noseGeom.noseCenterR : 0;

  // Check if contour contains reverse-Z radial undercut segments (z2 > z1 in forward zMax->zMin order)
  const reverseZSegs = resolved.segments.filter((s) => s.z2 > s.z1 + 0.02);
  if (reverseZSegs.length > 0) {
    const frontRadialClearDeg =
      tool.shape === 'R'
        ? 35.0
        : !noseGeom.mirrorsZ && (tool.kr || 95) > 90.5
        ? Math.max(0, (tool.kr || 95) - 90 - minFreeAngleDeg)
        : 0;
    const allUndercutsReachable =
      !gougeProtect ||
      (frontRadialClearDeg > 0.5 &&
        reverseZSegs.every((s) => {
          const dz = s.z2 - s.z1;
          const dr = Math.abs(s.r2 - s.r1);
          if (dr < 0.05) return false;
          const undercutDeg = (Math.atan2(dz, dr) * 180) / Math.PI;
          return undercutDeg <= frontRadialClearDeg;
        }));
    if (allUndercutsReachable) {
      const nrSigned = compensateNoseRadius ? (reverseNoseComp ? -nr : nr) : 0;
      const offsetProf = compute2DUndercutOffsetProfile(resolved, {
        allowR,
        allowZ,
        nrSigned,
        czShift: compensateNoseRadius ? (reverseNoseComp ? -czNose : czNose) : 0,
        crShift: compensateNoseRadius ? (reverseNoseComp ? -crNose : crNose) : 0,
        isIdBore,
        minBoreR,
      });
      return {
        profile: offsetProf,
        hasInterference: false,
        maxUncutDepth: 0,
        uncutAreaMm2: 0,
        uncutZ: 0,
        uncutR: 0,
      };
    }
  }

  let zMin = Infinity;
  let zMax = -Infinity;
  for (const pt of resolved.poly) {
    if (pt.z < zMin) zMin = pt.z;
    if (pt.z > zMax) zMax = pt.z;
  }

  const zSpan = zMax - zMin;
  if (zSpan < 1e-3) {
    return {
      profile: resolved,
      hasInterference: false,
      maxUncutDepth: 0,
      uncutAreaMm2: 0,
      uncutZ: zMin,
      uncutR: resolved.poly[0].r,
    };
  }

  // 2-micron axial station grid so tool nose radii and vertical walls are resolved at G-code precision
  const dzStep = 0.002;
  // Exact step anchored at zMax so contour Z values that are multiples of the step fall on grid lines\r
  const step = dzStep;
  const numSamples = Math.max(120, Math.min(120000, Math.ceil(zSpan / step - 1e-9) + 1));
  // k = 0 is at zMax (front face), k = numSamples - 1 is at zMin (chuck side)
  const zOf = (k: number) => zMax - k * step;

  const targetR = new Float64Array(numSamples).fill(isIdBore ? Infinity : -Infinity);

  const rasterizeLinear = (za: number, ra: number, zb: number, rb: number) => {
    const ka = (zMax - za) / step;
    const kb = (zMax - zb) / step;
    const k0 = Math.max(0, Math.floor(Math.min(ka, kb)));
    const k1 = Math.min(numSamples - 1, Math.ceil(Math.max(ka, kb)));
    const dz = zb - za;
    const absDz = Math.abs(dz);

    if (absDz < 1e-5) {
      const kWall = Math.max(0, Math.min(numSamples - 1, Math.round(ka)));
      targetR[kWall] = isIdBore
        ? Math.min(targetR[kWall], ra, rb)
        : Math.max(targetR[kWall], ra, rb);
      return;
    }

    for (let k = k0; k <= k1; k++) {
      const zk = zOf(k);
      if (zk < Math.min(za, zb) - step * 0.6 || zk > Math.max(za, zb) + step * 0.6) continue;
      const t = Math.max(0, Math.min(1, (zk - za) / dz));
      const rAtZ = ra + (rb - ra) * t;
      targetR[k] = isIdBore ? Math.min(targetR[k], rAtZ) : Math.max(targetR[k], rAtZ);
    }
  };

  for (const seg of resolved.segments) {
    if (seg.arc) {
      const arcSteps = Math.max(40, Math.ceil((Math.abs(seg.arc.endA - seg.arc.startA) * seg.arc.r) / 0.05));
      for (let s = 0; s < arcSteps; s++) {
        const aA = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * (s / arcSteps);
        const aB = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * ((s + 1) / arcSteps);
        rasterizeLinear(
          seg.arc.cz + seg.arc.r * Math.cos(aA),
          seg.arc.cr + seg.arc.r * Math.sin(aA),
          seg.arc.cz + seg.arc.r * Math.cos(aB),
          seg.arc.cr + seg.arc.r * Math.sin(aB)
        );
      }
    } else {
      rasterizeLinear(seg.z1, seg.r1, seg.z2, seg.r2);
    }
  }

  // Fill any unvisited grid stations from nearest neighbors
  let lastValid = resolved.poly[0].r;
  for (let k = 0; k < numSamples; k++) {
    if (Number.isFinite(targetR[k])) lastValid = targetR[k];
    else targetR[k] = lastValid;
  }

  // Apply exact Elliptical Minkowski Stock Allowance dilation: semi-axes (allowZ, allowR)
  // Avoids separable box-filter 1.414x corner thickening on 45° chamfers and preserves circular fillet curvature.
  const allowedR = new Float64Array(numSamples);
  const zWin = allowZ > 1e-6 ? Math.floor((allowZ + 1e-6) / step) : 0;
  const rEllKernel = new Float64Array(zWin + 1);
  for (let d = 0; d <= zWin; d++) {
    if (allowZ > 1e-6) {
      const uNorm = Math.min(1, (d * step) / allowZ);
      rEllKernel[d] = allowR * Math.sqrt(Math.max(0, 1 - uNorm * uNorm));
    } else {
      rEllKernel[d] = allowR;
    }
  }
  for (let k = 0; k < numSamples; k++) {
    let best = isIdBore ? targetR[k] - rEllKernel[0] : targetR[k] + rEllKernel[0];
    const j0 = Math.max(0, k - zWin);
    const j1 = Math.min(numSamples - 1, k + zWin);
    for (let j = j0; j <= j1; j++) {
      const rOff = rEllKernel[Math.abs(j - k)];
      const cand = isIdBore ? targetR[j] - rOff : targetR[j] + rOff;
      best = isIdBore ? Math.min(best, cand) : Math.max(best, cand);
    }
    allowedR[k] = isIdBore ? Math.max(minBoreR, best) : best;
  }

  const safeR = new Float64Array(allowedR);
  let hasInterference = false;
  let maxUncutDepth = 0;
  let uncutAreaMm2 = 0;
  let uncutZ = 0;
  let uncutR = 0;

  if (gougeProtect || compensateNoseRadius) {
    const geom = computeTool2DGeometry(tool, 1.0, turret);
    const poly = geom.insertPolygon;
    const isGrooveTool = tool.category === 'GROOVE' || tool.shape === 'G';

    const leftSafeDeg = gougeProtect
      ? Math.max(1.5, Math.min(89.2, noseGeom.leftFlankDeg - minFreeAngleDeg))
      : Math.max(1.0, Math.min(89.2, noseGeom.leftFlankDeg));
    const rightSafeDeg = gougeProtect
      ? Math.max(1.5, Math.min(89.2, noseGeom.rightFlankDeg - minFreeAngleDeg))
      : Math.max(1.0, Math.min(89.2, noseGeom.rightFlankDeg));

    const hasLeftSlope = !isGrooveTool && leftSafeDeg < 89.0;
    const hasRightSlope = !isGrooveTool && rightSafeDeg < 89.0;
    const leftRad = (leftSafeDeg * Math.PI) / 180;
    const rightRad = (rightSafeDeg * Math.PI) / 180;
    const tanLeft = hasLeftSlope ? Math.tan(leftRad) : Infinity;
    const tanRight = hasRightSlope ? Math.tan(rightRad) : Infinity;

    // Precompute cutter boundary vCutter(u) on the axial grid u = m * step
    const maxTrailSpanMm = !gougeProtect
      ? Math.max(0.5, czNose + nr * 1.35)
      : isGrooveTool
      ? Math.max(4, (tool.ic || 3) + 1)
      : noseGeom.mirrorsZ
      ? hasRightSlope
        ? 18
        : Math.max(1.5, Math.abs(czNose) + nr * 2.5)
      : Math.min(zSpan, 48);
    const maxLeadSpanMm = !gougeProtect
      ? Math.max(0.5, -czNose + nr * 1.35)
      : isGrooveTool
      ? Math.max(4, (tool.ic || 3) + 1)
      : noseGeom.mirrorsZ
      ? Math.min(zSpan, 48)
      : hasLeftSlope
      ? 18
      : Math.max(1.5, Math.abs(czNose) + nr * 2.5);

    const mMin = -Math.ceil(maxLeadSpanMm / step);
    const mMax = Math.ceil(maxTrailSpanMm / step);
    const mCount = mMax - mMin + 1;
    const vCutter = new Float64Array(mCount).fill(isIdBore ? -Infinity : Infinity);

    // 1. Sample exact 2D insertPolygon edges onto vCutter (skip inside nose when uncompensated G40)
    if (poly && poly.length >= 2 && (compensateNoseRadius || isGrooveTool)) {
      const noseLo = czNose - nr * 1.35;
      const noseHi = czNose + nr * 1.35;
      for (let e = 0; e < poly.length; e++) {
        const pA = poly[e];
        const pB = poly[(e + 1) % poly.length];
        const uMinE = Math.min(pA.z, pB.z);
        const uMaxE = Math.max(pA.z, pB.z);
        if (!gougeProtect && (uMaxE < noseLo || uMinE > noseHi)) continue;
        const m0 = Math.max(mMin, Math.floor(uMinE / step));
        const m1 = Math.min(mMax, Math.ceil(uMaxE / step));
        const du = pB.z - pA.z;
        for (let m = m0; m <= m1; m++) {
          const u = m * step;
          if (u < uMinE - 1e-4 || u > uMaxE + 1e-4) continue;
          const t = Math.abs(du) > 1e-5 ? Math.max(0, Math.min(1, (u - pA.z) / du)) : 0.5;
          const vEdge = pA.r + (pB.r - pA.r) * t;
          const idx = m - mMin;
          vCutter[idx] = isIdBore
            ? Math.max(vCutter[idx], vEdge)
            : Math.min(vCutter[idx], vEdge);
        }
      }
    }

    // 2. Enforce exact analytical circular tool nose arc (radius nr at (czNose, crNose)) + C1-tangent left/right clearance slopes
    if (!isGrooveTool) {
      const uLeftTan = hasLeftSlope ? czNose - nr * Math.sin(leftRad) : czNose - nr;
      const uRightTan = hasRightSlope ? czNose + nr * Math.sin(rightRad) : czNose + nr;
      const vLeftTan = hasLeftSlope
        ? isIdBore
          ? crNose + nr * Math.cos(leftRad)
          : crNose - nr * Math.cos(leftRad)
        : crNose;
      const vRightTan = hasRightSlope
        ? isIdBore
          ? crNose + nr * Math.cos(rightRad)
          : crNose - nr * Math.cos(rightRad)
        : crNose;

      for (let m = mMin; m <= mMax; m++) {
        const u = m * step;
        const idx = m - mMin;

        if (!compensateNoseRadius) {
          // G40 Cancelled / Hardware Control contour mode: zero TNRC shift across nose, protect trailing/leading flanks
          const noseSpanLo = Math.min(0, noseGeom.noseCenterZ - nr);
          const noseSpanHi = Math.max(0, noseGeom.noseCenterZ + nr);
          if (u >= noseSpanLo && u <= noseSpanHi) {
            vCutter[idx] = 0;
          } else if (gougeProtect && hasRightSlope && u > noseSpanHi) {
            const vRight = (u - noseSpanHi) * tanRight;
            vCutter[idx] = isIdBore
              ? Math.max(vCutter[idx], -vRight)
              : Math.min(vCutter[idx], vRight);
          } else if (gougeProtect && hasLeftSlope && u < noseSpanLo) {
            const vLeft = (noseSpanLo - u) * tanLeft;
            vCutter[idx] = isIdBore
              ? Math.max(vCutter[idx], -vLeft)
              : Math.min(vCutter[idx], vLeft);
          }
          continue;
        }

        if (u >= uLeftTan && u <= uRightTan) {
          // Exact circular nose arc of radius nr centered at (czNose, crNose)
          const duNose = u - czNose;
          const root = Math.sqrt(Math.max(0, nr * nr - duNose * duNose));
          const vNose = isIdBore ? crNose + root : crNose - root;
          vCutter[idx] = isIdBore
            ? Math.max(vCutter[idx], vNose)
            : Math.min(vCutter[idx], vNose);
        } else if (gougeProtect && hasRightSlope && u > uRightTan) {
          const vRight = isIdBore
            ? vRightTan - (u - uRightTan) * tanRight
            : vRightTan + (u - uRightTan) * tanRight;
          vCutter[idx] = isIdBore
            ? Math.max(vCutter[idx], vRight)
            : Math.min(vCutter[idx], vRight);
        } else if (gougeProtect && hasLeftSlope && u < uLeftTan) {
          const vLeft = isIdBore
            ? vLeftTan - (uLeftTan - u) * tanLeft
            : vLeftTan + (uLeftTan - u) * tanLeft;
          vCutter[idx] = isIdBore
            ? Math.max(vCutter[idx], vLeft)
            : Math.min(vCutter[idx], vLeft);
        }
      }
    }

    // Determine front (zMax) and back (zMin) boundary slopes for tangent-accurate nose extrapolation at contour ends
    const firstSeg = resolved.segments[0];
    let frontVerticalFace = false;
    let frontFaceBaseR = allowedR[0];
    let frontSlope = 0;
    if (firstSeg) {
      const dz0 = firstSeg.z2 - firstSeg.z1;
      const dr0 = firstSeg.r2 - firstSeg.r1;
      if (Math.abs(dz0) <= 1e-3) {
        frontVerticalFace = true;
        frontFaceBaseR = isIdBore
          ? Math.max(minBoreR, Math.max(firstSeg.r1, firstSeg.r2) - allowR)
          : Math.min(firstSeg.r1, firstSeg.r2) + allowR;
      } else {
        frontSlope = Math.max(-4.0, Math.min(4.0, dr0 / dz0));
      }
    }

    const lastSeg = resolved.segments[resolved.segments.length - 1];
    let backVerticalFace = false;
    let backFaceBaseR = allowedR[numSamples - 1];
    let backSlope = 0;
    if (lastSeg) {
      const dzL = lastSeg.z2 - lastSeg.z1;
      const drL = lastSeg.r2 - lastSeg.r1;
      if (Math.abs(dzL) <= 1e-3) {
        backVerticalFace = true;
        backFaceBaseR = isIdBore
          ? Math.max(minBoreR, Math.min(lastSeg.r1, lastSeg.r2) - allowR)
          : Math.max(lastSeg.r1, lastSeg.r2) + allowR;
      } else {
        backSlope = Math.max(-4.0, Math.min(4.0, drL / dzL));
      }
    }

    const maxExtrapBins = Math.ceil((Math.abs(czNose) + nr * 1.2) / step);
    const baseRadialNoseOff = compensateNoseRadius
      ? Math.abs(isIdBore ? nr + crNose : nr - crNose)
      : 0;

    // 3. Exact morphological dilation of the cutter boundary at every axial station (full grid resolution).
    // safeR[k] = ext_m ( A[k-m] - v[m] ). Straight parts of the cutter boundary (flanks, polygon edges) are
    // linear in m, so each is evaluated exactly in O(n) with a sliding-window extreme; only curved parts
    // (the nose arc) and short runs are evaluated directly.
    const skipVal = isIdBore ? Infinity : -Infinity;
    const extReach = Math.max(-mMin, mMax) + 1;
    const aExt = new Float64Array(numSamples + 2 * extReach);
    for (let e = 0; e < aExt.length; e++) {
      const j = e - extReach;
      if (j < 0) {
        aExt[e] =
          -j <= maxExtrapBins
            ? frontVerticalFace
              ? frontFaceBaseR
              : allowedR[0] + -j * step * frontSlope
            : skipVal;
      } else if (j < numSamples) {
        aExt[e] = allowedR[j];
      } else {
        const over = j - (numSamples - 1);
        aExt[e] =
          over <= maxExtrapBins && !backVerticalFace
            ? allowedR[numSamples - 1] - over * step * backSlope
            : backVerticalFace
            ? backFaceBaseR
            : allowedR[numSamples - 1];
      }
    }

    const directMs: number[] = [];
    const directVs: number[] = [];
    const linearRuns: Array<{ m1: number; m2: number; v1: number; slope: number }> = [];
    {
      let m = mMin;
      while (m <= mMax) {
        if (!Number.isFinite(vCutter[m - mMin])) {
          m++;
          continue;
        }
        let end = m;
        while (end + 1 <= mMax && Number.isFinite(vCutter[end + 1 - mMin])) end++;
        let i = m;
        while (i <= end) {
          if (i === end) {
            directMs.push(i);
            directVs.push(vCutter[i - mMin]);
            break;
          }
          const slope = vCutter[i + 1 - mMin] - vCutter[i - mMin];
          let j2 = i + 1;
          while (
            j2 + 1 <= end &&
            Math.abs(vCutter[j2 + 1 - mMin] - vCutter[j2 - mMin] - slope) < 1e-9
          ) {
            j2++;
          }
          if (j2 - i + 1 >= 8) {
            linearRuns.push({ m1: i, m2: j2, v1: vCutter[i - mMin], slope });
            i = j2;
            if (i === end) break;
          } else {
            directMs.push(i);
            directVs.push(vCutter[i - mMin]);
            i++;
          }
        }
        m = end + 1;
      }
    }

    const runBest = new Float64Array(numSamples).fill(skipVal);
    const dq = new Int32Array(numSamples + 2 * extReach + 2);
    for (const run of linearRuns) {
      // Window of source indices j in [k - m2, k - m1]; candidate = (A[j] + s*j) - (v1 + s*(k - m1))
      let head = 0;
      let tail = 0;
      const bAt = (j: number) => aExt[j + extReach] + run.slope * j;
      let nextJ = -run.m2;
      for (let k = 0; k < numSamples; k++) {
        const jHi = k - run.m1;
        const jLo = k - run.m2;
        while (nextJ <= jHi) {
          const bv = bAt(nextJ);
          while (
            tail > head &&
            (isIdBore ? bAt(dq[tail - 1]) >= bv : bAt(dq[tail - 1]) <= bv)
          ) {
            tail--;
          }
          dq[tail++] = nextJ;
          nextJ++;
        }
        while (dq[head] < jLo) head++;
        const cand = bAt(dq[head]) - (run.v1 + run.slope * (k - run.m1));
        runBest[k] = isIdBore ? Math.min(runBest[k], cand) : Math.max(runBest[k], cand);
      }
    }

    for (let k = 0; k < numSamples; k++) {
      let boundR = compensateNoseRadius
        ? isIdBore
          ? Infinity
          : -Infinity
        : allowedR[k];

      for (let i = 0; i < directMs.length; i++) {
        const candidateR = aExt[k - directMs[i] + extReach] - directVs[i];
        boundR = isIdBore ? Math.min(boundR, candidateR) : Math.max(boundR, candidateR);
      }
      boundR = isIdBore ? Math.min(boundR, runBest[k]) : Math.max(boundR, runBest[k]);
      if (!Number.isFinite(boundR)) {
        boundR = allowedR[k];
      }

      if (compensateNoseRadius && reverseNoseComp) {
        // Wrong-side cutter compensation (e.g. G41 on OD or G42 on ID): mirror nose offset across allowedR[k]
        const tnrcDelta = boundR - allowedR[k];
        if (Math.abs(tnrcDelta) <= baseRadialNoseOff + nr * 1.25) {
          boundR = allowedR[k] - tnrcDelta;
        }
      }

      safeR[k] = isIdBore ? Math.max(minBoreR, boundR) : boundR;

      const diff = isIdBore ? allowedR[k] - safeR[k] : safeR[k] - allowedR[k];
      // Ignore normal nose-radius compensation offsets; flag true groove/relief bridging (> baseRadialNoseOff + nr + 0.18)
      if (diff > baseRadialNoseOff + nr + 0.18) {
        hasInterference = true;
        uncutAreaMm2 += diff * step;
        if (diff > maxUncutDepth) {
          maxUncutDepth = diff;
          uncutZ = zOf(k);
          uncutR = allowedR[k];
        }
      }
    }
  }

  // Construct clean points from safeR[k], snapping vertical shoulders to crisp vertical steps
  const rawSafePts: Array<{ z: number; r: number }> = [];
  const stepJumpThreshold = Math.max(0.1, step * 2.5);
  const sampleDr = (k: number) =>
    k > 0 && k < numSamples ? safeR[k] - safeR[k - 1] : 0;
  const isJump = (k: number) =>
    isIdBore ? sampleDr(k) < -stepJumpThreshold : sampleDr(k) > stepJumpThreshold;
  // A true shoulder has flat neighbours; steep flank-limited slopes and fillet tangents have steep ones
  const isIsolatedShoulder = (k: number) => {
    if (!isJump(k)) return false;
    const nb = Math.max(3, Math.round(0.04 / step));
    for (let j = k - nb; j <= k + nb; j++) {
      if (j === k || j <= 0 || j >= numSamples) continue;
      if (Math.abs(sampleDr(j)) > stepJumpThreshold * 0.5) return false;
    }
    return true;
  };
  for (let k = 0; k < numSamples; k++) {
    const zk = zOf(k);
    const rk = safeR[k];
    // Snap only isolated shoulders; steep runs must stay straight lines instead of staircases.
    if (isIsolatedShoulder(k)) {
      rawSafePts.push({ z: zk, r: safeR[k - 1] });
    }
    rawSafePts.push({ z: zk, r: rk });
  }

  // If the contour terminates with a vertical shoulder at zMin, extend the final vertical move to full shoulder diameter
  const endTargetR = allowedR[numSamples - 1];
  const endSafeR = safeR[numSamples - 1];
  const expectedCylShift = compensateNoseRadius
    ? reverseNoseComp
      ? -(isIdBore ? -(nr + crNose) : nr - crNose)
      : isIdBore
      ? -(nr + crNose)
      : nr - crNose
    : 0;
  const endTargetShifted = endTargetR + expectedCylShift;
  if (
    (!isIdBore && endTargetShifted - endSafeR > 1e-3) ||
    (isIdBore && endSafeR - endTargetShifted > 1e-3)
  ) {
    rawSafePts.push({ z: zMin, r: Math.max(isIdBore ? minBoreR : 0, endTargetShifted) });
  }

  const simplified = simplifyPolylineDP(rawSafePts, 0.005);

  // Reconstruct analytical CW/CCW arc segments where safe envelope preserves circular curvature
  const newSegs: ResolvedProfileSegment[] = [];
  const finalPoly: Array<{ z: number; r: number }> = [];
  if (simplified.length > 0) {
    finalPoly.push({ z: simplified[0].z, r: simplified[0].r });
  }

  const nrEff =
    gougeProtect || compensateNoseRadius
      ? compensateNoseRadius
        ? reverseNoseComp
          ? -nr
          : nr
        : 0
      : 0;

  interface ArcMatchSpan {
    startIdx: number;
    endIdx: number;
    type: 'CW' | 'CCW';
    arc: ArcGeometry;
  }

  const matchedSpans: ArcMatchSpan[] = [];
  let searchFromIdx = 0;

  for (const origSeg of resolved.segments) {
    if (!origSeg.arc || (origSeg.type !== 'CW' && origSeg.type !== 'CCW')) continue;
    const midA = (origSeg.arc.startA + origSeg.arc.endA) * 0.5;
    const rMid = origSeg.arc.cr + origSeg.arc.r * Math.sin(midA);
    const isConvexTowardsTool = isIdBore ? rMid < origSeg.arc.cr : rMid > origSeg.arc.cr;
    const dAllowArc = Math.hypot(allowZ * Math.cos(midA), allowR * Math.sin(midA));
    const rExp = isConvexTowardsTool
      ? origSeg.arc.r + nrEff + dAllowArc
      : origSeg.arc.r - nrEff - dAllowArc;
    if (rExp < 0.12) continue;

    const zPad = Math.abs(czNose) + Math.abs(nrEff) + allowZ + 0.8;
    const minOrigZ = Math.min(origSeg.z1, origSeg.z2) - zPad;
    const maxOrigZ = Math.max(origSeg.z1, origSeg.z2) + zPad;

    let bestSpan: ArcMatchSpan | null = null;
    let analyticArcUsed = false;

    // First try the exact offset arc anchored at its true tangent points. The sampled envelope cannot
    // resolve a vertical wall tangent, so fitting an arc to sampled vertices leaves a stray polyline stub.
    {
      const czA = origSeg.arc.cz - (compensateNoseRadius ? (reverseNoseComp ? -czNose : czNose) : 0);
      const crA = origSeg.arc.cr - (compensateNoseRadius ? (reverseNoseComp ? -crNose : crNose) : 0);
      const arcA: ArcGeometry = {
        cz: czA,
        cr: crA,
        r: rExp,
        startA: origSeg.arc.startA,
        endA: origSeg.arc.endA,
        ccw: origSeg.arc.ccw,
      };
      const sPt = { z: czA + rExp * Math.cos(arcA.startA), r: crA + rExp * Math.sin(arcA.startA) };
      const ePt = { z: czA + rExp * Math.cos(arcA.endA), r: crA + rExp * Math.sin(arcA.endA) };
      const aLo = Math.min(arcA.startA, arcA.endA) - 0.08;
      const aHi = Math.max(arcA.startA, arcA.endA) + 0.08;
      const onArc = (p: { z: number; r: number }, tol: number) => {
        if (Math.abs(Math.hypot(p.z - czA, p.r - crA) - rExp) > tol) return false;
        let aNorm = Math.atan2(p.r - crA, p.z - czA);
        while (aNorm < aLo - Math.PI) aNorm += Math.PI * 2;
        while (aNorm > aHi + Math.PI) aNorm -= Math.PI * 2;
        return aNorm >= aLo && aNorm <= aHi;
      };
      const zHiA = Math.max(sPt.z, ePt.z);
      const zLoA = Math.min(sPt.z, ePt.z);
      const margin = 0.06;
      // Sampled envelope must follow the arc (excluding the steep ends); otherwise it is a bridged region
      const sampledAgrees = rawSafePts.every(
        (gp) => gp.z >= zHiA - margin || gp.z <= zLoA + margin || onArc(gp, 0.06)
      );
      const near: number[] = [];
      for (let q = searchFromIdx; q < simplified.length; q++) {
        const p = simplified[q];
        if (p.z <= zHiA + margin && p.z >= zLoA - margin && onArc(p, 0.06)) near.push(q);
      }
      const contiguous = near.length > 0 && near[near.length - 1] - near[0] === near.length - 1;
      if (sampledAgrees && contiguous && rExp > 0.12) {
        simplified.splice(near[0], near.length, sPt, ePt);
        bestSpan = { startIdx: near[0], endIdx: near[0] + 1, type: origSeg.type, arc: arcA };
        analyticArcUsed = true;
      }
    }

    for (let iA = searchFromIdx; !analyticArcUsed && iA < simplified.length - 2; iA++) {
      const pA = simplified[iA];
      if (pA.z > maxOrigZ || pA.z < minOrigZ) continue;
      for (let iB = simplified.length - 1; iB >= iA + 2; iB--) {
        if (bestSpan && iB - iA <= bestSpan.endIdx - bestSpan.startIdx) break;
        const pB = simplified[iB];
        if (pB.z > maxOrigZ || pB.z < minOrigZ) continue;
        const chord = Math.hypot(pB.z - pA.z, pB.r - pA.r);
        if (chord < 0.35 || chord > 2 * rExp + 0.02) continue;

        const candArc = solveArcCenter(pA.z, pA.r, pB.z, pB.r, rExp, origSeg.type);
        if (!candArc) continue;

        let valid = true;
        // Verify all simplified points in [iA..iB] lie cleanly on candArc within 0.035mm
        for (let m = iA + 1; m < iB; m++) {
          const pm = simplified[m];
          const err = Math.abs(Math.hypot(pm.z - candArc.cz, pm.r - candArc.cr) - candArc.r);
          if (err > 0.035) {
            valid = false;
            break;
          }
          const ang = Math.atan2(pm.r - candArc.cr, pm.z - candArc.cz);
          const aLo = Math.min(candArc.startA, candArc.endA) - 0.08;
          const aHi = Math.max(candArc.startA, candArc.endA) + 0.08;
          let aNorm = ang;
          while (aNorm < aLo - Math.PI) aNorm += Math.PI * 2;
          while (aNorm > aHi + Math.PI) aNorm -= Math.PI * 2;
          if (aNorm < aLo || aNorm > aHi) {
            valid = false;
            break;
          }
        }
        if (!valid) continue;

        // Also verify dense safeR grid points in axial range [pB.z..pA.z] don't deviate (prevents bridging over gouge zones)
        const zLo = Math.min(pA.z, pB.z);
        const zHi = Math.max(pA.z, pB.z);
        for (const gp of rawSafePts) {
          if (gp.z < zLo - 1e-4 || gp.z > zHi + 1e-4) continue;
          const err = Math.abs(Math.hypot(gp.z - candArc.cz, gp.r - candArc.cr) - candArc.r);
          if (err > 0.045) {
            valid = false;
            break;
          }
        }
        if (valid) {
          bestSpan = { startIdx: iA, endIdx: iB, type: origSeg.type, arc: candArc };
          break;
        }
      }
    }

    if (bestSpan) {
      matchedSpans.push(bestSpan);
      searchFromIdx = bestSpan.endIdx;
    }
  }

  let cursor = 0;
  for (const span of matchedSpans) {
    while (cursor < span.startIdx) {
      const a = simplified[cursor];
      const b = simplified[cursor + 1];
      if (Math.hypot(b.z - a.z, b.r - a.r) >= 1e-4) {
        newSegs.push({ z1: a.z, r1: a.r, z2: b.z, r2: b.r, type: 'LINE' });
        finalPoly.push({ z: b.z, r: b.r });
      }
      cursor++;
    }
    const pStart = simplified[span.startIdx];
    const pEnd = simplified[span.endIdx];
    newSegs.push({
      z1: pStart.z,
      r1: pStart.r,
      z2: pEnd.z,
      r2: pEnd.r,
      type: span.type,
      arc: span.arc,
    });
    const arcSteps = 16;
    for (let s = 1; s <= arcSteps; s++) {
      const ang = span.arc.startA + (span.arc.endA - span.arc.startA) * (s / arcSteps);
      finalPoly.push({
        z: span.arc.cz + span.arc.r * Math.cos(ang),
        r: span.arc.cr + span.arc.r * Math.sin(ang),
      });
    }
    cursor = span.endIdx;
  }

  while (cursor < simplified.length - 1) {
    const a = simplified[cursor];
    const b = simplified[cursor + 1];
    if (Math.hypot(b.z - a.z, b.r - a.r) >= 1e-4) {
      newSegs.push({
        z1: a.z,
        r1: a.r,
        z2: b.z,
        r2: b.r,
        type: 'LINE',
      });
      finalPoly.push({ z: b.z, r: b.r });
    }
    cursor++;
  }

  // Merge consecutive collinear LINE segments so redundant vertices do not become extra blocks
  const mergedSegs: ResolvedProfileSegment[] = [];
  for (const s of newSegs) {
    const prev = mergedSegs[mergedSegs.length - 1];
    if (prev && !prev.arc && !s.arc && prev.type === 'LINE' && s.type === 'LINE') {
      const cz = s.z2 - prev.z1;
      const cr = s.r2 - prev.r1;
      const chord = Math.hypot(cz, cr);
      const off = chord > 1e-9 ? Math.abs((s.z1 - prev.z1) * cr - (s.r1 - prev.r1) * cz) / chord : 0;
      const forward = (prev.z2 - prev.z1) * (s.z2 - s.z1) + (prev.r2 - prev.r1) * (s.r2 - s.r1) > 0;
      if (off < 0.003 && forward) {
        prev.z2 = s.z2;
        prev.r2 = s.r2;
        continue;
      }
    }
    mergedSegs.push({ ...s });
  }
  if (mergedSegs.length !== newSegs.length) {
    finalPoly.length = 0;
    if (mergedSegs.length > 0) finalPoly.push({ z: mergedSegs[0].z1, r: mergedSegs[0].r1 });
    for (const s of mergedSegs) {
      if (s.arc) {
        for (let q = 1; q <= 16; q++) {
          const ang = s.arc.startA + (s.arc.endA - s.arc.startA) * (q / 16);
          finalPoly.push({ z: s.arc.cz + s.arc.r * Math.cos(ang), r: s.arc.cr + s.arc.r * Math.sin(ang) });
        }
      } else {
        finalPoly.push({ z: s.z2, r: s.r2 });
      }
    }
  }

  return {
    profile: {
      segments: mergedSegs,
      poly: finalPoly,
    },
    hasInterference,
    maxUncutDepth,
    uncutAreaMm2,
    uncutZ,
    uncutR,
  };
}

export function applyGougeProtectionToProfile(
  resolved: ResolvedProfile,
  maxSafeSlopeDeg: number
): ResolvedProfile {
  const dummyTool: IsoTool = {
    id: 'dummy',
    station: 1,
    offsetNumber: 1,
    toolbox: 'STANDARD',
    category: 'OD_TURN',
    holder: 'PCLNR',
    insert: 'CNMG',
    name: 'Dummy',
    shape: 'D',
    kr: 93,
    nr: 0.4,
    ic: 12,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
  };
  const psi = computeToolBackClearance(dummyTool);
  return computeCutterSafeProfile(resolved, dummyTool, {
    minFreeAngleDeg: Math.max(0, psi - maxSafeSlopeDeg),
    gougeProtect: true,
  }).profile;
}

/**
 * Computes the continuous real-time residual workpiece polygon at any `simProgress` timestamp
 * using the adaptive Multi-Interval Radial Dexel / Voxel Boolean CSG engine (`computeLiveWorkpieceState`),
 * accurately reflecting the exact 2D profile of the inserted tool geometry during cutting.
 */
export function computeLiveWorkpiecePoly(
  stock: StockConfig,
  segments: ToolpathSegment[],
  tools: IsoTool[],
  simProgress: number
): Array<{ z: number; r: number }> {
  return computeLiveWorkpieceState(stock, segments, tools, simProgress).primaryPoly;
}

export function intersectProfileAtRadius(
  poly: Array<{ z: number; r: number }>,
  rCut: number,
  isIdBore = false
): number {
  if (poly.length === 0) return 0;
  if (poly.length === 1) return poly[0].z;
  const eps = 1e-4;
  if (!isIdBore) {
    if (poly[0].r > rCut + eps) return poly[0].z;
    for (let i = 1; i < poly.length; i++) {
      const p1 = poly[i - 1];
      const p2 = poly[i];
      if (p2.r > rCut + eps) {
        const dr = p2.r - p1.r;
        if (dr <= 1e-6) return p1.z;
        const t = Math.max(0, Math.min(1, (rCut - p1.r) / dr));
        return p1.z + t * (p2.z - p1.z);
      }
    }
    return poly[poly.length - 1].z;
  } else {
    if (poly[0].r < rCut - eps) return poly[0].z;
    for (let i = 1; i < poly.length; i++) {
      const p1 = poly[i - 1];
      const p2 = poly[i];
      if (p2.r < rCut - eps) {
        const dr = p1.r - p2.r;
        if (dr <= 1e-6) return p1.z;
        const t = Math.max(0, Math.min(1, (p1.r - rCut) / dr));
        return p1.z + t * (p2.z - p1.z);
      }
    }
    return poly[poly.length - 1].z;
  }
}

/**
 * Walks along a monotonic roughing envelope (`monoPoly`, ordered right-to-left from front to back)
 * starting from the exact point where the axial pass at `rStart` stopped against `monoPoly`,
 * up to the previous pass clearance radius `rLimit` (`rLimit > rStart` for OD, `rLimit < rStart` for ID).
 * Follows chamfers, arcs, vertical shoulders, and horizontal cylindrical lands accurately without
 * cutting diagonal chords across corners or turning tapers on straight sections.
 */
function traceMonotonicStepProfile(
  monoPoly: Array<{ z: number; r: number }>,
  rStart: number,
  rLimit: number,
  isIdBore = false
): Array<{ z: number; r: number }> {
  if (monoPoly.length < 2) return [];
  const eps = 1e-4;
  if (!isIdBore && rLimit <= rStart + eps) return [];
  if (isIdBore && rLimit >= rStart - eps) return [];

  let hitIdx = -1;
  let startPt: { z: number; r: number } | null = null;

  if (!isIdBore) {
    if (monoPoly[0].r > rStart + eps) {
      hitIdx = 0;
      startPt = { z: monoPoly[0].z, r: rStart };
    } else {
      for (let i = 1; i < monoPoly.length; i++) {
        const p1 = monoPoly[i - 1];
        const p2 = monoPoly[i];
        if (p2.r > rStart + eps) {
          const dr = p2.r - p1.r;
          const t = dr > 1e-6 ? Math.max(0, Math.min(1, (rStart - p1.r) / dr)) : 0;
          hitIdx = i;
          startPt = { z: p1.z + t * (p2.z - p1.z), r: rStart };
          break;
        }
      }
    }
  } else {
    if (monoPoly[0].r < rStart - eps) {
      hitIdx = 0;
      startPt = { z: monoPoly[0].z, r: rStart };
    } else {
      for (let i = 1; i < monoPoly.length; i++) {
        const p1 = monoPoly[i - 1];
        const p2 = monoPoly[i];
        if (p2.r < rStart - eps) {
          const dr = p1.r - p2.r;
          const t = dr > 1e-6 ? Math.max(0, Math.min(1, (p1.r - rStart) / dr)) : 0;
          hitIdx = i;
          startPt = { z: p1.z + t * (p2.z - p1.z), r: rStart };
          break;
        }
      }
    }
  }

  if (hitIdx < 0 || !startPt) return [];

  const rawPts: Array<{ z: number; r: number }> = [startPt];
  for (let k = hitIdx; k < monoPoly.length; k++) {
    const pA = rawPts[rawPts.length - 1];
    const pB = monoPoly[k];
    if (!isIdBore) {
      if (pB.r >= rLimit - eps) {
        const dr = pB.r - pA.r;
        const t = dr > 1e-6 ? Math.max(0, Math.min(1, (rLimit - pA.r) / dr)) : 0;
        rawPts.push({ z: pA.z + t * (pB.z - pA.z), r: rLimit });
        break;
      } else {
        rawPts.push({ z: pB.z, r: pB.r });
      }
    } else {
      if (pB.r <= rLimit + eps) {
        const dr = pA.r - pB.r;
        const t = dr > 1e-6 ? Math.max(0, Math.min(1, (pA.r - rLimit) / dr)) : 0;
        rawPts.push({ z: pA.z + t * (pB.z - pA.z), r: rLimit });
        break;
      } else {
        rawPts.push({ z: pB.z, r: pB.r });
      }
    }
  }

  if (rawPts.length < 2) return [];
  const simplified = simplifyPolylineDP(rawPts, 0.008);
  return simplified.slice(1).filter((pt, idx, arr) => {
    const prev = idx === 0 ? startPt! : arr[idx - 1];
    return Math.hypot(pt.z - prev.z, pt.r - prev.r) > 1e-3;
  });
}

function findPocketZSpanAtRadius(
  poly: Array<{ z: number; r: number }>,
  zRight: number,
  zLeft: number,
  rCut: number
): { zEnt: number; zEx: number } | null {
  let zEnt = -Infinity;
  let zEx = Infinity;
  const eps = 1e-4;
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1];
    const b = poly[i];
    if (Math.max(a.z, b.z) < zLeft - 0.05 || Math.min(a.z, b.z) > zRight + 0.05) continue;
    if (a.r <= rCut + eps && a.z <= zRight + 0.05 && a.z >= zLeft - 0.05) {
      zEnt = Math.max(zEnt, a.z);
      zEx = Math.min(zEx, a.z);
    }
    if (b.r <= rCut + eps && b.z <= zRight + 0.05 && b.z >= zLeft - 0.05) {
      zEnt = Math.max(zEnt, b.z);
      zEx = Math.min(zEx, b.z);
    }
    if ((a.r - rCut) * (b.r - rCut) < 0 && Math.abs(b.r - a.r) > 1e-6) {
      const t = (rCut - a.r) / (b.r - a.r);
      const zCross = a.z + t * (b.z - a.z);
      if (zCross <= zRight + 0.05 && zCross >= zLeft - 0.05) {
        zEnt = Math.max(zEnt, zCross);
        zEx = Math.min(zEx, zCross);
      }
    }
  }
  if (!Number.isFinite(zEnt) || !Number.isFinite(zEx) || zEnt <= zEx + 0.25) {
    return null;
  }
  return { zEnt: Math.min(zRight, zEnt), zEx: Math.max(zLeft, zEx) };
}

function findIdPocketZSpanAtRadius(
  poly: Array<{ z: number; r: number }>,
  zRight: number,
  zLeft: number,
  rCut: number
): { zEnt: number; zEx: number } | null {
  let zEnt = -Infinity;
  let zEx = Infinity;
  const eps = 1e-4;
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1];
    const b = poly[i];
    if (Math.max(a.z, b.z) < zLeft - 0.05 || Math.min(a.z, b.z) > zRight + 0.05) continue;
    if (a.r >= rCut - eps && a.z <= zRight + 0.05 && a.z >= zLeft - 0.05) {
      zEnt = Math.max(zEnt, a.z);
      zEx = Math.min(zEx, a.z);
    }
    if (b.r >= rCut - eps && b.z <= zRight + 0.05 && b.z >= zLeft - 0.05) {
      zEnt = Math.max(zEnt, b.z);
      zEx = Math.min(zEx, b.z);
    }
    if ((a.r - rCut) * (b.r - rCut) < 0 && Math.abs(b.r - a.r) > 1e-6) {
      const t = (rCut - a.r) / (b.r - a.r);
      const zCross = a.z + t * (b.z - a.z);
      if (zCross <= zRight + 0.05 && zCross >= zLeft - 0.05) {
        zEnt = Math.max(zEnt, zCross);
        zEx = Math.min(zEx, zCross);
      }
    }
  }
  if (!Number.isFinite(zEnt) || !Number.isFinite(zEx) || zEnt <= zEx + 0.25) {
    return null;
  }
  return { zEnt: Math.min(zRight, zEnt), zEx: Math.max(zLeft, zEx) };
}

/**
 * Audits any OD or ID contour segment (line or arc, forward `-Z` or reversed `+Z` travel)
 * against the tool's actual left/right clearance angles (`resolveToolNoseGeometry`).
 */
function detectSegmentFlankGouge(
  seg: ResolvedProfileSegment,
  tool: IsoTool,
  turret: 'REAR' | 'FRONT',
  minFreeAngleDeg: number,
  isIdBore: boolean
): ToolCollisionInfo | null {
  if (tool.category === 'GROOVE' || tool.shape === 'G') return null;
  const nose = resolveToolNoseGeometry(tool, turret);
  const minLen = Math.max(0.55, nose.noseRadius * 1.35);
  const maxRightSafeDeg = Math.max(1.5, nose.rightFlankDeg - minFreeAngleDeg);
  const maxLeftSafeDeg = Math.max(1.5, nose.leftFlankDeg - minFreeAngleDeg);

  const testStep = (
    za: number,
    ra: number,
    zb: number,
    rb: number,
    minSubLen: number
  ): ToolCollisionInfo | null => {
    const dz = zb - za;
    const dr = rb - ra;
    if (Math.hypot(dz, dr) < minSubLen) return null;
    const plungeDepth = isIdBore ? dr : -dr;
    if (plungeDepth <= 0.12) return null;

    if (dz < -0.01) {
      const diveDeg = (Math.atan2(plungeDepth, -dz) * 180) / Math.PI;
      if (diveDeg > maxRightSafeDeg + 0.5) {
        return {
          kind: 'undercut_gouge',
          message: `${isIdBore ? 'ID bore' : 'OD'} trailing-flank gouge at Z${zb.toFixed(1)}mm (slope ${diveDeg.toFixed(1)}° exceeds clearance ${nose.rightFlankDeg.toFixed(1)}°)`,
          z: zb,
          r: rb,
        };
      }
    } else if (dz > 0.01) {
      const diveDeg = (Math.atan2(plungeDepth, dz) * 180) / Math.PI;
      if (diveDeg > maxLeftSafeDeg + 0.5) {
        return {
          kind: 'undercut_gouge',
          message: `${isIdBore ? 'ID bore' : 'OD'} reverse-Z flank gouge at Z${zb.toFixed(1)}mm (slope ${diveDeg.toFixed(1)}° exceeds clearance ${nose.leftFlankDeg.toFixed(1)}°)`,
          z: zb,
          r: rb,
        };
      }
    }
    return null;
  };

  if (seg.arc && Math.abs(seg.arc.endA - seg.arc.startA) * seg.arc.r >= minLen) {
    const subSteps = 4;
    for (let s = 0; s < subSteps; s++) {
      const a0 = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * (s / subSteps);
      const a1 = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * ((s + 1) / subSteps);
      const hit = testStep(
        seg.arc.cz + seg.arc.r * Math.cos(a0),
        seg.arc.cr + seg.arc.r * Math.sin(a0),
        seg.arc.cz + seg.arc.r * Math.cos(a1),
        seg.arc.cr + seg.arc.r * Math.sin(a1),
        minLen / subSteps
      );
      if (hit) return hit;
    }
    return null;
  }

  return testStep(seg.z1, seg.r1, seg.z2, seg.r2, minLen);
}

/**
 * Computes feedrate deceleration factor `[0.38 .. 1.0]` for tight concave fillet arcs (`R_path` comparable to `nr`)
 * and detects sharp concave interior corner transitions where a brief pre-corner feed ramp prevents chatter/overload.
 */
function computeConcaveArcFeedFactor(
  seg: ResolvedProfileSegment,
  nr: number,
  isIdBore: boolean
): number {
  if (!seg.arc || (seg.type !== 'CW' && seg.type !== 'CCW') || seg.arc.r <= 1e-4) {
    return 1.0;
  }
  const midA = 0.5 * (seg.arc.startA + seg.arc.endA);
  const rMid = seg.arc.cr + seg.arc.r * Math.sin(midA);
  const isConcave = isIdBore ? rMid > seg.arc.cr : rMid < seg.arc.cr;
  if (!isConcave || seg.arc.r > nr * 6.0) return 1.0;
  return Math.max(0.38, Math.min(1.0, seg.arc.r / (seg.arc.r + 1.6 * Math.max(0.1, nr))));
}

function isSharpConcaveCornerAfter(
  seg: ResolvedProfileSegment,
  nextSeg: ResolvedProfileSegment | undefined,
  isIdBore: boolean
): boolean {
  if (!nextSeg || seg.arc) return false;
  const dz1 = seg.z2 - seg.z1;
  const dr1 = seg.r2 - seg.r1;
  const len1 = Math.hypot(dz1, dr1);
  if (len1 < 1.6) return false;
  const t1z = dz1 / len1;
  const t1r = dr1 / len1;

  let t2z: number;
  let t2r: number;
  if (nextSeg.arc) {
    const sign = nextSeg.arc.endA >= nextSeg.arc.startA ? 1 : -1;
    t2z = -Math.sin(nextSeg.arc.startA) * sign;
    t2r = Math.cos(nextSeg.arc.startA) * sign;
  } else {
    const dz2 = nextSeg.z2 - nextSeg.z1;
    const dr2 = nextSeg.r2 - nextSeg.r1;
    const len2 = Math.hypot(dz2, dr2);
    if (len2 < 0.25) return false;
    t2z = dz2 / len2;
    t2r = dr2 / len2;
  }

  // Cutter-side normal of seg: (t1r, -t1z) for OD, (-t1r, t1z) for ID
  const n1z = isIdBore ? -t1r : t1r;
  const n1r = isIdBore ? t1z : -t1z;
  const turnIntoCutter = t2z * n1z + t2r * n1r;
  return turnIntoCutter > 0.5;
}

function fmtNum(val: number, decimals = 3): string {
  const s = Number(val).toFixed(decimals);
  return s.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '.');
}

function pointInPoly2D(z: number, r: number, poly: Array<{ z: number; r: number }>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const zi = poly[i].z;
    const ri = poly[i].r;
    const zj = poly[j].z;
    const rj = poly[j].r;
    const intersect =
      ri > r !== rj > r && z < ((zj - zi) * (r - ri)) / (rj - ri + 1e-12) + zi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPointToPolyBoundary2D(
  z: number,
  r: number,
  poly: Array<{ z: number; r: number }>
): number {
  if (poly.length === 0) return Infinity;
  let minDSq = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dz = b.z - a.z;
    const dr = b.r - a.r;
    const lenSq = dz * dz + dr * dr;
    let t = 0;
    if (lenSq > 1e-10) {
      t = Math.max(0, Math.min(1, ((z - a.z) * dz + (r - a.r) * dr) / lenSq));
    }
    const pz = a.z + t * dz;
    const pr = a.r + t * dr;
    const dSq = (z - pz) * (z - pz) + (r - pr) * (r - pr);
    if (dSq < minDSq) minDSq = dSq;
  }
  return Math.sqrt(minDSq);
}

/** Comment lines identifying the part, revision, programmer, date and post for shop traceability. */
export function buildProgramInfoComments(
  stock: StockConfig,
  post: PostConfig,
  materialName: string,
  info: { date: string; appVersion?: string }
): string[] {
  const clean = (value: string) =>
    value
      .replace(/[()]/g, ' ')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  const wrap = (text: string) => `(${text})`;
  const lines: string[] = [];
  const part = [stock.partNumber && `PART NO ${clean(stock.partNumber)}`, stock.revision && `REV ${clean(stock.revision)}`]
    .filter(Boolean)
    .join(' ');
  if (part) lines.push(wrap(part));
  lines.push(wrap(`MATERIAL ${clean(materialName)}`));
  if (stock.programmer) lines.push(wrap(`PROGRAMMER ${clean(stock.programmer)}`));
  lines.push(wrap(`DATE ${info.date}`));
  const postName = clean(post.name || post.dialect);
  lines.push(
    wrap(`POST ${postName}${info.appVersion ? ` - ALPHATURN ${clean(info.appVersion)}` : ''}`)
  );
  return lines;
}

export function compileCamProgram(
  stock: StockConfig,
  odProfile: ProfileVertex[],
  idProfile: ProfileVertex[],
  ops: CamOperation[],
  tools: IsoTool[],
  post: PostConfig,
  options?: {
    skipCustomScript?: boolean;
    /** Values for the program information header; `date` (YYYY-MM-DD) defaults to today. */
    programInfo?: { date?: string; appVersion?: string };
  }
): CompiledCamResult {
  const warnings: CamWarning[] = [];
  const segments: ToolpathSegment[] = [];
  const rawLines: CompiledLine[] = [];
  const cycleFallbackReasons: Record<string, string> = {};
  const residualPolyAfterBlock: Record<string, Array<{ z: number; r: number }>> = {};

  const workMat = WORK_MATERIALS.find((m) => m.id === stock.materialId) || WORK_MATERIALS[0];
  const matFactor = Number(stock.matFactor) || workMat.matFactor || 1.0;

  const odResolved = resolveProfile(odProfile);
  const idResolved = resolveProfile(idProfile);
  const wh = computeWorkholdingGeometry(stock);
  warnings.push(...validateWorkholdingSetup(stock, wh));

  // Immutable-domain 1D radial heightmap of outer & inner stock along Z for inline collision checks
  const maxOpStartExt = ops.reduce(
    (m, o) => (o.enabled ? Math.max(m, o.startExtMm || 0) : m),
    0
  );
  const maxOpEndExt = ops.reduce(
    (m, o) => (o.enabled ? Math.max(m, o.endExtMm || 0) : m),
    0
  );
  const zMapMin =
    Math.min(-stock.stickout - 30, -stock.length - 15, wh.chuckFaceZ - 5) - maxOpEndExt;
  const zMapMax = Math.max(stock.faceAllow + 6, 8) + maxOpStartExt;
  const numBins = 640;
  const binStep = (zMapMax - zMapMin) / (numBins - 1);
  const binToZ = (b: number) => zMapMin + b * binStep;
  const zToBin = (z: number) =>
    Math.max(0, Math.min(numBins - 1, Math.round((z - zMapMin) / Math.max(1e-4, binStep))));

  const currentOuterR = new Float64Array(numBins);
  const currentInnerR = new Float64Array(numBins);
  const ipwCols: RadialInterval[][] = Array.from({ length: numBins }, () => []);
  let currentFrontZ = stock.faceAllow;
  let stockBackZ = -Math.max(stock.length, stock.stickout);

  const syncOuterInnerFromCol = (b: number) => {
    const col = ipwCols[b];
    if (!col || col.length === 0) {
      currentOuterR[b] = 0;
      currentInnerR[b] = 0;
    } else {
      currentOuterR[b] = col[col.length - 1].r1;
      currentInnerR[b] = col[0].r0 > 0.03 ? col[0].r0 : 0;
    }
  };

  const subtractColInterval = (b: number, rCut0: number, rCut1: number) => {
    if (rCut1 <= rCut0 + 1e-5) return;
    const col = ipwCols[b];
    if (!col || col.length === 0) return;
    const next: RadialInterval[] = [];
    for (let i = 0; i < col.length; i++) {
      const iv = col[i];
      if (rCut1 <= iv.r0 + 1e-5 || rCut0 >= iv.r1 - 1e-5) {
        next.push(iv);
      } else {
        if (rCut0 > iv.r0 + 0.02) {
          next.push({ r0: iv.r0, r1: rCut0 });
        }
        if (rCut1 < iv.r1 - 0.02) {
          next.push({ r0: rCut1, r1: iv.r1 });
        }
      }
    }
    ipwCols[b] = next;
    syncOuterInnerFromCol(b);
  };

  const subtractRadialStockSpan = (zLo: number, zHi: number, rCut0: number, rCut1: number) => {
    const loR = Math.max(0, Math.min(rCut0, rCut1));
    const hiR = Math.max(loR, Math.max(rCut0, rCut1));
    if (hiR <= loR + 1e-4) return;
    const b0 = zToBin(Math.min(zLo, zHi) - binStep * 0.5);
    const b1 = zToBin(Math.max(zLo, zHi) + binStep * 0.5);
    for (let b = b0; b <= b1; b++) {
      const zb = binToZ(b);
      if (zb >= Math.min(zLo, zHi) - binStep * 0.6 && zb <= Math.max(zLo, zHi) + binStep * 0.6) {
        subtractColInterval(b, loR, hiR);
      }
    }
  };

  if (stock.customStockPoly && stock.customStockPoly.length >= 3) {
    let polyMinZ = Infinity;
    let polyMaxZ = -Infinity;
    for (const pt of stock.customStockPoly) {
      if (pt.z < polyMinZ) polyMinZ = pt.z;
      if (pt.z > polyMaxZ) polyMaxZ = pt.z;
    }
    if (Number.isFinite(polyMaxZ)) currentFrontZ = polyMaxZ;
    if (Number.isFinite(polyMinZ)) stockBackZ = Math.min(stockBackZ, polyMinZ);
    for (let b = 0; b < numBins; b++) {
      const zb = binToZ(b);
      ipwCols[b] = rasterizePolygonIntervalsAtZ(stock.customStockPoly, zb);
      syncOuterInnerFromCol(b);
    }
  } else {
    const r0Init = Math.max(0, stock.id * 0.5);
    const r1Init = Math.max(r0Init, stock.od * 0.5);
    for (let b = 0; b < numBins; b++) {
      const zb = binToZ(b);
      if (zb <= stock.faceAllow + 0.05 && zb >= stockBackZ - 0.05 && r1Init > r0Init + 0.02) {
        ipwCols[b] = [{ r0: r0Init, r1: r1Init }];
      } else {
        ipwCols[b] = [];
      }
      syncOuterInnerFromCol(b);
    }
  }

  /**
   * Queries current Multi-Interval In-Process Stock (`ipwCols`) across `[zLo, zHi]`
   * at pass radius `rPass` and returns right-to-left active material spans `{ zStart, zEnd }`.
   */
  const findActiveRestMachiningZSpans = (
    zLo: number,
    zHi: number,
    rPass: number,
    isInner: boolean,
    mergeGapMm = 2.0
  ): Array<{ zStart: number; zEnd: number }> => {
    const b0 = zToBin(Math.min(zLo, zHi));
    const b1 = zToBin(Math.max(zLo, zHi));
    const rawSpans: Array<{ zStart: number; zEnd: number }> = [];
    let inMat = false;
    let spanLo = 0;
    let spanHi = 0;

    for (let b = b0; b <= b1; b++) {
      const zb = binToZ(b);
      if (zb < Math.min(zLo, zHi) - binStep * 0.5 || zb > Math.max(zLo, zHi) + binStep * 0.5) {
        continue;
      }
      const col = ipwCols[b];
      const hasStock = isInner
        ? col.some((iv) => iv.r1 > 0.25 && iv.r0 < rPass - 0.04 && iv.r1 > rPass - 0.02)
        : col.some((iv) => iv.r1 > rPass + 0.04 && iv.r0 < rPass + 0.02);
      if (hasStock) {
        if (!inMat) {
          inMat = true;
          spanLo = zb;
        }
        spanHi = zb;
      } else if (inMat) {
        inMat = false;
        rawSpans.push({
          zEnd: Math.max(Math.min(zLo, zHi), spanLo - binStep * 0.5),
          zStart: Math.min(Math.max(zLo, zHi), spanHi + binStep * 0.5),
        });
      }
    }
    if (inMat) {
      rawSpans.push({
        zEnd: Math.max(Math.min(zLo, zHi), spanLo - binStep * 0.5),
        zStart: Math.min(Math.max(zLo, zHi), spanHi + binStep * 0.5),
      });
    }

    if (rawSpans.length === 0) return [];
    // Sort right-to-left (descending zStart) and merge spans separated by < mergeGapMm
    rawSpans.sort((a, c) => c.zStart - a.zStart);
    const merged: Array<{ zStart: number; zEnd: number }> = [rawSpans[0]];
    for (let i = 1; i < rawSpans.length; i++) {
      const prev = merged[merged.length - 1];
      const cur = rawSpans[i];
      if (prev.zEnd - cur.zStart <= mergeGapMm) {
        prev.zEnd = Math.min(prev.zEnd, cur.zEnd);
        prev.zStart = Math.max(prev.zStart, cur.zStart);
      } else {
        merged.push(cur);
      }
    }
    return merged.filter((s) => s.zStart - s.zEnd > 0.12);
  };

  const updateOuterStockSpan = (zLo: number, zHi: number, newMaxR: number) => {
    const clampedR = Math.max(0, newMaxR);
    const b0 = zToBin(Math.min(zLo, zHi) - binStep * 0.5);
    const b1 = zToBin(Math.max(zLo, zHi) + binStep * 0.5);
    for (let b = b0; b <= b1; b++) {
      const zb = binToZ(b);
      if (zb >= Math.min(zLo, zHi) - binStep * 0.6 && zb <= Math.max(zLo, zHi) + binStep * 0.6) {
        subtractColInterval(b, clampedR, 1e6);
      }
    }
  };

  const updateInnerStockSpan = (zLo: number, zHi: number, newMinR: number) => {
    const clampedR = Math.max(0, newMinR);
    const b0 = zToBin(Math.min(zLo, zHi) - binStep * 0.5);
    const b1 = zToBin(Math.max(zLo, zHi) + binStep * 0.5);
    for (let b = b0; b <= b1; b++) {
      const zb = binToZ(b);
      if (zb >= Math.min(zLo, zHi) - binStep * 0.6 && zb <= Math.max(zLo, zHi) + binStep * 0.6) {
        subtractColInterval(b, -1, clampedR);
      }
    }
  };

  const snapStockToPoly = (poly: Array<{ z: number; r: number }>, isInner: boolean) => {
    if (poly.length < 2) return;
    for (let s = 1; s < poly.length; s++) {
      const p1 = poly[s - 1];
      const p2 = poly[s];
      const zLo = Math.min(p1.z, p2.z);
      const zHi = Math.max(p1.z, p2.z);
      if (Math.abs(p2.z - p1.z) < 1e-4) continue;
      const b0 = zToBin(zLo);
      const b1 = zToBin(zHi);
      for (let b = b0; b <= b1; b++) {
        const zb = binToZ(b);
        if (zb >= zLo - 1e-3 && zb <= zHi + 1e-3) {
          const t = Math.max(0, Math.min(1, (zb - p1.z) / (p2.z - p1.z)));
          const rAtZ = Math.max(0, p1.r + t * (p2.r - p1.r));
          if (isInner) {
            subtractColInterval(b, -1, rAtZ);
          } else {
            subtractColInterval(b, rAtZ, 1e6);
          }
        }
      }
    }
  };

  // When an ID op runs on a part with stock.id === 0 and no prior DRILL op created an inner bore,
  // seed currentInnerR across the bore depth to pilotR so pre-bored blanks are modeled accurately.
  const ensurePilotBoreIfUnmachined = (zDeep: number, pilotR: number) => {
    if (pilotR <= 0.1) return;
    let maxExistingInner = 0;
    const b0 = zToBin(Math.min(zDeep, currentFrontZ));
    const b1 = zToBin(currentFrontZ);
    for (let b = b0; b <= b1; b++) {
      if (currentInnerR[b] > maxExistingInner) maxExistingInner = currentInnerR[b];
    }
    if (maxExistingInner < 0.5) {
      updateInnerStockSpan(zDeep - 0.5, zMapMax, pilotR);
    }
  };

  const snapshotResidualPoly = (): Array<{ z: number; r: number }> => {
    let bFirst = -1;
    let bLast = -1;
    for (let b = numBins - 1; b >= 0; b--) {
      if (ipwCols[b].length > 0 && currentOuterR[b] > 0.05) {
        if (bLast < 0) bLast = b;
        bFirst = b;
      } else if (bLast >= 0 && bLast - b > 3) {
        // Stop before a parted-off remnant gap so we return the primary retained workpiece body
        if (binToZ(b) < -stock.length + 2.0) {
          bFirst = -1;
          bLast = -1;
        }
      }
    }
    if (bFirst < 0 || bLast < bFirst) {
      for (let b = 0; b < numBins; b++) {
        if (ipwCols[b].length > 0 && currentOuterR[b] > 0.05) {
          if (bFirst < 0) bFirst = b;
          bLast = b;
        }
      }
    }
    if (bFirst < 0 || bLast < bFirst) return [];

    const topChain: Array<{ z: number; r: number }> = [];
    const botChain: Array<{ z: number; r: number }> = [];
    for (let b = bFirst; b <= bLast; b++) {
      const col = ipwCols[b];
      if (col.length === 0) continue;
      const zb = Number(binToZ(b).toFixed(3));
      const outer = Number(col[col.length - 1].r1.toFixed(3));
      const inner = Number((col[0].r0 > 0.03 ? col[0].r0 : 0).toFixed(3));
      topChain.push({ z: zb, r: outer });
      botChain.push({ z: zb, r: inner });
    }
    if (topChain.length < 2) return [];
    const simpTop = simplifyPolylineDP(topChain, 0.035);
    const simpBot = simplifyPolylineDP(botChain.reverse(), 0.035);
    return [...simpTop, ...simpBot];
  };

  let activeBlockRpm = 1200;

  const formatX = (diaVal: number) => {
    const factor = post.xMode === 'RAD' ? 0.5 : 1.0;
    const unitScale = post.units === 'INCH' ? 1 / 25.4 : 1.0;
    return fmtNum(diaVal * factor * unitScale, post.units === 'INCH' ? 4 : 3);
  };

  const formatZ = (zVal: number) => {
    const unitScale = post.units === 'INCH' ? 1 / 25.4 : 1.0;
    return fmtNum(zVal * unitScale, post.units === 'INCH' ? 4 : 3);
  };

  const formatR = (rVal: number) => {
    const unitScale = post.units === 'INCH' ? 1 / 25.4 : 1.0;
    return fmtNum(rVal * unitScale, post.units === 'INCH' ? 4 : 3);
  };

  // Postprocessor [codes] & live [concepts] resolution
  const defaultConceptTemplates: Record<string, string> = {};
  for (const c of POST_CONCEPTS) {
    defaultConceptTemplates[c.name] = c.defaultTemplate;
  }

  const defaultFeedModeCode =
    post.dialect === 'LINUXCNC'
      ? 'G95'
      : post.dialect === 'GENERIC_PLAIN'
      ? 'G94'
      : 'G99';

  const resolvedCodes: Record<string, string> = {
    rapid: 'G00',
    feed: 'G01',
    arc_cw: 'G02',
    arc_ccw: 'G03',
    units_mm: 'G21',
    units_inch: 'G20',
    plane_zx: 'G18',
    comp_off: 'G40',
    comp_left: 'G41',
    comp_right: 'G42',
    cycle_cancel: 'G80',
    feed_per_rev: defaultFeedModeCode,
    css: 'G96',
    rpm: 'G97',
    spindle_cw: 'M03',
    spindle_ccw: 'M04',
    coolant_flood: 'M08',
    coolant_mist: 'M07',
    coolant_off: 'M09',
    spindle_stop: 'M05',
    program_end: 'M30',
    work_offset_1: stock.workOffset || 'G54',
    ...(post.codes || {}),
  };

  const isFeedPerMin =
    post.dialect === 'GENERIC_PLAIN' ||
    /^G9[48]\b/i.test((resolvedCodes.feed_per_rev || '').trim());

  const formatFeed = (fValMmRev: number, rpmOverride?: number) => {
    const unitScale = post.units === 'INCH' ? 1 / 25.4 : 1.0;
    if (isFeedPerMin) {
      const fPerMin = fValMmRev * Math.max(40, rpmOverride ?? activeBlockRpm) * unitScale;
      return fmtNum(fPerMin, post.units === 'INCH' ? 2 : 1);
    }
    return fmtNum(fValMmRev * unitScale, post.units === 'INCH' ? 4 : 3);
  };

  const formatPitch = (pitchMm: number) => {
    const unitScale = post.units === 'INCH' ? 1 / 25.4 : 1.0;
    return fmtNum(pitchMm * unitScale, post.units === 'INCH' ? 4 : 3);
  };

  // Fanuc G74/G75/G76 integer parameters: 0.001 mm (microns) in G21, 0.0001 in (tenths) in G20
  const toCannedInt = (mmVal: number) =>
    Math.round(
      (post.units === 'INCH' ? mmVal / 25.4 : mmVal) *
        (post.units === 'INCH' ? 10000 : 1000)
    );

  const hasCustomConcept = (name: string): boolean => {
    const raw = post.concepts?.[name];
    if (raw === undefined) return false;
    const def = defaultConceptTemplates[name] ?? '';
    return raw.trim() !== def.trim();
  };

  const sanitizeNcComment = (s: string) =>
    (s || '')
      .replace(/[()[\]]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();

  const renderConceptLines = (
    template: string,
    vars: Record<string, string>
  ): string[] => {
    if (!template || !template.trim()) return [];
    const codeVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(resolvedCodes)) {
      codeVars[`code ${k}`] = v;
    }
    codeVars['code units_active'] =
      post.units === 'INCH' ? resolvedCodes.units_inch : resolvedCodes.units_mm;

    const unitScale = post.units === 'INCH' ? 1 / 25.4 : 1.0;
    const merged: Record<string, string> = {
      ...codeVars,
      'program number': post.progNum || 'O1001',
      'project title safe': sanitizeNcComment(stock.projectTitle || 'ALPHATURN PART'),
      'post name safe': sanitizeNcComment(post.name || post.dialect || 'POST'),
      material: sanitizeNcComment(workMat.name),
      'part diameter': fmtNum(stock.od * unitScale, post.units === 'INCH' ? 3 : 1),
      'part length': fmtNum(stock.length * unitScale, post.units === 'INCH' ? 3 : 1),
      'estimated time': '{EST_TIME}',
      N: '{N_CUR}',
      ...vars,
    };
    return template
      .split('\n')
      .map((line) => {
        const withOptionals = line.replace(/\[([^\]]+)\]/g, (_m, innerGroup: string) => {
          let missing = false;
          const expanded = innerGroup.replace(/<([^>]+)>/g, (_t, tokenKey: string) => {
            const val = merged[tokenKey.trim()];
            if (!val) {
              missing = true;
              return '';
            }
            return val;
          });
          return missing ? '' : expanded;
        });
        return withOptionals
          .replace(/<([^>]+)>/g, (_m, tokenKey: string) => {
            const val = merged[tokenKey.trim()];
            return val !== undefined ? val : '';
          })
          .replace(/\s+/g, ' ')
          .trim();
      })
      .filter(Boolean);
  };

  let lastEmittedFeedStr: string | null = null;
  let lastEmittedXStr: string | null = null;
  let lastEmittedZStr: string | null = null;

  const resetModalWords = () => {
    lastEmittedFeedStr = null;
    lastEmittedXStr = null;
    lastEmittedZStr = null;
  };

  const consumeFeedChanged = (
    fVal: number,
    rpmOverride?: number
  ): { fStr: string; fChangedStr: string } => {
    const fStr = formatFeed(fVal, rpmOverride);
    const fChangedStr = fStr !== lastEmittedFeedStr ? fStr : '';
    lastEmittedFeedStr = fStr;
    return { fStr, fChangedStr };
  };

  const consumeXZChanged = (
    xDia?: number,
    zVal?: number
  ): { xStr: string; zStr: string; xChangedStr: string; zChangedStr: string } => {
    const xStr = xDia !== undefined ? formatX(xDia) : '';
    const zStr = zVal !== undefined ? formatZ(zVal) : '';
    const xChangedStr = xStr && xStr !== lastEmittedXStr ? xStr : '';
    const zChangedStr = zStr && zStr !== lastEmittedZStr ? zStr : '';
    if (xStr) lastEmittedXStr = xStr;
    if (zStr) lastEmittedZStr = zStr;
    return { xStr, zStr, xChangedStr, zChangedStr };
  };

  const formatProfileMove = (seg: ResolvedProfileSegment, feed: number) => {
    const { fStr, fChangedStr } = consumeFeedChanged(feed);
    const { xStr, zStr, xChangedStr, zChangedStr } = consumeXZChanged(seg.r2 * 2, seg.z2);
    if (seg.type === 'LINE') {
      if (hasCustomConcept('feed')) {
        const lines = renderConceptLines(post.concepts!.feed, {
          X: xStr,
          Z: zStr,
          'X changed': xChangedStr,
          'Z changed': zChangedStr,
          'X start': formatX(seg.r1 * 2),
          'Z start': formatZ(seg.z1),
          F: fStr,
          'F changed': fChangedStr,
        });
        return lines[0] || `${resolvedCodes.feed} X${xStr} Z${zStr} F${fStr}`;
      }
      return `${resolvedCodes.feed} X${xStr} Z${zStr} F${fStr}`;
    }
    const isCw =
      post.turret === 'FRONT' ? seg.type === 'CCW' : seg.type === 'CW';
    const gCode = isCw ? resolvedCodes.arc_cw : resolvedCodes.arc_ccw;
    const conceptName = isCw ? 'arc_cw' : 'arc_ccw';
    const iVal = seg.arc ? seg.arc.cr - seg.r1 : 0;
    const kVal = seg.arc ? seg.arc.cz - seg.z1 : 0;
    const rVal = seg.arc ? seg.arc.r : 1;

    if (hasCustomConcept(conceptName)) {
      const lines = renderConceptLines(post.concepts![conceptName], {
        X: xStr,
        Z: zStr,
        'X changed': xChangedStr,
        'Z changed': zChangedStr,
        'X start': formatX(seg.r1 * 2),
        'Z start': formatZ(seg.z1),
        I: formatR(iVal),
        K: formatR(kVal),
        R: formatR(rVal),
        F: fStr,
        'F changed': fChangedStr,
      });
      if (lines[0]) return lines[0];
    }

    if (post.arcFmt === 'IK' && seg.arc) {
      return `${gCode} X${xStr} Z${zStr} I${formatR(iVal)} K${formatR(kVal)} F${fStr}`;
    }
    return `${gCode} X${xStr} Z${zStr} R${formatR(rVal)} F${fStr}`;
  };

  // Validate profile bounds vs stock & workholding
  const maxProfDia = odResolved.poly.reduce((m, p) => Math.max(m, p.r * 2), 0);
  if (maxProfDia > stock.od + 0.01) {
    warnings.push({
      level: 'error',
      msg: `OD Contour max diameter (Ø${maxProfDia.toFixed(1)}mm) exceeds Raw Part OD (Ø${stock.od}mm).`,
      remedy: 'Increase Raw Part outer diameter in Setup or scale down the contour.',
    });
  }
  const minProfZ = odResolved.poly.reduce((m, p) => Math.min(m, p.z), 0);
  const clearance = stock.clearanceMm ?? 1.5;
  if (odResolved.poly.length > 0 && minProfZ < wh.jawNoseZ + clearance) {
    warnings.push({
      level: 'caution',
      z: minProfZ,
      r: stock.od * 0.5,
      msg: `Workholding Clearance Caution: Contour Z (${minProfZ.toFixed(1)}mm) approaches within ${clearance}mm of chuck jaws (${wh.jawNoseZ.toFixed(1)}mm).`,
      remedy: 'Increase Stick-out (free length) in Setup or shorten the contour Z.',
    });
  }

  // Tailstock / Live Center Slenderness Ratio Audit (L:D)
  const ldRatio = stock.stickout / Math.max(1, stock.od);
  if (!stock.useTailstock) {
    if (ldRatio > 6.0) {
      warnings.push({
        level: 'error',
        z: 0,
        r: stock.od * 0.5,
        msg: `Extreme Slenderness L:D = ${ldRatio.toFixed(1)}:1 (> 6.0:1) without tailstock support — severe part whip/deflection hazard.`,
        remedy: 'Enable Tailstock Live Center in Setup or shorten bar stick-out.',
      });
    } else if (ldRatio > 3.5) {
      warnings.push({
        level: 'caution',
        z: 0,
        r: stock.od * 0.5,
        msg: `Slender Bar L:D = ${ldRatio.toFixed(1)}:1 (> 3.5:1) without tailstock support — chatter or taper deflection possible.`,
        remedy: 'Consider enabling Tailstock Live Center in Setup.',
      });
    }
  }

  let lastRoughPQ: {
    p: number;
    q: number;
    toolId: string;
    isNominalContour: boolean;
    startExtMm: number;
    endExtMm: number;
    extMode: ToolpathExtensionMode;
    profile: ResolvedProfile;
    feed: number;
  } | null = null;
  let lastIdRoughPQ: {
    p: number;
    q: number;
    toolId: string;
    isNominalContour: boolean;
    startExtMm: number;
    endExtMm: number;
    extMode: ToolpathExtensionMode;
    profile: ResolvedProfile;
    feed: number;
  } | null = null;
  let nextPBlock = 90010;

  // Pre-compute 2D boundary sample points & profiles for exact Chuck Jaw / Bore collision detection
  const jawPoly = wh.jawCollisionPolygon2D ?? wh.jawPolygon2D;
  const maxJawZ = jawPoly.reduce((m, p) => Math.max(m, p.z), wh.jawNoseZ);
  const maxJawR = Math.max(wh.chuckOuterR, ...jawPoly.map((p) => p.r));

  interface PrecomputedToolCollisionGeom {
    minRelZ: number;
    maxRelRDrop: number;
    samplePts: Array<{ z: number; r: number }>;
    holderPoly: Array<{ z: number; r: number }>;
  }
  const toolColGeomMap = new Map<string, PrecomputedToolCollisionGeom>();

  const samplePolygonBoundary = (
    poly: Array<{ z: number; r: number }>,
    maxLocalZ: number,
    maxStepMm: number,
    out: Array<{ z: number; r: number }>
  ) => {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (Math.min(a.z, b.z) > maxLocalZ) continue;
      const segLen = Math.hypot(b.z - a.z, b.r - a.r);
      const steps = Math.max(1, Math.min(24, Math.ceil(segLen / maxStepMm)));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const pz = a.z + (b.z - a.z) * t;
        const pr = a.r + (b.r - a.r) * t;
        if (pz <= maxLocalZ) {
          out.push({ z: pz, r: pr });
        }
      }
    }
  };

  for (const t of tools) {
    const g2d = computeTool2DGeometry(t, 1.0, post.turret);
    const samplePts: Array<{ z: number; r: number }> = [];
    const maxSampleLocalZ = t.category === 'DRILL' || t.category === 'ID_BORE' ? 90 : 35;
    samplePolygonBoundary(g2d.insertPolygon, maxSampleLocalZ, 2.0, samplePts);
    samplePolygonBoundary(g2d.holderPolygon, maxSampleLocalZ, 2.5, samplePts);
    if (samplePts.length === 0) {
      samplePts.push({ z: 0, r: 0 });
    }
    const allR = [...g2d.insertPolygon.map((p) => p.r), ...g2d.holderPolygon.map((p) => p.r)];
    const minRelZ = Math.min(0, ...samplePts.map((p) => p.z));
    const maxRelRDrop = Math.min(0, ...allR);
    toolColGeomMap.set(t.id, {
      minRelZ,
      maxRelRDrop,
      samplePts,
      holderPoly: g2d.holderPolygon,
    });
  }

  // Computes a safe radial tip position inside an ID bore that clears BOTH the upper wall (+exitMinR)
  // and the lower wall (-exitMinR + barDrop) when stepping down or exiting axially.
  const computeSafeBoreTipR = (
    toolId: string,
    shankMm: number,
    curTipR: number,
    zDeep: number,
    desiredDropR: number
  ): number => {
    const barDrop = Math.abs(toolColGeomMap.get(toolId)?.maxRelRDrop ?? shankMm * 1.135);
    let exitMinR = Infinity;
    const b0 = zToBin(Math.min(zDeep, currentFrontZ));
    const b1 = zToBin(currentFrontZ - 0.2);
    for (let b = b0; b <= b1; b++) {
      if (currentOuterR[b] > 0.2 && currentInnerR[b] > 0.1) {
        if (currentInnerR[b] < exitMinR) exitMinR = currentInnerR[b];
      }
    }
    if (!Number.isFinite(exitMinR)) exitMinR = curTipR;
    const minClearTipR = barDrop - exitMinR + 0.18;
    const maxClearTipR = exitMinR - 0.15;
    const targetR = Math.min(curTipR - desiredDropR, exitMinR - Math.min(desiredDropR, 0.85));
    if (maxClearTipR >= minClearTipR) {
      return Math.max(minClearTipR, Math.min(maxClearTipR, targetR));
    }
    return Math.max(1.0, (minClearTipR + maxClearTipR) * 0.5);
  };

  // A boring bar needs a bore at least as large as its head reach below the tip (ISO Dmin),
  // not just its shank diameter (S12M-SCLCR06: Ø12 bar, f1 9 -> Dmin ≈ 16).
  const boringBarMinBoreDia = (t: IsoTool): number =>
    Math.max(t.shank || 12, Math.abs(toolColGeomMap.get(t.id)?.maxRelRDrop ?? 0));

  const opStationMap = new Map<string, { station: number; offset: number; tCode: string }>();
  const emittedCollisionOps = new Set<string>();
  const emittedClearanceCautionOps = new Set<string>();

  const pushLine = (
    text: string,
    segIdx: number | null = null,
    forceN = false,
    opId?: string
  ) => {
    rawLines.push({ text, segIdx, forceN, opId });
  };

  const addMove = (
    from: { x: number; z: number },
    to: { x: number; z: number },
    type: ToolpathMoveType,
    meta: {
      opId: string;
      opIndex: number;
      blockColor: string;
      toolId: string;
      rpm?: number;
      cssMMin?: number;
      maxRpm?: number;
      spindleDir?: 'CW' | 'CCW';
      feed?: number;
      arc?: ArcGeometry | null;
      collisionOverride?: ToolCollisionInfo | null;
      skipStockRapidCheck?: boolean;
    }
  ): number => {
    const pathLen = meta.arc
      ? Math.max(1e-4, Math.abs(meta.arc.endA - meta.arc.startA) * meta.arc.r)
      : dist2D(from.z, from.x * 0.5, to.z, to.x * 0.5);
    const dist = dist2D(from.z, from.x * 0.5, to.z, to.x * 0.5);
    const rpmClamp = meta.maxRpm || 4000;
    const rpmAtRadius = (rMm: number) => {
      if (meta.cssMMin && meta.cssMMin > 0) {
        const dia = Math.max(0.8, Math.abs(rMm) * 2.0);
        return Math.min(rpmClamp, Math.max(40, (meta.cssMMin * 1000.0) / (Math.PI * dia)));
      }
      return meta.rpm || 1500;
    };
    const midMoveR = meta.arc
      ? meta.arc.cr + meta.arc.r * Math.sin(0.5 * (meta.arc.startA + meta.arc.endA))
      : (from.x + to.x) * 0.25;
    const rpm = Math.round(rpmAtRadius(midMoveR));
    const feedPerRev = meta.feed || 0.2;
    let dur = 0.05;
    if (type === 'RAPID') {
      dur = Math.max(0.03, pathLen / 250.0);
    } else if (meta.cssMMin && meta.cssMMin > 0 && Math.abs(to.x - from.x) > 0.5) {
      // Numerical quadrature of dt = ds / (f * RPM(r(s)) / 60) across radial facing / contour tapers
      const nSub = 4;
      const ds = pathLen / nSub;
      let sumDur = 0;
      for (let q = 0; q < nSub; q++) {
        const frac = (q + 0.5) / nSub;
        const rSub = meta.arc
          ? meta.arc.cr +
            meta.arc.r * Math.sin(meta.arc.startA + (meta.arc.endA - meta.arc.startA) * frac)
          : (from.x + (to.x - from.x) * frac) * 0.5;
        const localFeedMmSec = Math.max(0.5, (feedPerRev * rpmAtRadius(rSub)) / 60.0);
        sumDur += ds / localFeedMmSec;
      }
      dur = Math.max(0.03, sumDur);
    } else {
      const feedMmSec = Math.max(0.5, (feedPerRev * rpm) / 60.0);
      dur = Math.max(0.03, pathLen / feedMmSec);
    }

    let collision: ToolCollisionInfo | null = meta.collisionOverride || null;
    const toolObj = tools.find((t) => t.id === meta.toolId);
    const colGeom = toolColGeomMap.get(meta.toolId);
    const minRelZ = colGeom?.minRelZ ?? -2.0;

    // 1. Exact 2D Tool Polygon vs. Spinning Chuck Jaw & Chuck Face Collision Check
    if (
      !collision &&
      colGeom &&
      Math.min(from.z, to.z) + minRelZ <= maxJawZ + clearance + 0.5
    ) {
      const moveSteps = dist > 10 ? 4 : 2;
      let minJawClearance = Infinity;
      let closestZ = Math.min(from.z, to.z);
      let closestR = Math.min(from.x * 0.5, to.x * 0.5);

      for (let s = 0; s <= moveSteps && !collision; s++) {
        const t = s / moveSteps;
        let tipZ: number;
        let tipR: number;
        if (meta.arc) {
          const ang = meta.arc.startA + (meta.arc.endA - meta.arc.startA) * t;
          tipZ = meta.arc.cz + meta.arc.r * Math.cos(ang);
          tipR = meta.arc.cr + meta.arc.r * Math.sin(ang);
        } else {
          tipZ = from.z + (to.z - from.z) * t;
          tipR = (from.x + (to.x - from.x) * t) * 0.5;
        }
        if (toolObj?.category === 'DRILL') {
          tipR = 0;
        }
        if (tipZ + minRelZ > maxJawZ + clearance + 0.5) continue;

        for (const sp of colGeom.samplePts) {
          const wz = tipZ + sp.z;
          if (wz > maxJawZ + clearance) continue;
          const wr = Math.abs(tipR + sp.r);
          if (wr > maxJawR + clearance) continue;

          // Check spinning chuck face behind jaws (z <= chuckFaceZ, boreR <= |r| <= chuckOuterR)
          if (
            wz <= wh.chuckFaceZ - 0.05 &&
            wr >= wh.chuckBoreR + 0.08 &&
            wr <= wh.chuckOuterR - 0.08
          ) {
            collision = {
              kind: 'chuck_jaw',
              message: `CRASH: Tool holder strikes spinning chuck face at Z${wz.toFixed(1)}mm (Chuck face at Z${wh.chuckFaceZ.toFixed(1)}mm)!`,
              z: tipZ,
              r: tipR,
            };
            break;
          }

          // Check spinning chuck jaw 2D cross-section polygon
          if (jawPoly.length >= 3) {
            const bDist = distPointToPolyBoundary2D(wz, wr, jawPoly);
            const insideJaw = pointInPoly2D(wz, wr, jawPoly);
            if (insideJaw && bDist > 0.05) {
              collision = {
                kind: 'chuck_jaw',
                message: `CRASH: Tool holder/insert strikes spinning chuck jaws at Z${wz.toFixed(1)}mm, Ø${(wr * 2).toFixed(1)}mm!`,
                z: tipZ,
                r: tipR,
              };
              break;
            }
            const signedClr = insideJaw ? 0 : bDist;
            if (signedClr < minJawClearance) {
              minJawClearance = signedClr;
              closestZ = tipZ;
              closestR = tipR;
            }
          }
        }

        // Converse check: verify no jaw corner pokes inside a wide tool holder polygon
        if (!collision && colGeom.holderPoly.length >= 3) {
          for (const jp of jawPoly) {
            const lz = jp.z - tipZ;
            const lrUpper = jp.r - tipR;
            if (
              pointInPoly2D(lz, lrUpper, colGeom.holderPoly) &&
              distPointToPolyBoundary2D(lz, lrUpper, colGeom.holderPoly) > 0.05
            ) {
              collision = {
                kind: 'chuck_jaw',
                message: `CRASH: Chuck jaw strikes tool holder body at Z${jp.z.toFixed(1)}mm, Ø${(jp.r * 2).toFixed(1)}mm!`,
                z: tipZ,
                r: tipR,
              };
              break;
            }
          }
        }
      }

      // Emit a non-crash Caution warning if tool passes within clearance margin without physical contact
      if (
        !collision &&
        minJawClearance > 0.02 &&
        minJawClearance < clearance &&
        !emittedClearanceCautionOps.has(meta.opId)
      ) {
        emittedClearanceCautionOps.add(meta.opId);
        warnings.push({
          level: 'caution',
          opId: meta.opId,
          blockNumber: meta.opIndex,
          z: closestZ,
          r: closestR,
          msg: `Block ${meta.opIndex}: Workholding Clearance Caution — tool passes within ${minJawClearance.toFixed(2)}mm of spinning chuck jaws (margin ${clearance}mm).`,
          remedy: 'Increase workpiece Stick-out in Setup or reduce axial Z depth if additional jaw margin is desired.',
        });
      }
    }

    // 2. Check Rapid Traverse crashing into unmachined stock + ID Boring Bar shank clearance
    {
      const fromR = from.x * 0.5;
      const toR = to.x * 0.5;
      const midZ = (from.z + to.z) * 0.5;
      const midR = (fromR + toR) * 0.5;

      // Purely radial-outward or front-face-escaping short retracts out of a cut never plunge into stock
      const isPureOutwardEscape =
        toolObj?.category !== 'ID_BORE' &&
        toolObj?.category !== 'DRILL' &&
        toR >= fromR - 0.05 &&
        Math.abs(to.z - from.z) <= 1.2;

      if (
        !collision &&
        type === 'RAPID' &&
        !meta.skipStockRapidCheck &&
        !isPureOutwardEscape &&
        dist > 1.5
      ) {
        const sampleFracs = dist > 12 ? [0.25, 0.5, 0.75, 1.0] : [0.5, 1.0];
        for (const sf of sampleFracs) {
          const sz = from.z + (to.z - from.z) * sf;
          const sr = fromR + (toR - fromR) * sf;
          if (sz >= currentFrontZ - 0.35 || sz <= stockBackZ + 0.2) continue;
          const bIdx = zToBin(sz);
          const outerR = currentOuterR[bIdx];
          const innerR = currentInnerR[bIdx];
          if (outerR <= 0.25) continue;

          if (toolObj?.category === 'DRILL') {
            const drillR = Math.max(1.0, (toolObj.ic || 14) * 0.5);
            if (to.z < from.z - 0.2 && innerR < drillR - 0.65) {
              collision = {
                kind: 'stock_shoulder',
                message: `RAPID COLLISION: Drill G00 rapid plunges into solid stock at Z${sz.toFixed(1)}mm!`,
                z: sz,
                r: 0,
              };
              break;
            }
          } else if (toolObj?.category === 'ID_BORE') {
            if (sr > innerR + 0.75 && sr < outerR - 0.35) {
              collision = {
                kind: 'stock_shoulder',
                message: `RAPID COLLISION: Boring bar G00 rapid strikes upper bore wall (Ø${(innerR * 2).toFixed(1)}mm) at Z${sz.toFixed(1)}mm!`,
                z: sz,
                r: sr,
              };
              break;
            }
          } else {
            if (sr < outerR - 0.65 && sr >= innerR - 0.5) {
              collision = {
                kind: 'stock_shoulder',
                message: `RAPID COLLISION: G00 rapid move plunges into unmachined stock (Ø${(outerR * 2).toFixed(1)}mm) at Z${sz.toFixed(1)}mm!`,
                z: sz,
                r: sr,
              };
              break;
            }
          }
        }
      }

      // 3. Boring Bar Lower-Wall Shank Interference Check on ALL bore moves
      if (!collision && toolObj?.category === 'ID_BORE') {
        const barDrop = Math.abs(
          colGeom?.maxRelRDrop ?? (toolObj.shank || 12) * 1.135
        );
        const checkPts = [
          { z: from.z, r: fromR },
          { z: midZ, r: midR },
          { z: to.z, r: toR },
        ];
        for (const cp of checkPts) {
          // Cylindrical shank sits behind the cutting tip (+Z); only check when tip is inside the bore
          if (cp.z < currentFrontZ - 0.5 && cp.z > stockBackZ + 0.2) {
            const bIdx = zToBin(cp.z);
            if (currentOuterR[bIdx] <= 0.25) continue;
            // During a cutting pass in -Z, the spinning bore at & behind the tip is enlarged to cp.r
            const effectiveInnerR =
              type !== 'RAPID' && to.z <= from.z + 0.1
                ? Math.max(currentInnerR[bIdx], cp.r)
                : currentInnerR[bIdx];
            if (effectiveInnerR > 0.1) {
              if (cp.r - barDrop < -effectiveInnerR - 0.06) {
                collision = {
                  kind: 'stock_shoulder',
                  message: `BORING BAR COLLISION: Shank Ø${toolObj.shank}mm rubs lower bore wall (Ø${(effectiveInnerR * 2).toFixed(1)}mm) at Z${cp.z.toFixed(1)}mm!`,
                  z: cp.z,
                  r: cp.r,
                };
                break;
              }
            }
          }
        }
      }
    }

    if (collision && !emittedCollisionOps.has(`${meta.opId}_${collision.kind}`)) {
      emittedCollisionOps.add(`${meta.opId}_${collision.kind}`);
      warnings.push({
        level: 'error',
        opId: meta.opId,
        collisionKind: collision.kind,
        blockNumber: meta.opIndex,
        z: collision.z,
        r: collision.r,
        msg: `Block ${meta.opIndex}: ${collision.message}`,
        remedy:
          collision.kind === 'chuck_jaw'
            ? 'Increase workpiece Stick-out in Setup or reduce axial Z depth.'
            : collision.kind === 'undercut_gouge'
            ? 'Enable Auto Gouge-Protection or switch to a 35° VNMG / SVJBL profiling tool.'
            : 'Increase safe retract clearance or enlarge pilot bore diameter.',
      });
    }

    const opSt = opStationMap.get(meta.opId);

    // Analytical Kienzle Material Removal Rate (MRR cm^3/min), Cutting Power (kW), and Spindle Load (%)
    let mrrCm3Min = 0;
    let powerKw = 0;
    let spindleLoadPct = 0;
    if (type !== 'RAPID' && dist > 0.02) {
      const ratedKw = Math.max(1.0, Number(stock.spindlePowerKw) || 11.0);
      const kc11 = Math.max(250, workMat.kc1_1 || 1800);
      const krRad = (((toolObj?.kr || 95) * Math.PI) / 180);
      const chipH = Math.max(0.03, feedPerRev * Math.max(0.35, Math.abs(Math.sin(krRad))));
      const kc = Math.min(kc11 * 2.4, Math.max(kc11 * 0.7, kc11 * Math.pow(chipH, -0.25)));
      const midDia = Math.max(1.0, Math.abs(midMoveR) * 2.0);
      const vcMMin = (Math.PI * midDia * rpm) / 1000.0;

      if (type === 'DRILL' || toolObj?.category === 'DRILL') {
        const dDrill = Math.max(2.0, toolObj?.ic || 14.0);
        const zCheck = Math.min(currentFrontZ - 0.2, (from.z + to.z) * 0.5);
        const existingInnerDia =
          zCheck <= currentFrontZ + 0.2 ? currentInnerR[zToBin(zCheck)] * 2.0 : 0;
        if (to.z < from.z - 0.05 && to.z < currentFrontZ + 0.2) {
          const areaMm2 = Math.max(0, (Math.PI * 0.25) * (dDrill * dDrill - existingInnerDia * existingInnerDia));
          const vfMmMin = feedPerRev * rpm;
          mrrCm3Min = (areaMm2 * vfMmMin) / 1000.0;
        }
      } else if (type === 'GROOVE') {
        const wBlade = Math.max(1.2, toolObj?.ic || 3.0);
        const midZ = (from.z + to.z) * 0.5;
        const bMid = zToBin(midZ);
        const minSegR = Math.min(Math.max(0, from.x), Math.max(0, to.x)) * 0.5;
        const maxSegR = Math.max(Math.max(0, from.x), Math.max(0, to.x)) * 0.5;
        const isFaceGrv = toolObj?.category === 'FACE_GROOVE';
        const isIdGrv = toolObj?.category === 'ID_BORE';
        const engaged = isFaceGrv
          ? to.z <= from.z + 0.02 &&
            midZ <= currentFrontZ + 0.3 &&
            ipwCols[bMid].some((iv) => iv.r1 > minSegR + 0.03 && iv.r0 < maxSegR + wBlade - 0.03)
          : isIdGrv
          ? maxSegR > currentInnerR[bMid] + 0.03 && midZ <= currentFrontZ + 0.3
          : minSegR < currentOuterR[bMid] - 0.03 && midZ <= currentFrontZ + 0.3;
        if (engaged) {
          const effWidth =
            Math.abs(to.z - from.z) > 0.25 && Math.abs(to.x - from.x) < 0.25 && !isFaceGrv
              ? Math.min(wBlade, 0.35)
              : wBlade;
          mrrCm3Min = effWidth * feedPerRev * vcMMin;
        }
      } else if (type === 'THREAD') {
        const zMid = (from.z + to.z) * 0.5;
        if (zMid <= currentFrontZ + 0.5) {
          const effAp = Math.max(0.08, Math.min(0.45, feedPerRev * 0.14));
          mrrCm3Min = effAp * (feedPerRev * 0.35) * vcMMin;
        }
      } else {
        const dz = Math.abs(to.z - from.z);
        const dr = Math.abs(to.x - from.x) * 0.5;
        if (dz < 0.25 * dr && dr > 0.2) {
          // Radial facing cut
          const zCut = (from.z + to.z) * 0.5;
          if (zCut <= currentFrontZ + 0.15) {
            const apFace = Math.max(0.15, Math.min(4.0, currentFrontZ - zCut));
            mrrCm3Min = apFace * feedPerRev * vcMMin;
          }
        } else {
          // Axial / contour turning or boring cut
          let maxAp = 0;
          const isId = toolObj?.category === 'ID_BORE';
          const fracs = [0.2, 0.45, 0.7, 0.9];
          for (const sf of fracs) {
            let sz: number;
            let sr: number;
            if (meta.arc) {
              const ang = meta.arc.startA + (meta.arc.endA - meta.arc.startA) * sf;
              sz = meta.arc.cz + meta.arc.r * Math.cos(ang);
              sr = meta.arc.cr + meta.arc.r * Math.sin(ang);
            } else {
              sz = from.z + (to.z - from.z) * sf;
              sr = (from.x + (to.x - from.x) * sf) * 0.5;
            }
            if (sz > currentFrontZ + 0.2 || sz < stockBackZ - 0.2) continue;
            const b = zToBin(sz);
            if (currentOuterR[b] <= 0.1) continue;
            const ap = isId ? sr - currentInnerR[b] : currentOuterR[b] - sr;
            if (ap > maxAp) maxAp = ap;
          }
          // Outward 45° retract escape moves do not cut significant volume
          const isRetractEscape = !isId ? to.x > from.x + 0.4 && to.z > from.z + 0.15 : to.x < from.x - 0.4 && to.z > from.z + 0.15;
          if (maxAp > 0.03 && !isRetractEscape) {
            const clampedAp = Math.min(8.5, maxAp);
            mrrCm3Min = clampedAp * feedPerRev * vcMMin;
          }
        }
      }

      if (mrrCm3Min > 0.001) {
        const eta = 0.85;
        powerKw = Number(((mrrCm3Min * kc) / (60000.0 * eta)).toFixed(2));
        mrrCm3Min = Number(mrrCm3Min.toFixed(2));
        spindleLoadPct = Number(((powerKw / ratedKw) * 100).toFixed(1));
        if (spindleLoadPct > 100 && !emittedCollisionOps.has(`${meta.opId}_overload`)) {
          emittedCollisionOps.add(`${meta.opId}_overload`);
          warnings.push({
            level: 'caution',
            opId: meta.opId,
            blockNumber: meta.opIndex,
            z: (from.z + to.z) * 0.5,
            r: (from.x + to.x) * 0.25,
            msg: `Block ${meta.opIndex}: Spindle Overload Caution — peak cut requires ${powerKw.toFixed(1)} kW (${spindleLoadPct.toFixed(0)}% of ${ratedKw} kW spindle rating, MRR ${mrrCm3Min.toFixed(0)} cm³/min).`,
            remedy: 'Reduce Depth of Cut (DOC), feed rate, or CSS surface speed.',
          });
        }
      }
    }

    const idx = segments.length;
    segments.push({
      from: { x: from.x, z: from.z },
      to: { x: to.x, z: to.z },
      type,
      opId: meta.opId,
      opIndex: meta.opIndex,
      blockColor: meta.blockColor,
      toolId: meta.toolId,
      tCode: opSt?.tCode,
      toolStation: opSt?.station,
      rpm,
      spindleDir: meta.spindleDir || 'CW',
      feed: type === 'RAPID' ? 0 : feedPerRev,
      duration: dur,
      arc: meta.arc || null,
      gcodeIdx: rawLines.length,
      collision,
      mrrCm3Min,
      powerKw,
      spindleLoadPct,
    });
    return idx;
  };

  const pushSetupLine = (line: string) => {
    if (post.dialect !== 'FANUC_0T' || /^\s*[;(]/.test(line)) {
      pushLine(line);
      return;
    }
    const commentStart = line.search(/[;(]/);
    const code = commentStart < 0 ? line : line.slice(0, commentStart);
    const comment = commentStart < 0 ? '' : line.slice(commentStart);
    const unit = code.match(/\bG2[01]\b/i);
    if (!unit) {
      pushLine(line);
      return;
    }
    const rest = code.replace(/\bG2[01]\b/i, '').trim();
    const hasOtherWords = rest.replace(/^N\d+\s*/i, '').trim().length > 0;
    if (!hasOtherWords) {
      pushLine(line);
      return;
    }
    pushLine(unit[0]);
    pushLine(`${rest}${comment ? ` ${comment}` : ''}`.trim());
  };

  const programDate = options?.programInfo?.date || new Date().toISOString().slice(0, 10);
  const headerStartIdx = rawLines.length;

  // Emit Program Header & Setup (honoring custom Post Editor [header]/[setup] concepts and [codes])
  if (hasCustomConcept('header')) {
    renderConceptLines(post.concepts!.header, {}).forEach(pushSetupLine);
  } else {
    const activeUnitCode =
      post.units === 'INCH' ? resolvedCodes.units_inch : resolvedCodes.units_mm;
    const safeProjectTitle = sanitizeNcComment(stock.projectTitle || 'LATHE PART');
    const todayStr = programDate;
    const activeWorkOff = resolvedCodes.work_offset_1 || stock.workOffset || 'G54';
    const headerLines = post.header
      .replace(/\{PROG\}/g, post.progNum || 'O1001')
      .replace(/\{TITLE\}/g, safeProjectTitle)
      .replace(/\{DATE\}/g, todayStr)
      .replace(/\{WORK_OFFSET\}/g, activeWorkOff)
      .replace(/\bG5[4-9]\b/g, activeWorkOff)
      .split('\n');
    headerLines.forEach((l) => {
      let line = l.trim();
      if (!line) return;
      if (!line.startsWith('(') && !line.startsWith(';')) {
        line = line.replace(/\bG2[01]\b/g, activeUnitCode);
        if (post.dialect === 'LINUXCNC') {
          line = line.replace(/\bG[78]\b/g, post.xMode === 'RAD' ? 'G8' : 'G7');
        }
        if (post.codes?.feed_per_rev) {
          line = line.replace(/\bG9[4589]\b/g, resolvedCodes.feed_per_rev);
        }
        if (post.codes?.plane_zx) {
          line = line.replace(/\bG18\b/g, resolvedCodes.plane_zx);
        }
        if (post.codes?.comp_off) {
          line = line.replace(/\bG40\b/g, resolvedCodes.comp_off);
        }
        if (post.codes?.cycle_cancel) {
          line = line.replace(/\bG80\b/g, resolvedCodes.cycle_cancel);
        }
      }
      pushSetupLine(line);
    });
  }
  if (post.programInfoHeader !== false) {
    const info = buildProgramInfoComments(stock, post, workMat.name, {
      date: programDate,
      appVersion: options?.programInfo?.appVersion,
    });
    // Directly after the program number (or the leading title comment / tape start).
    let insertAt = headerStartIdx;
    for (let i = headerStartIdx; i < rawLines.length; i++) {
      const text = rawLines[i].text.trim();
      if (text === '%') {
        insertAt = i + 1;
        continue;
      }
      if (/^O\d+/i.test(text) || /^[(;]/.test(text)) insertAt = i + 1;
      break;
    }
    rawLines.splice(
      insertAt,
      0,
      ...info.map((text) => ({ text, segIdx: null, forceN: false }))
    );
  }
  if (hasCustomConcept('setup')) {
    renderConceptLines(post.concepts!.setup, {
      'code units_mm':
        post.units === 'INCH' ? resolvedCodes.units_inch : resolvedCodes.units_mm,
    }).forEach(pushSetupLine);
  }

  const clearanceX = Math.max(stock.od + 6.0, (stock.safeRadiusMm || 35) * 2);
  const clearanceZ = Math.max(
    stock.faceAllow + 5.0 + maxOpStartExt,
    stock.safeZMm || 10
  );
  const changeX = Math.max(clearanceX + 20, (stock.changeRadiusMm || 60) * 2);
  const changeZ = Math.max(clearanceZ + 20, stock.changeZMm || 45);
  let curPos = { x: changeX, z: changeZ };
  let lastToolCallKey: string | null = null;

  const isCannedActive =
    post.useCanned && post.dialect !== 'EXPANDED' && post.dialect !== 'GENERIC_PLAIN';
  // Other 0T cycles need independent eligibility checks.
  const supportsFanucBoxCycles =
    isCannedActive && post.dialect !== 'LINUXCNC' && post.dialect !== 'FANUC_0T';
  const use2LineG71 = supportsFanucBoxCycles || (isCannedActive && post.dialect === 'FANUC_0T');
  const use1LineG71 = false;
  if (post.dialect === 'FANUC_0T' && post.useCanned) {
    warnings.push({
      level: 'caution',
      msg: 'FANUC 0T canned-cycle simulation is approximate; verify control options, parameters and machine clearances, then prove out the program.',
    });
  }

  const emitRapidLine = (
    opts: { x?: number; z?: number; prefix?: string; nPrefix?: string },
    segIdx: number | null,
    opId: string,
    forceN = false
  ) => {
    const { xStr, zStr, xChangedStr, zChangedStr } = consumeXZChanged(opts.x, opts.z);
    const leadPrefix = `${opts.nPrefix || ''}${opts.prefix ? `${opts.prefix.trim()} ` : ''}`;
    if (hasCustomConcept('rapid')) {
      const rendered = renderConceptLines(post.concepts!.rapid, {
        X: xStr,
        Z: zStr,
        'X changed': xChangedStr,
        'Z changed': zChangedStr,
      });
      rendered.forEach((line, idx) => {
        const finalLine = idx === 0 && leadPrefix ? `${leadPrefix}${line}` : line;
        pushLine(finalLine, segIdx, idx === 0 ? forceN : false, opId);
      });
      return;
    }
    const parts = [resolvedCodes.rapid];
    if (opts.prefix) parts.push(opts.prefix.trim());
    if (xStr) parts.push(`X${xStr}`);
    if (zStr) parts.push(`Z${zStr}`);
    pushLine(`${opts.nPrefix || ''}${parts.join(' ')}`, segIdx, forceN, opId);
  };

  const emitFeedLine = (
    opts: {
      x?: number;
      z?: number;
      f?: number;
      xStart?: number;
      zStart?: number;
      prefix?: string;
      nPrefix?: string;
      rpmOverride?: number;
    },
    segIdx: number | null,
    opId: string,
    forceN = false
  ) => {
    const { xStr, zStr, xChangedStr, zChangedStr } = consumeXZChanged(opts.x, opts.z);
    const hasFeed = opts.f !== undefined;
    const { fStr, fChangedStr } = hasFeed
      ? consumeFeedChanged(opts.f!, opts.rpmOverride)
      : { fStr: '', fChangedStr: '' };
    const leadPrefix = `${opts.nPrefix || ''}${opts.prefix ? `${opts.prefix.trim()} ` : ''}`;
    if (hasCustomConcept('feed')) {
      const rendered = renderConceptLines(post.concepts!.feed, {
        X: xStr,
        Z: zStr,
        'X changed': xChangedStr,
        'Z changed': zChangedStr,
        'X start': opts.xStart !== undefined ? formatX(opts.xStart) : xStr,
        'Z start': opts.zStart !== undefined ? formatZ(opts.zStart) : zStr,
        F: fStr,
        'F changed': fChangedStr,
      });
      if (rendered.length > 0) {
        rendered.forEach((line, idx) => {
          const finalLine = idx === 0 && leadPrefix ? `${leadPrefix}${line}` : line;
          pushLine(finalLine, segIdx, idx === 0 ? forceN : false, opId);
        });
        return;
      }
    }
    const parts = [resolvedCodes.feed];
    if (opts.prefix) parts.push(opts.prefix.trim());
    if (xStr) parts.push(`X${xStr}`);
    if (zStr) parts.push(`Z${zStr}`);
    if (fStr) parts.push(`F${fStr}`);
    pushLine(`${opts.nPrefix || ''}${parts.join(' ')}`, segIdx, forceN, opId);
  };

  const emitArcMoveLine = (
    opts: {
      xStart: number;
      zStart: number;
      xEnd: number;
      zEnd: number;
      arc: ArcGeometry | null | undefined;
      rFallback: number;
      dir2D: 'CW' | 'CCW';
      f: number;
    },
    segIdx: number | null,
    opId: string
  ) => {
    const { xStr, zStr, xChangedStr, zChangedStr } = consumeXZChanged(opts.xEnd, opts.zEnd);
    const { fStr, fChangedStr } = consumeFeedChanged(opts.f);
    const isCw = post.turret === 'FRONT' ? opts.dir2D === 'CCW' : opts.dir2D === 'CW';
    const gCode = isCw ? resolvedCodes.arc_cw : resolvedCodes.arc_ccw;
    const conceptName = isCw ? 'arc_cw' : 'arc_ccw';
    const rStart = opts.xStart * 0.5;
    const iVal = opts.arc ? opts.arc.cr - rStart : 0;
    const kVal = opts.arc ? opts.arc.cz - opts.zStart : 0;
    const rVal = opts.arc ? opts.arc.r : opts.rFallback;

    if (hasCustomConcept(conceptName)) {
      const lines = renderConceptLines(post.concepts![conceptName], {
        X: xStr,
        Z: zStr,
        'X changed': xChangedStr,
        'Z changed': zChangedStr,
        'X start': formatX(opts.xStart),
        'Z start': formatZ(opts.zStart),
        I: formatR(iVal),
        K: formatR(kVal),
        R: formatR(rVal),
        F: fStr,
        'F changed': fChangedStr,
      });
      if (lines.length > 0) {
        lines.forEach((l) => pushLine(l, segIdx, false, opId));
        return;
      }
    }

    if (post.arcFmt === 'IK' && opts.arc) {
      pushLine(
        `${gCode} X${xStr} Z${zStr} I${formatR(iVal)} K${formatR(kVal)} F${fStr}`,
        segIdx,
        false,
        opId
      );
      return;
    }
    pushLine(`${gCode} X${xStr} Z${zStr} R${formatR(rVal)} F${fStr}`, segIdx, false, opId);
  };

  let blockCounter = 0;
  const checkedGeometryTools = new Set<string>();
  for (let opIdx = 0; opIdx < ops.length; opIdx++) {
    const op = ops[opIdx];
    if (!op.enabled) continue;
    blockCounter++;
    const blockColor = BLOCK_COLORS[(blockCounter - 1) % BLOCK_COLORS.length];
    const tool = tools.find((t) => t.id === op.toolId) || tools[0];
    if (!tool) continue;

    if (op.type !== 'MACHINE_FN' && !checkedGeometryTools.has(tool.id)) {
      checkedGeometryTools.add(tool.id);
      warnings.push({
        level: 'caution',
        opId: op.id,
        blockNumber: blockCounter,
        msg: `Block ${blockCounter} (${op.name}): Tool geometry and holder/insert fit are approximate and not manufacturer-verified.`,
        remedy: 'Verify the insert dimensions, holder compatibility and complete machine clearances against the actual tooling before machining.',
      });
      const minimumIc = tool.category === 'DRILL' || tool.shape === 'DR'
        ? 2
        : tool.category === 'GROOVE' || tool.category === 'FACE_GROOVE' || tool.shape === 'G'
        ? 0.5
        : 0;
      if (!Number.isFinite(tool.ic) || tool.ic <= 0 || tool.ic < minimumIc) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): Tool diameter or insert width is invalid or below the supported minimum${minimumIc > 0 ? ` of ${minimumIc}mm` : ''}.`,
          remedy: 'Enter a supported positive tool diameter or insert width before generating a program.',
        });
      }
      if (tool.category !== 'DRILL' && tool.shape !== 'DR' && (!Number.isFinite(tool.nr) || tool.nr <= 0)) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): A positive insert corner radius is required by the tool model.`,
          remedy: 'Enter the actual insert corner radius before generating a program.',
        });
      }
      if (tool.shape === 'R' && Math.abs(tool.nr * 2 - tool.ic) > 0.001) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): Round insert radius must equal half its IC.`,
          remedy: 'Set the IC and nose radius to the dimensions specified for the actual insert.',
        });
      }
      if (tool.category !== 'DRILL' && tool.shape !== 'R' && tool.nr > 0) {
        const effectiveRadius = computeTool2DGeometry(tool, 1, post.turret).noseRadius;
        if (effectiveRadius + 1e-6 < tool.nr) {
          warnings.push({
            level: 'error',
            opId: op.id,
            blockNumber: blockCounter,
            msg: `Block ${blockCounter} (${op.name}): Insert corner radius R${tool.nr}mm exceeds the modeled geometry; the model uses R${effectiveRadius.toFixed(3)}mm.`,
            remedy: 'Correct the corner radius or insert dimensions using the manufacturer specifications before using this tool.',
          });
        }
      }
    }

    // Tailstock Live Center Collision Checks
    if (stock.useTailstock && op.type !== 'MACHINE_FN') {
      if (
        op.type === 'DRILL' ||
        op.type === 'CENTER_DRILL' ||
        op.type === 'TAP' ||
        op.type === 'ID_ROUGH' ||
        op.type === 'ID_FINISH' ||
        op.type === 'ID_GROOVE' ||
        op.type === 'ID_THREAD'
      ) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: 0,
          r: 0,
          msg: `Block ${blockCounter} (${op.name}): TAILSTOCK COLLISION! Live center cone sits on centerline X0/Z0 and blocks axial drilling / internal operations.`,
          remedy: 'Disable Tailstock Live Center in Setup for center-drilling or ID boring.',
        });
      } else if (op.type === 'FACE' && (op.targetDia ?? stock.id) <= 10) {
        warnings.push({
          level: 'caution',
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          z: 0,
          r: 4,
          msg: `Block ${blockCounter} (${op.name}): Tailstock live center interferes with facing to X${(op.targetDia ?? 0).toFixed(1)}mm at Z0.`,
          remedy: 'Increase Target Diameter > 10mm or retract tailstock before facing centerline.',
        });
      } else if (op.type === 'PART_OFF' && (op.endDia ?? -1) <= 10) {
        warnings.push({
          level: 'caution',
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          z: op.zCut ?? -stock.length,
          r: 4,
          msg: `Block ${blockCounter} (${op.name}): Parting to centerline while Tailstock Live Center is engaged risks pinching the cutoff blade.`,
          remedy: 'Leave a parting stub or retract tailstock prior to cutoff.',
        });
      }
    }

    // Handle Machine Function blocks (Stop, Optional Stop, Coolant Off, Note)
    if (op.type === 'MACHINE_FN') {
      pushLine(
        `(BLOCK ${blockCounter}: MACHINE FUNCTION — ${op.name.toUpperCase()})`,
        null,
        false,
        op.id
      );
      if (op.operatorNote) {
        pushLine(`(${op.operatorNote.toUpperCase()})`, null, false, op.id);
      }
      if (op.machineFn === 'PROGRAM_STOP') pushLine('M00', null, false, op.id);
      else if (op.machineFn === 'OPTIONAL_STOP') pushLine('M01', null, false, op.id);
      else if (op.machineFn === 'SPINDLE_STOP')
        pushLine(resolvedCodes.spindle_stop, null, false, op.id);
      else if (op.machineFn === 'COOLANT_OFF')
        pushLine(resolvedCodes.coolant_off, null, false, op.id);
      residualPolyAfterBlock[op.id] = snapshotResidualPoly();
      continue;
    }

    const resolvedStation = resolveOpToolStation(op, tool, post.tDigits);
    const { tNum, offNum, tCode } = resolvedStation;
    opStationMap.set(op.id, {
      station: resolvedStation.station,
      offset: resolvedStation.offset,
      tCode,
    });
    const isFixedRpmMode =
      op.type === 'OD_THREAD' ||
      op.type === 'ID_THREAD' ||
      op.type === 'DRILL' ||
      op.type === 'CENTER_DRILL' ||
      op.type === 'TAP' ||
      op.spindleMode === 'RPM';
    const cssEffective = (op.css || 200) * matFactor;
    const maxRpm = Math.min(stock.maxSpindleRpm || 4000, op.maxRpm || 2800);
    const refDia = Math.max(
      12,
      op.startDia ||
        op.majorDia ||
        (op.type.startsWith('ID_') ? op.pilotDia || 20 : stock.od * 0.7)
    );
    const estRpm = isFixedRpmMode
      ? Math.min(maxRpm, op.rpm || (op.type === 'TAP' ? 500 : 1200))
      : Math.min(maxRpm, Math.round((cssEffective * 1000) / (Math.PI * refDia)));
    activeBlockRpm = estRpm;
    // Surface speed word S: m/min in G21 (MM), SFM (ft/min) in G20 (INCH)
    const cssSurfaceWord =
      post.units === 'INCH'
        ? Math.max(20, Math.round(cssEffective * 3.28084))
        : Math.max(10, Math.round(cssEffective));

    const coolantCode =
      post.useCoolant && op.coolant !== 'OFF'
        ? op.coolant === 'MIST'
          ? resolvedCodes.coolant_mist || 'M07'
          : resolvedCodes.coolant_flood || 'M08'
        : resolvedCodes.coolant_off;

    const effMounting = resolveRearTurretToolMounting(tool, post.turret);
    const requiredSpindleDir =
      op.type === 'TAP'
        ? (op.tapHand || (tool.hand === 'L' ? 'LH' : 'RH')) === 'LH'
          ? 'CCW'
          : 'CW'
        : resolveRequiredSpindleDir(tool, post.turret);
    const activeSpindleDir: 'CW' | 'CCW' =
      op.spindleDir && op.spindleDir !== 'AUTO' ? op.spindleDir : requiredSpindleDir;
    const activeSpindleCode =
      activeSpindleDir === 'CW' ? resolvedCodes.spindle_cw : resolvedCodes.spindle_ccw;

    // Slant-Bed Rear-Turret / Front-Turret Rake vs Spindle Rotation Safety Audit
    if (tool.category !== 'DRILL' && tool.shape !== 'DR' && activeSpindleDir !== requiredSpindleDir) {
      warnings.push({
        level: 'error',
        opId: op.id,
        blockNumber: blockCounter,
        msg: `Block ${blockCounter} (${op.name}): SPINDLE / RAKE CONFLICT! ${tool.holder} is mounted ${
          effMounting === 'INVERTED' ? 'Inverted (face-down)' : 'Face-Up (pocket front)'
        } on the ${post.turret === 'REAR' ? 'Slant-Bed Rear' : 'Front'} Turret and requires ${
          requiredSpindleDir === 'CW' ? 'M03 (Forward CW)' : 'M04 (Reverse CCW)'
        }, but ${activeSpindleCode} (${activeSpindleDir}) spins the workpiece into the back of the steel holder!`,
        remedy: `Set Operation Spindle Direction to Auto (${
          requiredSpindleDir === 'CW' ? 'M03' : 'M04'
        }) or flip Tool Turret Mounting in the Tool Library.`,
      });
    }

    // Warn if a +Z back-turning tool (e.g. LH PCLNL mounted Inverted on Rear Turret, Tip T4) is assigned to a right-to-left (-Z) cycle
    const extMirrorsZ = doesExternalToolMirrorZ(tool, post.turret);
    const idBackBoresZ = doesIdToolBackBore(tool, post.turret);
    const reversedFinish = op.chainMode === 'CHAIN' && Boolean(op.customChainReversed) &&
      Array.isArray(op.customChain) && op.customChain.length >= 2;
    if (
      extMirrorsZ &&
      (op.type === 'OD_ROUGH' ||
        (op.type === 'OD_FINISH' && !reversedFinish) ||
        (op.type === 'STRAIGHT_TURN' && (op.endZ ?? -30) < (op.startZ ?? 0)) ||
        (op.type === 'OD_THREAD' && (op.zEnd ?? op.endZ ?? -20) < (op.zStart ?? 2)))
    ) {
      warnings.push({
        level: 'caution',
        critical: true,
        opId: op.id,
        blockNumber: blockCounter,
        msg: `Block ${blockCounter} (${op.name}): Tool Handedness Caution — ${tool.holder} (${
          tool.hand || 'L'
        }-hand, ${effMounting === 'INVERTED' ? 'Inverted M03' : 'Face-Up M04'}) has its main cutting edge oriented toward +Z (back-turning, Tip T4), whereas this cycle feeds right-to-left toward -Z.`,
        remedy:
          post.turret === 'REAR'
            ? 'Select a Right-Hand holder (e.g. PCLNR / PDJNR / SER, Inverted M03) for -Z cutting, or switch this LH tool to Face-Up (M04 CCW).'
            : 'Select a Right-Hand holder for right-to-left (-Z) cutting.',
      });
    } else if (
      idBackBoresZ &&
      (op.type === 'ID_ROUGH' ||
        (op.type === 'ID_FINISH' && !reversedFinish) ||
        (op.type === 'ID_THREAD' && (op.zEnd ?? op.endZ ?? -20) < (op.zStart ?? 2)))
    ) {
      warnings.push({
        level: 'caution',
        critical: true,
        opId: op.id,
        blockNumber: blockCounter,
        msg: `Block ${blockCounter} (${op.name}): ID Back-Boring Tool Caution — ${tool.holder} is configured as a +Z back-boring hook bar (Tip T1), whereas this bore cycle feeds toward -Z.`,
        remedy:
          'Use an RH boring bar (e.g. S12M-SCLCR / SIR, Inverted M03) or LH Face-Up bar (S16Q-SCLCL / SIL, M04 CCW) for -Z boring.',
      });
    }
    if (reversedFinish && ((op.type === 'OD_FINISH' && tool.category === 'OD_TURN' && !extMirrorsZ) ||
        (op.type === 'ID_FINISH' && tool.category === 'ID_BORE' && !idBackBoresZ))) {
      warnings.push({
        level: 'caution',
        critical: true,
        opId: op.id,
        blockNumber: blockCounter,
        msg: `Block ${blockCounter} (${op.name}): The selected tool is oriented for -Z cutting, but the selected finishing chain runs toward +Z.`,
        remedy: 'Select a suitable back-turning or back-boring tool and independently verify its holder clearance and approach.',
      });
    }

    const blockVars = {
      'block number': String(blockCounter),
      'block type safe': sanitizeNcComment(op.type.replace(/_/g, ' ')),
      'block name safe': sanitizeNcComment(op.name),
      'tool number 2': tNum,
      'tool offset 2': offNum,
      'tool code': tCode,
      'tool description safe': sanitizeNcComment(`${tool.holder} / ${tool.insert}`),
      'S max': String(maxRpm),
      S: post.useCss && !isFixedRpmMode ? String(cssSurfaceWord) : String(estRpm),
      'code spindle_dir': activeSpindleCode,
      'code spindle_cw': resolvedCodes.spindle_cw,
      'code spindle_ccw': resolvedCodes.spindle_ccw,
    };

    if (hasCustomConcept('block_start')) {
      renderConceptLines(post.concepts!.block_start, blockVars).forEach((l) =>
        pushLine(l, null, false, op.id)
      );
    } else {
      pushLine(`(BLOCK ${blockCounter}: ${sanitizeNcComment(op.name)})`, null, false, op.id);
    }

    const buildDefaultCssSpindleStr = () =>
      post.dialect === 'LINUXCNC'
        ? `${resolvedCodes.css} D${maxRpm} S${cssSurfaceWord} ${activeSpindleCode}`
        : `${resolvedCodes.css} S${cssSurfaceWord} ${activeSpindleCode}`;

    const emitSpindleLines = () => {
      if (post.useCss && !isFixedRpmMode) {
        if (hasCustomConcept('spindle_css')) {
          renderConceptLines(post.concepts!.spindle_css, blockVars).forEach((l) =>
            pushLine(l, null, false, op.id)
          );
          return buildDefaultCssSpindleStr();
        }
        return buildDefaultCssSpindleStr();
      }
      if (hasCustomConcept('spindle_rpm')) {
        renderConceptLines(post.concepts!.spindle_rpm, blockVars).forEach((l) =>
          pushLine(l, null, false, op.id)
        );
        return `${resolvedCodes.rpm} S${estRpm} ${activeSpindleCode}`;
      }
      return `${resolvedCodes.rpm} S${estRpm} ${activeSpindleCode}`;
    };

    const toolCallKey = `${tool.id}::${tCode}`;
    if (toolCallKey !== lastToolCallKey) {
      resetModalWords();
      if (hasCustomConcept('tool_change')) {
        renderConceptLines(post.concepts!.tool_change, blockVars).forEach((l) =>
          pushLine(l, null, false, op.id)
        );
        const useCustomSpindle =
          post.useCss && !isFixedRpmMode
            ? hasCustomConcept('spindle_css')
            : hasCustomConcept('spindle_rpm');
        if (useCustomSpindle) {
          emitSpindleLines();
        } else {
          if (post.useCss && !isFixedRpmMode) {
            if (post.dialect !== 'LINUXCNC') {
              pushLine(`G50 S${maxRpm}`, null, false, op.id);
            }
            pushLine(buildDefaultCssSpindleStr(), null, false, op.id);
          } else {
            pushLine(
              `${resolvedCodes.rpm} S${estRpm} ${activeSpindleCode}`,
              null,
              false,
              op.id
            );
          }
        }
        if (post.useCoolant && op.coolant !== 'OFF') {
          pushLine(coolantCode, null, false, op.id);
        }
      } else {
        const spindleStr =
          post.useCss && !isFixedRpmMode
            ? buildDefaultCssSpindleStr()
            : `${resolvedCodes.rpm} S${estRpm} ${activeSpindleCode}`;
        const tcDesc = sanitizeNcComment(`${tool.holder} / ${tool.insert}`);
        const tcLines = post.toolChange
          .replace(/\{T\}/g, tCode)
          .replace(/\{DESC\}/g, tcDesc)
          .replace(/\{TOOL_NAME\}/g, sanitizeNcComment(tool.name || tcDesc))
          .replace(/\{XHOME\}/g, formatX(changeX))
          .replace(/\{ZHOME\}/g, formatZ(changeZ))
          .replace(/\{SMAX\}/g, String(maxRpm))
          .replace(/\{SPINDLE\}/g, spindleStr)
          .replace(/\{COOLANT\}/g, post.useCoolant && op.coolant !== 'OFF' ? coolantCode : '')
          .split('\n');
        tcLines.forEach((l) => {
          const trimmed = l.trim();
          if (!trimmed) return;
          // Suppress Fanuc G50 S clamp line if template had it while running fixed G97 or LinuxCNC
          if (/^G50\s+S\d+/i.test(trimmed) && (!post.useCss || isFixedRpmMode || post.dialect === 'LINUXCNC')) {
            return;
          }
          pushLine(trimmed, null, false, op.id);
        });
      }
      lastToolCallKey = toolCallKey;
    } else {
      const useCustomSpindle =
        post.useCss && !isFixedRpmMode
          ? hasCustomConcept('spindle_css')
          : hasCustomConcept('spindle_rpm');
      if (useCustomSpindle) {
        emitSpindleLines();
      } else {
        if (post.useCss && !isFixedRpmMode) {
          pushLine(buildDefaultCssSpindleStr(), null, false, op.id);
        } else {
          pushLine(
            `${resolvedCodes.rpm} S${estRpm} ${activeSpindleCode}`,
            null,
            false,
            op.id
          );
        }
      }
      if (post.useCoolant) pushLine(coolantCode, null, false, op.id);
    }

    // Undercut / Groove / Cutter-Geometry Interference Check & Envelope Offset
    const psi = computeToolBackClearance(tool);
    const minFree = op.minFreeAngleDeg ?? 2.0;
    const gougeProtectEnabled = op.gougeProtect !== false;
    const opStartExt = Math.max(0, op.startExtMm ?? 0);
    const opEndExt = Math.max(0, op.endExtMm ?? 0);
    const opExtMode: ToolpathExtensionMode = op.extMode || 'TANGENTIAL';
    const hasCustomChain =
      op.chainMode === 'CHAIN' && Array.isArray(op.customChain) && op.customChain.length >= 2;
    const opForwardChain = hasCustomChain
      ? op.customChain![0].z >= op.customChain![op.customChain!.length - 1].z
        ? op.customChain!
        : reverseProfileVertices(op.customChain!)
      : null;
    const opCustomResolved = opForwardChain ? resolveProfile(opForwardChain) : null;
    const opOdSource = opCustomResolved ?? odResolved;
    const opIdSource = opCustomResolved ?? idResolved;
    const isOdFinishReversed =
      op.type === 'OD_FINISH' && hasCustomChain && Boolean(op.customChainReversed);
    const isIdFinishReversed =
      op.type === 'ID_FINISH' && hasCustomChain && Boolean(op.customChainReversed);
    if (op.type === 'OD_FINISH' && !isOdFinishReversed) {
      const features = findBackTurningSegments(opOdSource.poly, tool, post.turret, minFree);
      if (features.length) {
        const backTool = tools.find((candidate) =>
          candidate.category === 'OD_TURN' && doesExternalToolMirrorZ(candidate, post.turret)
        );
        warnings.push({
          level: 'caution',
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          z: features[0].z,
          msg: `Block ${blockCounter} (${op.name}): OD flank near Z${features[0].z.toFixed(2)}mm may require back turning; the selected -Z tool may not reach it.`,
          remedy: backTool
            ? `Review a separate +Z finishing chain with ${backTool.holder}; verify tool clearance, stock and approach.`
            : 'Review a separate +Z finishing chain and a suitable back-turning tool; verify clearance, stock and approach.',
        });
      }
    }

    const rawExtOdBase =
      op.type === 'OD_ROUGH' || op.type === 'OD_FINISH'
        ? extendResolvedProfile(
            opOdSource,
            isOdFinishReversed ? opEndExt : opStartExt,
            isOdFinishReversed ? opStartExt : opEndExt,
            opExtMode,
            { minR: 0 }
          )
        : opOdSource;
    const extOdBase =
      (op.type === 'OD_ROUGH' || op.type === 'OD_FINISH') && op.regionEnabled
        ? clipResolvedProfileToRegion(rawExtOdBase, op, false)
        : rawExtOdBase;
    let activeOdResolved = extOdBase;
    let ncOdFinishResolved = extOdBase;

    if (op.type === 'OD_ROUGH' || op.type === 'OD_FINISH') {
      const defaultOdTnr = isOdFinishReversed ? 'G41' : 'G42';
      const tnrMode = op.tnrComp || defaultOdTnr;
      const compMode = op.tnrCompMode || 'COMPUTER';
      const compensateNose = op.type === 'OD_ROUGH' ? true : tnrMode !== 'NONE';
      const reverseNose =
        op.type === 'OD_FINISH' &&
        (isOdFinishReversed ? tnrMode === 'G42' : tnrMode === 'G41');

      if (op.type === 'OD_FINISH' && tnrMode === 'NONE') {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): Cutter compensation is set to G40 (Cancelled) — tool nose radius R${tool.nr}mm is not compensated on tapers, chamfers, or arcs.`,
          remedy: `Set Cutter Compensation to ${defaultOdTnr} for accurate OD contour finishing.`,
        });
      } else if (reverseNose && !isOdFinishReversed) {
        warnings.push({
          level: 'caution',
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): G41 (Left) selected on right-to-left OD finishing — offsets nose radius R${tool.nr}mm into the part instead of away from it.`,
          remedy: 'Switch Cutter Compensation from G41 to G42 (Right) for right-to-left OD turning.',
        });
      }

      const safeRes = computeCutterSafeProfile(extOdBase, tool, {
        allowX: op.type === 'OD_ROUGH' ? op.allowX ?? 0.5 : op.allowX ?? 0,
        allowZ: op.type === 'OD_ROUGH' ? op.allowZ ?? 0.15 : op.allowZ ?? 0,
        minFreeAngleDeg: minFree,
        gougeProtect: gougeProtectEnabled,
        isIdBore: false,
        turret: post.turret,
        compensateNoseRadius: compensateNose,
        reverseNoseComp: isOdFinishReversed ? false : reverseNose,
      });
      activeOdResolved = isOdFinishReversed
        ? reverseResolvedProfile(safeRes.profile)
        : safeRes.profile;
      const rawNcOdFin =
        op.type === 'OD_FINISH' && compMode === 'CONTROL' && tnrMode !== 'NONE'
          ? computeCutterSafeProfile(extOdBase, tool, {
              allowX: op.allowX ?? 0,
              allowZ: op.allowZ ?? 0,
              minFreeAngleDeg: minFree,
              gougeProtect: gougeProtectEnabled,
              isIdBore: false,
              turret: post.turret,
              compensateNoseRadius: false,
            }).profile
          : safeRes.profile;
      ncOdFinishResolved = isOdFinishReversed
        ? reverseResolvedProfile(rawNcOdFin)
        : rawNcOdFin;

      if (safeRes.hasInterference) {
        warnings.push({
          level: gougeProtectEnabled ? 'caution' : 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: safeRes.uncutZ,
          r: safeRes.uncutR,
          msg: gougeProtectEnabled
            ? `Block ${blockCounter} (${op.name}): Cutter geometry (${tool.insert}, ψ=${psi.toFixed(1)}°, R${tool.nr}mm) may not fit fully into groove/relief at Z${safeRes.uncutZ.toFixed(1)}mm — estimated remaining area ~${safeRes.uncutAreaMm2.toFixed(1)} mm² (max ${safeRes.maxUncutDepth.toFixed(2)} mm deep). Independently verify the path and tool clearance.`
            : `Block ${blockCounter} (${op.name}): CUTTER GOUGE! Insert (${tool.insert}, ψ=${psi.toFixed(1)}°) collides with groove/relief wall at Z${safeRes.uncutZ.toFixed(1)}mm!`,
          remedy:
            'Machine narrow grooves with an OD Grooving block (MGMN blade) or use a sharper 35° VNMG profiling tool.',
        });
      }
    }

    const moveMeta = {
      opId: op.id,
      opIndex: blockCounter,
      blockColor,
      toolId: tool.id,
      rpm: estRpm,
      cssMMin: post.useCss && !isFixedRpmMode ? cssEffective : undefined,
      maxRpm,
      spindleDir: activeSpindleDir,
    };
    const reportExpandedPassLimit = () => {
      if (post.dialect !== 'FANUC_0T') return;
      warnings.push({
        level: 'error',
        opId: op.id,
        blockNumber: blockCounter,
        msg: `Block ${blockCounter} (${op.name}): Expanded toolpath exceeded the pass limit and is incomplete.`,
        remedy: 'Increase the depth or step per pass, or reduce the machining range.',
      });
    };

    if (op.type === 'FACE') {
      const startDia = op.startDia ?? stock.od;
      const targetDia = op.targetDia ?? stock.id;
      const startX = startDia + 3.0 + opStartExt * 2.0;
      const overtravel =
        opEndExt > 0
          ? opEndExt
          : (op.overtravelMm ?? Math.max(1.2, tool.nr * 2.0));
      const endX =
        targetDia > 0 ? Math.max(0, targetDia - overtravel * 2) : -overtravel * 2;
      const docZ = Math.max(0.15, op.docZ || 0.75);
      const retractZ = Math.max(0.3, op.retract ?? 1.0);
      const f = op.feed || 0.22;
      const zStart = op.startZ ?? stock.faceAllow;
      const zTarget = op.endZ ?? 0;
      let zCur = Math.max(zStart, zTarget + docZ * 0.25);

      const r1 = { x: startX, z: zCur + 2.0 };
      const idx0 = addMove(curPos, r1, 'RAPID', moveMeta);
      emitRapidLine({ x: r1.x, z: r1.z }, idx0, op.id);
      curPos = r1;

      const use0tG72 = post.dialect !== 'FANUC_0T' ||
        (!['rapid', 'feed'].some(hasCustomConcept) &&
          resolvedCodes.feed === 'G01' && resolvedCodes.rapid === 'G00');
      if ((use2LineG71 || use1LineG71) && use0tG72 && zCur - zTarget > docZ * 1.1) {
        const pBlock = nextPBlock;
        const qBlock = pBlock + 10;
        nextPBlock = qBlock + 90;
        if (use2LineG71) {
          pushLine(`G72 W${formatR(docZ)} R${formatR(retractZ)}`, null, false, op.id);
        }
        const g72Idx = rawLines.length;
        pushLine(
          use1LineG71
            ? `G72 P${pBlock} Q${qBlock} U0. W0. D${toCannedInt(docZ)} F${formatFeed(f)}`
            : `G72 P${pBlock} Q${qBlock} U0. W0. F${formatFeed(f)}`,
          segments.length,
          false,
          op.id
        );
        if (post.dialect === 'FANUC_0T') zCur = r1.z;
        let passSafety = 0;
        const applyFaceStockUpdate = (zCutPlane: number) => {
          const remR = endX <= 0.5 ? 0 : Math.max(0, endX * 0.5);
          updateOuterStockSpan(zCutPlane + 0.02, zMapMax, remR);
          if (endX <= Math.max(0.5, stock.id + 0.5)) {
            currentFrontZ = Math.min(currentFrontZ, zCutPlane);
          }
        };
        while (zCur > zTarget + 0.001 && passSafety < 80) {
          passSafety++;
          zCur = Math.max(zTarget, zCur - docZ);
          const pA = { x: startX, z: zCur };
          const pB = { x: endX, z: zCur };
          const pC = { x: endX, z: zCur + retractZ };
          const pD = { x: startX, z: zCur + retractZ };
          addMove(curPos, pA, 'RAPID', moveMeta);
          addMove(pA, pB, 'FEED', { ...moveMeta, feed: f });
          applyFaceStockUpdate(zCur);
          addMove(pB, pC, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          addMove(pC, pD, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = pD;
        }
        const segIdx = rawLines[g72Idx].segIdx;
        if (post.dialect === 'FANUC_0T') {
          if (zCur > zTarget + 0.001) reportExpandedPassLimit();
          pushLine(`N${pBlock} G00 Z${formatZ(zTarget)}`, segIdx, true, op.id);
          pushLine(`N${qBlock} G01 X${formatX(endX)} F${formatFeed(f)}`, segIdx, true, op.id);
          addMove(curPos, r1, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = r1;
          resetModalWords();
        } else {
          emitRapidLine({ z: zTarget, nPrefix: `N${pBlock} ` }, segIdx, op.id, true);
          emitFeedLine({ x: endX, f, nPrefix: `N${qBlock} ` }, segIdx, op.id, true);
        }
      } else {
        const applyFaceStockUpdate = (zCutPlane: number) => {
          const remR = endX <= 0.5 ? 0 : Math.max(0, endX * 0.5);
          updateOuterStockSpan(zCutPlane + 0.02, zMapMax, remR);
          if (endX <= Math.max(0.5, stock.id + 0.5)) {
            currentFrontZ = Math.min(currentFrontZ, zCutPlane);
          }
        };
        let passSafety = 0;
        while (zCur > zTarget + 0.001 && passSafety < 80) {
          passSafety++;
          zCur = Math.max(zTarget, zCur - docZ);
          if (supportsFanucBoxCycles && op.cycle === 'G94') {
            const pCut = { x: endX, z: zCur };
            const pRet = { x: startX, z: zStart + 2.0 };
            addMove(curPos, { x: startX, z: zCur }, 'RAPID', moveMeta);
            const i2 = addMove({ x: startX, z: zCur }, pCut, 'FEED', { ...moveMeta, feed: f });
            applyFaceStockUpdate(zCur);
            addMove(pCut, { x: endX, z: zCur + retractZ }, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            addMove({ x: endX, z: zCur + retractZ }, pRet, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            pushLine(
              `G94 X${formatX(endX)} Z${formatZ(zCur)} F${formatFeed(f)}`,
              i2,
              false,
              op.id
            );
            curPos = pRet;
          } else {
            const pA = { x: startX, z: zCur };
            const pB = { x: endX, z: zCur };
            const pC = { x: endX, z: zCur + retractZ };
            const pD = { x: startX, z: zCur + retractZ };
            const i1 = addMove(curPos, pA, 'RAPID', moveMeta);
            emitRapidLine({ z: pA.z }, i1, op.id);
            const i2 = addMove(pA, pB, 'FEED', { ...moveMeta, feed: f });
            emitFeedLine({ x: pB.x, f, xStart: pA.x, zStart: pA.z }, i2, op.id);
            applyFaceStockUpdate(zCur);
            const i3 = addMove(pB, pC, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
            emitRapidLine({ z: pC.z }, i3, op.id);
            const i4 = addMove(pC, pD, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
            emitRapidLine({ x: pD.x }, i4, op.id);
            curPos = pD;
          }
        }
        if (zCur > zTarget + 0.001) reportExpandedPassLimit();
      }
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', moveMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'STRAIGHT_TURN') {
      const baseStartZ = op.startZ ?? 0;
      const baseEndZ = op.endZ ?? -30;
      const startZ = baseStartZ + opStartExt;
      const endZ = baseEndZ - opEndExt;
      const startDia = op.startDia ?? stock.od;
      const targetDia = op.targetDia ?? stock.od - 10;
      const doc = Math.max(0.25, op.doc || 2.0);
      const f = op.feed || 0.25;
      const retract = Math.max(0.2, op.retract ?? 0.8);
      const taperDeg = op.taperDeg ?? 0;
      const zSpan = endZ - startZ;
      const slopeDiaPerNegZ = Math.tan((taperDeg * Math.PI) / 180) * 2;
      const taperDeltaDia = Math.abs(zSpan) * slopeDiaPerNegZ;
      const dStartTarget =
        Math.abs(taperDeg) > 1e-4
          ? Math.max(0, Math.min(startDia, targetDia - opStartExt * slopeDiaPerNegZ))
          : targetDia;
      const dEndTarget = Math.max(
        0,
        Math.min(
          startDia,
          targetDia + (Math.abs(baseEndZ - baseStartZ) + opEndExt) * slopeDiaPerNegZ
        )
      );
      const minTargetDia = Math.min(dStartTarget, dEndTarget);

      const rApp = { x: startDia + 2.0, z: startZ + 2.0 };
      const iApp = addMove(curPos, rApp, 'RAPID', moveMeta);
      emitRapidLine({ x: rApp.x, z: rApp.z }, iApp, op.id);
      curPos = rApp;

      let curDia = startDia - doc * 2;
      let passSafety = 0;
      while (curDia >= minTargetDia - doc * 1.5 && passSafety < 100) {
        passSafety++;
        const dPass = Math.max(minTargetDia, curDia);
        let zCutStart = startZ + 1.5;
        let zCutEnd = endZ;

        // If tapered, clip horizontal roughing pass where it intersects the taper ramp
        if (Math.abs(taperDeltaDia) > 0.05) {
          if (dEndTarget > dStartTarget && dPass < dEndTarget) {
            const frac = (dPass - dStartTarget) / (dEndTarget - dStartTarget);
            zCutEnd = startZ + Math.max(0, Math.min(1, frac)) * zSpan;
          } else if (dStartTarget > dEndTarget && dPass < dStartTarget) {
            const frac = (dPass - dStartTarget) / (dEndTarget - dStartTarget);
            zCutStart = startZ + Math.max(0, Math.min(1, frac)) * zSpan;
          }
        }

        const pIn = { x: dPass, z: zCutStart };
        const pCut = { x: dPass, z: zCutEnd };
        const pRet = {
          x: Math.max(dPass + retract * 2, dStartTarget > dEndTarget ? dStartTarget + retract * 2 : 0),
          z: zCutEnd + retract,
        };
        const pBack = { x: pRet.x, z: startZ + 1.5 };
        if (zCutStart < startZ - 0.1) {
          const pAbove = { x: Math.max(curPos.x, dStartTarget + 1.5), z: zCutStart };
          const i0 = addMove(curPos, pAbove, 'RAPID', moveMeta);
          if (!supportsFanucBoxCycles) emitRapidLine({ x: pAbove.x, z: pAbove.z }, i0, op.id);
          const i1 = addMove(pAbove, pIn, 'ROUGH', { ...moveMeta, feed: f * 0.8 });
          if (!supportsFanucBoxCycles) emitFeedLine({ x: pIn.x, f: f * 0.8 }, i1, op.id);
        } else {
          const i1 = addMove(curPos, pIn, 'RAPID', moveMeta);
          if (!supportsFanucBoxCycles) emitRapidLine({ x: pIn.x, z: pIn.z }, i1, op.id);
        }
        const i2 = addMove(pIn, pCut, 'ROUGH', { ...moveMeta, feed: f });
        if (supportsFanucBoxCycles) {
          pushLine(`G90 X${formatX(pCut.x)} Z${formatZ(pCut.z)} F${formatFeed(f)}`, i2, false, op.id);
        } else {
          emitFeedLine({ z: pCut.z, f }, i2, op.id);
        }
        updateOuterStockSpan(zCutEnd, zCutStart, dPass * 0.5);
        const i3 = addMove(pCut, pRet, 'ROUGH', { ...moveMeta, feed: f });
        if (!supportsFanucBoxCycles) emitFeedLine({ x: pRet.x, z: pRet.z }, i3, op.id);
        const i4 = addMove(pRet, pBack, 'RAPID', moveMeta);
        if (!supportsFanucBoxCycles) emitRapidLine({ z: pBack.z }, i4, op.id);
        curPos = pBack;
        if (dPass <= minTargetDia + 1e-4) break;
        curDia -= doc * 2;
      }
      if (passSafety >= 100 && curDia > minTargetDia + 1e-4) reportExpandedPassLimit();

      // Final tapered contour pass when taperDeg != 0 (with exact Tool Nose Radius Compensation for tool.nr)
      if (Math.abs(taperDeltaDia) > 0.05) {
        const nr = Math.max(0.05, tool.nr || 0.4);
        const rStartTaper = dStartTarget * 0.5;
        const rEndTaper = dEndTarget * 0.5;
        const dzTaper = endZ - startZ;
        const drTaper = rEndTaper - rStartTaper;
        const lenTaper = Math.hypot(dzTaper, drTaper) || 1;
        // Outward normal pointing into OD stock: (dr/L, -dz/L) for dz < 0
        const nzTaper = drTaper / lenTaper;
        const nrTaper = -dzTaper / lenTaper;
        const dzComp = -nr * (1 - nzTaper);
        const drComp = -nr * (1 - nrTaper);

        const pTaperStart = {
          x: Math.max(0, (rStartTaper + drComp) * 2),
          z: startZ + dzComp,
        };
        const pTaperEnd = {
          x: Math.max(0, (rEndTaper + drComp) * 2),
          z: endZ + dzComp,
        };
        const pTaperRet = {
          x: Math.max(pTaperEnd.x, pTaperStart.x) + retract * 2,
          z: pTaperEnd.z + retract,
        };
        const iT0 = addMove(curPos, { x: pTaperStart.x, z: startZ + 1.5 }, 'RAPID', moveMeta);
        emitRapidLine({ x: pTaperStart.x, z: startZ + 1.5 }, iT0, op.id);
        const iT1 = addMove({ x: pTaperStart.x, z: startZ + 1.5 }, pTaperStart, 'FINISH', {
          ...moveMeta,
          feed: f,
        });
        emitFeedLine({ z: pTaperStart.z, f }, iT1, op.id);
        const iT2 = addMove(pTaperStart, pTaperEnd, 'FINISH', { ...moveMeta, feed: f });
        emitFeedLine({ x: pTaperEnd.x, z: pTaperEnd.z, f }, iT2, op.id);
        snapStockToPoly(
          [
            { z: startZ, r: dStartTarget * 0.5 },
            { z: endZ, r: dEndTarget * 0.5 },
          ],
          false
        );
        const iTaperRet = addMove(pTaperEnd, pTaperRet, 'RAPID', moveMeta);
        emitRapidLine({ x: pTaperRet.x, z: pTaperRet.z }, iTaperRet, op.id);
        curPos = pTaperRet;
      } else {
        updateOuterStockSpan(endZ, startZ, dStartTarget * 0.5);
      }

      if (curPos.x < clearanceX - 0.5 && curPos.z < currentFrontZ) {
        const pStepOut = { x: clearanceX, z: curPos.z };
        const iStep = addMove(curPos, pStepOut, 'RAPID', moveMeta);
        emitRapidLine({ x: pStepOut.x }, iStep, op.id);
        curPos = pStepOut;
      }
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', moveMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'OD_ROUGH' && activeOdResolved.poly.length >= 2) {
      const doc = Math.max(0.25, op.doc || 2.0);
      const allowX = op.allowX ?? 0.5;
      const allowZ = op.allowZ ?? 0.15;
      const retract = Math.max(0.15, op.retract ?? 0.8);
      const roughStyle = op.roughStyle || 'pockets_last';
      const includeFinishPass = op.finishPass !== false;
      const isRestRough = Boolean(op.restMachining);
      const wantsOdCycle = op.cycle !== 'EXPANDED';
      const odCycleContour = computeCutterSafeProfile(extOdBase, tool, {
        allowX: 0,
        allowZ: 0,
        minFreeAngleDeg: minFree,
        gougeProtect: gougeProtectEnabled,
        isIdBore: false,
        turret: post.turret,
        compensateNoseRadius: false,
      }).profile;
      const odCycleShape = classifyFanuc0tG71(odCycleContour, false);
      let odCycleReason = post.dialect !== 'FANUC_0T' ? '' :
        isRestRough ? 'rest machining' :
        !odCycleContour.segments.length || !activeOdResolved.segments.length ? 'an empty contour' :
        odCycleShape.zReversal ? 'a Z-direction reversal' :
        allowX < 0 || allowZ < 0 ? 'negative finish allowance' :
        odCycleShape.type2 && !post.fanuc0tG71Type2 ? 'the Type II option is disabled' :
        odCycleShape.type2 && odCycleShape.pockets > 10 ? 'more than 10 pockets' :
        odCycleShape.type2 && Math.abs(allowZ) > 1e-5 ? 'Type II requires zero Z finish allowance' :
        odCycleShape.type2 && roughStyle !== 'standard' ? 'pockets-last ordering' :
        ['rapid', 'feed', 'arc_cw', 'arc_ccw'].some(hasCustomConcept) ? 'custom motion templates' :
        resolvedCodes.feed !== 'G01' || resolvedCodes.arc_cw !== 'G02' || resolvedCodes.arc_ccw !== 'G03' ? 'custom motion codes' :
        post.arcFmt === 'R' && odCycleContour.segments.some((s) => s.arc && Math.abs(s.arc.endA - s.arc.startA) >= Math.PI - 1e-6) ? 'an arc of 180 degrees or more in R format' :
        '';
      if (isRestRough && !odCycleReason) odCycleReason = 'rest machining';
      let useOd2LineG71 = use2LineG71 && wantsOdCycle && !odCycleReason;
      const useOd1LineG71 = use1LineG71 && wantsOdCycle && !odCycleReason;
      const f = op.feed || 0.28;
      const opMaxProfZ = activeOdResolved.poly.reduce((m, p) => Math.max(m, p.z), -Infinity);
      const opMinProfZ = activeOdResolved.poly.reduce((m, p) => Math.min(m, p.z), Infinity);
      const opMaxProfDia = activeOdResolved.poly.reduce(
        (m, p) => Math.max(m, p.r * 2),
        maxProfDia
      );
      const regionMaxDia =
        op.regionEnabled && op.regionXMax !== undefined && Number.isFinite(op.regionXMax)
          ? Math.max(2, Number(op.regionXMax))
          : Infinity;

      // Determine starting stock radius over the active Z range (IPW-aware when restMachining is active)
      let maxExistingStockR = 0;
      {
        const bLo = zToBin(opMinProfZ - 0.5);
        const bHi = zToBin(Math.max(opMaxProfZ + 0.5, currentFrontZ));
        for (let b = bLo; b <= bHi; b++) {
          if (currentOuterR[b] > maxExistingStockR) maxExistingStockR = currentOuterR[b];
        }
      }
      const baseStockR = isRestRough && maxExistingStockR > 0.5
        ? maxExistingStockR
        : Math.max(stock.od * 0.5, opMaxProfDia * 0.5);
      const stockR = Math.min(regionMaxDia * 0.5, baseStockR);

      const zApproach = Math.max(opMaxProfZ + 1.5, isRestRough ? opMaxProfZ + 1.5 : 2.0);
      const xStart = Math.max(stockR * 2, opMaxProfDia) + 1.5;

      const rApp = { x: xStart, z: zApproach };
      if (useOd2LineG71 && op.regionEnabled) {
        const regionStart = Math.max(
          op.regionZStart !== undefined && Number.isFinite(op.regionZStart) ? op.regionZStart : Infinity,
          op.regionZEnd !== undefined && Number.isFinite(op.regionZEnd) ? op.regionZEnd : -Infinity
        );
        const regionProfileMinZ = extOdBase.poly.reduce((m, p) => Math.min(m, p.z), Infinity);
        const regionProfileMaxZ = extOdBase.poly.reduce((m, p) => Math.max(m, p.z), -Infinity);
        const sourceMaxDia = maxProfileDiameterInZRange(
          rawExtOdBase, regionProfileMinZ, regionProfileMaxZ
        ) ?? Infinity;
        if (regionStart < currentFrontZ - 1e-5 || zApproach <= currentFrontZ + 0.1) {
          odCycleReason = 'the region starts behind the stock face';
        } else if ((op.regionXMin ?? 0) > 1e-5 ||
          regionMaxDia < Math.max(stock.od, maxExistingStockR * 2, sourceMaxDia) - 1e-5) {
          odCycleReason = 'the region limits the radial cutting range';
        }
        if (odCycleReason) useOd2LineG71 = false;
      }
      if (post.dialect === 'FANUC_0T' && useOd2LineG71 &&
          odCycleContour.segments[0].r1 * 2 > rApp.x + 1e-5) {
        odCycleReason = 'a cycle start inside the contour';
        useOd2LineG71 = false;
      }
      if (use2LineG71 && wantsOdCycle && odCycleReason) {
        cycleFallbackReasons[op.id] = odCycleReason;
      }
      const iApp = addMove(curPos, rApp, 'RAPID', moveMeta);
      emitRapidLine({ x: rApp.x, z: rApp.z }, iApp, op.id);
      curPos = rApp;

      // When a direct rapid from curPos to `to` would pass through live stock, lift in X above the
      // stock along the traverse and move in Z first, leaving the caller's move as a pure X approach.
      const liftOverOdStockBeforeRapid = (to: { x: number; z: number }, emitLines: boolean) => {
        const zLo = Math.min(curPos.z, to.z);
        const zHi = Math.max(curPos.z, to.z);
        const fromR = curPos.x * 0.5;
        const toR = to.x * 0.5;
        let maxStockR = 0;
        let blocked = false;
        for (let b = zToBin(zLo); b <= zToBin(zHi); b++) {
          const zb = binToZ(b);
          if (zb <= zLo + binStep || zb >= zHi - binStep) continue;
          const stockR = currentOuterR[b];
          if (stockR > maxStockR) maxStockR = stockR;
          const lineR = fromR + ((toR - fromR) * (zb - curPos.z)) / (to.z - curPos.z);
          if (lineR < stockR + 0.1) blocked = true;
        }
        if (!blocked) return;
        const xTravel = Math.max(fromR, toR, maxStockR + retract) * 2;
        if (xTravel > curPos.x + 1e-3) {
          const pUp = { x: xTravel, z: curPos.z };
          const iUp = addMove(curPos, pUp, 'RAPID', moveMeta);
          if (emitLines) emitRapidLine({ x: pUp.x }, iUp, op.id);
          curPos = pUp;
        }
        const pOver = { x: curPos.x, z: to.z };
        const iOver = addMove(curPos, pOver, 'RAPID', moveMeta);
        if (emitLines) emitRapidLine({ z: pOver.z }, iOver, op.id);
        curPos = pOver;
      };

      // Build right-to-left monotonically non-decreasing envelope for horizontal roughing passes
      const monoRoughPoly: Array<{ z: number; r: number }> = [];
      let runningMaxR = 0;
      for (const pt of activeOdResolved.poly) {
        runningMaxR = Math.max(runningMaxR, pt.r);
        monoRoughPoly.push({ z: pt.z, r: runningMaxR });
      }
      const minR = monoRoughPoly.reduce((m, p) => Math.min(m, p.r), Infinity);

      // Detect any concave pockets where activeOdResolved.poly dips below monoRoughPoly
      const pocketSpans: Array<{ zRight: number; zLeft: number; rBridge: number; rFloor: number }> = [];
      {
        let inPocket = false;
        let zR = 0;
        let rBr = 0;
        let rFl = Infinity;
        for (let i = 0; i < activeOdResolved.poly.length; i++) {
          const diff = monoRoughPoly[i].r - activeOdResolved.poly[i].r;
          if (diff > 0.12) {
            if (!inPocket) {
              inPocket = true;
              zR = activeOdResolved.poly[Math.max(0, i - 1)].z;
              rBr = monoRoughPoly[i].r;
              rFl = activeOdResolved.poly[i].r;
            } else {
              rFl = Math.min(rFl, activeOdResolved.poly[i].r);
            }
          } else if (inPocket) {
            inPocket = false;
            pocketSpans.push({
              zRight: zR,
              zLeft: activeOdResolved.poly[i].z,
              rBridge: rBr,
              rFloor: rFl,
            });
          }
        }
        if (inPocket && activeOdResolved.poly.length > 0) {
          pocketSpans.push({
            zRight: zR,
            zLeft: activeOdResolved.poly[activeOdResolved.poly.length - 1].z,
            rBridge: rBr,
            rFloor: rFl,
          });
        }
      }

      const pBlock = nextPBlock;
      let qBlock = pBlock;
      let g71LineIdx = -1;

      if (useOd2LineG71) {
        pushLine(`G71 U${formatR(doc)} R${formatR(retract)}`, null, false, op.id);
        pushLine(
          `G71 P${pBlock} Q${pBlock + 999} U${formatX(allowX)} W${formatZ(allowZ)} F${formatFeed(f)}`,
          null,
          false,
          op.id
        );
        g71LineIdx = rawLines.length - 1;
      } else if (useOd1LineG71) {
        pushLine(
          `G71 P${pBlock} Q${pBlock + 999} U${formatX(allowX)} W${formatZ(allowZ)} D${toCannedInt(doc)} F${formatFeed(f)}`,
          null,
          false,
          op.id
        );
        g71LineIdx = rawLines.length - 1;
      }

      const emitPocketSliceOD = (
        pk: { zRight: number; zLeft: number; rBridge: number; rFloor: number },
        rCutPk: number,
        rPrevPk: number
      ) => {
        const span = findPocketZSpanAtRadius(activeOdResolved.poly, pk.zRight, pk.zLeft, rCutPk);
        if (!span) return;
        if (isRestRough) {
          const activePkSpans = findActiveRestMachiningZSpans(span.zEx, span.zEnt, rCutPk, false, 1.5);
          if (activePkSpans.length === 0) return;
        }
        const prevSpan = findPocketZSpanAtRadius(
          activeOdResolved.poly,
          pk.zRight,
          pk.zLeft,
          Math.min(pk.rBridge - 0.02, rPrevPk)
        );
        const zRampStart = prevSpan ? Math.max(span.zEnt, prevSpan.zEnt) : span.zEnt;
        const rSafeAbove = pk.rBridge + retract;
        const pAbove = { x: rSafeAbove * 2, z: zRampStart };
        const pRampTop = { x: Math.min(pk.rBridge, rPrevPk) * 2, z: zRampStart };
        const pPlunge = { x: rCutPk * 2, z: span.zEnt };
        const pFloor = { x: rCutPk * 2, z: span.zEx };
        const rExitTop = Math.min(pk.rBridge, rPrevPk);
        const zExitTop = prevSpan ? Math.min(span.zEx, prevSpan.zEx) : span.zEx;
        const pStepExit = { x: rExitTop * 2, z: zExitTop };
        const pOut = { x: rSafeAbove * 2, z: Math.min(zRampStart, zExitTop + retract * 0.5) };

        liftOverOdStockBeforeRapid(pAbove, !useOd2LineG71 && !useOd1LineG71);
        const iP0 = addMove(curPos, pAbove, 'RAPID', moveMeta);
        if (!useOd2LineG71 && !useOd1LineG71)
          emitRapidLine({ x: pAbove.x, z: pAbove.z }, iP0, op.id);
        const iP1 = addMove(pAbove, pRampTop, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        if (!useOd2LineG71 && !useOd1LineG71)
          emitRapidLine({ x: pRampTop.x }, iP1, op.id);
        const iP2 = addMove(pRampTop, pPlunge, 'ROUGH', { ...moveMeta, feed: f * 0.7 });
        if (!useOd2LineG71 && !useOd1LineG71)
          emitFeedLine({ x: pPlunge.x, z: pPlunge.z, f: f * 0.7 }, iP2, op.id);
        const iP3 = addMove(pPlunge, pFloor, 'ROUGH', { ...moveMeta, feed: f });
        if (!useOd2LineG71 && !useOd1LineG71)
          emitFeedLine({ z: pFloor.z, f }, iP3, op.id);
        if (Math.hypot(pStepExit.x - pFloor.x, pStepExit.z - pFloor.z) > 0.05) {
          const iP4 = addMove(pFloor, pStepExit, 'ROUGH', { ...moveMeta, feed: f });
          if (!useOd2LineG71 && !useOd1LineG71)
            emitFeedLine({ x: pStepExit.x, z: pStepExit.z }, iP4, op.id);
          curPos = pStepExit;
        } else {
          curPos = pFloor;
        }
        updateOuterStockSpan(Math.min(span.zEx, zExitTop), Math.max(span.zEnt, zRampStart), rCutPk);
        const iP5 = addMove(curPos, pOut, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        if (!useOd2LineG71 && !useOd1LineG71)
          emitRapidLine({ x: pOut.x, z: pOut.z }, iP5, op.id);
        curPos = pOut;
      };

      const overallMinR =
        roughStyle === 'standard'
          ? activeOdResolved.poly.reduce((m, p) => Math.min(m, p.r), minR)
          : minR;

      let rPass = stockR - doc;
      const passStep = doc;
      let prevMainR = stockR;
      let mainDone = false;
      let passCount = 0;
      while (rPass > overallMinR - doc * 0.8 && passCount < 120) {
        passCount++;
        const rLevel = Math.max(overallMinR, rPass);

        if (!mainDone) {
          const clampedR = Math.max(minR, rPass);
          const xPass = clampedR * 2;
          const zStop = intersectProfileAtRadius(monoRoughPoly, clampedR, false);

          const zScanHi = Math.min(zApproach, Math.max(opMaxProfZ + 0.4, currentFrontZ + 0.2));
          const activeSpans = isRestRough
            ? findActiveRestMachiningZSpans(zStop, zScanHi, clampedR, false, 2.2)
            : [{ zStart: zApproach, zEnd: zStop }];

          for (let spIdx = 0; spIdx < activeSpans.length; spIdx++) {
            const actSpan = activeSpans[spIdx];
            const spanZStart = isRestRough ? Math.min(zApproach, actSpan.zStart + 0.8) : zApproach;
            const spanZEnd = actSpan.zEnd;

            if (curPos.z < spanZStart - 0.05) {
              const rClearReturn = Math.max(curPos.x * 0.5, stockR + retract);
              const pUpClear = { x: rClearReturn * 2, z: curPos.z };
              const pBackClear = { x: rClearReturn * 2, z: spanZStart };
              if (pUpClear.x > curPos.x + 0.05) {
                const iUp = addMove(curPos, pUpClear, 'RAPID', moveMeta);
                if (!useOd2LineG71 && !useOd1LineG71)
                  emitRapidLine({ x: pUpClear.x }, iUp, op.id);
                curPos = pUpClear;
              }
              const iBk = addMove(curPos, pBackClear, 'RAPID', moveMeta);
              if (!useOd2LineG71 && !useOd1LineG71)
                emitRapidLine({ z: pBackClear.z }, iBk, op.id);
              curPos = pBackClear;
            } else if (curPos.z > spanZStart + 0.25 && isRestRough) {
              const localStockR = currentOuterR[zToBin(spanZStart)];
              const safePosX = Math.max(curPos.x, (localStockR + retract) * 2, xPass + retract * 2);
              if (safePosX > curPos.x + 0.05) {
                const iUp = addMove(curPos, { x: safePosX, z: curPos.z }, 'RAPID', moveMeta);
                emitRapidLine({ x: safePosX }, iUp, op.id);
                curPos = { x: safePosX, z: curPos.z };
              }
              const iZPos = addMove(curPos, { x: curPos.x, z: spanZStart }, 'RAPID', moveMeta);
              emitRapidLine({ z: spanZStart }, iZPos, op.id);
              curPos = { x: curPos.x, z: spanZStart };
            }

            const pIn = { x: xPass, z: spanZStart };
            const pCut = { x: xPass, z: spanZEnd };
            const entryHitsStock =
              isRestRough &&
              spanZStart < currentFrontZ - 0.3 &&
              currentOuterR[zToBin(spanZStart)] > clampedR + 0.15;
            if (entryHitsStock) {
              const xSafePlunge = (currentOuterR[zToBin(spanZStart)] + 0.8) * 2;
              if (curPos.x > xSafePlunge + 0.2) {
                const iPre = addMove(curPos, { x: xSafePlunge, z: spanZStart }, 'RAPID', moveMeta);
                emitRapidLine({ x: xSafePlunge }, iPre, op.id);
                curPos = { x: xSafePlunge, z: spanZStart };
              }
              const i1 = addMove(curPos, pIn, 'ROUGH', { ...moveMeta, feed: f * 0.7 });
              emitFeedLine({ x: pIn.x, f: f * 0.7 }, i1, op.id);
            } else {
              const i1 = addMove(curPos, pIn, 'RAPID', moveMeta);
              if (!useOd2LineG71 && !useOd1LineG71)
                emitRapidLine({ x: pIn.x }, i1, op.id);
            }

            const i2 = addMove(pIn, pCut, 'ROUGH', { ...moveMeta, feed: f });
            if (!useOd2LineG71 && !useOd1LineG71)
              emitFeedLine({ z: pCut.z, f }, i2, op.id);

            updateOuterStockSpan(spanZEnd, isRestRough ? spanZStart : zMapMax, clampedR);

            const isLastSpanAtStop = Math.abs(spanZEnd - zStop) < 0.35;
            if (roughStyle === 'standard' && isLastSpanAtStop) {
              const stepPts = traceMonotonicStepProfile(monoRoughPoly, clampedR, prevMainR, false);
              let stepPrev = pCut;
              if (stepPts.length > 0) {
                const polyForStock = [{ z: pCut.z, r: clampedR }, ...stepPts];
                for (const sp of stepPts) {
                  const pNext = { x: sp.r * 2, z: sp.z };
                  const iStep = addMove(stepPrev, pNext, 'ROUGH', { ...moveMeta, feed: f });
                  if (!useOd2LineG71 && !useOd1LineG71) {
                    const dxMoved = Math.abs(pNext.x - stepPrev.x) > 1e-4;
                    const dzMoved = Math.abs(pNext.z - stepPrev.z) > 1e-4;
                    if (dxMoved && dzMoved) {
                      emitFeedLine({ x: pNext.x, z: pNext.z }, iStep, op.id);
                    } else if (dxMoved) {
                      emitFeedLine({ x: pNext.x }, iStep, op.id);
                    } else if (dzMoved) {
                      emitFeedLine({ z: pNext.z }, iStep, op.id);
                    }
                  }
                  if (Math.abs(sp.z - stepPrev.z) > 1e-3 && Math.abs(sp.r * 2 - stepPrev.x) <= 1e-3) {
                    updateOuterStockSpan(sp.z, stepPrev.z, sp.r);
                  }
                  stepPrev = pNext;
                }
                snapStockToPoly(polyForStock, false);
              }
              const rEscape = Math.max(stepPrev.x * 0.5, prevMainR) + retract;
              const pRet = { x: rEscape * 2, z: stepPrev.z + retract };
              const nextTargetZ =
                spIdx + 1 < activeSpans.length
                  ? Math.min(zApproach, activeSpans[spIdx + 1].zStart + 0.8)
                  : zApproach;
              const pBack = { x: rEscape * 2, z: nextTargetZ };
              const i3 = addMove(stepPrev, pRet, 'ROUGH', { ...moveMeta, feed: f });
              if (!useOd2LineG71 && !useOd1LineG71)
                emitFeedLine({ x: pRet.x, z: pRet.z }, i3, op.id);
              const i4 = addMove(pRet, pBack, 'RAPID', moveMeta);
              if (!useOd2LineG71 && !useOd1LineG71)
                emitRapidLine({ z: pBack.z }, i4, op.id);
              curPos = pBack;
            } else {
              const rEscape = isRestRough
                ? Math.max(clampedR + retract, currentOuterR[zToBin(spanZEnd)] + retract)
                : clampedR + retract;
              const pRet = { x: rEscape * 2, z: spanZEnd + retract };
              const nextTargetZ =
                spIdx + 1 < activeSpans.length
                  ? Math.min(zApproach, activeSpans[spIdx + 1].zStart + 0.8)
                  : zApproach;
              const pBack = { x: rEscape * 2, z: nextTargetZ };
              const i3 = addMove(pCut, pRet, 'ROUGH', { ...moveMeta, feed: f });
              if (!useOd2LineG71 && !useOd1LineG71)
                emitFeedLine({ x: pRet.x, z: pRet.z }, i3, op.id);
              const i4 = addMove(pRet, pBack, 'RAPID', moveMeta);
              if (!useOd2LineG71 && !useOd1LineG71)
                emitRapidLine({ z: pBack.z }, i4, op.id);
              curPos = pBack;
            }
          }

          if (activeSpans.length > 0) {
            prevMainR = clampedR;
          }
          if (clampedR <= minR + 1e-4) {
            mainDone = true;
          }
        }

        // Standard style progressively roughs concave pockets on each pass level
        if (roughStyle === 'standard' && pocketSpans.length > 0) {
          const prevLevel = rLevel + passStep;
          for (const pk of pocketSpans) {
            if (rLevel < pk.rBridge - 0.12 && prevLevel > pk.rFloor + 1e-3) {
              const rCutPk = Math.max(pk.rFloor, rLevel);
              const rPrevPk = Math.min(pk.rBridge, prevLevel);
              if (rPrevPk - rCutPk > 0.05) {
                emitPocketSliceOD(pk, rCutPk, rPrevPk);
              }
            }
          }
        }

        if (rLevel <= overallMinR + 1e-4) break;
        rPass -= passStep;
      }
      if (passCount >= 120 && rPass > overallMinR + 1e-4) reportExpandedPassLimit();

      // If roughStyle === 'pockets_last' and there are concave pockets, clear pocket cavities after main bridging passes
      if (roughStyle === 'pockets_last' && pocketSpans.length > 0) {
        const pkStep = doc * 0.8;
        for (const pk of pocketSpans) {
          let rPk = pk.rBridge - pkStep;
          let rPrevPk = pk.rBridge;
          let pkSafety = 0;
          while (rPk >= pk.rFloor - pkStep * 0.85 && pkSafety < 30) {
            pkSafety++;
            const rCutPk = Math.max(pk.rFloor, rPk);
            emitPocketSliceOD(pk, rCutPk, rPrevPk);
            rPrevPk = rCutPk;
            if (rCutPk <= pk.rFloor + 1e-3) break;
            rPk -= pkStep;
          }
          if (pkSafety >= 30 && rPrevPk > pk.rFloor + 1e-3) reportExpandedPassLimit();
        }
      }

      // Semi-finish pass
      const isCannedG71 = useOd2LineG71 || useOd1LineG71;
      const g71Contour = isCannedG71 ? odCycleContour : activeOdResolved;
      const firstSimSeg = activeOdResolved.segments[0];
      const firstNcSeg = g71Contour.segments[0] || firstSimSeg;

      if (firstSimSeg && (includeFinishPass || isCannedG71)) {
        const firstX = firstNcSeg.r1 * 2;
        const pContourStart = { x: firstSimSeg.r1 * 2, z: zApproach };
        liftOverOdStockBeforeRapid(pContourStart, !isCannedG71);
        const iToStart = addMove(curPos, pContourStart, 'RAPID', moveMeta);
        if (isCannedG71) {
          if (post.dialect === 'FANUC_0T') {
            consumeXZChanged(firstX);
            pushLine(`N${pBlock} G00 X${formatX(firstX)}${odCycleShape.type2 ? ' W0.' : ''}`, iToStart, true, op.id);
          } else {
            emitRapidLine({ x: firstX, nPrefix: `N${pBlock} ` }, iToStart, op.id, true);
          }
        } else {
          emitRapidLine({ x: firstX, z: zApproach }, iToStart, op.id);
        }
        let bNum = pBlock + 10;
        let contourPrev = pContourStart;
        const iFirstZ = addMove(contourPrev, { x: firstSimSeg.r1 * 2, z: firstSimSeg.z1 }, 'ROUGH', {
          ...moveMeta,
          feed: f,
        });
        emitFeedLine({ z: firstNcSeg.z1, f }, iFirstZ, op.id);
        contourPrev = { x: firstSimSeg.r1 * 2, z: firstSimSeg.z1 };

        if (isCannedG71) {
          activeOdResolved.segments.forEach((seg) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, false)
              : null;
            addMove(contourPrev, toPt, 'ROUGH', {
              ...moveMeta,
              feed: f,
              arc: seg.arc,
              collisionOverride: gougeCol,
            });
            contourPrev = toPt;
          });
          g71Contour.segments.forEach((seg, sIdx) => {
            const isLast = sIdx === g71Contour.segments.length - 1;
            const nPrefix = isLast ? `N${bNum} ` : '';
            if (isLast) qBlock = bNum;
            pushLine(
              nPrefix + formatProfileMove(seg, f),
              iFirstZ,
              isLast,
              op.id
            );
            bNum += 10;
          });
        } else {
          activeOdResolved.segments.forEach((seg) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, false)
              : null;
            const segIdx = addMove(contourPrev, toPt, 'ROUGH', {
              ...moveMeta,
              feed: f,
              arc: seg.arc,
              collisionOverride: gougeCol,
            });
            pushLine(formatProfileMove(seg, f), segIdx, false, op.id);
            contourPrev = toPt;
          });
        }

        snapStockToPoly(activeOdResolved.poly, false);

        if (isCannedG71) {
          if (g71LineIdx >= 0) {
            rawLines[g71LineIdx].text = rawLines[g71LineIdx].text.replace(
              `Q${pBlock + 999}`,
              `Q${qBlock}`
            );
          }
          lastRoughPQ = {
            p: pBlock,
            q: qBlock,
            toolId: tool.id,
            isNominalContour: !op.regionEnabled,
            startExtMm: opStartExt,
            endExtMm: opEndExt,
            extMode: opExtMode,
            profile: g71Contour,
            feed: f,
          };
          nextPBlock = qBlock + 100;
        }
        if (isCannedG71 && post.dialect === 'FANUC_0T') {
          addMove(contourPrev, rApp, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = rApp;
          resetModalWords();
        } else {
          curPos = contourPrev;
        }
      }

      if (curPos.x * 0.5 < opMaxProfDia * 0.5 + 0.5 && curPos.z < currentFrontZ) {
        const pStepOut = { x: Math.max(curPos.x + 2.0, opMaxProfDia + 2.0), z: curPos.z };
        const iStep = addMove(curPos, pStepOut, 'RAPID', moveMeta);
        emitRapidLine({ x: pStepOut.x }, iStep, op.id);
        curPos = pStepOut;
      }
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', moveMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'OD_RADIAL_ROUGH') {
      const isGrooveTool = tool.category === 'GROOVE';
      const isTurnTool = tool.category === 'OD_TURN';
      const bladeW = isGrooveTool ? Math.max(0.5, tool.ic || 3) : 0;
      const axialStep = Math.max(
        0.2,
        Math.min(
          isGrooveTool ? bladeW : 50,
          op.radialAxialStepMm ?? (isGrooveTool ? bladeW * 0.75 : 1)
        )
      );
      const allowXDia = Math.max(0, op.allowX ?? 0.4);
      const allowZ = Math.max(0, op.allowZ ?? 0.1);
      const retract = Math.max(0.2, op.retract ?? 0.8);
      const feed = Math.max(0.01, op.feed ?? (isGrooveTool ? 0.08 : 0.2));
      const peck = isGrooveTool ? Math.max(0, op.radialStepMm ?? 0) : 0;
      const regionMode = op.radialRegionMode === 'CONTOUR' ? 'CONTOUR' : 'AUTO';
      const cutType: ToolpathMoveType = isGrooveTool ? 'GROOVE' : 'ROUGH';
      const escape = Math.min(retract, axialStep * 0.5);
      const referenceOp =
        ops.find((candidate) => candidate.type === 'OD_FINISH' && candidate.enabled) ??
        ops.find((candidate) => candidate.type === 'OD_ROUGH' && candidate.enabled);
      const turningTool = referenceOp
        ? tools.find((candidate) => candidate.id === referenceOp.toolId)
        : undefined;
      const notify = (msg: string, remedy?: string, level: 'caution' | 'error' = 'caution') =>
        warnings.push({
          level,
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): ${msg}`,
          remedy,
        });

      if (!isGrooveTool && !isTurnTool) {
        notify(
          'X-direction OD roughing needs an external grooving tool or an OD turning tool.',
          'Select an OD grooving tool (plunge roughing) or an OD turning tool (facing-direction roughing).',
          'error'
        );
      } else if (
        isTurnTool &&
        ((op.radialZDirection === 'NEGATIVE' && extMirrorsZ) ||
          (op.radialZDirection === 'POSITIVE' && !extMirrorsZ))
      ) {
        notify(
          'The selected Z direction conflicts with the turning insert orientation. No cuts were generated.',
          'Select a turning tool oriented for that direction, or use a grooving tool.',
          'error'
        );
      } else if (regionMode === 'AUTO' && !isGrooveTool) {
        notify(
          'Automatic region detection covers areas a turning tool cannot reach, so it needs a grooving tool. No cuts were generated.',
          'Select a grooving tool, or set Cut Region to Whole contour to rough in X with this turning tool.'
        );
      } else if (regionMode === 'AUTO' && (!turningTool || turningTool.category !== 'OD_TURN')) {
        notify(
          'No OD turning block is available to compare against, so unreachable regions cannot be identified. No cuts were generated.',
          'Add an OD roughing or finishing block, or set Cut Region to Whole contour.'
        );
      } else {
        const plan = planRadialOdRoughing(activeOdResolved, tool, {
          mode: regionMode,
          zDirection: op.radialZDirection,
          turret: post.turret,
          turningTool,
          minFreeAngleDeg: op.minFreeAngleDeg ?? 2,
          axialStepMm: axialStep,
          allowXDia,
          allowZ,
          zStart: op.regionEnabled ? op.regionZStart : undefined,
          zEnd: op.regionEnabled ? op.regionZEnd : undefined,
        });

        // Stock over the bins centred inside a span; used to decide whether material remains there.
        const strictStock = (stockR: Float64Array, zA: number, zB: number) => {
          const lo = Math.min(zA, zB);
          const hi = Math.max(zA, zB);
          let b0 = Math.ceil((lo - zMapMin) / binStep - 1e-6);
          let b1 = Math.floor((hi - zMapMin) / binStep + 1e-6);
          if (b1 < b0) b0 = b1 = zToBin((lo + hi) * 0.5);
          let radius = 0;
          for (let b = Math.max(0, b0); b <= Math.min(numBins - 1, b1); b++) {
            radius = Math.max(radius, stockR[b]);
          }
          return radius;
        };
        // Stock including the neighbouring bins; used wherever the tool must stay clear.
        const wideStock = (zA: number, zB: number) => {
          let radius = 0;
          const b0 = zToBin(Math.min(zA, zB) - binStep * 0.5);
          const b1 = zToBin(Math.max(zA, zB) + binStep * 0.5);
          for (let b = b0; b <= b1; b++) radius = Math.max(radius, currentOuterR[b]);
          return radius;
        };

        // Preview of the stock as this block cuts it, to test each plunge before any move is emitted.
        const previewR = Float64Array.from(currentOuterR);
        const previewCut = (zA: number, zB: number, radius: number) => {
          const lo = Math.min(zA, zB);
          const hi = Math.max(zA, zB);
          for (let b = zToBin(lo - binStep * 0.5); b <= zToBin(hi + binStep * 0.5); b++) {
            const zb = binToZ(b);
            if (zb >= lo - binStep * 0.6 && zb <= hi + binStep * 0.6) {
              previewR[b] = Math.min(previewR[b], radius);
            }
          }
        };
        // Holder clearance model: the blade is as narrow as the insert for its reach (Neck / Blade
        // Reach in Edit Holder); beyond that the shank overhangs on the side that is not flush.
        const bladeReach = Math.max(
          1,
          (tool.holderGeometry?.neckReachMm ?? getDefaultHolderGeometryParams(tool).neckReachMm) - 1
        );
        const shankOverhang = Math.max(
          0,
          (tool.holderGeometry?.shankSizeMm ?? (tool.shank || 25)) - bladeW
        );
        const overhangSides: Array<1 | -1> =
          (tool.hand || 'R') === 'N' ? [1, -1] : [extMirrorsZ ? -1 : 1];
        const holderBlocked = (lane: RadialOdRoughLane) => {
          if (!isGrooveTool || shankOverhang <= 0) return false;
          const tipR = lane.targetDia * 0.5;
          return overhangSides.some((side) => {
            const edge = side > 0 ? lane.zHi : lane.zLo;
            const reachZ = edge + side * shankOverhang * (overhangSides.length === 2 ? 0.5 : 1);
            const lo = Math.max(stockBackZ, Math.min(edge, reachZ));
            const hi = Math.min(currentFrontZ, Math.max(edge, reachZ));
            return hi > lo && strictStock(previewR, lo, hi) - tipR > bladeReach;
          });
        };

        const kept: RadialOdRoughLane[] = [];
        let blockedCount = 0;
        let blockedZ = 0;
        for (const lane of plan.lanes) {
          const targetR = lane.targetDia * 0.5;
          if (strictStock(previewR, lane.zLo, lane.zHi) <= targetR + 0.03) continue;
          if (holderBlocked(lane)) {
            if (blockedCount === 0) blockedZ = lane.z;
            blockedCount++;
            continue;
          }
          kept.push(lane);
          previewCut(lane.zLo, lane.zHi, targetR);
        }

        if (plan.skippedSpans > 0) {
          notify(
            `${plan.skippedSpans} plunge position(s) reach past the end of the OD contour or the pass limit and were left uncut.`,
            'Extend the modeled contour, shorten the Z range or increase the Z step.'
          );
        }
        if (plan.truncatedAtZ !== undefined) {
          notify(
            `The turning insert stops at Z${plan.truncatedAtZ.toFixed(2)}mm because the contour drops behind a shoulder there; the rest of the range was left uncut.`,
            'Rough the remainder with a grooving tool, or limit the Z range to the part this insert can face.'
          );
        }
        if (blockedCount > 0) {
          notify(
            `${blockedCount} plunge position(s) from Z${blockedZ.toFixed(2)}mm were skipped because the cut is deeper than the modeled blade reach (${bladeReach.toFixed(1)}mm) beside the adjacent stock. Stock remains there.`,
            'Use a grooving tool whose flush side faces that shoulder, or set Neck / Blade Reach in Edit Holder to the actual blade depth.'
          );
        }

        if (kept.length === 0) {
          if (blockedCount === 0) {
            notify(
              plan.lanes.length === 0
                ? regionMode === 'AUTO'
                  ? 'No OD region that the turning tool cannot reach was found, so there is nothing to cut.'
                  : 'The selected contour or Z range is empty, so there is nothing to cut.'
                : 'Earlier blocks already removed this stock down to the allowance, so there is nothing left to cut.',
              plan.lanes.length === 0
                ? regionMode === 'AUTO'
                  ? 'Set Cut Region to Whole contour to rough the OD in X with this tool.'
                  : 'Check the selected chain and the Z range limits.'
                : 'To rough the OD with this block instead, place it before the Contour Roughing block or disable that block.'
            );
          }
        } else {
          const runs: RadialOdRoughLane[][] = [];
          for (const lane of kept) {
            const run = runs[runs.length - 1];
            const prev = run?.[run.length - 1];
            if (prev && prev.regionIndex === lane.regionIndex && prev.index + 1 === lane.index) {
              run.push(lane);
            } else {
              runs.push([lane]);
            }
          }

          // Clearance diameters are rounded up so repeated positions post identically.
          const clearDia = (radius: number) => Math.ceil((radius + retract) * 200 - 0.01) / 100;
          const topX = clearDia(
            wideStock(
              Math.min(...kept.map((lane) => lane.zLo)) - axialStep - 0.5,
              Math.max(...kept.map((lane) => lane.zHi)) + axialStep + 0.5
            )
          );
          const travelX = Math.max(clearanceX, topX);
          const rapidTo = (to: { x: number; z: number }, skipStockRapidCheck = false) => {
            const dx = Math.abs(to.x - curPos.x) > 1e-6;
            const dz = Math.abs(to.z - curPos.z) > 1e-6;
            if (!dx && !dz) return;
            const idx = addMove(
              curPos,
              to,
              'RAPID',
              skipStockRapidCheck ? { ...moveMeta, skipStockRapidCheck: true } : moveMeta
            );
            emitRapidLine({ x: dx ? to.x : undefined, z: dz ? to.z : undefined }, idx, op.id);
            curPos = to;
          };
          let entered = false;
          const moveAbove = (z: number) => {
            if (!entered) {
              if (curPos.x < travelX) rapidTo({ x: travelX, z: curPos.z });
              rapidTo({ x: curPos.x, z });
              rapidTo({ x: topX, z });
              entered = true;
            } else {
              if (curPos.x < topX - 1e-6) rapidTo({ x: topX, z: curPos.z }, true);
              rapidTo({ x: topX, z });
            }
          };

          const emitPlunge = (lane: RadialOdRoughLane) => {
            moveAbove(lane.z);
            const stockR = wideStock(lane.zLo, lane.zHi);
            const startX = Math.min(topX, clearDia(stockR));
            if (startX < curPos.x - 0.01) rapidTo({ x: startX, z: lane.z });
            let x = curPos.x;
            let steps = 0;
            while (x > lane.targetDia + 1e-6 && steps < 400) {
              steps++;
              const next =
                peck > 0
                  ? Math.max(lane.targetDia, Math.min(x, stockR * 2) - peck * 2)
                  : lane.targetDia;
              const to = { x: next, z: lane.z };
              const idx = addMove(curPos, to, cutType, { ...moveMeta, feed });
              emitFeedLine({ x: next, f: feed }, idx, op.id);
              curPos = to;
              updateOuterStockSpan(lane.zLo, lane.zHi, next * 0.5);
              x = next;
              if (x > lane.targetDia + 1e-6) {
                rapidTo({ x: x + Math.min(0.5, peck) * 2, z: lane.z }, true);
              }
            }
            if (x > lane.targetDia + 1e-6) reportExpandedPassLimit();
            if (isTurnTool) {
              // Pull the insert off the cut face before retracting, as a facing pass does.
              const away = {
                x: lane.targetDia + escape * 2,
                z: lane.z - lane.direction * escape,
              };
              const idx = addMove(curPos, away, 'ROUGH', { ...moveMeta, feed });
              emitFeedLine({ x: away.x, z: away.z, f: feed }, idx, op.id);
              curPos = away;
            }
            rapidTo({ x: topX, z: curPos.z }, true);
          };

          interface RadialCycle {
            pilot: boolean;
            passes: RadialOdRoughLane[];
            contour: ResolvedProfileSegment[];
          }
          const postReason =
            !isCannedActive || (post.dialect !== 'FANUC_0T' && post.dialect !== 'FANUC_0I')
              ? 'G72 is posted only by the FANUC 0T and 0i posts with canned cycles enabled'
              : ['rapid', 'feed', 'arc_cw', 'arc_ccw'].some(hasCustomConcept)
              ? 'custom motion templates'
              : resolvedCodes.rapid !== 'G00' ||
                resolvedCodes.feed !== 'G01' ||
                resolvedCodes.arc_cw !== 'G02' ||
                resolvedCodes.arc_ccw !== 'G03'
              ? 'custom motion codes'
              : '';
          // A turning insert needs the side behind it already open; a grooving insert can plunge into solid.
          const isOpenBehind = (lane: RadialOdRoughLane) => {
            const nearEdge = lane.lead - lane.direction * axialStep;
            const farEdge = nearEdge - lane.direction * (isGrooveTool ? bladeW : axialStep + 3);
            return strictStock(currentOuterR, nearEdge, farEdge) <= lane.targetDia * 0.5 + 0.03;
          };
          const buildCycle = (run: RadialOdRoughLane[]): RadialCycle | string => {
            if (postReason) return postReason;
            const pilot = !isOpenBehind(run[0]);
            if (pilot && !isGrooveTool) return 'stock behind the turning insert';
            const passes = pilot ? run.slice(1) : run;
            if (passes.length < 2) return 'fewer than two cycle passes';
            if (pilot && Math.abs(Math.abs(run[1].z - run[0].z) - axialStep) > 1e-6) {
              return 'an uneven first step';
            }
            // Each pass pulls off toward the first plunge, so that plunge must be at least as deep.
            if (pilot && run[0].targetDia > passes[0].targetDia + 1e-6) {
              return 'a first plunge shallower than the cycle passes';
            }
            for (let i = 0; i < passes.length; i++) {
              if (!passes[i].leadExact) return 'a contour that deepens in the stepping direction';
              if (i > 0 && passes[i].targetDia < passes[i - 1].targetDia - 1e-6) {
                return 'a contour that deepens in the stepping direction';
              }
            }
            // The far end stops just short of the limit so a wall standing exactly there is not included.
            const dir = passes[0].direction;
            const zNear = passes[0].lead + dir * allowZ;
            const zFar = passes[passes.length - 1].lead + dir * (allowZ - RADIAL_LEAD_EPS);
            const clip = clipResolvedProfileToRegion(
              activeOdResolved,
              { regionEnabled: true, regionZStart: zNear, regionZEnd: zFar } as CamOperation,
              false
            );
            if (!clip.segments.length) return 'an empty contour';
            const shape = classifyFanuc0tG71(clip, false);
            if (shape.zReversal || shape.type2) return 'a non-monotonic contour';
            if (
              post.arcFmt === 'R' &&
              clip.segments.some(
                (seg) => seg.arc && Math.abs(seg.arc.endA - seg.arc.startA) >= Math.PI - 1e-6
              )
            ) {
              return 'an arc of 180 degrees or more in R format';
            }
            // The cycle contour runs from the far end of the cut back to the first pass.
            const oriented = dir > 0 ? clip : reverseResolvedProfile(clip);
            const firstSeg = oriented.segments[0];
            const lastSeg = oriented.segments[oriented.segments.length - 1];
            if (Math.abs(firstSeg.z1 - zFar) > 0.01 || Math.abs(lastSeg.z2 - zNear) > 0.01) {
              return 'a gap in the contour';
            }
            if (firstSeg.r1 < lastSeg.r2 - 1e-6) return 'a contour that deepens in the stepping direction';
            const allowR = allowXDia * 0.5;
            // From contour coordinates to the programmed reference edge, standing off the wall allowance.
            const shift = dir * allowZ + (passes[0].lead - passes[0].z);
            const contour = oriented.segments.map((seg) => ({
              ...seg,
              z1: seg.z1 - shift,
              z2: seg.z2 - shift,
              r1: seg.r1 + allowR,
              r2: seg.r2 + allowR,
              arc: seg.arc
                ? { ...seg.arc, cz: seg.arc.cz - shift, cr: seg.arc.cr + allowR }
                : undefined,
            }));
            // Carry a straight first segment the last fraction of a micron to the far limit.
            const head = contour[0];
            const farZ = passes[passes.length - 1].z;
            if (!head.arc && Math.abs(head.z2 - head.z1) > 1e-6) {
              head.r1 += ((head.r2 - head.r1) / (head.z2 - head.z1)) * (farZ - head.z1);
              head.z1 = farZ;
            }
            return { pilot, passes, contour };
          };

          const emitCycle = ({ passes, contour }: RadialCycle) => {
            const first = passes[0];
            const last = passes[passes.length - 1];
            const dir = first.direction;
            const startZ = first.z - dir * axialStep;
            const startX = Math.min(
              topX,
              clearDia(
                wideStock(
                  Math.min(first.zLo, last.zLo) - axialStep,
                  Math.max(first.zHi, last.zHi) + axialStep
                )
              )
            );
            moveAbove(startZ);
            const start = { x: startX, z: startZ };
            rapidTo(start);

            const pBlock = nextPBlock;
            const qBlock = pBlock + 10;
            nextPBlock = qBlock + 100;
            pushLine(`G72 W${formatR(axialStep)} R${formatR(escape)}`, null, false, op.id);
            pushLine(
              `G72 P${pBlock} Q${qBlock} U0. W0. F${formatFeed(feed)}`,
              segments.length,
              false,
              op.id
            );
            const farLine = rawLines.length;
            pushLine(`N${pBlock} G00 Z${formatZ(last.z)}`, null, true, op.id);
            const plungeLine = rawLines.length;
            pushLine(`G01 X${formatX(contour[0].r1 * 2)} F${formatFeed(feed)}`, null, false, op.id);
            resetModalWords();
            const contourLines = contour.map((seg, i) => {
              const isLast = i === contour.length - 1;
              pushLine(
                `${isLast ? `N${qBlock} ` : ''}${formatProfileMove(seg, feed)}`,
                null,
                isLast,
                op.id
              );
              return rawLines.length - 1;
            });

            // Roughing passes: each steps one W toward the far end, feeds in X and pulls off at 45 degrees.
            for (const lane of passes.slice(0, -1)) {
              const top = { x: startX, z: lane.z };
              addMove(curPos, top, 'RAPID', moveMeta);
              const bottom = { x: lane.targetDia, z: lane.z };
              addMove(top, bottom, cutType, { ...moveMeta, feed });
              updateOuterStockSpan(lane.zLo, lane.zHi, lane.targetDia * 0.5);
              const away = {
                x: Math.min(startX, lane.targetDia + escape * 2),
                z: lane.z - dir * escape,
              };
              addMove(bottom, away, 'FEED', { ...moveMeta, feed });
              const out = { x: startX, z: away.z };
              addMove(away, out, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
              curPos = out;
            }

            // Final pass along the programmed contour, from the far end back to the first pass.
            const farTop = { x: startX, z: last.z };
            rawLines[farLine].segIdx = addMove(curPos, farTop, 'RAPID', moveMeta);
            let prev = { x: contour[0].r1 * 2, z: last.z };
            rawLines[plungeLine].segIdx = addMove(farTop, prev, cutType, { ...moveMeta, feed });
            updateOuterStockSpan(last.zLo, last.zHi, last.targetDia * 0.5);
            contour.forEach((seg, i) => {
              const to = { x: seg.r2 * 2, z: seg.z2 };
              rawLines[contourLines[i]].segIdx = addMove(prev, to, 'ROUGH', {
                ...moveMeta,
                feed,
                arc: seg.arc,
              });
              prev = to;
            });
            const samples = Math.max(
              1,
              Math.ceil(Math.abs(last.z - first.z) / Math.max(0.1, binStep))
            );
            const cutBehind = isGrooveTool ? bladeW : binStep;
            for (let k = 0; k <= samples; k++) {
              const lead = last.lead + ((first.lead - last.lead) * k) / samples;
              const leadZ = lead + dir * (allowZ - RADIAL_LEAD_EPS);
              const dia = maxProfileDiameterInZRange(activeOdResolved, leadZ, leadZ);
              if (dia !== undefined) {
                updateOuterStockSpan(lead - dir * cutBehind, lead, (dia + allowXDia) * 0.5);
              }
            }
            addMove(prev, start, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
            curPos = start;
            resetModalWords();
          };

          const wantsCycle = op.cycle !== 'EXPANDED' && (op.cycle === 'G72' || peck <= 0);
          const expandedReasons = new Set<string>();
          for (const run of runs) {
            const cycle = wantsCycle ? buildCycle(run) : 'the cycle preference';
            if (typeof cycle !== 'string') {
              if (cycle.pilot) emitPlunge(run[0]);
              emitCycle(cycle);
              continue;
            }
            if (wantsCycle) expandedReasons.add(cycle);
            if (isTurnTool && !isOpenBehind(run[0])) {
              notify(
                `Stock remains behind the turning insert at Z${run[0].z.toFixed(2)}mm, so that part of the range was left uncut.`,
                'Start the range at an open face, or rough it with a grooving tool, which can plunge into solid stock.'
              );
              continue;
            }
            for (const lane of run) emitPlunge(lane);
          }
          if (op.cycle === 'G72' && expandedReasons.size > 0) {
            notify(
              `G72 was requested, but expanded X plunges are posted. Reason: ${[...expandedReasons].join('; ')}.`,
              'G72 needs a FANUC 0T or 0i post with canned cycles on, standard motion codes and a region whose contour only rises in the stepping direction.'
            );
          }

          if (curPos.x < travelX) rapidTo({ x: travelX, z: curPos.z }, true);
          const safeRet = { x: clearanceX, z: clearanceZ };
          const iRet = addMove(curPos, safeRet, 'RAPID', moveMeta);
          emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
          curPos = safeRet;
        }
      }
    } else if (op.type === 'OD_FINISH' && activeOdResolved.segments.length >= 1) {
      const f = op.feed || 0.12;
      const tnrMode = op.tnrComp || 'G42';
      const compMode = op.tnrCompMode || 'COMPUTER';
      const leadInType = op.leadInType || 'NONE';
      const leadOutType = op.leadOutType || 'NONE';
      const leadLen = Math.max(0.25, op.leadLengthMm ?? 1.5);
      const hasCustomLeads = leadInType !== 'NONE' || leadOutType !== 'NONE';

      const firstSim = activeOdResolved.segments[0];
      const firstNc = ncOdFinishResolved.segments[0] || firstSim;
      const lastSim = activeOdResolved.segments[activeOdResolved.segments.length - 1];
      const lastNc = ncOdFinishResolved.segments[ncOdFinishResolved.segments.length - 1] || lastSim;

      const leadInSim = buildContourLeadInSegment(firstSim, leadInType, leadLen, false, 0);
      const leadInNc = buildContourLeadInSegment(firstNc, leadInType, leadLen, false, 0);
      const shoulderAhead =
        currentOuterR[zToBin(lastSim.z2 - leadLen * 0.6)] > lastSim.r2 + 0.15;
      const leadOutSim = buildContourLeadOutSegment(
        lastSim,
        leadOutType,
        leadLen,
        false,
        shoulderAhead,
        0
      );
      const leadOutNc = buildContourLeadOutSegment(
        lastNc,
        leadOutType,
        leadLen,
        false,
        shoulderAhead,
        0
      );

      const entrySimZ = leadInSim ? leadInSim.z1 : firstSim.z1;
      const entrySimR = leadInSim ? leadInSim.r1 : firstSim.r1;
      const entryNcZ = leadInNc ? leadInNc.z1 : firstNc.z1;
      const entryNcR = leadInNc ? leadInNc.r1 : firstNc.r1;

      const zAppFin = Math.max(2.0, entrySimZ + 1.5, entryNcZ + 1.5);
      const opMaxProfDia = activeOdResolved.poly.reduce(
        (m, p) => Math.max(m, p.r * 2),
        maxProfDia
      );
      const useCornerSlowdown = op.cornerSlowdown !== false;
      const compCodeStr =
        tnrMode === 'G41'
          ? resolvedCodes.comp_left
          : tnrMode === 'G42'
          ? resolvedCodes.comp_right
          : '';
      const compOn =
        compMode === 'CONTROL' && compCodeStr ? `${compCodeStr} ` : '';
      const totalFinPasses = 1 + Math.max(0, Math.min(5, op.springPasses ?? 0));
      const canUseG70 =
        (supportsFanucBoxCycles ||
          (isCannedActive && post.dialect === 'FANUC_0T' && tnrMode === 'NONE' && !useCornerSlowdown)) &&
        !op.regionEnabled &&
        !hasCustomLeads &&
        lastRoughPQ &&
        lastRoughPQ.isNominalContour &&
        Math.abs(lastRoughPQ.startExtMm - opStartExt) < 1e-4 &&
        Math.abs(lastRoughPQ.endExtMm - opEndExt) < 1e-4 &&
        lastRoughPQ.extMode === opExtMode &&
        sameProfileSegments(lastRoughPQ.profile, ncOdFinishResolved) &&
        formatFeed(lastRoughPQ.feed) === formatFeed(f) &&
        (post.dialect === 'FANUC_0T' ? tnrMode === 'NONE' :
          compMode === 'CONTROL' && tnrMode !== 'NONE') &&
        Math.abs(op.allowX ?? 0) < 1e-4 &&
        Math.abs(op.allowZ ?? 0) < 1e-4 &&
        op.cycle !== 'STANDALONE';

      for (let passIdx = 0; passIdx < totalFinPasses; passIdx++) {
        if (passIdx === 0 && canUseG70 && lastRoughPQ) {
          const pApp = { x: Math.max(stock.od, opMaxProfDia) + 2.0, z: zAppFin };
          const iApp = addMove(curPos, pApp, 'RAPID', moveMeta);
          emitRapidLine({ x: pApp.x, z: pApp.z }, iApp, op.id);
          curPos = pApp;

          let prev = { x: firstSim.r1 * 2, z: firstSim.z1 };
          const iStart = addMove(curPos, prev, 'FINISH', { ...moveMeta, feed: f });
          pushLine(
            `${compOn}G70 P${lastRoughPQ.p} Q${lastRoughPQ.q} F${formatFeed(f)}`,
            iStart,
            false,
            op.id
          );
          activeOdResolved.segments.forEach((seg) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, false)
              : null;
            addMove(prev, toPt, 'FINISH', {
              ...moveMeta,
              feed: f,
              arc: seg.arc,
              collisionOverride: gougeCol,
            });
            prev = toPt;
          });
          // G70 returns to the cycle start; the controller's return trajectory is approximated.
          addMove(prev, pApp, 'RAPID', moveMeta);
          curPos = pApp;
        } else {
          const pApp = { x: entrySimR * 2 + 2.0, z: zAppFin };
          const iApp = addMove(curPos, pApp, 'RAPID', moveMeta);
          emitRapidLine(
            { x: entryNcR * 2 + 2.0, z: zAppFin, prefix: compOn.trim() || undefined },
            iApp,
            op.id
          );
          const pEntry = { x: entrySimR * 2, z: entrySimZ };
          const iEntry = addMove(pApp, pEntry, 'FINISH', { ...moveMeta, feed: f });
          emitFeedLine({ x: entryNcR * 2, z: entryNcZ, f }, iEntry, op.id);

          let prev = pEntry;
          if (leadInSim && leadInNc) {
            const pAfterLead = { x: leadInSim.r2 * 2, z: leadInSim.z2 };
            const iLeadIn = addMove(prev, pAfterLead, 'FINISH', {
              ...moveMeta,
              feed: f,
              arc: leadInSim.arc,
            });
            pushLine(formatProfileMove(leadInNc, f), iLeadIn, false, op.id);
            prev = pAfterLead;
          }

          activeOdResolved.segments.forEach((seg, sIdx) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, false)
              : null;
            const arcFactor = useCornerSlowdown
              ? computeConcaveArcFeedFactor(seg, tool.nr || 0.4, false)
              : 1.0;
            const segFeed =
              arcFactor < 0.99
                ? Number(Math.max(0.025, f * arcFactor).toFixed(3))
                : f;
            const nextSeg = activeOdResolved.segments[sIdx + 1];
            const ncSeg = ncOdFinishResolved.segments[sIdx];
            const splitPreCorner =
              useCornerSlowdown &&
              compMode !== 'CONTROL' &&
              ncSeg &&
              !ncSeg.arc &&
              isSharpConcaveCornerAfter(seg, nextSeg, false);

            if (splitPreCorner && ncSeg) {
              const segLen = Math.hypot(seg.z2 - seg.z1, seg.r2 - seg.r1);
              const rampLen = Math.min(1.5, segLen * 0.35);
              const splitFrac = Math.max(0.2, (segLen - rampLen) / Math.max(1e-4, segLen));
              const midSim = {
                x: (seg.r1 + (seg.r2 - seg.r1) * splitFrac) * 2,
                z: seg.z1 + (seg.z2 - seg.z1) * splitFrac,
              };
              const midNcSeg: ResolvedProfileSegment = {
                z1: ncSeg.z1,
                r1: ncSeg.r1,
                z2: ncSeg.z1 + (ncSeg.z2 - ncSeg.z1) * splitFrac,
                r2: ncSeg.r1 + (ncSeg.r2 - ncSeg.r1) * splitFrac,
                type: 'LINE',
              };
              const endNcSeg: ResolvedProfileSegment = {
                z1: midNcSeg.z2,
                r1: midNcSeg.r2,
                z2: ncSeg.z2,
                r2: ncSeg.r2,
                type: 'LINE',
              };
              const slowFeed = Number(Math.max(0.025, segFeed * 0.62).toFixed(3));
              const iMain = addMove(prev, midSim, 'FINISH', {
                ...moveMeta,
                feed: segFeed,
                collisionOverride: gougeCol,
              });
              pushLine(formatProfileMove(midNcSeg, segFeed), iMain, false, op.id);
              const iSlow = addMove(midSim, toPt, 'FINISH', {
                ...moveMeta,
                feed: slowFeed,
                collisionOverride: gougeCol,
              });
              pushLine(formatProfileMove(endNcSeg, slowFeed), iSlow, false, op.id);
            } else {
              const iSeg = addMove(prev, toPt, 'FINISH', {
                ...moveMeta,
                feed: segFeed,
                arc: seg.arc,
                collisionOverride: gougeCol,
              });
              if (ncSeg) {
                pushLine(formatProfileMove(ncSeg, segFeed), iSeg, false, op.id);
              }
            }
            prev = toPt;
          });
          for (let k = activeOdResolved.segments.length; k < ncOdFinishResolved.segments.length; k++) {
            pushLine(formatProfileMove(ncOdFinishResolved.segments[k], f), iEntry, false, op.id);
          }

          if (leadOutSim && leadOutNc) {
            const pLeadOutEnd = { x: leadOutSim.r2 * 2, z: leadOutSim.z2 };
            const iLeadOut = addMove(prev, pLeadOutEnd, 'FINISH', {
              ...moveMeta,
              feed: f,
              arc: leadOutSim.arc,
            });
            pushLine(formatProfileMove(leadOutNc, f), iLeadOut, false, op.id);
            prev = pLeadOutEnd;
          }

          curPos = prev;
        }
        snapStockToPoly(activeOdResolved.poly, false);
        if (passIdx < totalFinPasses - 1) {
          const xClearSpring = Math.max(curPos.x + 2.0, opMaxProfDia + 2.0);
          const pRetSpring = { x: xClearSpring, z: zAppFin };
          const iSpringOut = addMove(curPos, { x: xClearSpring, z: curPos.z }, 'RAPID', moveMeta);
          emitRapidLine(
            { x: xClearSpring, prefix: compOn ? resolvedCodes.comp_off : undefined },
            iSpringOut,
            op.id
          );
          const iSpringBack = addMove({ x: xClearSpring, z: curPos.z }, pRetSpring, 'RAPID', moveMeta);
          emitRapidLine({ z: pRetSpring.z }, iSpringBack, op.id);
          curPos = pRetSpring;
        }
      }

      if (curPos.x * 0.5 < opMaxProfDia * 0.5 + 0.5 && curPos.z < currentFrontZ) {
        const pStepOut = { x: Math.max(curPos.x + 2.0, opMaxProfDia + 2.0), z: curPos.z };
        const iStep = addMove(curPos, pStepOut, 'RAPID', moveMeta);
        emitRapidLine({ x: pStepOut.x }, iStep, op.id);
        curPos = pStepOut;
      }
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', moveMeta);
      emitRapidLine(
        { x: safeRet.x, z: safeRet.z, prefix: compOn ? resolvedCodes.comp_off : undefined },
        iRet,
        op.id
      );
      curPos = safeRet;
    } else if (op.type === 'OD_GROOVE') {
      const wTool = Math.max(0.5, tool.ic || 3.0);
      const gWidth = Math.max(wTool, op.width || wTool);
      const zStart = op.zStart ?? -24.0;
      const xStart = (op.startDia ?? stock.od) + 1.5;
      const xRim = op.startDia ?? stock.od;
      const xTarget = op.targetDia ?? 19.0;
      const peck = Math.max(0.3, op.peck || 1.5);
      const dwell = Math.max(0, op.dwell ?? 0.3);
      const cornerBreak = Math.max(0, op.cornerBreakMm ?? 0);
      const f = op.feed || 0.08;
      const fFin = op.finishFeed || Number((f * 1.15).toFixed(3));
      const stepZ = Math.max(0.2, wTool * ((op.stepPct || 80) / 100));

      // Blade datum: standard RH blade spans [zp .. zp + wTool]; mirrored LH blade spans [zp - wTool .. zp]
      const bladeSpanAtZ = (zp: number): [number, number] =>
        extMirrorsZ ? [zp - wTool, zp] : [zp, zp + wTool];
      const firstZ = extMirrorsZ ? zStart : zStart - wTool;
      const endZ = extMirrorsZ ? zStart - gWidth + wTool : zStart - gWidth;

      const doGrooveFinish = gWidth > wTool + 0.08 && op.finishPass !== false;
      const finishAllow = doGrooveFinish ? Math.max(0.02, op.grooveFinishAllowMm ?? 0.1) : 0;
      const wallAllow = doGrooveFinish ? Math.min(finishAllow, (gWidth - wTool) * 0.45) : 0;
      const xRoughTarget = doGrooveFinish
        ? Math.min(xRim - 0.1, xTarget + finishAllow * 2)
        : xTarget;
      const firstZRough = firstZ - wallAllow;
      const endZRough = endZ + wallAllow;

      const zPositions: number[] = [];
      let zCur = firstZRough;
      let zSafety = 0;
      while (zCur > endZRough + 0.01 && zSafety < 80) {
        zSafety++;
        zPositions.push(zCur);
        zCur -= stepZ;
      }
      if (zCur > endZRough + 0.01) reportExpandedPassLimit();
      zPositions.push(endZRough);

      const travelX = Math.max(clearanceX, xStart);
      if (curPos.x < travelX) {
        const pClear = { x: travelX, z: curPos.z };
        const iClear = addMove(curPos, pClear, 'RAPID', moveMeta);
        emitRapidLine({ x: pClear.x }, iClear, op.id);
        curPos = pClear;
      }
      const pOverGroove = { x: curPos.x, z: firstZRough };
      const iOverGroove = addMove(curPos, pOverGroove, 'RAPID', moveMeta);
      emitRapidLine({ z: pOverGroove.z }, iOverGroove, op.id);
      curPos = pOverGroove;
      const pApp = { x: xStart, z: firstZRough };
      const iApp = addMove(curPos, pApp, 'RAPID', moveMeta);
      emitRapidLine({ x: pApp.x }, iApp, op.id);
      curPos = pApp;

      const fanuc0tGroove = isCannedActive && post.dialect === 'FANUC_0T' &&
        !hasCustomConcept('grooving_cycle') && (doGrooveFinish || dwell === 0) &&
        xRoughTarget < xStart && toCannedInt(peck) > 0 &&
        Math.ceil((xStart - xRoughTarget) / (peck * 2)) <= 80;
      if (isCannedActive && post.dialect === 'FANUC_0T' && !fanuc0tGroove) {
        warnings.push({ level: 'caution', opId: op.id, blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): FANUC 0T G75 cannot represent the requested roughing dwell, custom cycle, or geometry; using expanded moves.` });
      }
      if (fanuc0tGroove) {
        const cyclePeck = toCannedInt(peck) * (post.units === 'INCH' ? 0.00254 : 0.001);
        const retract = Math.min(toCannedInt(peck), post.units === 'INCH' ? 200 : 500) *
          (post.units === 'INCH' ? 0.00254 : 0.001);
        pushLine(`G75 R${formatR(retract)}`, null, false, op.id);
        for (const zp of zPositions) {
          const top = { x: xStart, z: zp };
          const iTop = addMove(curPos, top, 'RAPID', moveMeta);
          emitRapidLine({ z: zp }, iTop, op.id);
          const cycleIdx = rawLines.length;
          pushLine(`G75 X${formatX(xRoughTarget)} P${toCannedInt(peck)} F${formatFeed(f)}`, segments.length, false, op.id);
          const [lo, hi] = bladeSpanAtZ(zp);
          let x = xStart;
          let from = top;
          while (x > xRoughTarget + 1e-9) {
            const next = Math.max(xRoughTarget, x - cyclePeck * 2);
            addMove(from, { x: next, z: zp }, 'GROOVE', { ...moveMeta, feed: f });
            updateOuterStockSpan(lo, hi, next * 0.5);
            if (next > xRoughTarget + 1e-9) {
              const back = { x: Math.min(xStart, next + retract * 2), z: zp };
              addMove({ x: next, z: zp }, back, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
              from = back;
            } else {
              addMove({ x: next, z: zp }, top, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
            }
            x = next;
          }
          const segIdx = rawLines[cycleIdx]?.segIdx;
          if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = cycleIdx;
          curPos = top;
        }
      } else if (supportsFanucBoxCycles && post.dialect !== 'FANUC_0T') {
        let g75LineIdx = rawLines.length;
        if (hasCustomConcept('grooving_cycle')) {
          const grvLines = renderConceptLines(post.concepts!.grooving_cycle, {
            X: formatX(xRoughTarget),
            Z: formatZ(endZRough),
            R: formatR(0.5),
            F: formatFeed(f),
            'groove peck um': String(toCannedInt(peck)),
            'groove step um': String(toCannedInt(stepZ)),
          });
          g75LineIdx = rawLines.length + Math.max(0, grvLines.length - 1);
          grvLines.forEach((l, li) =>
            pushLine(l, li === grvLines.length - 1 ? segments.length : null, false, op.id)
          );
        } else {
          pushLine(`G75 R${formatR(0.5)}`, null, false, op.id);
          g75LineIdx = rawLines.length;
          pushLine(
            `G75 X${formatX(xRoughTarget)} Z${formatZ(endZRough)} P${toCannedInt(peck)} Q${toCannedInt(stepZ)} F${formatFeed(f)}`,
            segments.length,
            false,
            op.id
          );
        }
        for (const zp of zPositions) {
          const pTop = { x: xStart, z: zp };
          addMove(curPos, pTop, 'RAPID', moveMeta);
          let xc = xStart - 1.5;
          let curPeckFrom = pTop;
          let peckSafety = 0;
          const [bLo, bHi] = bladeSpanAtZ(zp);
          while (xc > xRoughTarget + 0.001 && peckSafety < 80) {
            peckSafety++;
            const nextX = Math.max(xRoughTarget, xc - peck * 2);
            addMove(curPeckFrom, { x: nextX, z: zp }, 'GROOVE', {
              ...moveMeta,
              feed: f,
            });
            updateOuterStockSpan(bLo, bHi, nextX * 0.5);
            if (nextX <= xRoughTarget + 0.001 && dwell > 0 && !doGrooveFinish) {
              segments[segments.length - 1].duration += dwell;
            }
            const retX = Math.min(xStart, nextX + 1.2);
            const retZ = nextX > xRoughTarget + 0.001 ? zp + 0.28 : zp;
            addMove({ x: nextX, z: zp }, { x: retX, z: retZ }, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            curPeckFrom = { x: retX, z: zp };
            xc = nextX;
          }
          addMove(curPeckFrom, pTop, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = pTop;
        }
        const segIdx = rawLines[g75LineIdx]?.segIdx;
        if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = g75LineIdx;
      } else {
        for (const zp of zPositions) {
          const pTop = { x: xStart, z: zp };
          const iMoveZ = addMove(curPos, pTop, 'RAPID', moveMeta);
          emitRapidLine({ z: zp }, iMoveZ, op.id);
          let xc = xStart - 1.5;
          let curPeckFrom = pTop;
          let peckSafety = 0;
          const [bLo, bHi] = bladeSpanAtZ(zp);
          while (xc > xRoughTarget + 0.001 && peckSafety < 80) {
            peckSafety++;
            const nextX = Math.max(xRoughTarget, xc - peck * 2);
            const iPlunge = addMove(curPeckFrom, { x: nextX, z: zp }, 'GROOVE', {
              ...moveMeta,
              feed: f,
            });
            updateOuterStockSpan(bLo, bHi, nextX * 0.5);
            emitFeedLine({ x: nextX, f }, iPlunge, op.id);
            if (nextX <= xRoughTarget + 0.001 && dwell > 0 && !doGrooveFinish) {
              segments[iPlunge].duration += dwell;
              pushLine(`G04 X${dwell.toFixed(2)}`, null, false, op.id);
            }
            const retX = Math.min(xStart, nextX + 1.2);
            const iRel = addMove({ x: nextX, z: zp }, { x: retX, z: zp }, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            emitRapidLine({ x: retX }, iRel, op.id);
            curPeckFrom = { x: retX, z: zp };
            xc = nextX;
          }
          if (xc > xRoughTarget + 0.001) reportExpandedPassLimit();
          const iOut = addMove(curPeckFrom, pTop, 'RAPID', {
            ...moveMeta,
            skipStockRapidCheck: true,
          });
          emitRapidLine({ x: xStart }, iOut, op.id);
          curPos = pTop;
        }
      }

      const leadInType = op.leadInType || 'NONE';
      const leadOutType = op.leadOutType || 'NONE';
      const leadLen = Math.max(0.2, Math.min(3.0, op.leadLengthMm ?? 0.8));
      const effBreak =
        cornerBreak > 0.02
          ? cornerBreak
          : leadInType !== 'NONE' || leadOutType !== 'NONE'
          ? leadLen
          : 0;

      if (doGrooveFinish) {
        // Two-sided compression wall down-wipes + overlapping center floor sweeps (never feeding outward up a side wall)
        const zMid = 0.5 * (firstZ + endZ);
        const zSweepRightEnd = Math.max(endZ, Math.min(firstZ, zMid - 0.12));
        const zSweepLeftEnd = Math.min(firstZ, Math.max(endZ, zMid + 0.12));

        // 1. Right wall (+Z) down-wipe + floor sweep toward center
        const hasRightBlend = effBreak > 0.02 && (cornerBreak > 0.02 || leadInType !== 'NONE');
        const pR0 = { x: xStart, z: hasRightBlend ? firstZ + effBreak : firstZ };
        const iFR0 = addMove(curPos, pR0, 'RAPID', moveMeta);
        emitRapidLine({ x: pR0.x, z: pR0.z }, iFR0, op.id);
        curPos = pR0;
        if (hasRightBlend) {
          const pR1 = { x: xRim, z: firstZ + effBreak };
          const pR2 = { x: Math.max(xTarget, xRim - effBreak * 2), z: firstZ };
          const iR1 = addMove(curPos, pR1, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pR1.x, f: fFin }, iR1, op.id);
          const rArc =
            leadInType === 'TANGENT_ARC' && cornerBreak <= 0.02
              ? solveArcCenter(pR1.z, pR1.x * 0.5, pR2.z, pR2.x * 0.5, effBreak, 'CW')
              : null;
          const iR2 = addMove(pR1, pR2, 'GROOVE', { ...moveMeta, feed: fFin, arc: rArc || undefined });
          if (rArc) {
            emitArcMoveLine(
              {
                xStart: pR1.x,
                zStart: pR1.z,
                xEnd: pR2.x,
                zEnd: pR2.z,
                arc: rArc,
                rFallback: effBreak,
                dir2D: 'CW',
                f: fFin,
              },
              iR2,
              op.id
            );
          } else {
            emitFeedLine({ x: pR2.x, z: pR2.z, f: fFin }, iR2, op.id);
          }
          curPos = pR2;
        }
        const pRFloor = { x: xTarget, z: firstZ };
        const iRDown = addMove(curPos, pRFloor, 'GROOVE', { ...moveMeta, feed: fFin });
        emitFeedLine({ x: pRFloor.x, f: fFin }, iRDown, op.id);
        const [rSpan0, rSpan1] = bladeSpanAtZ(firstZ);
        updateOuterStockSpan(rSpan0, rSpan1, xTarget * 0.5);
        curPos = pRFloor;
        if (Math.abs(zSweepRightEnd - firstZ) > 0.01) {
          const pRSweep = { x: xTarget, z: zSweepRightEnd };
          const iRSweep = addMove(curPos, pRSweep, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ z: pRSweep.z, f: fFin }, iRSweep, op.id);
          const [s0, s1] = bladeSpanAtZ(zSweepRightEnd);
          updateOuterStockSpan(Math.min(rSpan0, s0), Math.max(rSpan1, s1), xTarget * 0.5);
          curPos = pRSweep;
        }
        if (dwell > 0) {
          segments[segments.length - 1].duration += dwell * 0.5;
          pushLine(`G04 X${(dwell * 0.5).toFixed(2)}`, null, false, op.id);
        }
        const pRRet = { x: xStart, z: curPos.z };
        const iRRet = addMove(curPos, pRRet, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        emitRapidLine({ x: pRRet.x }, iRRet, op.id);
        curPos = pRRet;

        // 2. Left wall (-Z) down-wipe + floor sweep toward center
        const hasLeftBlend = effBreak > 0.02 && (cornerBreak > 0.02 || leadOutType !== 'NONE');
        const pL0 = { x: xStart, z: hasLeftBlend ? endZ - effBreak : endZ };
        const iFL0 = addMove(curPos, pL0, 'RAPID', moveMeta);
        emitRapidLine({ x: pL0.x, z: pL0.z }, iFL0, op.id);
        curPos = pL0;
        if (hasLeftBlend) {
          const pL1 = { x: xRim, z: endZ - effBreak };
          const pL2 = { x: Math.max(xTarget, xRim - effBreak * 2), z: endZ };
          const iL1 = addMove(curPos, pL1, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pL1.x, f: fFin }, iL1, op.id);
          const lArc =
            leadOutType === 'TANGENT_ARC' && cornerBreak <= 0.02
              ? solveArcCenter(pL1.z, pL1.x * 0.5, pL2.z, pL2.x * 0.5, effBreak, 'CCW')
              : null;
          const iL2 = addMove(pL1, pL2, 'GROOVE', { ...moveMeta, feed: fFin, arc: lArc || undefined });
          if (lArc) {
            emitArcMoveLine(
              {
                xStart: pL1.x,
                zStart: pL1.z,
                xEnd: pL2.x,
                zEnd: pL2.z,
                arc: lArc,
                rFallback: effBreak,
                dir2D: 'CCW',
                f: fFin,
              },
              iL2,
              op.id
            );
          } else {
            emitFeedLine({ x: pL2.x, z: pL2.z, f: fFin }, iL2, op.id);
          }
          curPos = pL2;
        }
        const pLFloor = { x: xTarget, z: endZ };
        const iLDown = addMove(curPos, pLFloor, 'GROOVE', { ...moveMeta, feed: fFin });
        emitFeedLine({ x: pLFloor.x, f: fFin }, iLDown, op.id);
        const [lSpan0, lSpan1] = bladeSpanAtZ(endZ);
        updateOuterStockSpan(lSpan0, lSpan1, xTarget * 0.5);
        curPos = pLFloor;
        if (Math.abs(zSweepLeftEnd - endZ) > 0.01) {
          const pLSweep = { x: xTarget, z: zSweepLeftEnd };
          const iLSweep = addMove(curPos, pLSweep, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ z: pLSweep.z, f: fFin }, iLSweep, op.id);
          const [s0, s1] = bladeSpanAtZ(zSweepLeftEnd);
          updateOuterStockSpan(Math.min(lSpan0, s0), Math.max(lSpan1, s1), xTarget * 0.5);
          curPos = pLSweep;
        }
        if (dwell > 0) {
          segments[segments.length - 1].duration += dwell * 0.5;
          pushLine(`G04 X${(dwell * 0.5).toFixed(2)}`, null, false, op.id);
        }
        const pLRet = { x: xStart, z: curPos.z };
        const iLRet = addMove(curPos, pLRet, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        emitRapidLine({ x: pLRet.x }, iLRet, op.id);
        curPos = pLRet;
      } else if (effBreak > 0.02) {
        // Single-width groove optional Top Corner Break or Lead-In/Lead-Out Rim Blends
        if (cornerBreak > 0.02 || leadInType !== 'NONE') {
          const pChR0 = { x: xStart, z: firstZ + effBreak };
          const pChR1 = { x: xRim, z: firstZ + effBreak };
          const pChR2 = { x: Math.max(xTarget, xRim - effBreak * 2), z: firstZ };
          const iR0 = addMove(curPos, pChR0, 'RAPID', moveMeta);
          emitRapidLine({ x: pChR0.x, z: pChR0.z }, iR0, op.id);
          const iR1 = addMove(pChR0, pChR1, 'GROOVE', { ...moveMeta, feed: f });
          emitFeedLine({ x: pChR1.x, f }, iR1, op.id);
          const rArc =
            leadInType === 'TANGENT_ARC' && cornerBreak <= 0.02
              ? solveArcCenter(pChR1.z, pChR1.x * 0.5, pChR2.z, pChR2.x * 0.5, effBreak, 'CW')
              : null;
          const iChR = addMove(pChR1, pChR2, 'GROOVE', {
            ...moveMeta,
            feed: f,
            arc: rArc || undefined,
          });
          if (rArc) {
            emitArcMoveLine(
              {
                xStart: pChR1.x,
                zStart: pChR1.z,
                xEnd: pChR2.x,
                zEnd: pChR2.z,
                arc: rArc,
                rFallback: effBreak,
                dir2D: 'CW',
                f,
              },
              iChR,
              op.id
            );
          } else {
            emitFeedLine({ x: pChR2.x, z: pChR2.z, f }, iChR, op.id);
          }
          const iRetR = addMove(pChR2, { x: xStart, z: firstZ }, 'RAPID', {
            ...moveMeta,
            skipStockRapidCheck: true,
          });
          emitRapidLine({ x: xStart }, iRetR, op.id);
          curPos = { x: xStart, z: firstZ };
        }

        if (cornerBreak > 0.02 || leadOutType !== 'NONE') {
          const pChL0 = { x: xStart, z: endZ - effBreak };
          const pChL1 = { x: xRim, z: endZ - effBreak };
          const pChL2 = { x: Math.max(xTarget, xRim - effBreak * 2), z: endZ };
          const iL0 = addMove(curPos, pChL0, 'RAPID', moveMeta);
          emitRapidLine({ x: pChL0.x, z: pChL0.z }, iL0, op.id);
          const iL1 = addMove(pChL0, pChL1, 'GROOVE', { ...moveMeta, feed: f });
          emitFeedLine({ x: pChL1.x, f }, iL1, op.id);
          const lArc =
            leadOutType === 'TANGENT_ARC' && cornerBreak <= 0.02
              ? solveArcCenter(pChL1.z, pChL1.x * 0.5, pChL2.z, pChL2.x * 0.5, effBreak, 'CCW')
              : null;
          const iChL = addMove(pChL1, pChL2, 'GROOVE', {
            ...moveMeta,
            feed: f,
            arc: lArc || undefined,
          });
          if (lArc) {
            emitArcMoveLine(
              {
                xStart: pChL1.x,
                zStart: pChL1.z,
                xEnd: pChL2.x,
                zEnd: pChL2.z,
                arc: lArc,
                rFallback: effBreak,
                dir2D: 'CCW',
                f,
              },
              iChL,
              op.id
            );
          } else {
            emitFeedLine({ x: pChL2.x, z: pChL2.z, f }, iChL, op.id);
          }
          const pEndCh = { x: xStart, z: endZ };
          const iEndCh = addMove(pChL2, pEndCh, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          emitRapidLine({ x: pEndCh.x }, iEndCh, op.id);
          curPos = pEndCh;
        }
      }

      updateOuterStockSpan(zStart - gWidth, zStart, xTarget * 0.5);

      const pClear = { x: travelX, z: curPos.z };
      const iClear = addMove(curPos, pClear, 'RAPID', moveMeta);
      emitRapidLine({ x: pClear.x }, iClear, op.id);
      curPos = pClear;
      const safeRet = { x: clearanceX, z: clearanceZ };
      const pRetZ = { x: curPos.x, z: safeRet.z };
      const iRetZ = addMove(curPos, pRetZ, 'RAPID', moveMeta);
      emitRapidLine({ z: pRetZ.z }, iRetZ, op.id);
      curPos = pRetZ;
      if (curPos.x !== safeRet.x) {
        const iRetX = addMove(curPos, safeRet, 'RAPID', moveMeta);
        emitRapidLine({ x: safeRet.x }, iRetX, op.id);
        curPos = safeRet;
      }
    } else if (op.type === 'ID_GROOVE') {
      const wTool = Math.max(0.5, tool.ic || 3.0);
      const gWidth = Math.max(wTool, op.width || wTool);
      const zStart = op.zStart ?? -14.0;
      const pilotDia = op.pilotDia ?? Math.max(12, stock.id || 20);
      const bladeSpanIdAtZ = (zp: number): [number, number] =>
        idBackBoresZ ? [zp - wTool, zp] : [zp, zp + wTool];
      const firstZ = idBackBoresZ ? zStart : zStart - wTool;
      const endZ = idBackBoresZ ? zStart - gWidth + wTool : zStart - gWidth;
      ensurePilotBoreIfUnmachined(zStart - gWidth - 1.0, pilotDia * 0.5);
      const xClear =
        computeSafeBoreTipR(tool.id, tool.shank || 12, pilotDia * 0.5, zStart - gWidth, 0.8) * 2;
      const xTarget = Math.max(pilotDia + 0.5, op.targetDia ?? pilotDia + 6.0);
      const peck = Math.max(0.3, op.peck || 1.2);
      const dwell = Math.max(0, op.dwell ?? 0.3);
      const f = op.feed || 0.07;
      const fFin = op.finishFeed || Number((f * 1.15).toFixed(3));
      const stepZ = Math.max(0.2, wTool * ((op.stepPct || 80) / 100));

      const doIdGrooveFinish = gWidth > wTool + 0.08 && op.finishPass !== false;
      const finishAllow = doIdGrooveFinish ? Math.max(0.02, op.grooveFinishAllowMm ?? 0.1) : 0;
      const wallAllow = doIdGrooveFinish ? Math.min(finishAllow, (gWidth - wTool) * 0.45) : 0;
      const xRoughTarget = doIdGrooveFinish
        ? Math.max(pilotDia + 0.2, xTarget - finishAllow * 2)
        : xTarget;
      const firstZRough = firstZ - wallAllow;
      const endZRough = endZ + wallAllow;

      if ((tool.shank || 12) >= pilotDia - 0.8) {
        warnings.push({
          level: (tool.shank || 12) >= pilotDia ? 'error' : 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zStart,
          r: pilotDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): ID grooving bar shank Ø${tool.shank || 12}mm ${(tool.shank || 12) >= pilotDia ? 'exceeds' : 'leaves tight clearance inside'} bore Ø${pilotDia.toFixed(1)}mm.`,
          remedy: 'Select a smaller bar shank or enlarge pilot bore diameter.',
        });
      }

      const zPositions: number[] = [];
      let zCur = firstZRough;
      let zSafety = 0;
      while (zCur > endZRough + 0.01 && zSafety < 80) {
        zSafety++;
        zPositions.push(zCur);
        zCur -= stepZ;
      }
      if (zCur > endZRough + 0.01) reportExpandedPassLimit();
      zPositions.push(endZRough);

      const pPre = { x: xClear, z: clearanceZ };
      const iPre = addMove(curPos, pPre, 'RAPID', moveMeta);
      emitRapidLine({ x: pPre.x, z: pPre.z }, iPre, op.id);
      const pApp = { x: xClear, z: firstZRough };
      const iApp = addMove(pPre, pApp, 'RAPID', moveMeta);
      emitRapidLine({ x: pApp.x, z: pApp.z }, iApp, op.id);
      curPos = pApp;

      const fanuc0tGroove = isCannedActive && post.dialect === 'FANUC_0T' &&
        !hasCustomConcept('grooving_cycle') && (doIdGrooveFinish || dwell === 0) &&
        xRoughTarget > xClear && toCannedInt(peck) > 0 &&
        Math.ceil((xRoughTarget - xClear) / (peck * 2)) <= 80;
      if (isCannedActive && post.dialect === 'FANUC_0T' && !fanuc0tGroove) {
        warnings.push({ level: 'caution', opId: op.id, blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): FANUC 0T G75 cannot represent the requested roughing dwell, custom cycle, or geometry; using expanded moves.` });
      }
      const emitG75 = supportsFanucBoxCycles && post.dialect !== 'FANUC_0T';
      if (fanuc0tGroove) {
        const cyclePeck = toCannedInt(peck) * (post.units === 'INCH' ? 0.00254 : 0.001);
        const retract = Math.min(toCannedInt(peck), post.units === 'INCH' ? 200 : 500) *
          (post.units === 'INCH' ? 0.00254 : 0.001);
        pushLine(`G75 R${formatR(retract)}`, null, false, op.id);
        for (const zp of zPositions) {
          const top = { x: xClear, z: zp };
          const iTop = addMove(curPos, top, 'RAPID', moveMeta);
          emitRapidLine({ z: zp }, iTop, op.id);
          const cycleIdx = rawLines.length;
          pushLine(`G75 X${formatX(xRoughTarget)} P${toCannedInt(peck)} F${formatFeed(f)}`, segments.length, false, op.id);
          const [lo, hi] = bladeSpanIdAtZ(zp);
          let x = xClear;
          let from = top;
          while (x < xRoughTarget - 1e-9) {
            const next = Math.min(xRoughTarget, x + cyclePeck * 2);
            addMove(from, { x: next, z: zp }, 'GROOVE', { ...moveMeta, feed: f });
            updateInnerStockSpan(lo, hi, next * 0.5);
            if (next < xRoughTarget - 1e-9) {
              const back = { x: Math.max(xClear, next - retract * 2), z: zp };
              addMove({ x: next, z: zp }, back, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
              from = back;
            } else {
              addMove({ x: next, z: zp }, top, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
            }
            x = next;
          }
          const segIdx = rawLines[cycleIdx]?.segIdx;
          if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = cycleIdx;
          curPos = top;
        }
      } else if (emitG75) {
        let g75Idx = rawLines.length;
        if (hasCustomConcept('grooving_cycle')) {
          const grvLines = renderConceptLines(post.concepts!.grooving_cycle, {
            X: formatX(xRoughTarget),
            Z: formatZ(endZRough),
            R: formatR(0.5),
            F: formatFeed(f),
            'groove peck um': String(toCannedInt(peck)),
            'groove step um': String(toCannedInt(stepZ)),
          });
          g75Idx = rawLines.length + Math.max(0, grvLines.length - 1);
          grvLines.forEach((l, li) =>
            pushLine(l, li === grvLines.length - 1 ? segments.length : null, false, op.id)
          );
        } else {
          pushLine(`G75 R${formatR(0.5)}`, null, false, op.id);
          g75Idx = rawLines.length;
          pushLine(
            `G75 X${formatX(xRoughTarget)} Z${formatZ(endZRough)} P${toCannedInt(peck)} Q${toCannedInt(stepZ)} F${formatFeed(f)}`,
            segments.length,
            false,
            op.id
          );
        }
        for (const zp of zPositions) {
          const pBot = { x: xClear, z: zp };
          addMove(curPos, pBot, 'RAPID', moveMeta);
          let xc = pilotDia;
          let curPeckFrom = pBot;
          let peckSafety = 0;
          const [bLo, bHi] = bladeSpanIdAtZ(zp);
          while (xc < xRoughTarget - 0.001 && peckSafety < 80) {
            peckSafety++;
            const nextX = Math.min(xRoughTarget, xc + peck * 2);
            addMove(curPeckFrom, { x: nextX, z: zp }, 'GROOVE', { ...moveMeta, feed: f });
            updateInnerStockSpan(bLo, bHi, nextX * 0.5);
            if (nextX >= xRoughTarget - 0.001 && dwell > 0 && !doIdGrooveFinish) {
              segments[segments.length - 1].duration += dwell;
            }
            const retX = Math.max(xClear, nextX - 1.2);
            const retZ = nextX < xRoughTarget - 0.001 ? zp + 0.25 : zp;
            addMove({ x: nextX, z: zp }, { x: retX, z: retZ }, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            curPeckFrom = { x: retX, z: zp };
            xc = nextX;
          }
          addMove(curPeckFrom, pBot, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = pBot;
        }
        const segIdx = rawLines[g75Idx]?.segIdx;
        if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = g75Idx;
      } else {
        for (const zp of zPositions) {
          const pBot = { x: xClear, z: zp };
          const iMoveZ = addMove(curPos, pBot, 'RAPID', moveMeta);
          emitRapidLine({ z: zp }, iMoveZ, op.id);
          let xc = pilotDia;
          let curPeckFrom = pBot;
          let peckSafety = 0;
          const [bLo, bHi] = bladeSpanIdAtZ(zp);
          while (xc < xRoughTarget - 0.001 && peckSafety < 80) {
            peckSafety++;
            const nextX = Math.min(xRoughTarget, xc + peck * 2);
            const iPlunge = addMove(curPeckFrom, { x: nextX, z: zp }, 'GROOVE', {
              ...moveMeta,
              feed: f,
            });
            updateInnerStockSpan(bLo, bHi, nextX * 0.5);
            emitFeedLine({ x: nextX, f }, iPlunge, op.id);
            if (nextX >= xRoughTarget - 0.001 && dwell > 0 && !doIdGrooveFinish) {
              segments[iPlunge].duration += dwell;
              pushLine(`G04 X${dwell.toFixed(2)}`, null, false, op.id);
            }
            const retX = Math.max(xClear, nextX - 1.2);
            const iRel = addMove({ x: nextX, z: zp }, { x: retX, z: zp }, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            emitRapidLine({ x: retX }, iRel, op.id);
            curPeckFrom = { x: retX, z: zp };
            xc = nextX;
          }
          if (xc < xRoughTarget - 0.001) reportExpandedPassLimit();
          const iIn = addMove(curPeckFrom, pBot, 'RAPID', {
            ...moveMeta,
            skipStockRapidCheck: true,
          });
          emitRapidLine({ x: xClear }, iIn, op.id);
          curPos = pBot;
        }
      }

      const idLeadIn = op.leadInType || 'NONE';
      const idLeadOut = op.leadOutType || 'NONE';
      const idLeadLen = Math.max(0.2, Math.min(2.5, op.leadLengthMm ?? 0.6));

      if (doIdGrooveFinish) {
        const zMid = 0.5 * (firstZ + endZ);
        const zSweepRightEnd = Math.max(endZ, Math.min(firstZ, zMid - 0.12));
        const zSweepLeftEnd = Math.min(firstZ, Math.max(endZ, zMid + 0.12));

        // 1. Front bore groove wall (+Z) outward wipe + floor sweep toward center
        const pR0 = { x: xClear, z: idLeadIn !== 'NONE' ? firstZ + idLeadLen : firstZ };
        const iR0 = addMove(curPos, pR0, 'RAPID', moveMeta);
        emitRapidLine({ x: pR0.x, z: pR0.z }, iR0, op.id);
        curPos = pR0;
        if (idLeadIn !== 'NONE') {
          const pR1 = { x: pilotDia, z: firstZ + idLeadLen };
          const pR2 = { x: Math.min(xTarget, pilotDia + idLeadLen * 2), z: firstZ };
          const iR1 = addMove(curPos, pR1, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pR1.x, f: fFin }, iR1, op.id);
          const iR2 = addMove(pR1, pR2, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pR2.x, z: pR2.z, f: fFin }, iR2, op.id);
          curPos = pR2;
        }
        const pRFloor = { x: xTarget, z: firstZ };
        const iRUp = addMove(curPos, pRFloor, 'GROOVE', { ...moveMeta, feed: fFin });
        emitFeedLine({ x: pRFloor.x, f: fFin }, iRUp, op.id);
        curPos = pRFloor;
        if (Math.abs(zSweepRightEnd - firstZ) > 0.01) {
          const pRSweep = { x: xTarget, z: zSweepRightEnd };
          const iRSweep = addMove(curPos, pRSweep, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ z: pRSweep.z, f: fFin }, iRSweep, op.id);
          curPos = pRSweep;
        }
        if (dwell > 0) {
          segments[segments.length - 1].duration += dwell * 0.5;
          pushLine(`G04 X${(dwell * 0.5).toFixed(2)}`, null, false, op.id);
        }
        const pRRet = { x: xClear, z: curPos.z };
        const iRRet = addMove(curPos, pRRet, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        emitRapidLine({ x: xClear }, iRRet, op.id);
        curPos = pRRet;

        // 2. Back bore groove wall (-Z) outward wipe + floor sweep toward center
        const pL0 = { x: xClear, z: idLeadOut !== 'NONE' ? endZ - idLeadLen : endZ };
        const iL0 = addMove(curPos, pL0, 'RAPID', moveMeta);
        emitRapidLine({ x: pL0.x, z: pL0.z }, iL0, op.id);
        curPos = pL0;
        if (idLeadOut !== 'NONE') {
          const pL1 = { x: pilotDia, z: endZ - idLeadLen };
          const pL2 = { x: Math.min(xTarget, pilotDia + idLeadLen * 2), z: endZ };
          const iL1 = addMove(curPos, pL1, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pL1.x, f: fFin }, iL1, op.id);
          const iL2 = addMove(pL1, pL2, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pL2.x, z: pL2.z, f: fFin }, iL2, op.id);
          curPos = pL2;
        }
        const pLFloor = { x: xTarget, z: endZ };
        const iLUp = addMove(curPos, pLFloor, 'GROOVE', { ...moveMeta, feed: fFin });
        emitFeedLine({ x: pLFloor.x, f: fFin }, iLUp, op.id);
        curPos = pLFloor;
        if (Math.abs(zSweepLeftEnd - endZ) > 0.01) {
          const pLSweep = { x: xTarget, z: zSweepLeftEnd };
          const iLSweep = addMove(curPos, pLSweep, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ z: pLSweep.z, f: fFin }, iLSweep, op.id);
          curPos = pLSweep;
        }
        if (dwell > 0) {
          segments[segments.length - 1].duration += dwell * 0.5;
          pushLine(`G04 X${(dwell * 0.5).toFixed(2)}`, null, false, op.id);
        }
        const pLRet = { x: xClear, z: curPos.z };
        const iLRet = addMove(curPos, pLRet, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        emitRapidLine({ x: xClear }, iLRet, op.id);
        curPos = pLRet;
      } else if (idLeadIn !== 'NONE' || idLeadOut !== 'NONE') {
        if (idLeadIn !== 'NONE') {
          const p0 = { x: xClear, z: firstZ + idLeadLen };
          const p1 = { x: pilotDia, z: firstZ + idLeadLen };
          const p2 = { x: Math.min(xTarget, pilotDia + idLeadLen * 2), z: firstZ };
          const i0 = addMove(curPos, p0, 'RAPID', moveMeta);
          emitRapidLine({ x: p0.x, z: p0.z }, i0, op.id);
          const i1 = addMove(p0, p1, 'GROOVE', { ...moveMeta, feed: f });
          emitFeedLine({ x: p1.x, f }, i1, op.id);
          const i2 = addMove(p1, p2, 'GROOVE', { ...moveMeta, feed: f });
          emitFeedLine({ x: p2.x, z: p2.z, f }, i2, op.id);
          const i3 = addMove(p2, { x: xClear, z: firstZ }, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          emitRapidLine({ x: xClear }, i3, op.id);
          curPos = { x: xClear, z: firstZ };
        }
        if (idLeadOut !== 'NONE') {
          const p0 = { x: xClear, z: endZ - idLeadLen };
          const p1 = { x: pilotDia, z: endZ - idLeadLen };
          const p2 = { x: Math.min(xTarget, pilotDia + idLeadLen * 2), z: endZ };
          const i0 = addMove(curPos, p0, 'RAPID', moveMeta);
          emitRapidLine({ x: p0.x, z: p0.z }, i0, op.id);
          const i1 = addMove(p0, p1, 'GROOVE', { ...moveMeta, feed: f });
          emitFeedLine({ x: p1.x, f }, i1, op.id);
          const i2 = addMove(p1, p2, 'GROOVE', { ...moveMeta, feed: f });
          emitFeedLine({ x: p2.x, z: p2.z, f }, i2, op.id);
          const i3 = addMove(p2, { x: xClear, z: endZ }, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          emitRapidLine({ x: xClear }, i3, op.id);
          curPos = { x: xClear, z: endZ };
        }
      }

      updateInnerStockSpan(zStart - gWidth, zStart, xTarget * 0.5);

      const pSafeZ = { x: xClear, z: clearanceZ };
      const iOut = addMove(curPos, pSafeZ, 'RAPID', moveMeta);
      emitRapidLine({ z: clearanceZ }, iOut, op.id);
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(pSafeZ, safeRet, 'RAPID', moveMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'FACE_GROOVE') {
      const wTool = Math.max(0.5, tool.ic || 3.0);
      const zStart = op.startZ ?? op.zStart ?? 0.0;
      const zApproach = zStart + 2.0;
      const endZ = op.endZ ?? -6.0;
      const rawA = op.startDia ?? 36.0;
      const rawB = op.targetDia ?? 24.0;
      const innerDia = Math.max(2.0, Math.min(rawA, rawB));
      const outerDia = Math.max(innerDia + wTool * 2, Math.max(rawA, rawB));
      const peck = Math.max(0.4, op.peck || 1.5);
      const dwell = Math.max(0, op.dwell ?? 0.3);
      const f = op.feed || 0.07;
      const fFin = op.finishFeed || Number((f * 1.15).toFixed(3));
      const stepRad = Math.max(0.2, wTool * ((op.stepPct || 80) / 100));

      // Blade spans radially [X/2 .. X/2 + wTool], so outer pass X is outerDia - 2*wTool, stepping inward down to innerDia
      const firstPassX = Math.max(innerDia, outerDia - wTool * 2);
      const radialWidth = (outerDia - innerDia) * 0.5;
      const doFaceGrooveFinish = radialWidth > wTool + 0.08 && op.finishPass !== false;
      const finishAllow = doFaceGrooveFinish ? Math.max(0.02, op.grooveFinishAllowMm ?? 0.1) : 0;
      const wallAllow = doFaceGrooveFinish ? Math.min(finishAllow, (radialWidth - wTool) * 0.45) : 0;
      const firstPassXRough = firstPassX - wallAllow * 2;
      const innerDiaRough = innerDia + wallAllow * 2;
      const endZRough = doFaceGrooveFinish ? Math.min(zStart - 0.1, endZ + finishAllow) : endZ;

      const xPasses: number[] = [];
      let xCur = firstPassXRough;
      let xSafety = 0;
      while (xCur > innerDiaRough + 0.02 && xSafety < 80) {
        xSafety++;
        xPasses.push(xCur);
        xCur -= stepRad * 2;
      }
      if (xCur > innerDiaRough + 0.02) reportExpandedPassLimit();
      xPasses.push(innerDiaRough);

      const pApp = { x: firstPassXRough, z: zApproach };
      const iApp = addMove(curPos, pApp, 'RAPID', moveMeta);
      emitRapidLine({ x: pApp.x, z: pApp.z }, iApp, op.id);
      curPos = pApp;

      const emitG74Face =
        isCannedActive && post.dialect !== 'LINUXCNC' &&
        post.dialect !== 'HAAS_NGC' && post.dialect !== 'FANUC_0T';
      const fanuc0tFace = isCannedActive && post.dialect === 'FANUC_0T' &&
        !hasCustomConcept('grooving_cycle') && (doFaceGrooveFinish || dwell === 0) &&
        endZRough < zApproach && toCannedInt(peck) > 0 &&
        Math.ceil((zApproach - endZRough) / peck) <= 80;
      if (isCannedActive && post.dialect === 'FANUC_0T' && !fanuc0tFace) {
        warnings.push({ level: 'caution', opId: op.id, blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): FANUC 0T G74 cannot represent the requested roughing dwell, custom cycle, or geometry; using expanded moves.` });
      }
      if (fanuc0tFace) {
        const cyclePeck = toCannedInt(peck) * (post.units === 'INCH' ? 0.00254 : 0.001);
        const retract = Math.min(toCannedInt(peck), post.units === 'INCH' ? 200 : 500) *
          (post.units === 'INCH' ? 0.00254 : 0.001);
        pushLine(`G74 R${formatR(retract)}`, null, false, op.id);
        for (const xp of xPasses) {
          const top = { x: xp, z: zApproach };
          const iTop = addMove(curPos, top, 'RAPID', moveMeta);
          emitRapidLine({ x: xp }, iTop, op.id);
          const cycleIdx = rawLines.length;
          pushLine(`G74 Z${formatZ(endZRough)} Q${toCannedInt(peck)} F${formatFeed(f)}`, segments.length, false, op.id);
          let z = zApproach;
          let from = top;
          while (z > endZRough + 1e-9) {
            const next = Math.max(endZRough, z - cyclePeck);
            addMove(from, { x: xp, z: next }, 'GROOVE', { ...moveMeta, feed: f });
            subtractRadialStockSpan(next, zStart + 0.1, xp * 0.5, xp * 0.5 + wTool);
            if (next > endZRough + 1e-9) {
              const back = { x: xp, z: Math.min(zApproach, next + retract) };
              addMove({ x: xp, z: next }, back, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
              from = back;
            } else {
              addMove({ x: xp, z: next }, top, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
            }
            z = next;
          }
          const segIdx = rawLines[cycleIdx]?.segIdx;
          if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = cycleIdx;
          curPos = top;
        }
      } else if (emitG74Face) {
        pushLine(`G74 R${formatR(0.5)}`, null, false, op.id);
        const g74Idx = rawLines.length;
        pushLine(
          `G74 X${formatX(innerDiaRough)} Z${formatZ(endZRough)} P${toCannedInt(stepRad)} Q${toCannedInt(peck)} F${formatFeed(f)}`,
          segments.length,
          false,
          op.id
        );
        for (const xp of xPasses) {
          const pTop = { x: xp, z: zApproach };
          addMove(curPos, pTop, 'RAPID', moveMeta);
          let zc = zStart;
          let curPeckFrom = pTop;
          let pSafety = 0;
          while (zc > endZRough + 0.001 && pSafety < 80) {
            pSafety++;
            const nextZ = Math.max(endZRough, zc - peck);
            addMove(curPeckFrom, { x: xp, z: nextZ }, 'GROOVE', { ...moveMeta, feed: f });
            subtractRadialStockSpan(nextZ, zStart + 0.1, xp * 0.5, xp * 0.5 + wTool);
            if (nextZ <= endZRough + 0.001 && dwell > 0 && !doFaceGrooveFinish) {
              segments[segments.length - 1].duration += dwell;
            }
            const retZ = Math.min(zApproach, nextZ + 0.8);
            const retX = nextZ > endZRough + 0.001 ? xp + 0.3 : xp;
            addMove({ x: xp, z: nextZ }, { x: retX, z: retZ }, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            curPeckFrom = { x: retX, z: retZ };
            zc = nextZ;
          }
          addMove(curPeckFrom, pTop, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = pTop;
        }
        const segIdx = rawLines[g74Idx].segIdx;
        if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = g74Idx;
      } else {
        for (const xp of xPasses) {
          const pTop = { x: xp, z: zApproach };
          const iMoveX = addMove(curPos, pTop, 'RAPID', moveMeta);
          emitRapidLine({ x: xp }, iMoveX, op.id);
          let zc = zStart;
          let curPeckFrom = pTop;
          let pSafety = 0;
          while (zc > endZRough + 0.001 && pSafety < 80) {
            pSafety++;
            const nextZ = Math.max(endZRough, zc - peck);
            const iPlunge = addMove(curPeckFrom, { x: xp, z: nextZ }, 'GROOVE', {
              ...moveMeta,
              feed: f,
            });
            subtractRadialStockSpan(nextZ, zStart + 0.1, xp * 0.5, xp * 0.5 + wTool);
            pushLine(
              `${resolvedCodes.feed} Z${formatZ(nextZ)} F${formatFeed(f)}`,
              iPlunge,
              false,
              op.id
            );
            if (nextZ <= endZRough + 0.001 && dwell > 0 && !doFaceGrooveFinish) {
              segments[iPlunge].duration += dwell;
              pushLine(`G04 X${dwell.toFixed(2)}`, null, false, op.id);
            }
            const retZ = Math.min(zApproach, nextZ + 0.8);
            const iRel = addMove({ x: xp, z: nextZ }, { x: xp, z: retZ }, 'RAPID', {
              ...moveMeta,
              skipStockRapidCheck: true,
            });
            emitRapidLine({ z: retZ }, iRel, op.id);
            curPeckFrom = { x: xp, z: retZ };
            zc = nextZ;
          }
          if (zc > endZRough + 0.001) reportExpandedPassLimit();
          const iOut = addMove(curPeckFrom, pTop, 'RAPID', {
            ...moveMeta,
            skipStockRapidCheck: true,
          });
          emitRapidLine({ z: zApproach }, iOut, op.id);
          curPos = pTop;
        }
      }

      const fgLeadIn = op.leadInType || 'NONE';
      const fgLeadOut = op.leadOutType || 'NONE';
      const fgLeadLen = Math.max(0.2, Math.min(2.5, op.leadLengthMm ?? 0.6));

      if (doFaceGrooveFinish) {
        const xMid = 0.5 * (firstPassX + innerDia);
        const xSweepOuterEnd = Math.max(innerDia, Math.min(firstPassX, xMid - 0.2));
        const xSweepInnerEnd = Math.min(firstPassX, Math.max(innerDia, xMid + 0.2));

        // 1. Outer wall axial finish + radial floor wipe inward
        const pOut0 = {
          x: fgLeadIn !== 'NONE' ? firstPassX + fgLeadLen * 2 : firstPassX,
          z: zApproach,
        };
        const iOut0 = addMove(curPos, pOut0, 'RAPID', moveMeta);
        emitRapidLine({ x: pOut0.x, z: pOut0.z }, iOut0, op.id);
        curPos = pOut0;
        if (fgLeadIn !== 'NONE') {
          const pOut1 = { x: firstPassX + fgLeadLen * 2, z: zStart };
          const pOut2 = { x: firstPassX, z: Math.max(endZ, zStart - fgLeadLen) };
          const i1 = addMove(curPos, pOut1, 'GROOVE', { ...moveMeta, feed: fFin });
          pushLine(`${resolvedCodes.feed} Z${formatZ(pOut1.z)} F${formatFeed(fFin)}`, i1, false, op.id);
          const i2 = addMove(pOut1, pOut2, 'GROOVE', { ...moveMeta, feed: fFin });
          pushLine(`${resolvedCodes.feed} X${formatX(pOut2.x)} Z${formatZ(pOut2.z)} F${formatFeed(fFin)}`, i2, false, op.id);
          curPos = pOut2;
        }
        const pOutFloor = { x: firstPassX, z: endZ };
        const iOutPlunge = addMove(curPos, pOutFloor, 'GROOVE', { ...moveMeta, feed: fFin });
        pushLine(`${resolvedCodes.feed} Z${formatZ(endZ)} F${formatFeed(fFin)}`, iOutPlunge, false, op.id);
        curPos = pOutFloor;
        if (Math.abs(xSweepOuterEnd - firstPassX) > 0.01) {
          const pOutSweep = { x: xSweepOuterEnd, z: endZ };
          const iOutSweep = addMove(curPos, pOutSweep, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pOutSweep.x, f: fFin }, iOutSweep, op.id);
          curPos = pOutSweep;
        }
        const iOutRet = addMove(curPos, { x: curPos.x, z: zApproach }, 'RAPID', {
          ...moveMeta,
          skipStockRapidCheck: true,
        });
        emitRapidLine({ z: zApproach }, iOutRet, op.id);
        curPos = { x: curPos.x, z: zApproach };

        // 2. Inner wall axial finish + radial floor wipe outward
        const hasInnerLead = fgLeadOut !== 'NONE' && innerDia > fgLeadLen * 2 + 1.0;
        const pIn0 = {
          x: hasInnerLead ? innerDia - fgLeadLen * 2 : innerDia,
          z: zApproach,
        };
        const iIn0 = addMove(curPos, pIn0, 'RAPID', moveMeta);
        emitRapidLine({ x: pIn0.x, z: pIn0.z }, iIn0, op.id);
        curPos = pIn0;
        if (hasInnerLead) {
          const pIn1 = { x: innerDia - fgLeadLen * 2, z: zStart };
          const pIn2 = { x: innerDia, z: Math.max(endZ, zStart - fgLeadLen) };
          const i1 = addMove(curPos, pIn1, 'GROOVE', { ...moveMeta, feed: fFin });
          pushLine(`${resolvedCodes.feed} Z${formatZ(pIn1.z)} F${formatFeed(fFin)}`, i1, false, op.id);
          const i2 = addMove(pIn1, pIn2, 'GROOVE', { ...moveMeta, feed: fFin });
          pushLine(`${resolvedCodes.feed} X${formatX(pIn2.x)} Z${formatZ(pIn2.z)} F${formatFeed(fFin)}`, i2, false, op.id);
          curPos = pIn2;
        }
        const pInFloor = { x: innerDia, z: endZ };
        const iInPlunge = addMove(curPos, pInFloor, 'GROOVE', { ...moveMeta, feed: fFin });
        pushLine(`${resolvedCodes.feed} Z${formatZ(endZ)} F${formatFeed(fFin)}`, iInPlunge, false, op.id);
        curPos = pInFloor;
        if (Math.abs(xSweepInnerEnd - innerDia) > 0.01) {
          const pInSweep = { x: xSweepInnerEnd, z: endZ };
          const iInSweep = addMove(curPos, pInSweep, 'GROOVE', { ...moveMeta, feed: fFin });
          emitFeedLine({ x: pInSweep.x, f: fFin }, iInSweep, op.id);
          curPos = pInSweep;
        }
        if (dwell > 0) {
          segments[segments.length - 1].duration += dwell;
          pushLine(`G04 X${dwell.toFixed(2)}`, null, false, op.id);
        }
        const iInRet = addMove(curPos, { x: curPos.x, z: zApproach }, 'RAPID', {
          ...moveMeta,
          skipStockRapidCheck: true,
        });
        emitRapidLine({ z: zApproach }, iInRet, op.id);
        curPos = { x: curPos.x, z: zApproach };
      } else {
        if (fgLeadIn !== 'NONE') {
          const p0 = { x: firstPassX + fgLeadLen * 2, z: zApproach };
          const p1 = { x: firstPassX + fgLeadLen * 2, z: zStart };
          const p2 = { x: firstPassX, z: Math.max(endZ, zStart - fgLeadLen) };
          const i0 = addMove(curPos, p0, 'RAPID', moveMeta);
          emitRapidLine({ x: p0.x, z: p0.z }, i0, op.id);
          const i1 = addMove(p0, p1, 'GROOVE', { ...moveMeta, feed: f });
          pushLine(`${resolvedCodes.feed} Z${formatZ(p1.z)} F${formatFeed(f)}`, i1, false, op.id);
          const i2 = addMove(p1, p2, 'GROOVE', { ...moveMeta, feed: f });
          pushLine(`${resolvedCodes.feed} X${formatX(p2.x)} Z${formatZ(p2.z)} F${formatFeed(f)}`, i2, false, op.id);
          const i3 = addMove(p2, { x: firstPassX, z: zApproach }, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          emitRapidLine({ z: zApproach }, i3, op.id);
          curPos = { x: firstPassX, z: zApproach };
        }
        if (fgLeadOut !== 'NONE' && innerDia > fgLeadLen * 2 + 1.0) {
          const p0 = { x: innerDia - fgLeadLen * 2, z: zApproach };
          const p1 = { x: innerDia - fgLeadLen * 2, z: zStart };
          const p2 = { x: innerDia, z: Math.max(endZ, zStart - fgLeadLen) };
          const i0 = addMove(curPos, p0, 'RAPID', moveMeta);
          emitRapidLine({ x: p0.x, z: p0.z }, i0, op.id);
          const i1 = addMove(p0, p1, 'GROOVE', { ...moveMeta, feed: f });
          pushLine(`${resolvedCodes.feed} Z${formatZ(p1.z)} F${formatFeed(f)}`, i1, false, op.id);
          const i2 = addMove(p1, p2, 'GROOVE', { ...moveMeta, feed: f });
          pushLine(`${resolvedCodes.feed} X${formatX(p2.x)} Z${formatZ(p2.z)} F${formatFeed(f)}`, i2, false, op.id);
          const i3 = addMove(p2, { x: innerDia, z: zApproach }, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          emitRapidLine({ z: zApproach }, i3, op.id);
          curPos = { x: innerDia, z: zApproach };
        }
      }

      subtractRadialStockSpan(endZ, zStart + 0.1, innerDia * 0.5, outerDia * 0.5);

      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', moveMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'OD_THREAD' || op.type === 'ID_THREAD') {
      const isIdThread = op.type === 'ID_THREAD';
      const major = op.majorDia || 24.0;
      const pitch = Math.max(0.25, op.pitch || 3.0);
      const starts = Math.max(1, Math.min(6, Math.round(op.threadStarts ?? 1)));
      const lead = pitch * starts;
      const threadTaperDeg = op.threadTaperDeg ?? 0;
      const taperTan = Math.tan((threadTaperDeg * Math.PI) / 180);
      const infeedMode = op.threadInfeedMode || 'MODIFIED_FLANK';
      const threadAngle = op.angle || 60;
      const depthFactor =
        threadAngle === 55 ? 0.6403 : threadAngle <= 30 ? 0.5 : 0.6134;
      const totalDepth = depthFactor * pitch;
      const minor = Math.max(2.0, major - 2 * totalDepth);
      const baseZStart = (op.zStart ?? 3.0) + opStartExt;
      const zEnd = (op.endZ ?? op.zEnd ?? -25.0) - opEndExt;
      const passes = Math.max(1, op.passes || 7);
      const spring = Math.max(0, op.springPasses ?? 2);
      const fanucG76FinishPasses = Math.min(99, Math.max(1, Math.round(spring)));
      if (
        isCannedActive &&
        post.dialect === 'FANUC_0I' &&
        fanucG76FinishPasses !== spring
      ) {
        warnings.push({
          level: 'caution',
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): FANUC G76 requires 1–99 finishing repetitions; output uses ${fanucG76FinishPasses} instead of ${spring}.`,
          remedy: 'Set the finishing repetitions to an integer from 1 to 99, or disable canned cycles to output individual G32 passes.',
        });
      }
      const minD = Math.max(0.02, op.minDepth || 0.08);
      const firstD = Math.min(
        totalDepth,
        Math.max(minD, op.firstDepth || totalDepth / Math.sqrt(passes))
      );
      const compoundRad = ((op.compoundAngleDeg ?? 29.5) * Math.PI) / 180;
      const rpm = post.dialect === 'FANUC_0T' ? estRpm : op.rpm || 850;

      // Radial taper delta across axial thread span:
      // For OD NPT (threadTaperDeg > 0), nose at +Z is smaller than back at zEnd by deltaR = |zStart - zEnd| * tan(theta).
      // For ID NPT (threadTaperDeg > 0), mouth at +Z is larger than deep end at zEnd by +deltaR.
      const computeStartDiaForEndDia = (endDia: number, zPassStartVal: number): number => {
        if (Math.abs(taperTan) < 1e-6) return endDia;
        const axialSpan = Math.max(0, zPassStartVal - zEnd);
        const radialDelta = axialSpan * taperTan;
        return isIdThread
          ? endDia + 2 * radialDelta
          : Math.max(1.0, endDia - 2 * radialDelta);
      };

      const maxOuterThreadDia = isIdThread
        ? computeStartDiaForEndDia(major, baseZStart + (starts - 1) * pitch)
        : major;
      const minInnerThreadDia = isIdThread
        ? minor
        : computeStartDiaForEndDia(minor, baseZStart);

      if (isIdThread) {
        ensurePilotBoreIfUnmachined(Math.min(baseZStart, zEnd) - 1.0, minInnerThreadDia * 0.5);
      }
      const xClear = isIdThread
        ? computeSafeBoreTipR(tool.id, tool.shank || 16, minInnerThreadDia * 0.5, Math.min(baseZStart, zEnd), 1.0) * 2
        : maxOuterThreadDia + 4.0;
      const thMeta = { ...moveMeta, rpm };

      if (isIdThread && (tool.shank || 16) >= minInnerThreadDia - 0.8) {
        warnings.push({
          level: (tool.shank || 16) >= minInnerThreadDia ? 'error' : 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: minInnerThreadDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): Boring/threading bar Ø${tool.shank || 16}mm ${(tool.shank || 16) >= minInnerThreadDia ? 'exceeds' : 'leaves tight clearance inside'} internal thread minor Ø${minInnerThreadDia.toFixed(2)}mm.`,
          remedy: 'Use a smaller shank ID threading bar or increase thread bore diameter.',
        });
      }

      if (rpm * lead > 4500) {
        warnings.push({
          level: 'caution',
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          z: baseZStart,
          r: major * 0.5,
          msg: `Block ${blockCounter} (${op.name}): High Z-axis threading feed velocity (${Math.round(rpm * lead)} mm/min at ${rpm} RPM × ${lead.toFixed(2)}mm lead) may cause servo following lag on multi-start / coarse threads.`,
          remedy: 'Reduce spindle RPM so RPM × Lead stays below 4000 mm/min.',
        });
      }

      if (isIdThread && baseZStart < currentFrontZ) {
        const pPre = { x: xClear, z: clearanceZ };
        const iPre = addMove(curPos, pPre, 'RAPID', thMeta);
        emitRapidLine({ x: pPre.x, z: pPre.z }, iPre, op.id);
        curPos = pPre;
      }

      const computePassDepth = (p: number): number => {
        if (p > passes || passes <= 1) return totalDepth;
        if (p === 1) return firstD;
        const t = (p - 1) / (passes - 1);
        return Math.min(
          totalDepth,
          firstD + (totalDepth - firstD) * Math.pow(t, 0.72)
        );
      };

      const computeInfeedZShift = (curDepth: number, passNum: number): number => {
        if (infeedMode === 'RADIAL') return 0;
        const rem = totalDepth - curDepth;
        if (infeedMode === 'ALTERNATING') {
          const sign = passNum % 2 === 1 ? 1 : -1;
          return sign * rem * Math.tan(compoundRad) * 0.85;
        }
        return rem * Math.tan(compoundRad);
      };

      const g76TargetX = isIdThread ? major : minor;
      const midThreadBin = zToBin((Math.min(baseZStart, currentFrontZ) + zEnd) * 0.5);
      const isPreTurnedForThread = isIdThread
        ? currentInnerR[midThreadBin] >= minor * 0.5 - 0.8
        : currentOuterR[midThreadBin] <= major * 0.5 + 0.8;

      // G76 chooses its own constant-area roughing depths, rather than accepting
      // a pass count. Compare the controller's quantized schedule to the G32 schedule.
      const g76DepthUnits = toCannedInt(totalDepth);
      const g76FirstUnits = toCannedInt(firstD);
      const g76MinUnits = toCannedInt(minD);
      let g76ScheduleMatches = Number.isInteger(passes) && passes <= 1000 &&
        [g76DepthUnits, g76FirstUnits, g76MinUnits].every(
          (value) => Number.isSafeInteger(value) && value > 0 && value <= 99999999
        );
      let g76PreviousDepth = 0;
      if (g76ScheduleMatches) {
        for (let p = 1; p <= passes; p++) {
          const next = Math.min(g76DepthUnits, Math.max(
            Math.round(g76FirstUnits * Math.sqrt(p)),
            p === 1 ? g76FirstUnits : g76PreviousDepth + g76MinUnits
          ));
          if (next !== toCannedInt(computePassDepth(p)) ||
              (p < passes && next >= g76DepthUnits) ||
              (p === passes && next !== g76DepthUnits)) {
            g76ScheduleMatches = false;
            break;
          }
          g76PreviousDepth = next;
        }
      }
      const g76Angle = infeedMode === 'RADIAL' ? 0 : threadAngle;
      const g76InfeedMatches = infeedMode === 'RADIAL' ||
        (infeedMode === 'MODIFIED_FLANK' &&
          [80, 60, 55, 30, 29].includes(threadAngle) &&
          Math.abs((op.compoundAngleDeg ?? 29.5) - threadAngle / 2) < 1e-9 &&
          Math.abs(taperTan) < 1e-6);
      const startTarget = computeStartDiaForEndDia(g76TargetX, baseZStart);
      const startCrest = startTarget + (isIdThread ? -2 : 2) * totalDepth;
      const fanuc0tG76Compatible = g76ScheduleMatches && g76InfeedMatches &&
        Number.isInteger(spring) && spring >= 0 && spring <= 98 &&
        (op.springPasses ?? 2) >= 0 &&
        starts === 1 && baseZStart > zEnd &&
        major - 2 * totalDepth >= 2 &&
        [major, baseZStart, zEnd, xClear, taperTan, startTarget, startCrest].every(Number.isFinite) &&
        startTarget > 1 &&
        (isIdThread ? xClear < startCrest : xClear > startCrest) &&
        Number(formatZ(baseZStart)) > Number(formatZ(zEnd)) &&
        Number(formatPitch(lead)) > 0;

      if (isCannedActive && post.dialect === 'FANUC_0T' && !fanuc0tG76Compatible) {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: major * 0.5,
          msg: `Block ${blockCounter} (${op.name}): FANUC 0T G76 cannot faithfully represent the configured thread schedule, infeed, geometry or finishing repetitions; expanded G32 passes are output to match the preview.`,
          remedy: 'Verify synchronized G32 threading, run-in/run-out clearance, and the machine builder’s threading setup before machining.',
        });
      }
      if (post.dialect === 'FANUC_0T') {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: major * 0.5,
          msg: `Block ${blockCounter} (${op.name}): Threading has no programmed exit chamfer; the tool retracts at the end of the cut. Provide sufficient run-in and an unobstructed exit or relief.`,
          remedy: 'Verify spindle synchronization, tool clearance, feed-hold behavior and the complete cycle on the machine before cutting.',
        });
      }

      for (let sIdx = 0; sIdx < starts; sIdx++) {
        const zStart = baseZStart + sIdx * pitch;
        const pApp = { x: xClear, z: zStart };
        const iApp = addMove(curPos, pApp, 'RAPID', thMeta);
        if (starts > 1) {
          pushLine(`(THREAD START ${sIdx + 1}/${starts})`, null, false, op.id);
        }
        emitRapidLine({ x: pApp.x, z: pApp.z }, iApp, op.id);
        curPos = pApp;

        // Radial taper word R/I = (X_start_radius - X_end_radius) across [zStart .. zEnd]
        const startTargetDia = computeStartDiaForEndDia(g76TargetX, zStart);
        const rTaperDiff = (startTargetDia - g76TargetX) * 0.5;
        const hasTaper = Math.abs(rTaperDiff) > 1e-4;
        const useCannedG76 =
          isCannedActive &&
          (post.dialect !== 'FANUC_0T' || fanuc0tG76Compatible) &&
          !(post.dialect === 'LINUXCNC' && hasTaper);

        if (useCannedG76) {
          const is0tG76 = post.dialect === 'FANUC_0T';
          const toolAngleCode = String(is0tG76 ? g76Angle : threadAngle).padStart(2, '0');
          const finishRepetitions = is0tG76 ? spring + 1 : fanucG76FinishPasses;
          const pParam = `${String(finishRepetitions).padStart(2, '0')}00${toolAngleCode}`;
          const qMinInt = toCannedInt(minD);
          const qFirstInt = toCannedInt(firstD);
          const pDepthInt = toCannedInt(totalDepth);
          let g76Idx = rawLines.length;

          if (!is0tG76 && hasCustomConcept('thread_two_block') && !hasTaper) {
            const thLines = renderConceptLines(post.concepts!.thread_two_block, {
              'spring passes 2': String(fanucG76FinishPasses).padStart(2, '0'),
              'compound angle 2': toolAngleCode,
              'min cut um': String(qMinInt),
              X: formatX(g76TargetX),
              Z: formatZ(zEnd),
              'thread depth um': String(pDepthInt),
              'first cut um': String(qFirstInt),
              pitch: formatPitch(lead),
            });
            g76Idx = rawLines.length + Math.max(0, thLines.length - 1);
            thLines.forEach((l, li) =>
              pushLine(l, li === thLines.length - 1 ? segments.length : null, false, op.id)
            );
          } else if (post.dialect === 'LINUXCNC') {
            // LinuxCNC RS274NGC G76: P<pitch> Z<end> I<peakOffsetFromDriveLine> J<firstCut> K<fullDepth> Q<compoundDeg> H<spring>
            const iPeakOffsetDia = isIdThread ? minor - xClear : major - xClear;
            const compoundDegVal = infeedMode === 'RADIAL' ? 0 : op.compoundAngleDeg ?? 29.5;
            g76Idx = rawLines.length;
            pushLine(
              `G76 P${formatPitch(lead)} Z${formatZ(zEnd)} I${formatX(iPeakOffsetDia)} J${formatX(firstD * 2)} K${formatX(totalDepth * 2)} Q${fmtNum(compoundDegVal, 1)} H${spring}`,
              segments.length,
              false,
              op.id
            );
          } else if (post.dialect === 'HAAS_NGC') {
            // Haas NGC 1-block G76: X.. Z.. [I..] K<depth> D<firstCut> A<angle> F<lead>
            const iTaperWord = hasTaper ? ` I${formatR(rTaperDiff)}` : '';
            const aAngle = infeedMode === 'RADIAL' ? 0 : threadAngle;
            g76Idx = rawLines.length;
            pushLine(
              `G76 X${formatX(g76TargetX)} Z${formatZ(zEnd)}${iTaperWord} K${formatR(totalDepth)} D${formatR(firstD)} A${aAngle} F${formatPitch(lead)}`,
              segments.length,
              false,
              op.id
            );
          } else {
            const rTaperWord = hasTaper ? ` R${formatR(rTaperDiff)}` : '';
            pushLine(`G76 P${pParam} Q${qMinInt} R${formatR(is0tG76 ? 0 : 0.04)}`, null, false, op.id);
            g76Idx = rawLines.length;
            pushLine(
              `G76 X${formatX(g76TargetX)} Z${formatZ(zEnd)}${rTaperWord} P${pDepthInt} Q${qFirstInt} F${formatPitch(lead)}`,
              segments.length,
              false,
              op.id
            );
          }

          if (is0tG76) {
            warnings.push({
              level: 'caution',
              opId: op.id,
              blockNumber: blockCounter,
              z: zEnd,
              r: major * 0.5,
              msg: `Block ${blockCounter} (${op.name}): FANUC 0T G76 preview approximates controller infeed, rapid/retract motion and input rounding; it is not a machine-path verification. Chamfer is programmed as zero.`,
              remedy: 'Confirm the 0T tape format, X diameter/radius and input increments, cycle parameters, threading clearance and run-in/run-out on the machine; verify with machine lock and a safe dry run.',
            });
          }
          for (let p = 1; p <= passes + spring; p++) {
            const curDepth = computePassDepth(p);
            const xpEnd = isIdThread ? minor + 2 * curDepth : major - 2 * curDepth;
            const zPassStart = zStart + computeInfeedZShift(curDepth, p);
            const xpStart = computeStartDiaForEndDia(xpEnd, zPassStart);
            addMove(curPos, { x: xpStart, z: zPassStart }, 'RAPID', {
              ...thMeta,
              skipStockRapidCheck: isPreTurnedForThread || hasTaper,
            });
            addMove({ x: xpStart, z: zPassStart }, { x: xpEnd, z: zEnd }, 'THREAD', {
              ...thMeta,
              feed: lead,
            });
            if (isIdThread) {
              updateInnerStockSpan(zEnd, zPassStart, Math.max(xpStart, xpEnd) * 0.5);
            } else if (isPreTurnedForThread) {
              updateOuterStockSpan(zEnd, zPassStart, Math.min(xpStart, xpEnd) * 0.5);
            }
            addMove({ x: xpEnd, z: zEnd }, { x: xClear, z: zEnd }, 'RAPID', {
              ...thMeta,
              skipStockRapidCheck: true,
            });
            addMove({ x: xClear, z: zEnd }, { x: xClear, z: zStart }, 'RAPID', thMeta);
            curPos = { x: xClear, z: zStart };
          }
          const segIdx = rawLines[g76Idx]?.segIdx;
          if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = g76Idx;
        } else {
          for (let p = 1; p <= passes + spring; p++) {
            const curDepth = computePassDepth(p);
            const xpEnd = isIdThread ? minor + 2 * curDepth : major - 2 * curDepth;
            const zPassStart = zStart + computeInfeedZShift(curDepth, p);
            const xpStart = computeStartDiaForEndDia(xpEnd, zPassStart);

            const i1 = addMove(curPos, { x: xpStart, z: zPassStart }, 'RAPID', {
              ...thMeta,
              skipStockRapidCheck: isPreTurnedForThread || hasTaper,
            });
            const i2 = addMove({ x: xpStart, z: zPassStart }, { x: xpEnd, z: zEnd }, 'THREAD', {
              ...thMeta,
              feed: lead,
            });
            if (isIdThread) {
              updateInnerStockSpan(zEnd, zPassStart, Math.max(xpStart, xpEnd) * 0.5);
            } else if (isPreTurnedForThread) {
              updateOuterStockSpan(zEnd, zPassStart, Math.min(xpStart, xpEnd) * 0.5);
            }
            const i3 = addMove({ x: xpEnd, z: zEnd }, { x: xClear, z: zEnd }, 'RAPID', {
              ...thMeta,
              skipStockRapidCheck: true,
            });
            const i4 = addMove({ x: xClear, z: zEnd }, { x: xClear, z: zStart }, 'RAPID', thMeta);
            emitRapidLine({ x: xpStart, z: zPassStart }, i1, op.id);
            const g32XPart = Math.abs(xpEnd - xpStart) > 1e-4 ? `X${formatX(xpEnd)} ` : '';
            if (post.dialect === 'LINUXCNC') {
              pushLine(`G33 ${g32XPart}Z${formatZ(zEnd)} K${formatPitch(lead)}`, i2, false, op.id);
            } else {
              pushLine(`G32 ${g32XPart}Z${formatZ(zEnd)} F${formatPitch(lead)}`, i2, false, op.id);
            }
            emitRapidLine({ x: xClear }, i3, op.id);
            emitRapidLine({ z: zStart }, i4, op.id);
            curPos = { x: xClear, z: zStart };
          }
        }
      }
      if (isIdThread) {
        const pOut = { x: xClear, z: clearanceZ };
        const iOut = addMove(curPos, pOut, 'RAPID', thMeta);
        emitRapidLine({ x: pOut.x, z: pOut.z }, iOut, op.id);
        curPos = pOut;
      }
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', thMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'DRILL' || op.type === 'CENTER_DRILL') {
      const isCenterDrillOp = op.type === 'CENTER_DRILL';
      const rpm = op.rpm || (isCenterDrillOp ? 1600 : 1400);
      const f = op.feed || (isCenterDrillOp ? 0.08 : 0.14);
      const zStart = op.startZ ?? 2.0;
      const drillDia = Math.max(2.0, tool.ic || (isCenterDrillOp ? 8.0 : 14.0));
      const depthToFullDia = op.depthToFullDia ?? true;
      if (!isCenterDrillOp && op.maxDrillDiameter !== undefined &&
          (!Number.isFinite(op.maxDrillDiameter) || op.maxDrillDiameter <= 0 ||
           drillDia > op.maxDrillDiameter + 1e-6)) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): Drill Ø${drillDia.toFixed(2)}mm exceeds the planned maximum Ø${op.maxDrillDiameter.toFixed(2)}mm.`,
          remedy: 'Select a drill that fits the planned hole and verify the bore before machining.',
        });
      }

      const pilotDia = isCenterDrillOp
        ? Math.max(
            0.8,
            Math.min(
              drillDia - 0.4,
              op.pilotDia ?? tool.centerDrillPilotDia ?? Math.min(drillDia * 0.42, 4.75)
            )
          )
        : drillDia;
      const pilotTipLen = (pilotDia * 0.5) / Math.tan((59 * Math.PI) / 180);
      const pilotFluteLen = isCenterDrillOp ? Math.max(1.2, pilotDia * 1.05) : 0;
      const csAngleDeg = Math.max(30, Math.min(140, op.angle ?? tool.centerDrillAngleDeg ?? 60));
      const csHalfRad = ((csAngleDeg * 0.5) * Math.PI) / 180;
      const maxCsConeLen = isCenterDrillOp
        ? Math.max(0.5, ((drillDia - pilotDia) * 0.5) / Math.tan(csHalfRad))
        : 0;

      const isUDrill =
        !isCenterDrillOp &&
        (tool.drillType === 'U_DRILL' || (tool.category === 'DRILL' && tool.shape === 'W'));
      const drillHalfTipDeg = isUDrill
        ? Math.max(55, Math.min(88, (tool.uDrillPointAngleDeg ?? 140) * 0.5))
        : 59;
      const drillTipLen = (drillDia * 0.5) / Math.tan((drillHalfTipDeg * Math.PI) / 180);

      let zEnd: number;
      if (isCenterDrillOp) {
        if (op.cycle === 'COUNTERSINK_DIA') {
          const targetCsDia = Math.max(
            pilotDia,
            Math.min(
              drillDia,
              op.targetDia ?? Math.min(drillDia, Math.max(pilotDia + 1.5, drillDia * 0.75))
            )
          );
          const csConeLen = ((targetCsDia - pilotDia) * 0.5) / Math.tan(csHalfRad);
          const totalCompDepth = (depthToFullDia ? pilotTipLen : 0) + pilotFluteLen + csConeLen;
          zEnd = currentFrontZ - totalCompDepth;
        } else {
          const pilotTipExtra = depthToFullDia ? pilotTipLen : 0;
          zEnd = (op.endZ ?? -6.5) - pilotTipExtra;
        }
      } else {
        const coneTipExtra = depthToFullDia ? drillTipLen : 0;
        zEnd = (op.endZ ?? -55.0) - coneTipExtra;
      }
      zEnd -= opEndExt;

      const peck = Math.max(0.5, op.peck || (isCenterDrillOp ? 2.5 : 5.0));
      const drillMode = op.drillMode || (isCenterDrillOp ? 'DWELL' : 'PECK');
      const dwellSec = Math.max(0, op.dwell ?? (isCenterDrillOp ? 0.3 : 0.5));
      const drMeta = { ...moveMeta, rpm };

      // Check axial drill projection length vs required drilling reach from workpiece front face
      const effectiveDrillLen =
        tool.drillLength ?? (isCenterDrillOp ? 50 : Math.max(58, (tool.ic || 14) * 4.2));
      const requiredReach = Math.max(0, currentFrontZ - zEnd);
      if (requiredReach > effectiveDrillLen - 0.5) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: drillDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): DRILL HOLDER COLLISION! Required reach (${requiredReach.toFixed(1)}mm incl. tip cone) exceeds tool length (${effectiveDrillLen.toFixed(1)}mm) — collet chuck strikes part face!`,
          remedy: 'Increase Drill Length in Tool Library / inspector or reduce Target Depth Z.',
        });
      } else if (requiredReach > effectiveDrillLen - 3.0) {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: drillDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): Tight drill projection margin — ${requiredReach.toFixed(1)}mm cut out of ${effectiveDrillLen.toFixed(1)}mm drill length.`,
          remedy: 'Verify collet clearance or use a longer flute drill.',
        });
      } else if (
        isCenterDrillOp &&
        requiredReach > pilotTipLen + pilotFluteLen + maxCsConeLen + 1.5
      ) {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: drillDia * 0.5,
          critical: true,
          msg: `Block ${blockCounter} (${op.name}): Depth (${requiredReach.toFixed(1)}mm) plunges center drill body Ø${drillDia.toFixed(1)}mm beyond its ${csAngleDeg}° countersink shoulder (${(pilotTipLen + pilotFluteLen + maxCsConeLen).toFixed(1)}mm).`,
          remedy: 'Use Target Countersink Ø mode or reduce Target Depth Z to avoid burying the cylindrical shank.',
        });
      }

      const applyDrillHoleStockAtTip = (zTip: number) => {
        const pilotR = pilotDia * 0.5;
        const bodyR = drillDia * 0.5;
        const b0 = zToBin(zTip);
        const b1 = zToBin(zMapMax);
        for (let b = b0; b <= b1; b++) {
          const zb = binToZ(b);
          if (zb >= zTip) {
            const depthFromTip = zb - zTip;
            let cutR: number;
            if (!isCenterDrillOp) {
              cutR =
                depthFromTip >= drillTipLen
                  ? bodyR
                  : Math.max(0, (depthFromTip / Math.max(0.05, drillTipLen)) * bodyR);
            } else if (depthFromTip < pilotTipLen) {
              cutR = Math.max(0, (depthFromTip / Math.max(0.05, pilotTipLen)) * pilotR);
            } else if (depthFromTip < pilotTipLen + pilotFluteLen) {
              cutR = pilotR;
            } else if (depthFromTip < pilotTipLen + pilotFluteLen + maxCsConeLen) {
              const frac =
                (depthFromTip - pilotTipLen - pilotFluteLen) / Math.max(0.05, maxCsConeLen);
              cutR = pilotR + frac * (bodyR - pilotR);
            } else {
              cutR = bodyR;
            }
            subtractColInterval(b, -1, cutR);
          }
        }
      };

      const useCannedDrill = isCannedActive && post.dialect !== 'FANUC_0T';
      const customPeckConcept = post.concepts?.peck_drill_cycle || '';
      const fanuc0tChipBreak = isCannedActive && post.dialect === 'FANUC_0T' &&
        drillMode === 'CHIP_BREAK' && dwellSec === 0 &&
        !hasCustomConcept('peck_drill_cycle') && zEnd < zStart &&
        toCannedInt(peck) > 0 &&
        Math.ceil((zStart - zEnd) / (toCannedInt(peck) *
          (post.units === 'INCH' ? 0.00254 : 0.001))) <= 150;
      if (isCannedActive && post.dialect === 'FANUC_0T' &&
          (drillMode === 'PECK' || drillMode === 'CHIP_BREAK') && !fanuc0tChipBreak) {
        warnings.push({ level: 'caution', opId: op.id, blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): FANUC 0T G74 is a chip-break cycle, not full-retract peck drilling, and cannot preserve dwell or a custom cycle; using expanded moves.` });
      }
      const usesIsoG8x =
        useCannedDrill &&
        (post.dialect === 'HAAS_NGC' ||
          post.dialect === 'LINUXCNC' ||
          customPeckConcept.includes('G83'));

      const pApp = { x: 0, z: zStart };
      const iApp = addMove(curPos, pApp, 'RAPID', drMeta);
      emitRapidLine({ x: 0, z: zStart }, iApp, op.id);
      curPos = pApp;

      if (drillMode === 'PLAIN' || drillMode === 'DWELL') {
        const iPlunge = addMove(curPos, { x: 0, z: zEnd }, 'DRILL', {
          ...drMeta,
          feed: f,
        });
        applyDrillHoleStockAtTip(zEnd);
        if (usesIsoG8x) {
          if (drillMode === 'DWELL') {
            pushLine(
              `G98 G82 X0. Z${formatZ(zEnd)} R${formatR(zStart)} P${Math.round(dwellSec * 1000)} F${formatFeed(f)}`,
              iPlunge,
              false,
              op.id
            );
          } else {
            pushLine(
              `G98 G81 X0. Z${formatZ(zEnd)} R${formatR(zStart)} F${formatFeed(f)}`,
              iPlunge,
              false,
              op.id
            );
          }
          pushLine(resolvedCodes.cycle_cancel || 'G80', null, false, op.id);
          if (drillMode === 'DWELL' && dwellSec > 0) {
            segments[iPlunge].duration += dwellSec;
          }
          addMove({ x: 0, z: zEnd }, { x: 0, z: zStart }, 'RAPID', {
            ...drMeta,
            skipStockRapidCheck: true,
          });
        } else {
          pushLine(`${resolvedCodes.feed} Z${formatZ(zEnd)} F${formatFeed(f)}`, iPlunge, false, op.id);
          if (drillMode === 'DWELL' && dwellSec > 0) {
            segments[iPlunge].duration += dwellSec;
            pushLine(`G04 X${dwellSec.toFixed(2)}`, null, false, op.id);
          }
          const iRetHole = addMove({ x: 0, z: zEnd }, { x: 0, z: zStart }, 'RAPID', {
            ...drMeta,
            skipStockRapidCheck: true,
          });
          emitRapidLine({ z: zStart }, iRetHole, op.id);
        }
        curPos = { x: 0, z: zStart };
      } else if (drillMode === 'CHIP_BREAK') {
        // High-speed chip-break peck cycle: short partial retract after each peck (G73 for Haas/LinuxCNC, G74 for Fanuc)
        const chipBreakRet = fanuc0tChipBreak
          ? Math.min(toCannedInt(peck), post.units === 'INCH' ? 200 : 500) *
            (post.units === 'INCH' ? 0.00254 : 0.001)
          : Math.min(1.2, Math.max(0.4, peck * 0.25));
        let cannedIdx = -1;
        if (fanuc0tChipBreak) {
          pushLine(`G74 R${formatR(chipBreakRet)}`, null, false, op.id);
          cannedIdx = rawLines.length;
          pushLine(`G74 Z${formatZ(zEnd)} Q${toCannedInt(peck)} F${formatFeed(f)}`, segments.length, false, op.id);
        } else if (useCannedDrill) {
          if (usesIsoG8x) {
            cannedIdx = rawLines.length;
            pushLine(
              `G98 G73 X0. Z${formatZ(zEnd)} R${formatR(zStart)} Q${formatR(peck)} F${formatFeed(f)}`,
              segments.length,
              false,
              op.id
            );
            pushLine(resolvedCodes.cycle_cancel || 'G80', null, false, op.id);
          } else {
            pushLine(`G74 R${formatR(chipBreakRet)}`, null, false, op.id);
            cannedIdx = rawLines.length;
            pushLine(
              `G74 X0. Z${formatZ(zEnd)} Q${toCannedInt(peck)} F${formatFeed(f)}`,
              segments.length,
              false,
              op.id
            );
          }
        }
        let zCur = fanuc0tChipBreak ? zStart : Math.min(0, zStart);
        let feedStartZ = zStart;
        let safety = 0;
        while (zCur > zEnd + (fanuc0tChipBreak ? 1e-9 : 0.01) && safety < 150) {
          safety++;
          const cyclePeck = fanuc0tChipBreak
            ? toCannedInt(peck) * (post.units === 'INCH' ? 0.00254 : 0.001)
            : peck;
          const zNext = Math.max(zEnd, zCur - cyclePeck);
          const iD = addMove({ x: 0, z: feedStartZ }, { x: 0, z: zNext }, 'DRILL', {
            ...drMeta,
            feed: f,
          });
          applyDrillHoleStockAtTip(zNext);
          if (!useCannedDrill && !fanuc0tChipBreak) {
            pushLine(`${resolvedCodes.feed} Z${formatZ(zNext)} F${formatFeed(f)}`, iD, false, op.id);
          }
          if (post.dialect === 'FANUC_0T' && zNext <= zEnd + 0.01 && dwellSec > 0) {
            segments[iD].duration += dwellSec;
            pushLine(`G04 X${dwellSec.toFixed(2)}`, null, false, op.id);
          }
          if (zNext > zEnd + (fanuc0tChipBreak ? 1e-9 : 0.01)) {
            const zChipRet = Math.min(zStart, zNext + chipBreakRet);
            const iBrk = addMove(
              { x: 0, z: zNext },
              { x: 0, z: zChipRet },
              'RAPID',
              { ...drMeta, skipStockRapidCheck: true }
            );
            if (!useCannedDrill && !fanuc0tChipBreak) {
              emitRapidLine({ z: zChipRet }, iBrk, op.id);
            }
            feedStartZ = zChipRet;
          } else {
            const iOut = addMove(
              { x: 0, z: zNext },
              { x: 0, z: zStart },
              'RAPID',
              { ...drMeta, skipStockRapidCheck: true }
            );
            if (!useCannedDrill && !fanuc0tChipBreak) {
              emitRapidLine({ z: zStart }, iOut, op.id);
            }
          }
          zCur = zNext;
        }
        if (zCur > zEnd + 0.01) {
          reportExpandedPassLimit();
          if (!useCannedDrill) {
            const iOut = addMove(
              { x: 0, z: feedStartZ },
              { x: 0, z: zStart },
              'RAPID',
              { ...drMeta, skipStockRapidCheck: true }
            );
            emitRapidLine({ z: zStart }, iOut, op.id);
          }
        }
        curPos = { x: 0, z: zStart };
        if (cannedIdx >= 0) {
          const segIdx = rawLines[cannedIdx]?.segIdx;
          if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = cannedIdx;
        }
      } else {
        // PECK (Deep-hole full-retract peck cycle G74 / G83): full retract to zStart after each peck
        let cannedLine = -1;
        if (useCannedDrill) {
          if (hasCustomConcept('peck_drill_cycle')) {
            const peckLines = renderConceptLines(post.concepts!.peck_drill_cycle, {
              X: '0.',
              Z: formatZ(zEnd),
              R: formatR(zStart),
              F: formatFeed(f),
              'drill peck um': String(toCannedInt(peck)),
            });
            cannedLine = rawLines.length + Math.max(0, peckLines.length - 1);
            peckLines.forEach((l, li) =>
              pushLine(l, li === peckLines.length - 1 ? segments.length : null, false, op.id)
            );
            if (usesIsoG8x && !peckLines.some((l) => l.includes('G80'))) {
              pushLine(resolvedCodes.cycle_cancel || 'G80', null, false, op.id);
            }
          } else if (usesIsoG8x) {
            cannedLine = rawLines.length;
            pushLine(
              `G98 G83 X0. Z${formatZ(zEnd)} R${formatR(zStart)} Q${formatR(peck)} F${formatFeed(f)}`,
              segments.length,
              false,
              op.id
            );
            pushLine(resolvedCodes.cycle_cancel || 'G80', null, false, op.id);
          } else {
            pushLine(`G74 R${formatR(1.0)}`, null, false, op.id);
            cannedLine = rawLines.length;
            pushLine(
              `G74 X0. Z${formatZ(zEnd)} Q${toCannedInt(peck)} F${formatFeed(f)}`,
              segments.length,
              false,
              op.id
            );
          }
        }
        let zCur = Math.min(0, zStart);
        let isFirstPeck = true;
        let safety = 0;
        while (zCur > zEnd + 0.01 && safety < 150) {
          safety++;
          const zNext = Math.max(zEnd, zCur - peck);
          const zFeedFrom = isFirstPeck ? zStart : Math.min(zStart, zCur + 0.8);
          if (!isFirstPeck) {
            const iReEnter = addMove(
              curPos,
              { x: 0, z: zFeedFrom },
              'RAPID',
              { ...drMeta, skipStockRapidCheck: true }
            );
            if (!useCannedDrill) {
              emitRapidLine({ z: zFeedFrom }, iReEnter, op.id);
            }
          }
          const iD = addMove({ x: 0, z: zFeedFrom }, { x: 0, z: zNext }, 'DRILL', {
            ...drMeta,
            feed: f,
          });
          applyDrillHoleStockAtTip(zNext);
          if (!useCannedDrill) {
            pushLine(`${resolvedCodes.feed} Z${formatZ(zNext)} F${formatFeed(f)}`, iD, false, op.id);
          }
          if (post.dialect === 'FANUC_0T' && zNext <= zEnd + 0.01 && dwellSec > 0) {
            segments[iD].duration += dwellSec;
            pushLine(`G04 X${dwellSec.toFixed(2)}`, null, false, op.id);
          }
          const iR = addMove(
            { x: 0, z: zNext },
            { x: 0, z: zStart },
            'RAPID',
            { ...drMeta, skipStockRapidCheck: true }
          );
          if (!useCannedDrill) {
            emitRapidLine({ z: zStart }, iR, op.id);
          }
          curPos = { x: 0, z: zStart };
          zCur = zNext;
          isFirstPeck = false;
        }
        if (zCur > zEnd + 0.01) reportExpandedPassLimit();
        if (cannedLine >= 0) {
          const segIdx = rawLines[cannedLine]?.segIdx;
          if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = cannedLine;
        }
      }

      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', drMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'TAP') {
      const rpm = Math.max(40, Math.min(maxRpm, op.rpm || 500));
      const tapDia = Math.max(2.5, op.majorDia || tool.ic || 10.0);
      const tapPitch = Math.max(0.25, op.pitch || tool.tapPitchMm || 1.5);
      const tapHand: 'RH' | 'LH' = op.tapHand || (tool.hand === 'L' ? 'LH' : 'RH');
      // Pitch-locked feed rate: strictly 1.000 × pitch per revolution
      const fPitch = tapPitch;
      const zStart = op.startZ ?? Math.max(2.5, tapPitch * 2);
      const zEnd = (op.endZ ?? -20.0) - opEndExt;
      const isPeckTap = Boolean(op.peckingTap || op.drillMode === 'PECK');
      const peckDepth = Math.max(tapPitch * 2, op.peck || Math.max(4.0, tapPitch * 4));
      const dwellSec = Math.max(0, op.dwell ?? 0.2);
      const tapMeta = { ...moveMeta, rpm };

      // 1. Verify collet holder axial reach vs tap projection length
      const effectiveTapLen = tool.drillLength ?? Math.max(48, tapDia * 5.5);
      const requiredTapReach = Math.max(0, currentFrontZ - zEnd);
      if (requiredTapReach > effectiveTapLen - 0.5) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: tapDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): TAP COLLET COLLISION! Tapping depth (${requiredTapReach.toFixed(1)}mm) exceeds tap projection (${effectiveTapLen.toFixed(1)}mm) — ER collet nut strikes part face!`,
          remedy: 'Increase Tap Projection Length in Tool Inspector or reduce Tap Depth Z.',
        });
      }

      // 2. Pilot-Hole & Blind-Bottom Clearance Audit against currentInnerR
      const idealPilotDia = tapDia - tapPitch; // ~75-77% thread engagement for ISO 60°
      const minSafePilotDia = tapDia - 1.22 * tapPitch; // >92% thread -> severe tap seizure / breakage risk
      const maxUsefulPilotDia = tapDia - 0.55 * tapPitch; // <42% thread -> stripped threads
      const bTapStart = zToBin(Math.max(zEnd, zEnd + tapPitch * 2.5));
      const bTapTop = zToBin(Math.min(currentFrontZ - 0.5, -0.5));
      let minPilotDiaInSpan = Infinity;
      let sampledBins = 0;
      for (let b = Math.min(bTapStart, bTapTop); b <= Math.max(bTapStart, bTapTop); b++) {
        const zb = binToZ(b);
        if (zb <= currentFrontZ - 0.2 && zb >= zEnd) {
          minPilotDiaInSpan = Math.min(minPilotDiaInSpan, currentInnerR[b] * 2);
          sampledBins++;
        }
      }
      if (sampledBins === 0) {
        minPilotDiaInSpan = stock.id || 0;
      }

      // Check blind-hole bottom clearance (at least 1.5 × pitch below zEnd unless through-hole)
      const bBottomCheck = zToBin(zEnd - tapPitch * 1.2);
      const boreDiaBelowTap = currentInnerR[bBottomCheck] * 2;
      const isThroughBore = (stock.id || 0) >= minSafePilotDia || zEnd <= -stock.length + 0.5;

      if (minPilotDiaInSpan < 1.0) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: currentFrontZ,
          r: tapDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): TAP BREAKAGE — SOLID STOCK! Attempting to tap Ø${tapDia.toFixed(2)}×${tapPitch} into un-drilled stock (pilot Ø0.0mm; recommended Ø${idealPilotDia.toFixed(2)}mm).`,
          remedy: `Add a DRILL operation with Ø${idealPilotDia.toFixed(1)}mm pilot drill deeper than Z${(zEnd - tapPitch * 3).toFixed(1)}mm before tapping.`,
        });
      } else if (minPilotDiaInSpan < minSafePilotDia - 0.08) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: minPilotDiaInSpan * 0.5,
          msg: `Block ${blockCounter} (${op.name}): UNDERSIZED PILOT HOLE! Existing bore Ø${minPilotDiaInSpan.toFixed(2)}mm is too tight for Ø${tapDia.toFixed(2)}×${tapPitch} tap (min safe Ø${minSafePilotDia.toFixed(2)}mm, ideal Ø${idealPilotDia.toFixed(2)}mm).`,
          remedy: `Drill or bore pilot hole to Ø${idealPilotDia.toFixed(2)}mm (75% thread) to prevent tap breakage.`,
        });
      } else if (minPilotDiaInSpan > tapDia - 0.05) {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: tapDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): Tap Cuts Air — Existing bore Ø${minPilotDiaInSpan.toFixed(2)}mm exceeds tap major diameter Ø${tapDia.toFixed(2)}mm.`,
          remedy: 'Select a larger tap matching the bore or reduce prior drill/bore diameter.',
        });
      } else if (minPilotDiaInSpan > maxUsefulPilotDia) {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: tapDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): Shallow Thread Engagement — Pilot Ø${minPilotDiaInSpan.toFixed(2)}mm yields <45% thread height for Ø${tapDia.toFixed(2)}×${tapPitch} (ideal pilot Ø${idealPilotDia.toFixed(2)}mm).`,
          remedy: `Use Ø${idealPilotDia.toFixed(2)}mm tap drill for standard 75% thread strength.`,
        });
      } else if (!isThroughBore && boreDiaBelowTap < minSafePilotDia - 0.1) {
        warnings.push({
          level: 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: zEnd,
          r: tapDia * 0.4,
          msg: `Block ${blockCounter} (${op.name}): BLIND HOLE BOTTOMING RISK! Tap reaches Z${zEnd.toFixed(1)}mm with insufficient drill cone clearance below tip — spiral-point chips or drill cone will jam the tap!`,
          remedy: `Drill pilot hole at least ${(tapPitch * 3).toFixed(1)}mm deeper than Z${zEnd.toFixed(1)}mm, or reduce Tap Depth Z.`,
        });
      }

      // Update inner stock map to tap major radius along threaded span
      const applyTapStockAtTip = (zTip: number) => {
        const majorR = tapDia * 0.5;
        const minorR = Math.max(0.5, majorR - 0.541 * tapPitch);
        const chamferLen = 2.5 * tapPitch;
        const b0 = zToBin(zTip);
        const b1 = zToBin(zMapMax);
        for (let b = b0; b <= b1; b++) {
          const zb = binToZ(b);
          if (zb >= zTip) {
            const leadFrac = Math.min(1, (zb - zTip) / Math.max(0.1, chamferLen));
            const rEff = minorR + (majorR - minorR) * leadFrac;
            subtractColInterval(b, -1, rEff);
          }
        }
      };

      const pApp = { x: 0, z: zStart };
      const iApp = addMove(curPos, pApp, 'RAPID', tapMeta);
      emitRapidLine({ x: 0, z: zStart }, iApp, op.id);
      curPos = pApp;

      const fwdSpindle = tapHand === 'LH' ? resolvedCodes.spindle_ccw : resolvedCodes.spindle_cw;
      const revSpindle = tapHand === 'LH' ? resolvedCodes.spindle_cw : resolvedCodes.spindle_ccw;
      const useCannedTap =
        (isCannedActive || post.dialect === 'FANUC_0T') &&
        post.dialect !== 'EXPANDED' && post.dialect !== 'GENERIC_PLAIN';

      if (useCannedTap) {
        if (post.dialect === 'FANUC_0T') {
          warnings.push({
            level: 'caution',
            opId: op.id,
            blockNumber: blockCounter,
            z: zEnd,
            r: tapDia * 0.5,
            msg: `Block ${blockCounter} (${op.name}): FANUC 0T rigid tapping requires the rigid-tapping option and machine-builder support; verify M29/G84 operation on this control.`,
            remedy: 'Confirm the installed rigid-tapping option, spindle encoder, and builder-approved M29/G84 format before machining.',
          });
          if (isPeckTap) {
            warnings.push({
              level: 'error',
              opId: op.id,
              blockNumber: blockCounter,
              z: zEnd,
              r: tapDia * 0.5,
              msg: `Block ${blockCounter} (${op.name}): FANUC 0T peck tapping is not documented for this configuration; no tapping cycle was output.`,
              remedy: 'Disable peck tapping or use a machine-builder-approved cycle after confirming the installed options.',
            });
          }
          if (!post.useCanned) {
            warnings.push({
              level: 'error',
              opId: op.id,
              blockNumber: blockCounter,
              msg: `Block ${blockCounter} (${op.name}): FANUC 0T tapping requires a verified rigid-tapping cycle; no tapping cycle was output with canned cycles disabled.`,
              remedy: 'Enable canned cycles after confirming the rigid-tapping option and machine-builder format.',
            });
          }

          pushLine('G99', null, false, op.id);
          const tapTargets: number[] = [];
          if (!isPeckTap && post.useCanned) {
            tapTargets.push(zEnd);
          }

          for (const zTarget of tapTargets) {
            if (tapHand === 'LH') {
              pushLine(`M29 S${rpm} P1`, null, false, op.id);
            } else {
              pushLine(`M29 S${rpm}`, null, false, op.id);
            }
            const cannedIdx = rawLines.length;
            const pDwell = dwellSec > 0 ? ` P${Math.round(dwellSec * 1000)}` : '';
            pushLine(
              `G84 Z${formatZ(zTarget)} R${formatR(zStart)}${pDwell} F${formatPitch(fPitch)}`,
              segments.length,
              false,
              op.id
            );
            const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zTarget }, 'DRILL', {
              ...tapMeta,
              feed: fPitch,
            });
            segments[iIn].gcodeIdx = cannedIdx;
            applyTapStockAtTip(zTarget);
            addMove({ x: 0, z: zTarget }, { x: 0, z: zStart }, 'DRILL', {
              ...tapMeta,
              spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
              feed: fPitch,
              skipStockRapidCheck: true,
            });
            pushLine(resolvedCodes.cycle_cancel || 'G80', null, false, op.id);
          }
          curPos = { x: 0, z: zStart };
        } else if (hasCustomConcept('rigid_tap_cycle')) {
          const tapCode =
            post.dialect === 'LINUXCNC'
              ? 'G33.1'
              : post.dialect === 'HAAS_NGC'
              ? tapHand === 'LH'
                ? 'G184'
                : 'G84'
              : tapHand === 'LH'
              ? 'G74'
              : 'G84';
          const tapLines = renderConceptLines(post.concepts!.rigid_tap_cycle, {
            'code tap_cycle': tapCode,
            'tap rpm': String(rpm),
            'tap pitch': formatPitch(fPitch),
            'tap peck um': isPeckTap ? String(toCannedInt(peckDepth)) : '',
            'tap dwell ms': dwellSec > 0 ? String(Math.round(dwellSec * 1000)) : '',
            Z: formatZ(zEnd),
            R: formatR(zStart),
          });
          const cannedIdx = rawLines.length + Math.max(0, tapLines.length - 2);
          tapLines.forEach((l, li) =>
            pushLine(l, li === Math.max(0, tapLines.length - 2) ? segments.length : null, false, op.id)
          );
          const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zEnd }, 'DRILL', {
            ...tapMeta,
            feed: fPitch,
          });
          if (rawLines[cannedIdx]) segments[iIn].gcodeIdx = cannedIdx;
          applyTapStockAtTip(zEnd);
          addMove({ x: 0, z: zEnd }, { x: 0, z: zStart }, 'DRILL', {
            ...tapMeta,
            spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
            feed: fPitch,
            skipStockRapidCheck: true,
          });
          curPos = { x: 0, z: zStart };
        } else if (post.dialect === 'LINUXCNC') {
          // LinuxCNC synchronized rigid tapping cycle G33.1 Z... K(pitch)
          if (!isPeckTap) {
            const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zEnd }, 'DRILL', {
              ...tapMeta,
              feed: fPitch,
            });
            applyTapStockAtTip(zEnd);
            pushLine(
              `G33.1 Z${formatZ(zEnd)} K${formatPitch(fPitch)}`,
              iIn,
              false,
              op.id
            );
            addMove({ x: 0, z: zEnd }, { x: 0, z: zStart }, 'DRILL', {
              ...tapMeta,
              spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
              feed: fPitch,
              skipStockRapidCheck: true,
            });
            curPos = { x: 0, z: zStart };
          } else {
            let zCur = Math.min(0, zStart);
            let safety = 0;
            while (zCur > zEnd + 0.01 && safety < 80) {
              safety++;
              const zNext = Math.max(zEnd, zCur - peckDepth);
              const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zNext }, 'DRILL', {
                ...tapMeta,
                feed: fPitch,
              });
              applyTapStockAtTip(zNext);
              pushLine(`G33.1 Z${formatZ(zNext)} K${formatPitch(fPitch)}`, iIn, false, op.id);
              addMove({ x: 0, z: zNext }, { x: 0, z: zStart }, 'DRILL', {
                ...tapMeta,
                spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
                feed: fPitch,
                skipStockRapidCheck: true,
              });
              curPos = { x: 0, z: zStart };
              zCur = zNext;
            }
          }
        } else if (post.dialect === 'HAAS_NGC') {
          // Haas NGC Rigid Tapping: G84 (RH) or G184 (LH) in G99 feed/rev mode (no M29 required on Haas NGC)
          const haasTapG = tapHand === 'LH' ? 'G184' : 'G84';
          const qStr = isPeckTap ? ` Q${formatR(peckDepth)}` : '';
          const cannedIdx = rawLines.length;
          pushLine(
            `G99 ${haasTapG} X0. Z${formatZ(zEnd)} R${formatR(zStart)}${qStr} F${formatPitch(fPitch)}`,
            segments.length,
            false,
            op.id
          );
          if (!isPeckTap) {
            const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zEnd }, 'DRILL', {
              ...tapMeta,
              feed: fPitch,
            });
            segments[iIn].gcodeIdx = cannedIdx;
            applyTapStockAtTip(zEnd);
            addMove({ x: 0, z: zEnd }, { x: 0, z: zStart }, 'DRILL', {
              ...tapMeta,
              spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
              feed: fPitch,
              skipStockRapidCheck: true,
            });
          } else {
            let zCur = Math.min(0, zStart);
            let safety = 0;
            while (zCur > zEnd + 0.01 && safety < 80) {
              safety++;
              const zNext = Math.max(zEnd, zCur - peckDepth);
              const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zNext }, 'DRILL', {
                ...tapMeta,
                feed: fPitch,
              });
              if (safety === 1) segments[iIn].gcodeIdx = cannedIdx;
              applyTapStockAtTip(zNext);
              addMove({ x: 0, z: zNext }, { x: 0, z: zStart }, 'DRILL', {
                ...tapMeta,
                spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
                feed: fPitch,
                skipStockRapidCheck: true,
              });
              zCur = zNext;
            }
          }
          pushLine(resolvedCodes.cycle_cancel || 'G80', null, false, op.id);
          curPos = { x: 0, z: zStart };
        } else {
          // Fanuc 0i-TF rigid tapping: M29 S(rpm) + G84 (RH) / G74 (LH) + G80
          const fanucTapG = tapHand === 'LH' ? 'G74' : 'G84';
          const qMicro = isPeckTap ? ` Q${toCannedInt(peckDepth)}` : '';
          const pDwell = dwellSec > 0 ? ` P${Math.round(dwellSec * 1000)}` : '';
          pushLine(`G99 M29 S${rpm}`, null, false, op.id);
          const cannedIdx = rawLines.length;
          pushLine(
            `${fanucTapG} Z${formatZ(zEnd)} R${formatR(zStart)}${qMicro}${pDwell} F${formatPitch(fPitch)}`,
            segments.length,
            false,
            op.id
          );
          if (!isPeckTap) {
            const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zEnd }, 'DRILL', {
              ...tapMeta,
              feed: fPitch,
            });
            segments[iIn].gcodeIdx = cannedIdx;
            applyTapStockAtTip(zEnd);
            addMove({ x: 0, z: zEnd }, { x: 0, z: zStart }, 'DRILL', {
              ...tapMeta,
              spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
              feed: fPitch,
              skipStockRapidCheck: true,
            });
          } else {
            let zCur = Math.min(0, zStart);
            let safety = 0;
            while (zCur > zEnd + 0.01 && safety < 80) {
              safety++;
              const zNext = Math.max(zEnd, zCur - peckDepth);
              const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zNext }, 'DRILL', {
                ...tapMeta,
                feed: fPitch,
              });
              if (safety === 1) segments[iIn].gcodeIdx = cannedIdx;
              applyTapStockAtTip(zNext);
              addMove({ x: 0, z: zNext }, { x: 0, z: zStart }, 'DRILL', {
                ...tapMeta,
                spindleDir: tapHand === 'LH' ? 'CW' : 'CCW',
                feed: fPitch,
                skipStockRapidCheck: true,
              });
              zCur = zNext;
            }
          }
          pushLine(resolvedCodes.cycle_cancel || 'G80', null, false, op.id);
          curPos = { x: 0, z: zStart };
        }
      } else {
        // Expanded / Plain G-Code: Spindle-synchronized G32/G33 infeed + M05 + M04/M03 reversal + G32/G33 retract
        let zCur = Math.min(0, zStart);
        let safety = 0;
        const stepDepth = isPeckTap ? peckDepth : Math.abs(zStart - zEnd) + 1;
        while (zCur > zEnd + 0.01 && safety < 80) {
          safety++;
          const zNext = Math.max(zEnd, zCur - stepDepth);
          if (safety > 1) {
            pushLine(`${fwdSpindle} S${rpm}`, null, false, op.id);
          }
          const iIn = addMove({ x: 0, z: zStart }, { x: 0, z: zNext }, 'DRILL', {
            ...tapMeta,
            feed: fPitch,
          });
          applyTapStockAtTip(zNext);
          if (post.dialect === 'LINUXCNC') {
            pushLine(`G33 Z${formatZ(zNext)} K${formatPitch(fPitch)}`, iIn, false, op.id);
          } else {
            pushLine(`G32 Z${formatZ(zNext)} F${formatPitch(fPitch)}`, iIn, false, op.id);
          }
          pushLine(resolvedCodes.spindle_stop, null, false, op.id);
          if (dwellSec > 0) {
            pushLine(`G04 P${Math.round(dwellSec * 1000)}`, null, false, op.id);
          }
          pushLine(`${revSpindle} S${rpm}`, null, false, op.id);
          const iOut = addMove({ x: 0, z: zNext }, { x: 0, z: zStart }, 'DRILL', {
            ...tapMeta,
            feed: fPitch,
            skipStockRapidCheck: true,
          });
          if (post.dialect === 'LINUXCNC') {
            pushLine(`G33 Z${formatZ(zStart)} K${formatPitch(fPitch)}`, iOut, false, op.id);
          } else {
            pushLine(`G32 Z${formatZ(zStart)} F${formatPitch(fPitch)}`, iOut, false, op.id);
          }
          pushLine(resolvedCodes.spindle_stop, null, false, op.id);
          curPos = { x: 0, z: zStart };
          zCur = zNext;
        }
        pushLine(`${fwdSpindle} S${rpm}`, null, false, op.id);
      }

      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(curPos, safeRet, 'RAPID', tapMeta);
      emitRapidLine({ x: safeRet.x, z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'ID_ROUGH' && opIdSource.poly.length >= 2) {
      const doc = Math.max(0.25, op.doc || 1.2);
      const allowX = Math.abs(op.allowX ?? 0.4);
      const allowZ = op.allowZ ?? 0.1;
      const retract = Math.max(0.15, op.retract ?? 0.6);
      const roughStyle = op.roughStyle || 'pockets_last';
      const includeFinishPass = op.finishPass !== false;
      const isIdRestRough = Boolean(op.restMachining);
      const pilotDia = op.pilotDia ?? Math.max(10, stock.id || 14);
      const f = op.feed || 0.18;
      const pilotR = pilotDia * 0.5;
      const rawExtIdBase = extendResolvedProfile(opIdSource, opStartExt, opEndExt, opExtMode, {
        minR: pilotR,
      });
      const extIdBase = op.regionEnabled
        ? clipResolvedProfileToRegion(rawExtIdBase, op, true)
        : rawExtIdBase;
      if (extIdBase.poly.length < 2) {
        residualPolyAfterBlock[op.id] = snapshotResidualPoly();
        continue;
      }
      const maxIdProfZ = extIdBase.poly.reduce((m, p) => Math.max(m, p.z), -Infinity);
      const zApp = Math.max(isIdRestRough ? maxIdProfZ + 1.5 : 2.0, maxIdProfZ + 1.5);
      const minIdProfZ = extIdBase.poly.reduce((m, p) => Math.min(m, p.z), 0);
      ensurePilotBoreIfUnmachined(minIdProfZ - 1.0, pilotR);

      const barMinBoreDia = boringBarMinBoreDia(tool);
      if (barMinBoreDia >= pilotDia - 0.8) {
        warnings.push({
          level: barMinBoreDia >= pilotDia ? 'error' : 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: 0,
          r: pilotR,
          msg: `Block ${blockCounter} (${op.name}): Boring bar Ø${tool.shank || 12}mm (min bore Ø${barMinBoreDia.toFixed(1)}mm) ${barMinBoreDia >= pilotDia ? 'does not fit' : 'leaves tight clearance in'} pilot bore Ø${pilotDia.toFixed(1)}mm.`,
          remedy: 'Use a smaller boring bar or drill a larger pilot hole first.',
        });
      }

      const idSafeRes = computeCutterSafeProfile(extIdBase, tool, {
        allowX,
        allowZ,
        minFreeAngleDeg: minFree,
        gougeProtect: gougeProtectEnabled,
        isIdBore: true,
        turret: post.turret,
        minBoreR: pilotR,
      });
      const activeIdRough = idSafeRes.profile;
      const idCycleContour = computeCutterSafeProfile(extIdBase, tool, {
        allowX: 0,
        allowZ: 0,
        minFreeAngleDeg: minFree,
        gougeProtect: gougeProtectEnabled,
        isIdBore: true,
        turret: post.turret,
        minBoreR: pilotR,
        compensateNoseRadius: false,
      }).profile;
      const idCycleShape = classifyFanuc0tG71(idCycleContour, true);
      let idCycleReason = post.dialect !== 'FANUC_0T' ? '' :
        isIdRestRough ? 'rest machining' :
        op.regionEnabled ? 'region-limited machining' :
        !idCycleContour.segments.length || !activeIdRough.segments.length ? 'an empty contour' :
        idCycleShape.zReversal ? 'a Z-direction reversal' :
        allowZ < 0 ? 'negative Z finish allowance' :
        idCycleShape.type2 && !post.fanuc0tG71Type2 ? 'the G71 Type II option is disabled' :
        idCycleShape.type2 && idCycleShape.pockets > 10 ? 'more than 10 pockets' :
        idCycleShape.type2 && Math.abs(allowZ) > 1e-5 ? 'Type II requires zero Z finish allowance' :
        idCycleShape.type2 && roughStyle !== 'standard' ? 'pockets-last ordering' :
        ['rapid', 'feed', 'arc_cw', 'arc_ccw'].some(hasCustomConcept) ? 'custom motion templates' :
        resolvedCodes.feed !== 'G01' || resolvedCodes.arc_cw !== 'G02' || resolvedCodes.arc_ccw !== 'G03' ? 'custom motion codes' :
        post.arcFmt === 'R' && idCycleContour.segments.some((s) => s.arc && Math.abs(s.arc.endA - s.arc.startA) >= Math.PI - 1e-6) ? 'an arc of 180 degrees or more in R format' :
        '';
      let useId2LineG71 = use2LineG71 && !isIdRestRough && !idCycleReason;
      const useId1LineG71 = use1LineG71 && !isIdRestRough;
      if (post.dialect === 'FANUC_0T' && isCannedActive && idCycleReason) {
        warnings.push({ level: 'caution', opId: op.id, blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): G71 expanded due to ${idCycleReason}.` });
      }
      if (idSafeRes.hasInterference) {
        warnings.push({
          level: gougeProtectEnabled ? 'caution' : 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: idSafeRes.uncutZ,
          r: idSafeRes.uncutR,
          msg: gougeProtectEnabled
            ? `Block ${blockCounter} (${op.name}): Boring insert (${tool.insert}, ψ=${psi.toFixed(1)}°, R${tool.nr}mm) may not fit fully into internal relief/pocket at Z${idSafeRes.uncutZ.toFixed(1)}mm — estimated remaining area ~${idSafeRes.uncutAreaMm2.toFixed(1)} mm². Independently verify the path and tool clearance.`
            : `Block ${blockCounter} (${op.name}): ID CUTTER GOUGE! Boring insert (${tool.insert}, ψ=${psi.toFixed(1)}°) collides with internal bore wall at Z${idSafeRes.uncutZ.toFixed(1)}mm!`,
          remedy:
            'Machine narrow internal reliefs with an ID Grooving block or switch to a sharper profiling boring bar.',
        });
      }

      // Monotonically non-increasing right-to-left envelope so axial passes from zApp never over-cut a smaller front bore
      const monoBorePoly: Array<{ z: number; r: number }> = [];
      let runningMinR = Infinity;
      for (const pt of activeIdRough.poly) {
        runningMinR = Math.min(runningMinR, pt.r);
        monoBorePoly.push({ z: pt.z, r: Math.max(pilotR, runningMinR) });
      }
      const maxR = monoBorePoly.reduce((m, p) => Math.max(m, p.r), 0);

      // Detect internal concave bore pockets where activeIdRough.poly expands radially outward beyond monoBorePoly
      const idPocketSpans: Array<{ zRight: number; zLeft: number; rBridge: number; rFloor: number }> = [];
      {
        let inPocket = false;
        let zR = 0;
        let rBr = 0;
        let rFl = 0;
        for (let i = 0; i < activeIdRough.poly.length; i++) {
          const diff = activeIdRough.poly[i].r - monoBorePoly[i].r;
          if (diff > 0.12) {
            if (!inPocket) {
              inPocket = true;
              zR = activeIdRough.poly[Math.max(0, i - 1)].z;
              rBr = monoBorePoly[i].r;
              rFl = activeIdRough.poly[i].r;
            } else {
              rFl = Math.max(rFl, activeIdRough.poly[i].r);
            }
          } else if (inPocket) {
            inPocket = false;
            idPocketSpans.push({
              zRight: zR,
              zLeft: activeIdRough.poly[i].z,
              rBridge: rBr,
              rFloor: rFl,
            });
          }
        }
        if (inPocket && activeIdRough.poly.length > 0) {
          idPocketSpans.push({
            zRight: zR,
            zLeft: activeIdRough.poly[activeIdRough.poly.length - 1].z,
            rBridge: rBr,
            rFloor: rFl,
          });
        }
      }

      let minExistingInnerR = Infinity;
      {
        const bLo = zToBin(minIdProfZ - 0.4);
        const bHi = zToBin(Math.min(currentFrontZ, maxIdProfZ + 0.4));
        for (let b = bLo; b <= bHi; b++) {
          if (currentInnerR[b] > 0.2 && currentInnerR[b] < minExistingInnerR) {
            minExistingInnerR = currentInnerR[b];
          }
        }
      }
      const regionMinR =
        op.regionEnabled && op.regionXMin !== undefined && Number.isFinite(op.regionXMin)
          ? Math.max(pilotR, Number(op.regionXMin) * 0.5)
          : pilotR;
      const startBoreR = Math.max(
        regionMinR,
        isIdRestRough && Number.isFinite(minExistingInnerR) ? minExistingInnerR : pilotR
      );

      const xAppSafe =
        computeSafeBoreTipR(tool.id, tool.shank || 12, startBoreR, minIdProfZ, 0.5) * 2;
      const pApp = { x: xAppSafe, z: zApp };
      if (post.dialect === 'FANUC_0T' && useId2LineG71 &&
          idCycleContour.segments[0].r1 * 2 < pApp.x - 1e-5) {
        idCycleReason = 'a cycle start outside the bore contour';
        useId2LineG71 = false;
        warnings.push({ level: 'caution', opId: op.id, blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): G71 expanded due to ${idCycleReason}.` });
      }
      const iApp = addMove(curPos, pApp, 'RAPID', moveMeta);
      emitRapidLine({ x: pApp.x, z: pApp.z }, iApp, op.id);
      curPos = pApp;

      const pBlock = nextPBlock;
      let qBlock = pBlock;
      let g71IdLineIdx = -1;

      if (useId2LineG71) {
        pushLine(`G71 U${formatR(doc)} R${formatR(retract)}`, null, false, op.id);
        pushLine(
          `G71 P${pBlock} Q${pBlock + 999} U-${formatX(allowX)} W${formatZ(allowZ)} F${formatFeed(f)}`,
          null,
          false,
          op.id
        );
        g71IdLineIdx = rawLines.length - 1;
      } else if (useId1LineG71) {
        pushLine(
          `G71 P${pBlock} Q${pBlock + 999} U-${formatX(allowX)} W${formatZ(allowZ)} D${toCannedInt(doc)} F${formatFeed(f)}`,
          null,
          false,
          op.id
        );
        g71IdLineIdx = rawLines.length - 1;
      }

      const emitPocketSliceID = (
        pk: { zRight: number; zLeft: number; rBridge: number; rFloor: number },
        rCutPk: number,
        rPrevPk: number
      ) => {
        const span = findIdPocketZSpanAtRadius(activeIdRough.poly, pk.zRight, pk.zLeft, rCutPk);
        if (!span) return;
        if (isIdRestRough) {
          const activePkSpans = findActiveRestMachiningZSpans(span.zEx, span.zEnt, rCutPk, true, 1.5);
          if (activePkSpans.length === 0) return;
        }
        const prevSpan = findIdPocketZSpanAtRadius(
          activeIdRough.poly,
          pk.zRight,
          pk.zLeft,
          Math.max(pk.rBridge + 0.02, rPrevPk)
        );
        const zRampStart = prevSpan ? Math.max(span.zEnt, prevSpan.zEnt) : span.zEnt;
        const rSafeInside = computeSafeBoreTipR(
          tool.id,
          tool.shank || 12,
          pk.rBridge,
          Math.min(span.zEx, zRampStart),
          retract
        );
        const pInside = { x: rSafeInside * 2, z: zRampStart };
        const pRampStart = { x: Math.max(pk.rBridge, rPrevPk) * 2, z: zRampStart };
        const pPlunge = { x: rCutPk * 2, z: span.zEnt };
        const pFloor = { x: rCutPk * 2, z: span.zEx };
        const rExitInside = Math.max(pk.rBridge, rPrevPk);
        const zExitInside = prevSpan ? Math.min(span.zEx, prevSpan.zEx) : span.zEx;
        const pStepExit = { x: rExitInside * 2, z: zExitInside };
        const pOut = { x: rSafeInside * 2, z: Math.min(zRampStart, zExitInside + retract * 0.5) };

        if (curPos.x * 0.5 > rSafeInside + 0.05) {
          const pDrop = { x: rSafeInside * 2, z: curPos.z };
          const iDrop = addMove(curPos, pDrop, 'RAPID', moveMeta);
          if (!useId2LineG71 && !useId1LineG71) emitRapidLine({ x: pDrop.x }, iDrop, op.id);
          curPos = pDrop;
        }
        const iP0 = addMove(curPos, pInside, 'RAPID', moveMeta);
        if (!useId2LineG71 && !useId1LineG71)
          emitRapidLine({ x: pInside.x, z: pInside.z }, iP0, op.id);
        const iP1 = addMove(pInside, pRampStart, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        if (!useId2LineG71 && !useId1LineG71)
          emitRapidLine({ x: pRampStart.x }, iP1, op.id);
        const iP2 = addMove(pRampStart, pPlunge, 'ROUGH', { ...moveMeta, feed: f * 0.7 });
        if (!useId2LineG71 && !useId1LineG71)
          emitFeedLine({ x: pPlunge.x, z: pPlunge.z, f: f * 0.7 }, iP2, op.id);
        const iP3 = addMove(pPlunge, pFloor, 'ROUGH', { ...moveMeta, feed: f });
        if (!useId2LineG71 && !useId1LineG71)
          emitFeedLine({ z: pFloor.z, f }, iP3, op.id);
        if (Math.hypot(pStepExit.x - pFloor.x, pStepExit.z - pFloor.z) > 0.05) {
          const iP4 = addMove(pFloor, pStepExit, 'ROUGH', { ...moveMeta, feed: f });
          if (!useId2LineG71 && !useId1LineG71)
            emitFeedLine({ x: pStepExit.x, z: pStepExit.z }, iP4, op.id);
          curPos = pStepExit;
        } else {
          curPos = pFloor;
        }
        updateInnerStockSpan(Math.min(span.zEx, zExitInside), Math.max(span.zEnt, zRampStart), rCutPk);
        const iP5 = addMove(curPos, pOut, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        if (!useId2LineG71 && !useId1LineG71)
          emitRapidLine({ x: pOut.x, z: pOut.z }, iP5, op.id);
        curPos = pOut;
      };

      const overallMaxR =
        roughStyle === 'standard'
          ? activeIdRough.poly.reduce((m, p) => Math.max(m, p.r), maxR)
          : maxR;

      let rPass = startBoreR + doc;
      let prevBoreR = startBoreR;
      let mainBoreDone = false;
      let safety = 0;
      while (rPass < overallMaxR + doc * 0.8 && safety < 100) {
        safety++;
        const rLevel = Math.min(overallMaxR, rPass);

        if (!mainBoreDone) {
          const cr = Math.min(maxR, rPass);
          const xPass = cr * 2;
          const zStop = intersectProfileAtRadius(monoBorePoly, cr, true);
          const zScanHi = Math.min(zApp, Math.max(maxIdProfZ + 0.4, currentFrontZ + 0.2));
          const activeSpans = isIdRestRough
            ? findActiveRestMachiningZSpans(zStop, zScanHi, cr, true, 2.0)
            : [{ zStart: zApp, zEnd: zStop }];

          for (const actSpan of activeSpans) {
            const spanZStart = isIdRestRough ? Math.min(zApp, actSpan.zStart + 0.8) : zApp;
            const spanZEnd = actSpan.zEnd;
            if (Math.abs(curPos.z - spanZStart) > 0.05) {
              const safeTransitR = computeSafeBoreTipR(
                tool.id,
                tool.shank || 12,
                Math.min(curPos.x * 0.5, prevBoreR),
                Math.min(curPos.z, spanZStart),
                retract
              );
              if (curPos.x * 0.5 > safeTransitR + 0.05) {
                const pInSafe = { x: safeTransitR * 2, z: curPos.z };
                const iInSafe = addMove(curPos, pInSafe, 'RAPID', moveMeta);
                if (!useId2LineG71 && !useId1LineG71)
                  emitRapidLine({ x: pInSafe.x }, iInSafe, op.id);
                curPos = pInSafe;
              }
              const pShiftZ = { x: curPos.x, z: spanZStart };
              const iShiftZ = addMove(curPos, pShiftZ, 'RAPID', moveMeta);
              if (!useId2LineG71 && !useId1LineG71)
                emitRapidLine({ z: pShiftZ.z }, iShiftZ, op.id);
              curPos = pShiftZ;
            }
            const pIn = { x: xPass, z: spanZStart };
            const pCut = { x: xPass, z: spanZEnd };

            const i1 = addMove(curPos, pIn, 'RAPID', moveMeta);
            if (!useId2LineG71 && !useId1LineG71) emitRapidLine({ x: pIn.x }, i1, op.id);
            const i2 = addMove(pIn, pCut, 'ROUGH', { ...moveMeta, feed: f });
            if (!useId2LineG71 && !useId1LineG71)
              emitFeedLine({ z: pCut.z, f }, i2, op.id);

            updateInnerStockSpan(spanZEnd, isIdRestRough ? spanZStart : zMapMax, cr);

            if (roughStyle === 'standard' && Math.abs(spanZEnd - zStop) < 0.25) {
              const stepPts = traceMonotonicStepProfile(monoBorePoly, cr, prevBoreR, true);
              let stepPrev = pCut;
              if (stepPts.length > 0) {
                const polyForStock = [{ z: pCut.z, r: cr }, ...stepPts];
                for (const sp of stepPts) {
                  const pNext = { x: sp.r * 2, z: sp.z };
                  const iStep = addMove(stepPrev, pNext, 'ROUGH', { ...moveMeta, feed: f });
                  if (!useId2LineG71 && !useId1LineG71) {
                    const dxMoved = Math.abs(pNext.x - stepPrev.x) > 1e-4;
                    const dzMoved = Math.abs(pNext.z - stepPrev.z) > 1e-4;
                    if (dxMoved && dzMoved) {
                      emitFeedLine({ x: pNext.x, z: pNext.z }, iStep, op.id);
                    } else if (dxMoved) {
                      emitFeedLine({ x: pNext.x }, iStep, op.id);
                    } else if (dzMoved) {
                      emitFeedLine({ z: pNext.z }, iStep, op.id);
                    }
                  }
                  if (Math.abs(sp.z - stepPrev.z) > 1e-3 && Math.abs(sp.r * 2 - stepPrev.x) <= 1e-3) {
                    updateInnerStockSpan(sp.z, stepPrev.z, sp.r);
                  }
                  stepPrev = pNext;
                }
                snapStockToPoly(polyForStock, true);
              }
              const safeRetR = computeSafeBoreTipR(
                tool.id,
                tool.shank || 12,
                Math.min(stepPrev.x * 0.5, prevBoreR),
                stepPrev.z,
                retract
              );
              const pRet = { x: safeRetR * 2, z: stepPrev.z + retract };
              const pBack = { x: safeRetR * 2, z: zApp };
              const i3 = addMove(stepPrev, pRet, 'ROUGH', { ...moveMeta, feed: f });
              if (!useId2LineG71 && !useId1LineG71)
                emitFeedLine({ x: pRet.x, z: pRet.z }, i3, op.id);
              const i4 = addMove(pRet, pBack, 'RAPID', moveMeta);
              if (!useId2LineG71 && !useId1LineG71) emitRapidLine({ z: pBack.z }, i4, op.id);
              curPos = pBack;
            } else {
              const safeRetR = computeSafeBoreTipR(tool.id, tool.shank || 12, cr, spanZEnd, retract);
              const pRet = { x: safeRetR * 2, z: spanZEnd + retract };
              const pBack = { x: safeRetR * 2, z: zApp };
              const i3 = addMove(pCut, pRet, 'ROUGH', { ...moveMeta, feed: f });
              if (!useId2LineG71 && !useId1LineG71)
                emitFeedLine({ x: pRet.x, z: pRet.z }, i3, op.id);
              const i4 = addMove(pRet, pBack, 'RAPID', moveMeta);
              if (!useId2LineG71 && !useId1LineG71) emitRapidLine({ z: pBack.z }, i4, op.id);
              curPos = pBack;
            }
          }

          if (activeSpans.length > 0) prevBoreR = cr;
          if (cr >= maxR - 1e-4) mainBoreDone = true;
        }

        if (roughStyle === 'standard' && idPocketSpans.length > 0) {
          const prevLevel = rLevel - doc;
          for (const pk of idPocketSpans) {
            if (rLevel > pk.rBridge + 0.12 && prevLevel < pk.rFloor - 1e-3) {
              const rCutPk = Math.min(pk.rFloor, rLevel);
              const rPrevPk = Math.max(pk.rBridge, prevLevel);
              if (rCutPk - rPrevPk > 0.05) {
                emitPocketSliceID(pk, rCutPk, rPrevPk);
              }
            }
          }
        }

        if (rLevel >= overallMaxR - 1e-4) break;
        rPass += doc;
      }
      if (safety >= 100 && rPass < overallMaxR - 1e-4) reportExpandedPassLimit();

      if (roughStyle === 'pockets_last' && idPocketSpans.length > 0) {
        const pkStep = doc * 0.8;
        for (const pk of idPocketSpans) {
          let rPk = pk.rBridge + pkStep;
          let rPrevPk = pk.rBridge;
          let pkSafety = 0;
          while (rPk <= pk.rFloor + pkStep * 0.85 && pkSafety < 30) {
            pkSafety++;
            const rCutPk = Math.min(pk.rFloor, rPk);
            emitPocketSliceID(pk, rCutPk, rPrevPk);
            rPrevPk = rCutPk;
            if (rCutPk >= pk.rFloor - 1e-3) break;
            rPk += pkStep;
          }
          if (pkSafety >= 30 && rPrevPk < pk.rFloor - 1e-3) reportExpandedPassLimit();
        }
      }

      const isCannedIdG71 = useId2LineG71 || useId1LineG71;
      const g71IdContour = isCannedIdG71 ? idCycleContour : activeIdRough;
      const firstSimId = activeIdRough.segments[0];
      const firstNcId = g71IdContour.segments[0] || firstSimId;

      if (firstSimId && (includeFinishPass || isCannedIdG71)) {
        const firstX = firstNcId.r1 * 2;
        const pContourStart = { x: firstSimId.r1 * 2, z: zApp };
        const iToStart = addMove(curPos, pContourStart, 'RAPID', moveMeta);
        if (isCannedIdG71) {
          if (post.dialect === 'FANUC_0T') {
            consumeXZChanged(firstX);
            pushLine(`N${pBlock} G00 X${formatX(firstX)}${idCycleShape.type2 ? ' W0.' : ''}`, iToStart, true, op.id);
          } else {
            emitRapidLine({ x: firstX, nPrefix: `N${pBlock} ` }, iToStart, op.id, true);
          }
        } else {
          emitRapidLine({ x: firstX, z: zApp }, iToStart, op.id);
        }
        let bNum = pBlock + 10;
        let contourPrev = pContourStart;
        const iFirstZ = addMove(contourPrev, { x: firstSimId.r1 * 2, z: firstSimId.z1 }, 'ROUGH', {
          ...moveMeta,
          feed: f,
        });
        emitFeedLine({ z: firstNcId.z1, f }, iFirstZ, op.id);
        contourPrev = { x: firstSimId.r1 * 2, z: firstSimId.z1 };

        if (isCannedIdG71) {
          activeIdRough.segments.forEach((seg) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, true)
              : null;
            addMove(contourPrev, toPt, 'ROUGH', {
              ...moveMeta,
              feed: f,
              arc: seg.arc,
              collisionOverride: gougeCol,
            });
            contourPrev = toPt;
          });
          g71IdContour.segments.forEach((seg, sIdx) => {
            const isLast = sIdx === g71IdContour.segments.length - 1;
            const nPrefix = isLast ? `N${bNum} ` : '';
            if (isLast) qBlock = bNum;
            pushLine(
              nPrefix + formatProfileMove(seg, f),
              iFirstZ,
              isLast,
              op.id
            );
            bNum += 10;
          });
        } else {
          activeIdRough.segments.forEach((seg) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, true)
              : null;
            const segIdx = addMove(contourPrev, toPt, 'ROUGH', {
              ...moveMeta,
              feed: f,
              arc: seg.arc,
              collisionOverride: gougeCol,
            });
            pushLine(formatProfileMove(seg, f), segIdx, false, op.id);
            contourPrev = toPt;
          });
        }

        snapStockToPoly(activeIdRough.poly, true);

        if (isCannedIdG71) {
          if (g71IdLineIdx >= 0) {
            rawLines[g71IdLineIdx].text = rawLines[g71IdLineIdx].text.replace(
              `Q${pBlock + 999}`,
              `Q${qBlock}`
            );
          }
          lastIdRoughPQ = {
            p: pBlock,
            q: qBlock,
            toolId: tool.id,
            isNominalContour: !op.regionEnabled,
            startExtMm: opStartExt,
            endExtMm: opEndExt,
            extMode: opExtMode,
            profile: g71IdContour,
            feed: f,
          };
          nextPBlock = qBlock + 100;
        }
        if (isCannedIdG71 && post.dialect === 'FANUC_0T') {
          addMove(contourPrev, pApp, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = pApp;
          resetModalWords();
        } else {
          curPos = contourPrev;
        }
      }

      // 2-Step safe bore exit: step radially to safe clearance inside bore, then pull straight out axially in +Z
      const xExitSafe =
        computeSafeBoreTipR(tool.id, tool.shank || 12, curPos.x * 0.5, curPos.z, retract) * 2;
      if (curPos.z < currentFrontZ) {
        const pStepIn = { x: xExitSafe, z: curPos.z };
        const iStepIn = addMove(curPos, pStepIn, 'RAPID', moveMeta);
        emitRapidLine({ x: pStepIn.x }, iStepIn, op.id);
        curPos = pStepIn;
      }
      const pOut = { x: curPos.x, z: clearanceZ };
      const iOut = addMove(curPos, pOut, 'RAPID', moveMeta);
      emitRapidLine({ z: pOut.z }, iOut, op.id);
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(pOut, safeRet, 'RAPID', moveMeta);
      emitRapidLine({ x: safeRet.x }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'ID_FINISH' && opIdSource.segments.length >= 1) {
      const f = op.feed || 0.09;
      const tnrIdMode = op.tnrComp || 'G41';
      const compIdMode = op.tnrCompMode || 'COMPUTER';
      const compensateIdNose = tnrIdMode !== 'NONE';
      const reverseIdNose = tnrIdMode === 'G42';
      const leadInType = op.leadInType || 'NONE';
      const leadOutType = op.leadOutType || 'NONE';
      const leadLen = Math.max(0.25, op.leadLengthMm ?? 1.2);
      const hasCustomIdLeads = leadInType !== 'NONE' || leadOutType !== 'NONE';

      const rawMinBoreR = opIdSource.poly.reduce((m, p) => Math.min(m, p.r), Infinity);
      const rawExtIdFinBase = extendResolvedProfile(
        opIdSource,
        isIdFinishReversed ? opEndExt : opStartExt,
        isIdFinishReversed ? opStartExt : opEndExt,
        opExtMode,
        {
          minR: Math.max(
            (tool.shank || 12) * 0.45,
            Number.isFinite(rawMinBoreR) ? rawMinBoreR * 0.85 : 0
          ),
        }
      );
      const extIdFinBase = op.regionEnabled
        ? clipResolvedProfileToRegion(rawExtIdFinBase, op, true)
        : rawExtIdFinBase;
      if (extIdFinBase.segments.length < 1) {
        residualPolyAfterBlock[op.id] = snapshotResidualPoly();
        continue;
      }
      const minBoreDia = extIdFinBase.poly.reduce((m, p) => Math.min(m, p.r * 2), Infinity);
      const minIdZ = extIdFinBase.poly.reduce((m, p) => Math.min(m, p.z), 0);
      if (Number.isFinite(minBoreDia)) {
        ensurePilotBoreIfUnmachined(minIdZ - 1.0, Math.max(4, minBoreDia * 0.5 - 0.5));
      }
      const finBarMinBoreDia = boringBarMinBoreDia(tool);
      if (Number.isFinite(minBoreDia) && finBarMinBoreDia >= minBoreDia - 0.8) {
        warnings.push({
          level: finBarMinBoreDia >= minBoreDia ? 'error' : 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          z: 0,
          r: minBoreDia * 0.5,
          msg: `Block ${blockCounter} (${op.name}): Finishing boring bar Ø${tool.shank || 12}mm (min bore Ø${finBarMinBoreDia.toFixed(1)}mm) ${finBarMinBoreDia >= minBoreDia ? 'exceeds' : 'leaves tight clearance in'} min bore Ø${minBoreDia.toFixed(1)}mm.`,
          remedy: 'Switch to a smaller boring bar.',
        });
      }

      if (tnrIdMode === 'NONE') {
        warnings.push({
          level: 'caution',
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): Cutter compensation is set to G40 (Cancelled) — boring bar nose radius R${tool.nr}mm is not compensated on tapers, chamfers, or arcs.`,
          remedy: 'Set Cutter Compensation to G41 (Left) for accurate ID bore finishing.',
        });
      } else if (reverseIdNose && !isIdFinishReversed) {
        warnings.push({
          level: 'caution',
          critical: true,
          opId: op.id,
          blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): G42 (Right) selected on right-to-left ID boring — offsets nose radius R${tool.nr}mm in the wrong direction.`,
          remedy: 'Switch Cutter Compensation from G42 to G41 (Left) for standard ID boring.',
        });
      }

      const rawIdFinSafeRes = computeCutterSafeProfile(extIdFinBase, tool, {
        allowX: Math.abs(op.allowX ?? 0),
        allowZ: op.allowZ ?? 0,
        minFreeAngleDeg: minFree,
        gougeProtect: gougeProtectEnabled,
        isIdBore: true,
        turret: post.turret,
        minBoreR: (tool.shank || 12) * 0.45,
        compensateNoseRadius: compensateIdNose,
        reverseNoseComp: isIdFinishReversed ? false : reverseIdNose,
      });
      const rawIdFinSafe = rawIdFinSafeRes.profile;
      if (rawIdFinSafeRes.hasInterference) {
        warnings.push({
          level: gougeProtectEnabled ? 'caution' : 'error',
          opId: op.id,
          blockNumber: blockCounter,
          z: rawIdFinSafeRes.uncutZ,
          r: rawIdFinSafeRes.uncutR,
          msg: gougeProtectEnabled
            ? `Block ${blockCounter} (${op.name}): Boring insert (${tool.insert}, ψ=${psi.toFixed(1)}°, R${tool.nr}mm) may not fit fully into internal relief/pocket at Z${rawIdFinSafeRes.uncutZ.toFixed(1)}mm — estimated remaining area ~${rawIdFinSafeRes.uncutAreaMm2.toFixed(1)} mm². Independently verify the path and tool clearance.`
            : `Block ${blockCounter} (${op.name}): ID CUTTER GOUGE! Boring insert (${tool.insert}, ψ=${psi.toFixed(1)}°) collides with internal bore wall at Z${rawIdFinSafeRes.uncutZ.toFixed(1)}mm!`,
          remedy:
            'Machine narrow internal reliefs with an ID Grooving block or switch to a sharper profiling boring bar.',
        });
      }
      const idFinSafe = isIdFinishReversed
        ? reverseResolvedProfile(rawIdFinSafe)
        : rawIdFinSafe;
      const rawNcIdFin =
        compIdMode === 'CONTROL' && tnrIdMode !== 'NONE'
          ? computeCutterSafeProfile(extIdFinBase, tool, {
              allowX: Math.abs(op.allowX ?? 0),
              allowZ: op.allowZ ?? 0,
              minFreeAngleDeg: minFree,
              gougeProtect: gougeProtectEnabled,
              isIdBore: true,
              turret: post.turret,
              minBoreR: (tool.shank || 12) * 0.45,
              compensateNoseRadius: false,
            }).profile
          : rawIdFinSafe;
      const ncIdFin = isIdFinishReversed
        ? reverseResolvedProfile(rawNcIdFin)
        : rawNcIdFin;

      const firstSim = idFinSafe.segments[0] || extIdFinBase.segments[0];
      const firstNc = ncIdFin.segments[0] || firstSim;
      const lastSim = idFinSafe.segments[idFinSafe.segments.length - 1] || firstSim;
      const lastNc = ncIdFin.segments[ncIdFin.segments.length - 1] || lastSim;
      const safeBarMinR = computeSafeBoreTipR(tool.id, tool.shank || 12, firstSim.r1, minIdZ, 0.8);
      const safeExitBarMinR = computeSafeBoreTipR(tool.id, tool.shank || 12, lastSim.r2, lastSim.z2, 0.8);

      const leadInSim = buildContourLeadInSegment(firstSim, leadInType, leadLen, true, safeBarMinR);
      const leadInNc = buildContourLeadInSegment(firstNc, leadInType, leadLen, true, safeBarMinR);
      const shoulderAheadId =
        currentInnerR[zToBin(lastSim.z2 - leadLen * 0.6)] < lastSim.r2 - 0.15;
      const leadOutSim = buildContourLeadOutSegment(
        lastSim,
        leadOutType,
        leadLen,
        true,
        shoulderAheadId,
        safeExitBarMinR
      );
      const leadOutNc = buildContourLeadOutSegment(
        lastNc,
        leadOutType,
        leadLen,
        true,
        shoulderAheadId,
        safeExitBarMinR
      );

      const entrySimZ = leadInSim ? leadInSim.z1 : firstSim.z1;
      const entrySimR = leadInSim ? leadInSim.r1 : firstSim.r1;
      const entryNcZ = leadInNc ? leadInNc.z1 : firstNc.z1;
      const entryNcR = leadInNc ? leadInNc.r1 : firstNc.r1;

      const zEntryFin = Math.max(2.0, entrySimZ + 1.5, entryNcZ + 1.5);
      const useIdCornerSlowdown = op.cornerSlowdown !== false;
      const idCompCode =
        tnrIdMode === 'G41'
          ? resolvedCodes.comp_left
          : tnrIdMode === 'G42'
          ? resolvedCodes.comp_right
          : '';
      const compOn =
        compIdMode === 'CONTROL' && idCompCode ? `${idCompCode} ` : '';
      const totalFinPasses = 1 + Math.max(0, Math.min(5, op.springPasses ?? 0));
      const canUseIdG70 =
        (supportsFanucBoxCycles ||
          (isCannedActive && post.dialect === 'FANUC_0T' && tnrIdMode === 'NONE' && !useIdCornerSlowdown)) &&
        !op.regionEnabled &&
        !hasCustomIdLeads &&
        lastIdRoughPQ &&
        lastIdRoughPQ.isNominalContour &&
        Math.abs(lastIdRoughPQ.startExtMm - opStartExt) < 1e-4 &&
        Math.abs(lastIdRoughPQ.endExtMm - opEndExt) < 1e-4 &&
        lastIdRoughPQ.extMode === opExtMode &&
        sameProfileSegments(lastIdRoughPQ.profile, ncIdFin) &&
        formatFeed(lastIdRoughPQ.feed) === formatFeed(f) &&
        (post.dialect === 'FANUC_0T' ? tnrIdMode === 'NONE' :
          compIdMode === 'CONTROL' && tnrIdMode !== 'NONE') &&
        Math.abs(op.allowX ?? 0) < 1e-4 &&
        Math.abs(op.allowZ ?? 0) < 1e-4 &&
        op.cycle !== 'STANDALONE';

      for (let passIdx = 0; passIdx < totalFinPasses; passIdx++) {
        const xEntrySafe =
          computeSafeBoreTipR(tool.id, tool.shank || 12, entrySimR, minIdZ, 0.8) * 2;
        const pEntry = { x: xEntrySafe, z: zEntryFin };
        const iEntry = addMove(curPos, pEntry, 'RAPID', moveMeta);
        emitRapidLine({ x: xEntrySafe, z: zEntryFin }, iEntry, op.id);

        if (passIdx === 0 && canUseIdG70 && lastIdRoughPQ) {
          const pStart = { x: firstSim.r1 * 2, z: firstSim.z1 };
          const iStart = addMove(pEntry, pStart, 'FINISH', { ...moveMeta, feed: f });
          pushLine(
            `${compOn}G70 P${lastIdRoughPQ.p} Q${lastIdRoughPQ.q} F${formatFeed(f)}`,
            iStart,
            false,
            op.id
          );
          let prev = pStart;
          idFinSafe.segments.forEach((seg) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, true)
              : null;
            addMove(prev, toPt, 'FINISH', {
              ...moveMeta,
              feed: f,
              arc: seg.arc,
              collisionOverride: gougeCol,
            });
            prev = toPt;
          });
          // G70 returns to the cycle start; the controller's return trajectory is approximated.
          addMove(prev, pEntry, 'RAPID', moveMeta);
          curPos = pEntry;
        } else {
          const pStart = { x: entrySimR * 2, z: entrySimZ };
          const iStart = addMove(pEntry, pStart, 'FINISH', { ...moveMeta, feed: f });
          emitFeedLine(
            { x: entryNcR * 2, z: entryNcZ, f, prefix: compOn.trim() || undefined },
            iStart,
            op.id
          );
          let prev = pStart;
          if (leadInSim && leadInNc) {
            const pAfterLead = { x: leadInSim.r2 * 2, z: leadInSim.z2 };
            const iLeadIn = addMove(prev, pAfterLead, 'FINISH', {
              ...moveMeta,
              feed: f,
              arc: leadInSim.arc,
            });
            pushLine(formatProfileMove(leadInNc, f), iLeadIn, false, op.id);
            prev = pAfterLead;
          }
          idFinSafe.segments.forEach((seg, sIdx) => {
            const toPt = { x: seg.r2 * 2, z: seg.z2 };
            const gougeCol = !gougeProtectEnabled
              ? detectSegmentFlankGouge(seg, tool, post.turret, minFree, true)
              : null;
            const arcFactor = useIdCornerSlowdown
              ? computeConcaveArcFeedFactor(seg, tool.nr || 0.4, true)
              : 1.0;
            const segFeed =
              arcFactor < 0.99
                ? Number(Math.max(0.025, f * arcFactor).toFixed(3))
                : f;
            const nextSeg = idFinSafe.segments[sIdx + 1];
            const ncSeg = ncIdFin.segments[sIdx];
            const splitPreCorner =
              useIdCornerSlowdown &&
              compIdMode !== 'CONTROL' &&
              ncSeg &&
              !ncSeg.arc &&
              isSharpConcaveCornerAfter(seg, nextSeg, true);

            if (splitPreCorner && ncSeg) {
              const segLen = Math.hypot(seg.z2 - seg.z1, seg.r2 - seg.r1);
              const rampLen = Math.min(1.5, segLen * 0.35);
              const splitFrac = Math.max(0.2, (segLen - rampLen) / Math.max(1e-4, segLen));
              const midSim = {
                x: (seg.r1 + (seg.r2 - seg.r1) * splitFrac) * 2,
                z: seg.z1 + (seg.z2 - seg.z1) * splitFrac,
              };
              const midNcSeg: ResolvedProfileSegment = {
                z1: ncSeg.z1,
                r1: ncSeg.r1,
                z2: ncSeg.z1 + (ncSeg.z2 - ncSeg.z1) * splitFrac,
                r2: ncSeg.r1 + (ncSeg.r2 - ncSeg.r1) * splitFrac,
                type: 'LINE',
              };
              const endNcSeg: ResolvedProfileSegment = {
                z1: midNcSeg.z2,
                r1: midNcSeg.r2,
                z2: ncSeg.z2,
                r2: ncSeg.r2,
                type: 'LINE',
              };
              const slowFeed = Number(Math.max(0.025, segFeed * 0.62).toFixed(3));
              const iMain = addMove(prev, midSim, 'FINISH', {
                ...moveMeta,
                feed: segFeed,
                collisionOverride: gougeCol,
              });
              pushLine(formatProfileMove(midNcSeg, segFeed), iMain, false, op.id);
              const iSlow = addMove(midSim, toPt, 'FINISH', {
                ...moveMeta,
                feed: slowFeed,
                collisionOverride: gougeCol,
              });
              pushLine(formatProfileMove(endNcSeg, slowFeed), iSlow, false, op.id);
            } else {
              const iSeg = addMove(prev, toPt, 'FINISH', {
                ...moveMeta,
                feed: segFeed,
                arc: seg.arc,
                collisionOverride: gougeCol,
              });
              if (ncSeg) {
                pushLine(formatProfileMove(ncSeg, segFeed), iSeg, false, op.id);
              }
            }
            prev = toPt;
          });
          for (let k = idFinSafe.segments.length; k < ncIdFin.segments.length; k++) {
            pushLine(formatProfileMove(ncIdFin.segments[k], f), iStart, false, op.id);
          }
          if (leadOutSim && leadOutNc) {
            const pLeadOutEnd = { x: leadOutSim.r2 * 2, z: leadOutSim.z2 };
            const iLeadOut = addMove(prev, pLeadOutEnd, 'FINISH', {
              ...moveMeta,
              feed: f,
              arc: leadOutSim.arc,
            });
            pushLine(formatProfileMove(leadOutNc, f), iLeadOut, false, op.id);
            prev = pLeadOutEnd;
          }
          curPos = prev;
        }
        snapStockToPoly(idFinSafe.poly, true);
        if (passIdx < totalFinPasses - 1) {
          const xExitPass =
            computeSafeBoreTipR(tool.id, tool.shank || 12, curPos.x * 0.5, curPos.z, 0.8) * 2;
          const iSpringIn = addMove(curPos, { x: xExitPass, z: curPos.z }, 'RAPID', moveMeta);
          emitRapidLine(
            { x: xExitPass, prefix: compOn ? resolvedCodes.comp_off : undefined },
            iSpringIn,
            op.id
          );
          const iSpringOut = addMove({ x: xExitPass, z: curPos.z }, { x: xExitPass, z: zEntryFin }, 'RAPID', moveMeta);
          emitRapidLine({ z: zEntryFin }, iSpringOut, op.id);
          curPos = { x: xExitPass, z: zEntryFin };
        }
      }

      const xSafeExit =
        computeSafeBoreTipR(tool.id, tool.shank || 12, curPos.x * 0.5, curPos.z, 0.8) * 2;
      const pStepDown = { x: xSafeExit, z: curPos.z };
      const iStepDown = addMove(curPos, pStepDown, 'RAPID', moveMeta);
      emitRapidLine(
        { x: pStepDown.x, prefix: compOn ? resolvedCodes.comp_off : undefined },
        iStepDown,
        op.id
      );
      const pSafeOut = { x: xSafeExit, z: clearanceZ };
      const iSafeOut = addMove(pStepDown, pSafeOut, 'RAPID', moveMeta);
      emitRapidLine({ z: pSafeOut.z }, iSafeOut, op.id);
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove(pSafeOut, safeRet, 'RAPID', moveMeta);
      emitRapidLine({ x: safeRet.x }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'PART_OFF') {
      const wTool = Math.max(0.5, tool.ic || 3.0);
      const zCut = extMirrorsZ ? (op.zCut ?? -stock.length) : (op.zCut ?? -stock.length) - wTool;
      const [pLo, pHi] = extMirrorsZ ? [zCut - wTool, zCut] : [zCut, zCut + wTool];
      const offsetZ = (tool.holderGeometry?.insertOffsetZMm ?? 0) - (tool.holderGeometry?.tipOffsetZMm ?? 0);
      const offsetR = (tool.holderGeometry?.insertOffsetRMm ?? 0) - (tool.holderGeometry?.tipOffsetRMm ?? 0);
      const cornerR = Math.min(tool.nr > 0 ? tool.nr : 0.8, wTool * 0.32);
      const cutInnerR = ipwCols.map((col, b) =>
        binToZ(b) >= Math.max(pLo, pLo + offsetZ + cornerR) &&
        binToZ(b) <= Math.min(pHi, pHi + offsetZ - cornerR) && col.length > 0
          ? col[0].r0 : null
      );
      const hadMaterialBehind = ipwCols.some((col, b) => binToZ(b) < pLo && col.length > 0);
      const hadMaterialAhead = ipwCols.some((col, b) => binToZ(b) > pHi && col.length > 0);
      let separated = false;
      const separateCutoff = (segmentIndex: number) => {
        if (separated || !hadMaterialBehind || !hadMaterialAhead) return;
        const cutRadius = Math.max(0, segments[segmentIndex].to.x * 0.5 + offsetR);
        const splitBin = ipwCols.findIndex((col, b) =>
          cutInnerR[b] !== null && cutRadius <= cutInnerR[b]! + 1e-6 && col.length === 0
        );
        if (splitBin < 0) return;
        const splitZ = binToZ(splitBin);
        segments[segmentIndex].partOffSeparation = { z: splitZ };
        for (let b = 0; b < numBins; b++) {
          if (binToZ(b) > splitZ) {
            ipwCols[b] = [];
            syncOuterInnerFromCol(b);
          }
        }
        currentFrontZ = Math.min(currentFrontZ, splitZ);
        separated = true;
      };
      const xRim = op.startDia ?? stock.od;
      const xStart = xRim + 2.0;
      const xEnd = op.endDia ?? -1.0;
      const peck = Math.max(0.4, op.peck || 2.5);
      const dwell = Math.max(0, op.dwell ?? 0.2);
      const cornerBreak = Math.max(0, op.cornerBreakMm ?? 0);
      const slowdownDia = Math.max(0, op.centerSlowdownDiaMm ?? 0);
      const slowdownRpm = Math.max(150, Math.round(op.centerSlowdownRpm ?? 900));
      const useSlowdown = slowdownDia > 0 && slowdownDia > xEnd + 0.2;
      const usePartG75 = supportsFanucBoxCycles && post.dialect !== 'FANUC_0T' && !useSlowdown;
      const f = op.feed || 0.07;
      const fanuc0tPart = isCannedActive && post.dialect === 'FANUC_0T' &&
        !hasCustomConcept('grooving_cycle') && !useSlowdown && cornerBreak <= 0.02 &&
        dwell === 0 && xEnd < xStart && toCannedInt(peck) > 0 &&
        Math.ceil((xStart - xEnd) / (peck * 2)) <= 100;
      if (isCannedActive && post.dialect === 'FANUC_0T' && !fanuc0tPart) {
        warnings.push({ level: 'caution', opId: op.id, blockNumber: blockCounter,
          msg: `Block ${blockCounter} (${op.name}): FANUC 0T G75 cannot represent the requested dwell, slowdown, chamfer, custom cycle, or geometry; using expanded moves.` });
      }

      const pApp = { x: xStart, z: zCut };
      const iApp = addMove(curPos, pApp, 'RAPID', moveMeta);
      emitRapidLine({ x: pApp.x, z: pApp.z }, iApp, op.id);
      curPos = pApp;

      // Optional Back-Edge Corner Chamfer before full parting cutoff (full NC + simulation sequence)
      if (cornerBreak > 0.02) {
        const xChamferDepth = Math.max(xEnd, xRim - cornerBreak * 2.2);
        const pChPlunge = { x: xChamferDepth, z: zCut };
        const pChRet = { x: xStart, z: zCut };
        const pChStartZ = { x: xStart, z: zCut + cornerBreak };
        const pChEntry = { x: xRim, z: zCut + cornerBreak };
        const pChEnd = { x: xChamferDepth, z: zCut };
        const iCp = addMove(curPos, pChPlunge, 'GROOVE', { ...moveMeta, feed: f });
        emitFeedLine({ x: pChPlunge.x, f }, iCp, op.id);
        updateOuterStockSpan(pLo, pHi, Math.max(0, xChamferDepth * 0.5));
        separateCutoff(iCp);
        const iCr = addMove(pChPlunge, pChRet, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
        emitRapidLine({ x: pChRet.x }, iCr, op.id);
        const iCs = addMove(pChRet, pChStartZ, 'RAPID', moveMeta);
        emitRapidLine({ z: pChStartZ.z }, iCs, op.id);
        const iCe = addMove(pChStartZ, pChEntry, 'GROOVE', { ...moveMeta, feed: f });
        emitFeedLine({ x: pChEntry.x, f }, iCe, op.id);
        const iCh = addMove(pChEntry, pChEnd, 'GROOVE', { ...moveMeta, feed: f });
        emitFeedLine({ x: pChEnd.x, z: pChEnd.z, f }, iCh, op.id);
        curPos = pChEnd;
      }

      let activePartMeta = moveMeta;
      if (fanuc0tPart) {
        const cyclePeck = toCannedInt(peck) * (post.units === 'INCH' ? 0.00254 : 0.001);
        const retract = Math.min(toCannedInt(peck), post.units === 'INCH' ? 200 : 500) *
          (post.units === 'INCH' ? 0.00254 : 0.001);
        pushLine(`G75 R${formatR(retract)}`, null, false, op.id);
        const cycleIdx = rawLines.length;
        pushLine(`G75 X${formatX(xEnd)} P${toCannedInt(peck)} F${formatFeed(f)}`, segments.length, false, op.id);
        let x = xStart;
        while (x > xEnd + 1e-9) {
          const next = Math.max(xEnd, x - cyclePeck * 2);
          const iCut = addMove(curPos, { x: next, z: zCut }, 'GROOVE', { ...moveMeta, feed: f });
          updateOuterStockSpan(pLo, pHi, Math.max(0, next * 0.5));
          separateCutoff(iCut);
          const back = { x: next > xEnd + 1e-9 ? Math.min(xStart, next + retract * 2) : xStart, z: zCut };
          addMove({ x: next, z: zCut }, back, 'RAPID', { ...moveMeta, skipStockRapidCheck: true });
          curPos = back;
          x = next;
        }
        const segIdx = rawLines[cycleIdx]?.segIdx;
        if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = cycleIdx;
      } else {
      let g75PartIdx = -1;
      if (usePartG75) {
        if (hasCustomConcept('grooving_cycle')) {
          const grvLines = renderConceptLines(post.concepts!.grooving_cycle, {
            X: formatX(Math.max(0, xEnd)),
            Z: formatZ(zCut),
            R: formatR(0.5),
            F: formatFeed(f),
            'groove peck um': String(toCannedInt(peck)),
            'groove step um': '',
          });
          g75PartIdx = rawLines.length + Math.max(0, grvLines.length - 1);
          grvLines.forEach((l, li) =>
            pushLine(l, li === grvLines.length - 1 ? segments.length : null, false, op.id)
          );
        } else {
          pushLine(`G75 R${formatR(0.5)}`, null, false, op.id);
          g75PartIdx = rawLines.length;
          pushLine(
            `G75 X${formatX(Math.max(0, xEnd))} Z${formatZ(zCut)} P${toCannedInt(peck)} F${formatFeed(f)}`,
            segments.length,
            false,
            op.id
          );
        }
      }

      let xc = curPos.x > xRim ? xRim : curPos.x;
      let slowdownEmitted = false;
      let activePartFeed = f;
      let safety = 0;
      while (xc > xEnd + 0.01 && safety < 100) {
        safety++;
        let nextX = Math.max(xEnd, xc - peck * 2);
        if (useSlowdown && !slowdownEmitted && xc > slowdownDia + 0.05 && nextX < slowdownDia) {
          nextX = slowdownDia;
        }
        if (useSlowdown && !slowdownEmitted && xc <= slowdownDia + 0.05) {
          slowdownEmitted = true;
          activePartMeta = { ...moveMeta, rpm: slowdownRpm, cssMMin: undefined };
          activeBlockRpm = slowdownRpm;
          activePartFeed = Math.max(0.03, Number((f * 0.65).toFixed(3)));
          pushLine(
            `${resolvedCodes.rpm} S${slowdownRpm} ${activeSpindleCode} (CENTERLINE SLOWDOWN)`,
            null,
            false,
            op.id
          );
        }

        const iPl = addMove(curPos, { x: nextX, z: zCut }, 'GROOVE', {
          ...activePartMeta,
          feed: activePartFeed,
        });
        updateOuterStockSpan(pLo, pHi, Math.max(0, nextX * 0.5));
        separateCutoff(iPl);
        if (!usePartG75)
          emitFeedLine({ x: nextX, f: activePartFeed }, iPl, op.id);
        if (nextX <= xEnd + 0.01 && dwell > 0) {
          segments[iPl].duration += dwell;
          if (!usePartG75) pushLine(`G04 X${dwell.toFixed(2)}`, null, false, op.id);
        }
        if (nextX > xEnd + 0.01) {
          const retX = Math.min(xStart, nextX + 1.2);
          const iRel = addMove(
            { x: nextX, z: zCut },
            { x: retX, z: zCut },
            'RAPID',
            { ...activePartMeta, skipStockRapidCheck: true }
          );
          if (!usePartG75) emitRapidLine({ x: retX }, iRel, op.id);
          curPos = { x: retX, z: zCut };
        } else {
          curPos = { x: nextX, z: zCut };
        }
        xc = nextX;
      }
      if (xc > xEnd + 0.01) reportExpandedPassLimit();
      if (g75PartIdx >= 0) {
        const segIdx = rawLines[g75PartIdx]?.segIdx;
        if (segIdx != null && segments[segIdx]) segments[segIdx].gcodeIdx = g75PartIdx;
      }
      }

      const iOut = addMove(
        curPos,
        { x: clearanceX, z: zCut },
        'RAPID',
        { ...activePartMeta, skipStockRapidCheck: true }
      );
      emitRapidLine({ x: clearanceX }, iOut, op.id);
      const safeRet = { x: clearanceX, z: clearanceZ };
      const iRet = addMove({ x: clearanceX, z: zCut }, safeRet, 'RAPID', activePartMeta);
      emitRapidLine({ z: safeRet.z }, iRet, op.id);
      curPos = safeRet;
    } else if (op.type === 'CUSTOM_PATH') {
      const f = op.feed || 0.18;
      const customMoves = op.customMoves || [
        { id: 'm1', kind: 'RAPID', x: stock.od + 4, z: 2 },
        { id: 'm2', kind: 'FEED', x: stock.od - 4, z: -15 },
        { id: 'm3', kind: 'RAPID', x: stock.od + 6, z: 5 },
      ];
      for (const mv of customMoves) {
        if (mv.kind === 'DWELL') {
          const dwellSec = Math.max(0.05, mv.dwellSec || 0.5);
          if (segments.length > 0) {
            segments[segments.length - 1].duration += dwellSec;
          }
          pushLine(`G04 X${dwellSec.toFixed(2)}`, null, false, op.id);
        } else if (mv.kind === 'RAPID') {
          const iM = addMove(curPos, { x: mv.x, z: mv.z }, 'RAPID', moveMeta);
          emitRapidLine({ x: mv.x, z: mv.z }, iM, op.id);
          curPos = { x: mv.x, z: mv.z };
        } else if (mv.kind === 'CW' || mv.kind === 'CCW') {
          const chord = Math.hypot(mv.z - curPos.z, (mv.x - curPos.x) * 0.5);
          const arcR = Math.max(chord * 0.501, mv.r || Math.max(2, chord * 0.75));
          const arcGeom = solveArcCenter(
            curPos.z,
            curPos.x * 0.5,
            mv.z,
            mv.x * 0.5,
            arcR,
            mv.kind
          );
          const iM = addMove(curPos, { x: mv.x, z: mv.z }, 'FEED', {
            ...moveMeta,
            feed: f,
            arc: arcGeom || undefined,
          });
          emitArcMoveLine(
            {
              xStart: curPos.x,
              zStart: curPos.z,
              xEnd: mv.x,
              zEnd: mv.z,
              arc: arcGeom,
              rFallback: arcR,
              dir2D: mv.kind,
              f,
            },
            iM,
            op.id
          );
          curPos = { x: mv.x, z: mv.z };
        } else {
          const iM = addMove(curPos, { x: mv.x, z: mv.z }, 'FEED', { ...moveMeta, feed: f });
          emitFeedLine({ x: mv.x, z: mv.z, f, xStart: curPos.x, zStart: curPos.z }, iM, op.id);
          curPos = { x: mv.x, z: mv.z };
        }
      }
    }

    residualPolyAfterBlock[op.id] = snapshotResidualPoly();
  }

  // Compute program stats first so <estimated time> ({EST_TIME}) resolves accurately before hooks
  let totalDur = 0;
  let totalPathLen = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let peakPowerKw = 0;
  let peakLoadPct = 0;
  let peakMrrCm3Min = 0;
  segments.forEach((s) => {
    totalDur += s.duration;
    totalPathLen += dist2D(s.from.z, s.from.x * 0.5, s.to.z, s.to.x * 0.5);
    minX = Math.min(minX, s.from.x, s.to.x);
    maxX = Math.max(maxX, s.from.x, s.to.x);
    minZ = Math.min(minZ, s.from.z, s.to.z);
    maxZ = Math.max(maxZ, s.from.z, s.to.z);
    if ((s.powerKw ?? 0) > peakPowerKw) peakPowerKw = s.powerKw ?? 0;
    if ((s.spindleLoadPct ?? 0) > peakLoadPct) peakLoadPct = s.spindleLoadPct ?? 0;
    if ((s.mrrCm3Min ?? 0) > peakMrrCm3Min) peakMrrCm3Min = s.mrrCm3Min ?? 0;
  });

  const estMin = Math.floor(totalDur / 60);
  const estSec = Math.round(totalDur) % 60;
  const estTimeStr = `${estMin}M ${String(estSec).padStart(2, '0')}S`;

  // Emit Footer (honoring Post Editor [footer] concept and [codes] overrides)
  if (hasCustomConcept('footer')) {
    renderConceptLines(post.concepts!.footer, {}).forEach((l) => pushLine(l));
  } else {
    post.footer
      .replace(/\{XHOME\}/g, formatX(changeX))
      .replace(/\{ZHOME\}/g, formatZ(changeZ))
      .split('\n')
      .forEach((l) => {
        let line = l.trim();
        if (!line) return;
        if (resolvedCodes.coolant_off && resolvedCodes.coolant_off !== 'M09') {
          line = line.replace(/\bM0?9\b/g, resolvedCodes.coolant_off);
        }
        if (resolvedCodes.spindle_stop && resolvedCodes.spindle_stop !== 'M05') {
          line = line.replace(/\bM0?5\b/g, resolvedCodes.spindle_stop);
        }
        if (resolvedCodes.program_end && resolvedCodes.program_end !== 'M30') {
          line = line.replace(/\bM30\b/g, resolvedCodes.program_end);
        }
        pushLine(line);
      });
  }

  // Sequence Numbers & Concept Token Finalization ({EST_TIME} & {N_CUR})
  const nStepVal = Number(post.nStep) || 0;
  let nCur = nStepVal;
  const pqMap = new Map<number, number>();
  let fallbackUnnumberedId = 100;

  let processed = rawLines.map((item) => {
    let txt = item.text.replace(/\{EST_TIME\}/g, estTimeStr);
    if (txt.includes('{N_CUR}')) {
      const nVal = nStepVal > 0 ? `N${nCur}` : '';
      if (nStepVal > 0) nCur += nStepVal;
      txt = txt.replace(/\{N_CUR\}/g, nVal).replace(/\s+/g, ' ').trim();
    }
    const isCtrl =
      txt.startsWith('%') ||
      txt.startsWith('O') ||
      txt.startsWith('(') ||
      txt.startsWith('[') ||
      txt.startsWith(';');
    const taggedMatch = item.forceN ? txt.match(/^N(\d+)\s+(.*)$/) : null;

    if (taggedMatch) {
      const tokenNum = parseInt(taggedMatch[1], 10);
      if (nStepVal > 0) {
        pqMap.set(tokenNum, nCur);
        txt = `N${nCur} ${taggedMatch[2]}`;
        nCur += nStepVal;
      } else {
        const cleanNum = fallbackUnnumberedId;
        fallbackUnnumberedId += 10;
        pqMap.set(tokenNum, cleanNum);
        txt = `N${cleanNum} ${taggedMatch[2]}`;
      }
    } else if (nStepVal > 0 && !isCtrl && !/^N\d+\s/.test(txt)) {
      txt = `N${nCur} ${txt}`;
      nCur += nStepVal;
    } else {
      const m = txt.match(/^N(\d+)\s/);
      if (m) {
        const num = parseInt(m[1], 10);
        if (num >= nCur && nStepVal > 0) nCur = num + nStepVal;
      }
    }
    return { ...item, text: txt };
  });

  if (pqMap.size > 0) {
    processed = processed.map((item) => ({
      ...item,
      text: /\bG7[0123]\b/i.test(item.text)
        ? item.text.replace(/\b([PQ])(\d+)\b/g, (_m, prefix: string, idStr: string) => {
            const mapped = pqMap.get(parseInt(idStr, 10));
            return mapped !== undefined ? `${prefix}${mapped}` : `${prefix}${idStr}`;
          })
        : item.text,
    }));
  }

  // Custom JS Hook (gated when untrusted imported file script awaits approval)
  let hookError: string | null = null;
  if (options?.skipCustomScript) {
    if ((post.script || '').trim()) {
      hookError = 'Custom JS Post Hook blocked pending user approval.';
      warnings.push({
        level: 'caution',
        critical: true,
        msg: 'Imported project includes a custom JavaScript postprocessor hook that is currently disabled for safety until approved.',
        remedy: 'Review the hook in Postprocessor Settings or click Approve & Run Hook.',
      });
    }
  } else {
    try {
      const hookFn = new Function(
        'lines',
        'ctx',
        `${post.script}
const mapped = [];
for (let i = 0; i < lines.length; i++) {
  const item = lines[i];
  if (typeof onBlock === 'function') {
    const out = onBlock(item.text, ctx);
    if (out === null || out === '') continue;
    mapped.push({ ...item, text: String(out ?? item.text) });
  } else {
    mapped.push(item);
  }
}
if (typeof onPostEnd === 'function') {
  const res = onPostEnd(mapped.map((x) => x.text), ctx);
  if (Array.isArray(res)) {
    return res.map((txt, idx) => {
      const base = mapped[idx] || { segIdx: null };
      return { ...base, text: String(txt) };
    });
  }
}
return mapped;`
      );
      processed = hookFn(processed, {
        post,
        stock,
        tools,
        ops,
        units: post.units,
        xMode: post.xMode,
        turret: post.turret,
      });
    } catch (err) {
      hookError = err instanceof Error ? err.message : String(err);
    }
  }

  if (post.dialect === 'FANUC_0T') {
    const sequenceCounts = new Map<number, number>();
    const sequencePositions = new Map<number, number>();
    for (const [index, line] of processed.entries()) {
      const match = line.text.match(/^\s*N(\d+)(?=\s|[A-Z(]|$)/i);
      if (!match) continue;
      const number = Number(match[1]);
      sequenceCounts.set(number, (sequenceCounts.get(number) || 0) + 1);
      sequencePositions.set(number, index);
    }
    if ([...sequenceCounts.keys()].some((number) => number < 1 || number > 9999)) {
      warnings.push({
        level: 'error',
        msg: 'FANUC 0T sequence numbers must be in the manual’s 1–9999 range.',
        remedy: 'Reduce the N-step or turn off automatic sequence numbering.',
      });
    }
    for (const [index, line] of processed.entries()) {
      const code = line.text.replace(/\([^)]*\)/g, '').split(';')[0];
      if (!/\bG7[0123]\b/i.test(code)) continue;
      const p = code.match(/\bP(\d+)\b/i);
      const q = code.match(/\bQ(\d+)\b/i);
      if (!p && !q) continue;
      const pNum = p ? Number(p[1]) : -1;
      const qNum = q ? Number(q[1]) : -1;
      const pPos = sequencePositions.get(pNum) ?? -1;
      const qPos = sequencePositions.get(qNum) ?? -1;
      if (!p || !q || sequenceCounts.get(pNum) !== 1 || sequenceCounts.get(qNum) !== 1 ||
          pPos >= qPos || (/\bG7[123]\b/i.test(code) && pPos <= index)) {
        warnings.push({
          level: 'error',
          opId: line.opId,
          msg: 'FANUC 0T G70/G71/G72/G73 P and Q must each reference a unique sequence number.',
          remedy: 'Remove duplicate or missing sequence numbers and review custom post templates and hooks.',
        });
      }
    }
  }

  return {
    lines: processed,
    segments,
    warnings: warnings.filter((warning) => warning.level === 'error' || warning.critical),
    cycleFallbackReasons,
    residualPolyAfterBlock,
    stats: {
      timeSec: totalDur,
      minX: isFinite(minX) ? minX : 0,
      maxX: isFinite(maxX) ? maxX : 0,
      minZ: isFinite(minZ) ? minZ : 0,
      maxZ: isFinite(maxZ) ? maxZ : 0,
      pathLengthMm: Math.round(totalPathLen),
      peakPowerKw,
      peakLoadPct,
      peakMrrCm3Min,
    },
    hookError,
  };
}
