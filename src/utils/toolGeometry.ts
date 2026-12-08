import {
  doesExternalToolMirrorZ,
  doesIdToolBackBore,
  INSERT_POINT_ANGLES,
} from '../data/presets';
import { IsoTool } from '../types/cam';

export interface Vec2D {
  z: number; // Axial Z coordinate relative to cutting tip (0,0); +z is right (toward turret/tailstock), -z is left (toward chuck)
  r: number; // Radial X/2 coordinate relative to cutting tip (0,0); +r is radially outward (up), -r is radially inward (down)
}

export function findBackTurningSegments(
  poly: Vec2D[],
  tool: IsoTool | undefined,
  turret: 'REAR' | 'FRONT',
  minFreeAngleDeg = 2
): Array<{ z: number; angle: number }> {
  if (!tool || tool.category !== 'OD_TURN' || doesExternalToolMirrorZ(tool, turret)) return [];
  const clearance = Math.max(0, resolveToolNoseGeometry(tool, turret).rightFlankDeg - minFreeAngleDeg);
  const result: Array<{ z: number; angle: number }> = [];
  let zStart = 0;
  let rStart = 0;
  let zEnd = 0;
  let rEnd = 0;
  let active = false;
  const flush = () => {
    const dz = zStart - zEnd;
    const drop = rStart - rEnd;
    if (active && drop >= 0.1 && dz >= -0.01) {
      const angle = Math.atan2(drop, Math.max(0, dz)) * 180 / Math.PI;
      if (angle > clearance + 0.5) result.push({ z: zEnd, angle });
    }
    active = false;
  };
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1];
    const b = poly[i];
    const dz = a.z - b.z;
    const drop = a.r - b.r;
    const angle = Math.atan2(Math.max(0, drop), Math.max(0, dz)) * 180 / Math.PI;
    if (dz >= -0.01 && drop > 1e-6 && angle > clearance + 0.5) {
      if (!active) { zStart = a.z; rStart = a.r; active = true; }
      zEnd = b.z; rEnd = b.r;
    } else {
      flush();
    }
  }
  flush();
  return result;
}

export interface Tool2DProfile {
  category: IsoTool['category'];
  insertPolygon: Vec2D[];
  extraInsertPolygons?: Vec2D[][];
  shimPolygon?: Vec2D[];
  holderPolygon: Vec2D[];
  holderBodyPolygon?: Vec2D[];
  screwCenter?: Vec2D;
  extraScrewCenters?: Vec2D[];
  screwRadius?: number;
  noseRadius: number;
  leadAngleDeg: number;
  trailAngleDeg: number;
  clearanceDeg: number;
}

export function nominalIsoInsertThickness(insertCode: string): number | undefined {
  const match = insertCode.trim().toUpperCase().match(/^[CDVTSWR][A-Z]{3}\s*\d{2}(\d{2}|T[13])\d{2}/);
  if (!match) return undefined;
  const thicknesses: Record<string, number> = {
    '01': 1.59, T1: 1.98, '02': 2.38, '03': 3.18, T3: 3.97, '04': 4.76, '06': 6.35,
  };
  return thicknesses[match[1]];
}

/**
 * Round the corners of a closed 2D polygon in (z, r) space so inserts have realistic nose & corner radii.
 */
export function roundPolygonCorners(
  pts: Vec2D[],
  radii: number[],
  segmentsPerCorner = 6
): Vec2D[] {
  const n = pts.length;
  if (n < 3) return pts;
  const out: Vec2D[] = [];

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const r = radii[i] ?? 0;

    const v1z = prev.z - curr.z;
    const v1r = prev.r - curr.r;
    const len1 = Math.hypot(v1z, v1r);

    const v2z = next.z - curr.z;
    const v2r = next.r - curr.r;
    const len2 = Math.hypot(v2z, v2r);

    if (r <= 0 || len1 < 1e-4 || len2 < 1e-4) {
      out.push({ z: curr.z, r: curr.r });
      continue;
    }

    const u1z = v1z / len1;
    const u1r = v1r / len1;
    const u2z = v2z / len2;
    const u2r = v2r / len2;

    const dot = Math.max(-0.999, Math.min(0.999, u1z * u2z + u1r * u2r));
    const halfAngle = Math.acos(dot) * 0.5;
    const tanHalf = Math.tan(halfAngle);
    if (tanHalf < 1e-3) {
      out.push({ z: curr.z, r: curr.r });
      continue;
    }

    const maxTrim = Math.min(len1, len2) * 0.38;
    const trim = Math.min(r / tanHalf, maxTrim);
    const actualR = trim * tanHalf;

    // Bisector unit vector pointing into corner interior
    const bisZ = u1z + u2z;
    const bisR = u1r + u2r;
    const bisLen = Math.hypot(bisZ, bisR);
    if (bisLen < 1e-4) {
      out.push({ z: curr.z, r: curr.r });
      continue;
    }
    const centerDist = actualR / Math.sin(halfAngle);
    const cz = curr.z + (bisZ / bisLen) * centerDist;
    const cr = curr.r + (bisR / bisLen) * centerDist;

    const startZ = curr.z + u1z * trim;
    const startR = curr.r + u1r * trim;
    const endZ = curr.z + u2z * trim;
    const endR = curr.r + u2r * trim;

    const a0 = Math.atan2(startR - cr, startZ - cz);
    let a1 = Math.atan2(endR - cr, endZ - cz);
    let diff = a1 - a0;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    a1 = a0 + diff;

    for (let s = 0; s <= segmentsPerCorner; s++) {
      const a = a0 + diff * (s / segmentsPerCorner);
      out.push({
        z: cz + Math.cos(a) * actualR,
        r: cr + Math.sin(a) * actualR,
      });
    }
  }

  return out;
}

function mirrorToolProfileZ(profile: Tool2DProfile): Tool2DProfile {
  const mirrorPts = (pts?: Vec2D[]) => pts?.map((p) => ({ z: -p.z, r: p.r }));
  return {
    ...profile,
    insertPolygon: profile.insertPolygon.map((p) => ({ z: -p.z, r: p.r })),
    shimPolygon: mirrorPts(profile.shimPolygon),
    holderPolygon: profile.holderPolygon.map((p) => ({ z: -p.z, r: p.r })),
    holderBodyPolygon: mirrorPts(profile.holderBodyPolygon),
    screwCenter: profile.screwCenter
      ? { z: -profile.screwCenter.z, r: profile.screwCenter.r }
      : undefined,
    extraScrewCenters: profile.extraScrewCenters?.map((sc) => ({ z: -sc.z, r: sc.r })),
  };
}

export interface DefaultHolderParams {
  shankSizeMm: number;
  shankLengthMm: number;
  holderThicknessMm: number;
  neckReachMm: number;
}

export function getDefaultHolderGeometryParams(tool: IsoTool): DefaultHolderParams {
  const s = Math.max(5, tool.shank || (tool.category === 'ID_BORE' ? 16 : 25));
  if (tool.category === 'DRILL' || tool.shape === 'DR') {
    return {
      shankSizeMm: s,
      shankLengthMm: 54,
      holderThicknessMm: s,
      neckReachMm: 22,
    };
  }
  if (tool.category === 'FACE_GROOVE') {
    return {
      shankSizeMm: s,
      shankLengthMm: s,
      holderThicknessMm: s,
      neckReachMm: 20,
    };
  }
  if (tool.category === 'GROOVE' || (tool.category !== 'ID_BORE' && tool.shape === 'G')) {
    return {
      shankSizeMm: s,
      shankLengthMm: 70,
      holderThicknessMm: s,
      neckReachMm: 26,
    };
  }
  if (tool.category === 'ID_BORE') {
    return {
      shankSizeMm: s,
      shankLengthMm: s <= 10 ? Math.max(48, Math.round(s * 6)) : 84,
      holderThicknessMm: Math.round(s * 0.9 * 10) / 10,
      neckReachMm: s <= 10 ? Math.max(10, Math.round(s * 1.4)) : 18,
    };
  }
  return {
    shankSizeMm: s,
    shankLengthMm: 72,
    holderThicknessMm: s,
    neckReachMm: 18,
  };
}

/**
 * Converts a standard -Z-cutting ID boring bar 2D profile into an authentic +Z-cutting
 * ID back-boring hook bar (Fanuc Rear-Turret Tip T1): mirrors ONLY the insert/shim/screw
 * around z=0 so the cutting edge faces +Z, while keeping the cylindrical steel bar shank
 * extending in +Z (0 .. +barLen) into the rear turret!
 */
function buildIdBackBoreHookProfile(
  profile: Tool2DProfile,
  barTopR: number,
  barBotR: number,
  barLen: number,
  idNeckReachZ: number,
  scale: number
): Tool2DProfile {
  const mirrorPts = (pts?: Vec2D[]) => pts?.map((p) => ({ z: -p.z, r: p.r }));
  const mirroredInsert = profile.insertPolygon.map((p) => ({ z: -p.z, r: p.r }));
  const minInsZ = Math.min(...mirroredInsert.map((p) => p.z));
  const minInsR = Math.min(...mirroredInsert.map((p) => p.r));
  const neckRecessTopR = Math.min(barTopR - 0.8 * scale, -2.0 * scale);
  const frontEndZ = minInsZ - 0.8 * scale;
  const frontBotZ = Math.max(frontEndZ + 2.4 * scale, -1.5 * scale);
  const neckTransitionZ = Math.max(idNeckReachZ, 12 * scale);

  const holderPolygon: Vec2D[] = [
    { z: frontEndZ, r: Math.max(barBotR + 1.2 * scale, minInsR - 0.4 * scale) },
    { z: frontBotZ, r: barBotR },
    { z: barLen, r: barBotR },
    { z: barLen, r: barTopR },
    { z: neckTransitionZ + 3.5 * scale, r: barTopR },
    { z: neckTransitionZ, r: neckRecessTopR },
    { z: 0.9 * scale, r: neckRecessTopR },
    { z: -0.35 * scale, r: Math.min(-1.0 * scale, minInsR * 0.45) },
  ];

  const holderBodyPolygon: Vec2D[] = [
    { z: frontEndZ, r: Math.max(barBotR + 1.2 * scale, minInsR - 0.2 * scale) },
    { z: frontBotZ, r: barBotR },
    { z: barLen, r: barBotR },
    { z: barLen, r: barTopR },
    { z: neckTransitionZ + 3.5 * scale, r: barTopR },
    { z: neckTransitionZ, r: neckRecessTopR },
    { z: 0.9 * scale, r: neckRecessTopR },
    { z: -0.25 * scale, r: Math.max(barBotR + 1.2 * scale, minInsR - 0.15 * scale) },
  ];

  return {
    ...profile,
    insertPolygon: mirroredInsert,
    shimPolygon: mirrorPts(profile.shimPolygon),
    holderPolygon,
    holderBodyPolygon,
    screwCenter: profile.screwCenter
      ? { z: -profile.screwCenter.z, r: profile.screwCenter.r }
      : undefined,
    extraScrewCenters: profile.extraScrewCenters?.map((sc) => ({ z: -sc.z, r: sc.r })),
  };
}

/**
 * Computes approximate 2D (z, r) geometry for a lathe tool & holder assembly
 * with the programmed cutting tip at (z = 0, r = 0), respecting hand ('R' | 'L' | 'N'),
 * slant-bed rear-turret vs front-turret mounting ('INVERTED' vs 'FACE_UP'), and custom holderGeometry.
 */
function computeBaseTool2DGeometry(
  tool: IsoTool,
  scale = 1.0,
  turret: 'REAR' | 'FRONT' = 'REAR'
): Tool2DProfile {
  const hg = tool.holderGeometry;
  const effShankMm = Math.max(5, hg?.shankSizeMm ?? tool.shank ?? 25);
  const s = effShankMm * scale;
  const nr = (tool.nr > 0 ? tool.nr : 0.8) * scale;
  const hand = tool.hand || 'R';
  const extMirrorZ = doesExternalToolMirrorZ(tool, turret);
  const idBackBore = doesIdToolBackBore(tool, turret);
  const axialOffZ = (hg?.axialOffsetZMm ?? 0) * scale;
  const radialOffR = (hg?.radialOffsetRMm ?? 0) * scale;
  const localAxialOffZ = extMirrorZ ? -axialOffZ : axialOffZ;

  // 1. AXIAL DRILL / COMBINED CENTER DRILL / INDEXABLE W-INSERT U-DRILL (Centerline R=0, cutting toward -Z)
  if (tool.category === 'DRILL' || tool.shape === 'DR') {
    const d = Math.max(2 * scale, (tool.ic || 14) * scale);
    const halfD = d * 0.5;
    const isUDrill =
      tool.drillType === 'U_DRILL' ||
      (tool.category === 'DRILL' && tool.shape === 'W');
    const isCenterDrill =
      !isUDrill &&
      tool.centerDrillPilotDia !== undefined &&
      tool.centerDrillPilotDia > 0 &&
      tool.centerDrillPilotDia < (tool.ic || 14);

    if (isUDrill) {
      const uPointAngle = Math.max(120, Math.min(176, tool.uDrillPointAngleDeg ?? 140));
      const halfPtRad = ((uPointAngle * 0.5) * Math.PI) / 180;
      const tipLen = Math.max(0.8 * scale, halfD / Math.tan(halfPtRad));
      const totalLen = Math.max(
        tipLen + 18 * scale,
        (tool.drillLength ?? Math.max(40, (tool.ic || 25) * 3)) * scale
      );
      const insIc = (tool.uDrillInsertIc ?? 7.94) * scale;
      const insR = insIc * 0.5;

      // Exact ISO W-type 80° trigon polygon generator (6 vertices: alternating 80° noses & 160° flanks)
      // Placed so Vertex 0 (80° cutting nose) is strictly at (nz, nrPt).
      const makeTrigonInsert = (
        nz: number,
        nrPt: number,
        noseDirDeg: number
      ): { poly: Vec2D[]; center: Vec2D } => {
        const ri = insIc * 0.5;
        const rNose = ri / Math.sin((40 * Math.PI) / 180);
        const rObtuse = ri / Math.cos((10 * Math.PI) / 180);
        const a0 = (noseDirDeg * Math.PI) / 180;
        const cz = nz - rNose * Math.cos(a0);
        const cr = nrPt - rNose * Math.sin(a0);
        const raw: Vec2D[] = [];
        for (let k = 0; k < 6; k++) {
          const ang = a0 + (k * Math.PI) / 3;
          const rad = k % 2 === 0 ? rNose : rObtuse;
          raw.push({
            z: cz + rad * Math.cos(ang),
            r: cr + rad * Math.sin(ang),
          });
        }
        return {
          poly: roundPolygonCorners(
            raw,
            [nr, nr * 0.35, nr, nr * 0.35, nr, nr * 0.35],
            4
          ),
          center: { z: cz, r: cr },
        };
      };

      // Peripheral WCMX trigon insert: nose at (tipLen, +halfD) with 4° radial clearance behind OD wall
      const periphBuilt = makeTrigonInsert(tipLen, halfD, 136);
      const periphInsert = periphBuilt.poly;
      // Central WCMX trigon insert: nose at (0, +centerOverlapR) crossing centerline into -R cleanly
      const centerOverlapR = Math.min(halfD * 0.08, 0.8 * scale);
      const centerBuilt = makeTrigonInsert(0, centerOverlapR, 136);
      const centerInsert = centerBuilt.poly;

      const collarBaseZ = totalLen + axialOffZ;
      const flangeDiaMm =
        tool.uDrillFlangeDia ?? Math.max((tool.ic || 25) + 7, effShankMm + 7, 32);
      const flangeR = Math.max(halfD + 2.5 * scale, flangeDiaMm * 0.5 * scale + radialOffR * 0.5);
      const shankR = Math.max(8 * scale, s * 0.5 + radialOffR * 0.5);
      const flangeThick = Math.max(6 * scale, (hg?.neckReachMm ?? 9) * scale * 0.45);
      const shankLen = Math.max(flangeThick + 12 * scale, (hg?.shankLengthMm ?? 54) * scale);

      const bodyTopR = halfD * 0.96;
      const neckR = Math.min(bodyTopR, shankR) * 0.92;
      const holderPolygon: Vec2D[] = [
        { z: tipLen + insR * 0.7, r: bodyTopR },
        { z: collarBaseZ - 2.5 * scale, r: bodyTopR },
        { z: collarBaseZ, r: neckR },
        { z: collarBaseZ + 2 * scale, r: flangeR },
        { z: collarBaseZ + 2 * scale + flangeThick, r: flangeR },
        { z: collarBaseZ + 3.5 * scale + flangeThick, r: shankR },
        { z: collarBaseZ + shankLen, r: shankR },
        { z: collarBaseZ + shankLen, r: -shankR },
        { z: collarBaseZ + 3.5 * scale + flangeThick, r: -shankR },
        { z: collarBaseZ + 2 * scale + flangeThick, r: -flangeR },
        { z: collarBaseZ + 2 * scale, r: -flangeR },
        { z: collarBaseZ, r: -neckR },
        { z: collarBaseZ - 2.5 * scale, r: -bodyTopR },
        { z: tipLen + insR * 0.7, r: -bodyTopR },
        { z: insIc * 0.55, r: -centerOverlapR - insIc * 0.25 },
        { z: insIc * 0.35, r: 0 },
        { z: tipLen + insIc * 0.4, r: halfD * 0.42 },
      ];

      // Fluted chip evacuation recess visible along body
      const fluteStartZ = tipLen + insIc * 0.95;
      const fluteEndZ = Math.max(fluteStartZ + 8 * scale, collarBaseZ - 5 * scale);
      const fluteR = bodyTopR * 0.38;
      const shimPolygon: Vec2D[] = [
        { z: fluteStartZ, r: fluteR },
        { z: fluteEndZ, r: fluteR },
        { z: fluteEndZ + 2.5 * scale, r: 0 },
        { z: fluteEndZ, r: -fluteR },
        { z: fluteStartZ, r: -fluteR },
      ];

      return {
        category: 'DRILL',
        insertPolygon: periphInsert,
        extraInsertPolygons: [centerInsert],
        shimPolygon,
        holderPolygon,
        screwCenter: periphBuilt.center,
        extraScrewCenters: [centerBuilt.center],
        screwRadius: Math.max(1.15 * scale, insIc * 0.16),
        noseRadius: nr,
        leadAngleDeg: uPointAngle,
        trailAngleDeg: uPointAngle * 0.5,
        clearanceDeg: 90,
      };
    }

    const isTap = !isUDrill && tool.drillType === 'TAP';
    const pitchMm = Math.max(0.5, tool.tapPitchMm ?? 1.5);
    const pitchScaled = pitchMm * scale;
    const tapMinorR = Math.max(halfD * 0.62, halfD - 0.541 * pitchScaled);
    const tapChamferLen = 2.5 * pitchScaled;

    const pilotHalfD = isCenterDrill
      ? Math.max(0.5 * scale, tool.centerDrillPilotDia! * 0.5 * scale)
      : halfD;
    const tipLen = isTap
      ? tapChamferLen
      : pilotHalfD / Math.tan((59 * Math.PI) / 180);
    const pilotFluteLen = isCenterDrill ? Math.max(1.2 * scale, pilotHalfD * 2.1) : 0;
    const csHalfRad = (((tool.centerDrillAngleDeg || 60) * 0.5) * Math.PI) / 180;
    const csConeLen = isCenterDrill
      ? Math.max(0.5 * scale, (halfD - pilotHalfD) / Math.tan(csHalfRad))
      : 0;
    const defaultLenMm = isCenterDrill ? 50 : isTap ? Math.max(48, (tool.ic || 10) * 5.5) : Math.max(58, (tool.ic || 14) * 4.2);
    const totalLen = Math.max(
      tipLen + pilotFluteLen + csConeLen + 8 * scale,
      (tool.drillLength ?? defaultLenMm) * scale
    );
    const colletBaseZ = totalLen + axialOffZ;
    const nutReach = Math.max(10, hg?.neckReachMm ?? 22) * scale;
    const colletTotalLen = Math.max(nutReach + 10 * scale, (hg?.shankLengthMm ?? 54) * scale);
    const nutR = Math.max(halfD * 1.55, s * 0.58, 13 * scale) + radialOffR * 0.5;
    const flangeR = Math.max(nutR + 3.5 * scale, s * 0.82, 18 * scale);

    let insertPolygon: Vec2D[];
    if (isTap) {
      const threadLen = Math.min(
        Math.max(tapChamferLen + 4 * pitchScaled, totalLen * 0.58),
        Math.max(14 * scale, 13 * pitchScaled)
      );
      const numTeeth = Math.max(4, Math.min(18, Math.floor(threadLen / pitchScaled)));
      const neckR = tapMinorR * 0.92;
      const topFlank: Vec2D[] = [{ z: 0, r: tapMinorR * 0.86 }];
      for (let i = 0; i < numTeeth; i++) {
        const zRoot0 = i * pitchScaled;
        const zCrest = (i + 0.5) * pitchScaled;
        const zRoot1 = (i + 1) * pitchScaled;
        const leadFrac = Math.min(1, zCrest / Math.max(0.05, tapChamferLen));
        const crestR = tapMinorR + (halfD - tapMinorR) * leadFrac;
        if (i === 0) {
          topFlank.push({ z: zRoot0 + pitchScaled * 0.12, r: tapMinorR });
        }
        topFlank.push({ z: zCrest, r: crestR });
        topFlank.push({ z: zRoot1, r: tapMinorR });
      }
      const threadEndZ = numTeeth * pitchScaled;
      topFlank.push({ z: threadEndZ + 1.2 * scale, r: neckR });
      topFlank.push({ z: totalLen, r: neckR });

      const botFlank: Vec2D[] = [{ z: totalLen, r: -neckR }, { z: threadEndZ + 1.2 * scale, r: -neckR }];
      for (let i = numTeeth - 1; i >= 0; i--) {
        const zRoot1 = (i + 1) * pitchScaled;
        const zCrest = (i + 0.5) * pitchScaled;
        const zRoot0 = i * pitchScaled;
        const leadFrac = Math.min(1, zCrest / Math.max(0.05, tapChamferLen));
        const crestR = tapMinorR + (halfD - tapMinorR) * leadFrac;
        botFlank.push({ z: zRoot1, r: -tapMinorR });
        botFlank.push({ z: zCrest, r: -crestR });
        if (i === 0) {
          botFlank.push({ z: zRoot0 + pitchScaled * 0.12, r: -tapMinorR });
        }
      }
      botFlank.push({ z: 0, r: -tapMinorR * 0.86 });
      insertPolygon = [...topFlank, ...botFlank];
    } else if (isCenterDrill) {
      insertPolygon = [
        { z: 0, r: 0 },
        { z: tipLen, r: pilotHalfD },
        { z: tipLen + pilotFluteLen, r: pilotHalfD },
        { z: tipLen + pilotFluteLen + csConeLen, r: halfD },
        { z: totalLen, r: halfD },
        { z: totalLen, r: -halfD },
        { z: tipLen + pilotFluteLen + csConeLen, r: -halfD },
        { z: tipLen + pilotFluteLen, r: -pilotHalfD },
        { z: tipLen, r: -pilotHalfD },
      ];
    } else {
      insertPolygon = [
        { z: 0, r: 0 },
        { z: tipLen, r: halfD },
        { z: totalLen, r: halfD },
        { z: totalLen, r: -halfD },
        { z: tipLen, r: -halfD },
      ];
    }

    const holderPolygon: Vec2D[] = [
      { z: colletBaseZ, r: nutR * 0.85 },
      { z: colletBaseZ + 6 * scale, r: nutR },
      { z: colletBaseZ + nutReach, r: nutR },
      { z: colletBaseZ + nutReach + 2 * scale, r: nutR * 0.85 },
      { z: colletBaseZ + nutReach + 6 * scale, r: nutR * 0.85 },
      { z: colletBaseZ + nutReach + 8 * scale, r: flangeR },
      { z: colletBaseZ + colletTotalLen, r: flangeR },
      { z: colletBaseZ + colletTotalLen, r: -flangeR },
      { z: colletBaseZ + nutReach + 8 * scale, r: -flangeR },
      { z: colletBaseZ + nutReach + 6 * scale, r: -nutR * 0.85 },
      { z: colletBaseZ + nutReach + 2 * scale, r: -nutR * 0.85 },
      { z: colletBaseZ + nutReach, r: -nutR },
      { z: colletBaseZ + 6 * scale, r: -nutR },
      { z: colletBaseZ, r: -nutR * 0.85 },
    ];

    return {
      category: 'DRILL',
      insertPolygon,
      holderPolygon,
      noseRadius: nr,
      leadAngleDeg: 118,
      trailAngleDeg: 59,
      clearanceDeg: 90,
    };
  }

  // 2A. AXIAL FACE GROOVING BLADE (Plunging axially in -Z along front face, radial width w in +R)
  // RH ('R') steps shank radially outward (+R, OD-clear); LH ('L') steps shank radially inward (-R, ID-clear).
  if (tool.category === 'FACE_GROOVE') {
    const w = Math.max(0.5 * scale, (tool.ic || 3.0) * scale);
    const insLen = 7.2 * scale;
    const bladeReach = Math.max(insLen + 2 * scale, (hg?.neckReachMm ?? 20) * scale + axialOffZ);
    const faceShankZLen = Math.max(10 * scale, (hg?.shankLengthMm ?? effShankMm) * scale);
    const neckClr = Math.min(0.28 * scale, w * 0.1);
    const cornerR = Math.min(nr, w * 0.32);

    const rawFaceInsert: Vec2D[] = [
      { z: 0, r: 0 },
      { z: insLen, r: 0 },
      { z: insLen - 0.7 * scale, r: w * 0.5 },
      { z: insLen, r: w },
      { z: 0, r: w },
    ];
    const insertPolygon = roundPolygonCorners(
      rawFaceInsert,
      [cornerR, 0, 0.2 * scale, 0, cornerR],
      14
    );

    if (hand === 'L') {
      const holderPolygon: Vec2D[] = [
        { z: 0.35 * scale, r: neckClr },
        { z: 0.35 * scale, r: w - neckClr },
        { z: bladeReach, r: w - neckClr },
        { z: bladeReach + 6 * scale, r: w - neckClr },
        { z: bladeReach + 6 * scale + faceShankZLen, r: w - neckClr },
        { z: bladeReach + 6 * scale + faceShankZLen, r: -s + radialOffR },
        { z: bladeReach + 6 * scale, r: -s + radialOffR },
        { z: bladeReach, r: neckClr },
      ];

      const holderBodyPolygon: Vec2D[] = [
        { z: insLen + 0.08 * scale, r: neckClr },
        { z: insLen - 0.62 * scale, r: w * 0.5 },
        { z: insLen + 0.08 * scale, r: w - neckClr },
        { z: bladeReach, r: w - neckClr },
        { z: bladeReach + 6 * scale, r: w - neckClr },
        { z: bladeReach + 6 * scale + faceShankZLen, r: w - neckClr },
        { z: bladeReach + 6 * scale + faceShankZLen, r: -s + radialOffR },
        { z: bladeReach + 6 * scale, r: -s + radialOffR },
        { z: bladeReach, r: neckClr },
      ];

      return {
        category: 'FACE_GROOVE',
        insertPolygon,
        holderPolygon,
        holderBodyPolygon,
        screwCenter: { z: bladeReach + 6 * scale + faceShankZLen * 0.45, r: -s * 0.46 + radialOffR },
        screwRadius: 2.6 * scale,
        noseRadius: cornerR,
        leadAngleDeg: 90,
        trailAngleDeg: 90,
        clearanceDeg: 3,
      };
    }

    const holderPolygon: Vec2D[] = [
      { z: 0.35 * scale, r: neckClr },
      { z: 0.35 * scale, r: w - neckClr },
      { z: bladeReach, r: w - neckClr },
      { z: bladeReach + 6 * scale, r: w + s + radialOffR },
      { z: bladeReach + 6 * scale + faceShankZLen, r: w + s + radialOffR },
      { z: bladeReach + 6 * scale + faceShankZLen, r: neckClr },
    ];

    const holderBodyPolygon: Vec2D[] = [
      { z: insLen + 0.08 * scale, r: neckClr },
      { z: insLen - 0.62 * scale, r: w * 0.5 },
      { z: insLen + 0.08 * scale, r: w - neckClr },
      { z: bladeReach, r: w - neckClr },
      { z: bladeReach + 6 * scale, r: w + s + radialOffR },
      { z: bladeReach + 6 * scale + faceShankZLen, r: w + s + radialOffR },
      { z: bladeReach + 6 * scale + faceShankZLen, r: neckClr },
    ];

    return {
      category: 'FACE_GROOVE',
      insertPolygon,
      holderPolygon,
      holderBodyPolygon,
      screwCenter: { z: bladeReach + 6 * scale + faceShankZLen * 0.45, r: w + s * 0.52 + radialOffR },
      screwRadius: 2.6 * scale,
      noseRadius: cornerR,
      leadAngleDeg: 90,
      trailAngleDeg: 90,
      clearanceDeg: 3,
    };
  }

  // 2. OD GROOVING / PARTING BLADE (Plunging radially in -R, width w)
  if (tool.category === 'GROOVE' || (tool.category !== 'ID_BORE' && tool.shape === 'G')) {
    const w = Math.max(0.5 * scale, (tool.ic || 3.0) * scale);
    const insH = 6.5 * scale;
    const bladeH = Math.max(insH + 4 * scale, (hg?.neckReachMm ?? 26) * scale + radialOffR);
    const shankH = Math.max(bladeH + 12 * scale, (hg?.shankLengthMm ?? 70) * scale + radialOffR);
    const sideClr = Math.min(0.28 * scale, w * 0.1);
    const cornerR = Math.min(nr, w * 0.32);

    const rawGrooveInsert: Vec2D[] = [
      { z: 0, r: 0 },
      { z: 0, r: insH },
      { z: w * 0.5, r: insH - 0.7 * scale },
      { z: w, r: insH },
      { z: w, r: 0 },
    ];
    const insertPolygon = roundPolygonCorners(
      rawGrooveInsert,
      [cornerR, 0, 0.2 * scale, 0, cornerR],
      14
    );

    if (hand === 'N') {
      // Straight Centered Holder (MGEHN): cutting insert at z=0..w, square s x s shank centered over z=w*0.5
      const shankLeftZ = w * 0.5 - s * 0.5 + localAxialOffZ;
      const shankRightZ = w * 0.5 + s * 0.5 + localAxialOffZ;

      const holderPolygon: Vec2D[] = [
        { z: sideClr, r: 0.35 * scale },
        { z: w - sideClr, r: 0.35 * scale },
        { z: w + 6.5 * scale, r: insH + 4.5 * scale },
        { z: shankRightZ, r: bladeH },
        { z: shankRightZ, r: shankH },
        { z: shankLeftZ, r: shankH },
        { z: shankLeftZ, r: bladeH },
        { z: -6.5 * scale, r: insH + 4.5 * scale },
      ];

      const holderBodyPolygon: Vec2D[] = [
        { z: sideClr, r: insH + 0.08 * scale },
        { z: w * 0.5, r: insH - 0.62 * scale },
        { z: w - sideClr, r: insH + 0.08 * scale },
        { z: w + 6.5 * scale, r: insH + 4.5 * scale },
        { z: shankRightZ, r: bladeH },
        { z: shankRightZ, r: shankH },
        { z: shankLeftZ, r: shankH },
        { z: shankLeftZ, r: bladeH },
        { z: -6.5 * scale, r: insH + 4.5 * scale },
      ];

      return {
        category: 'GROOVE',
        insertPolygon,
        holderPolygon,
        holderBodyPolygon,
        screwCenter: { z: w * 0.5 + localAxialOffZ, r: bladeH + 10 * scale },
        screwRadius: 2.8 * scale,
        noseRadius: cornerR,
        leadAngleDeg: 90,
        trailAngleDeg: 90,
        clearanceDeg: 3,
      };
    }

    const shankLeftZ = localAxialOffZ;
    const shankRightZ = Math.max(s, w + s) + localAxialOffZ;
    const holderPolygon: Vec2D[] = [
      { z: sideClr, r: 0.35 * scale },
      { z: w - sideClr, r: 0.35 * scale },
      { z: w + 5.5 * scale, r: insH + 3.2 * scale },
      { z: w + 10.5 * scale + localAxialOffZ, r: bladeH },
      { z: shankRightZ, r: bladeH + 3.5 * scale },
      { z: shankRightZ, r: shankH },
      { z: shankLeftZ, r: shankH },
      { z: shankLeftZ, r: bladeH },
      { z: sideClr + localAxialOffZ, r: bladeH - 2 * scale },
    ];

    const holderBodyPolygon: Vec2D[] = [
      { z: sideClr, r: insH + 0.08 * scale },
      { z: w * 0.5, r: insH - 0.62 * scale },
      { z: w - sideClr, r: insH + 0.08 * scale },
      { z: w + 5.5 * scale, r: insH + 3.2 * scale },
      { z: w + 10.5 * scale + localAxialOffZ, r: bladeH },
      { z: shankRightZ, r: bladeH + 3.5 * scale },
      { z: shankRightZ, r: shankH },
      { z: shankLeftZ, r: shankH },
      { z: shankLeftZ, r: bladeH },
      { z: sideClr + localAxialOffZ, r: bladeH - 2 * scale },
    ];

    const grooveProfile: Tool2DProfile = {
      category: 'GROOVE',
      insertPolygon,
      holderPolygon,
      holderBodyPolygon,
      screwCenter: { z: s * 0.5 + localAxialOffZ, r: bladeH + 10 * scale },
      screwRadius: 2.8 * scale,
      noseRadius: cornerR,
      leadAngleDeg: 90,
      trailAngleDeg: 90,
      clearanceDeg: 3,
    };

    return extMirrorZ ? mirrorToolProfileZ(grooveProfile) : grooveProfile;
  }

  // 3. ID BORING BAR / ID THREADING / ID GROOVING BAR (Cuts upper bore wall at +R; cylindrical bar sits below tip in -R)
  if (tool.category === 'ID_BORE') {
    const barD = Math.max(5 * scale, effShankMm * scale);
    const defaultBarLen = Math.max(48 * scale, barD * 5.2);
    const barLen = Math.max(
      28 * scale,
      (hg?.shankLengthMm !== undefined ? hg.shankLengthMm * scale : defaultBarLen) + localAxialOffZ
    );
    const idNeckReachZ = Math.max(
      8 * scale,
      (hg?.neckReachMm ?? Math.max(10, effShankMm * 1.05)) * scale
    );
    // Authentic ISO boring bar radial tip projection above the cylindrical shank OD (e.g. S06H/S08K/S10K/S12M/S16Q/S20R)
    const topClr = Math.max(0.8 * scale, Math.min(2.5 * scale, barD * 0.135));
    const barTopR = -topClr + radialOffR;
    const barBotR = barTopR - barD;
    if (tool.shape === 'TH') {
      const icDia = (tool.ic || 9.525) * scale;
      const edgeL = icDia * Math.sqrt(3);
      const halfAng = (30 * Math.PI) / 180;
      const threadNoseR = Math.min(nr, edgeL * 0.38 * Math.tan(halfAng));
      const halfBaseZ = Math.sin(halfAng) * edgeL;
      const rawInsert: Vec2D[] = [
        { z: 0, r: 0 },
        { z: -halfBaseZ, r: -Math.cos(halfAng) * edgeL },
        { z: halfBaseZ, r: -Math.cos(halfAng) * edgeL },
      ];
      const thCornerSegs = 16;
      const unshiftedInsert = roundPolygonCorners(
        rawInsert,
        [threadNoseR, 0.45 * scale, 0.45 * scale],
        thCornerSegs
      );
      const nosePts = unshiftedInsert.slice(0, thCornerSegs + 1);
      const maxNoseR = Math.max(...nosePts.map((pt) => pt.r));
      const shiftR = -maxNoseR;
      const shiftVec = (v: Vec2D): Vec2D => ({ z: v.z, r: v.r + shiftR });
      const insertPolygon = unshiftedInsert.map(shiftVec);
      const screwCenter: Vec2D = shiftVec({
        z: 0,
        r: -(edgeL * Math.cos(halfAng) * (2 / 3)),
      });

      const insBotR = -Math.cos(halfAng) * edgeL + shiftR;
      const frontBotZ = Math.max(1.8 * scale, -halfBaseZ + 3.2 * scale) + localAxialOffZ;
      const neckStartZ = Math.max(idNeckReachZ, halfBaseZ + 4.5 * scale) + localAxialOffZ;
      const shoulderR = Math.min(-1.05 * scale, Math.max(barTopR, insBotR * 0.32));

      const holderPolygon: Vec2D[] = [
        { z: -halfBaseZ * 0.62, r: insBotR * 0.62 },
        { z: -halfBaseZ + 0.15 * scale, r: insBotR - 0.35 * scale },
        { z: frontBotZ, r: barBotR },
        { z: barLen, r: barBotR },
        { z: barLen, r: barTopR },
        { z: neckStartZ, r: barTopR },
        { z: halfBaseZ + 1.4 * scale, r: shoulderR },
        { z: halfBaseZ * 0.62, r: insBotR * 0.62 },
      ];

      const holderBodyPolygon: Vec2D[] = [
        { z: -halfBaseZ + 0.18 * scale, r: insBotR - 0.1 * scale },
        { z: frontBotZ, r: barBotR },
        { z: barLen, r: barBotR },
        { z: barLen, r: barTopR },
        { z: neckStartZ, r: barTopR },
        { z: halfBaseZ + 1.4 * scale, r: shoulderR },
        { z: halfBaseZ + 0.12 * scale, r: insBotR - 0.1 * scale },
      ];

      const shimPolygon: Vec2D[] = [
        { z: -halfBaseZ * 0.85, r: insBotR * 0.82 },
        { z: -halfBaseZ + 0.15 * scale, r: insBotR - 0.55 * scale },
        { z: halfBaseZ + 0.45 * scale, r: insBotR - 0.55 * scale },
        { z: halfBaseZ + 0.65 * scale, r: insBotR * 0.52 },
      ];

      const idThProfile: Tool2DProfile = {
        category: 'ID_BORE',
        insertPolygon,
        shimPolygon,
        holderPolygon,
        holderBodyPolygon,
        screwCenter,
        screwRadius: Math.max(0.95 * scale, icDia * 0.2),
        noseRadius: threadNoseR,
        leadAngleDeg: 60,
        trailAngleDeg: 60,
        clearanceDeg: 30,
      };
      return idBackBore
        ? buildIdBackBoreHookProfile(idThProfile, barTopR, barBotR, barLen, idNeckReachZ, scale)
        : idThProfile;
    }

    if (tool.shape === 'G') {
      const w = Math.max(0.5 * scale, (tool.ic || 3.0) * scale);
      const insH = Math.min(5.4 * scale, barD * 0.42);
      const cornerR = Math.min(nr, w * 0.32);
      const rawIdGrooveInsert: Vec2D[] = [
        { z: 0, r: 0 },
        { z: w, r: 0 },
        { z: w, r: -insH },
        { z: w * 0.5, r: -insH + 0.55 * scale },
        { z: 0, r: -insH },
      ];
      const insertPolygon = roundPolygonCorners(
        rawIdGrooveInsert,
        [cornerR, cornerR, 0, 0.2 * scale, 0],
        12
      );
      const frontBotZ = 3.4 * scale + localAxialOffZ;
      const neckStartZ = Math.max(idNeckReachZ, w + 5.0 * scale) + localAxialOffZ;
      const clampJawR = Math.min(-0.85 * scale, Math.max(barTopR, -insH * 0.45));

      const holderPolygon: Vec2D[] = [
        { z: 0.12 * scale, r: -insH * 0.58 },
        { z: 0.08 * scale, r: -insH - 0.35 * scale },
        { z: frontBotZ, r: barBotR },
        { z: barLen, r: barBotR },
        { z: barLen, r: barTopR },
        { z: neckStartZ, r: barTopR },
        { z: w + 2.0 * scale, r: clampJawR },
        { z: w * 0.85, r: -insH * 0.45 },
      ];
      const holderBodyPolygon: Vec2D[] = [
        { z: 0.08 * scale, r: -insH - 0.08 * scale },
        { z: frontBotZ, r: barBotR },
        { z: barLen, r: barBotR },
        { z: barLen, r: barTopR },
        { z: neckStartZ, r: barTopR },
        { z: w + 2.0 * scale, r: clampJawR },
        { z: w + 0.1 * scale, r: clampJawR - 0.3 * scale },
        { z: w + 0.1 * scale, r: -insH - 0.08 * scale },
      ];
      const idGrvProfile: Tool2DProfile = {
        category: 'ID_BORE',
        insertPolygon,
        holderPolygon,
        holderBodyPolygon,
        screwCenter: { z: w + 5.5 * scale, r: (barTopR + barBotR) * 0.45 },
        screwRadius: Math.max(1.0 * scale, Math.min(2.2 * scale, barD * 0.13)),
        noseRadius: cornerR,
        leadAngleDeg: 90,
        trailAngleDeg: 90,
        clearanceDeg: 3,
      };
      return idBackBore
        ? buildIdBackBoreHookProfile(idGrvProfile, barTopR, barBotR, barLen, idNeckReachZ, scale)
        : idGrvProfile;
    }

    if (tool.shape === 'R') {
      const icDia = (tool.ic || 8.0) * scale;
      const rad = icDia * 0.5;
      const cz = hand === 'N' ? 0 : rad;
      const circlePts: Vec2D[] = [];
      const segs = 36;
      for (let i = 0; i < segs; i++) {
        const a = Math.PI * 0.5 + (Math.PI * 2 * i) / segs;
        circlePts.push({ z: cz + Math.cos(a) * rad, r: -rad + Math.sin(a) * rad });
      }
      const leftPocketZ = cz - rad;
      const rightPocketZ = cz + rad;
      const frontBotZ = Math.max(2.0 * scale, leftPocketZ + 3.0 * scale) + localAxialOffZ;
      const neckStartZ = Math.max(idNeckReachZ, rightPocketZ + 4.2 * scale) + localAxialOffZ;
      const shoulderR = Math.min(-1.1 * scale, Math.max(barTopR, -rad * 0.65));

      const holderPolygon: Vec2D[] = [
        { z: cz - rad * 0.72, r: -rad * 1.62 },
        { z: frontBotZ, r: barBotR },
        { z: barLen, r: barBotR },
        { z: barLen, r: barTopR },
        { z: neckStartZ, r: barTopR },
        { z: rightPocketZ + 1.2 * scale, r: shoulderR },
        { z: cz + rad * 0.72, r: -rad * 0.65 },
        { z: cz, r: -rad * 1.45 },
      ];
      const holderBodyPolygon: Vec2D[] = [
        { z: cz - rad * 0.58, r: -rad - rad * 0.85 },
        { z: frontBotZ, r: barBotR },
        { z: barLen, r: barBotR },
        { z: barLen, r: barTopR },
        { z: neckStartZ, r: barTopR },
        { z: rightPocketZ + 1.2 * scale, r: shoulderR },
        { z: rightPocketZ + 0.1 * scale, r: -rad * 0.9 },
        { z: cz + rad * 0.65, r: -rad - rad * 0.8 },
        { z: cz, r: -icDia - 0.08 * scale },
      ];
      const idRoundProfile: Tool2DProfile = {
        category: 'ID_BORE',
        insertPolygon: circlePts,
        holderPolygon,
        holderBodyPolygon,
        screwCenter: { z: cz, r: -rad },
        screwRadius: Math.max(1.4 * scale, rad * 0.35),
        noseRadius: rad,
        leadAngleDeg: 90,
        trailAngleDeg: 90,
        clearanceDeg: 85,
      };
      return idBackBore
        ? buildIdBackBoreHookProfile(idRoundProfile, barTopR, barBotR, barLen, idNeckReachZ, scale)
        : idRoundProfile;
    }

    const krDeg = tool.kr || 95;
    const epsDeg = INSERT_POINT_ANGLES[tool.shape] || 80;

    // For Neutral ('N') ID bars (e.g., S16Q-SDNCN 07), center bisector straight down (-90°) so top apex T6 sits at (0,0)
    const leadRad =
      hand === 'N'
        ? -Math.PI * 0.5 - ((epsDeg * 0.5) * Math.PI) / 180
        : ((krDeg - 180) * Math.PI) / 180;
    const trailRad =
      hand === 'N'
        ? -Math.PI * 0.5 + ((epsDeg * 0.5) * Math.PI) / 180
        : leadRad + (epsDeg * Math.PI) / 180;
    const u1: Vec2D = { z: Math.cos(leadRad), r: Math.sin(leadRad) };
    const u2: Vec2D = { z: Math.cos(trailRad), r: Math.sin(trailRad) };

    const icDia = (tool.ic || 9.525) * scale;

    const edgeLen =
      tool.shape === 'T'
        ? icDia * Math.sqrt(3)
        : tool.shape === 'S'
        ? icDia
        : icDia / Math.sin((epsDeg * Math.PI) / 180);

    let rawInsert: Vec2D[];
    let cornerRadii: number[];
    let pLeadEnd: Vec2D;
    let pTrailEnd: Vec2D;
    let pBackSeat: Vec2D;
    let screwRawCenter: Vec2D;

    if (tool.shape === 'T') {
      const p0 = { z: 0, r: 0 };
      const p1 = { z: u1.z * edgeLen, r: u1.r * edgeLen };
      const p2 = { z: u2.z * edgeLen, r: u2.r * edgeLen };
      rawInsert = [p0, p1, p2];
      cornerRadii = [nr, nr, nr];
      pLeadEnd = p1;
      pTrailEnd = p2;
      pBackSeat = { z: (p1.z + p2.z) * 0.5, r: (p1.r + p2.r) * 0.5 };
      screwRawCenter = { z: (p1.z + p2.z) / 3, r: (p1.r + p2.r) / 3 };
    } else if (tool.shape === 'W') {
      const rIc = icDia * 0.5;
      const bisRad = (leadRad + trailRad) * 0.5;
      const sinHalfNose = Math.sin((40 * Math.PI) / 180);
      const cos10 = Math.cos((10 * Math.PI) / 180);
      const centerDist = rIc / sinHalfNose;
      const cz = Math.cos(bisRad) * centerDist;
      const cr = Math.sin(bisRad) * centerDist;
      const backR = rIc / cos10;
      const ptFromCenter = (degOffset: number, rad: number): Vec2D => {
        const a = bisRad + (degOffset * Math.PI) / 180;
        return { z: cz + Math.cos(a) * rad, r: cr + Math.sin(a) * rad };
      };
      const p0 = { z: 0, r: 0 };
      const p1 = ptFromCenter(-120, backR);
      const p2 = ptFromCenter(-60, centerDist);
      const p3 = ptFromCenter(0, backR);
      const p4 = ptFromCenter(60, centerDist);
      const p5 = ptFromCenter(120, backR);
      rawInsert = [p0, p1, p2, p3, p4, p5];
      cornerRadii = [nr, 0.35 * scale, nr, 0.35 * scale, nr, 0.35 * scale];
      pLeadEnd = p2;
      pTrailEnd = p4;
      pBackSeat = p3;
      screwRawCenter = { z: cz, r: cr };
    } else {
      const p0 = { z: 0, r: 0 };
      const p1 = { z: u1.z * edgeLen, r: u1.r * edgeLen };
      const p2 = { z: u2.z * edgeLen, r: u2.r * edgeLen };
      const p3 = { z: p1.z + p2.z, r: p1.r + p2.r };
      rawInsert = [p0, p1, p3, p2];
      cornerRadii = [nr, tool.shape === 'S' ? nr : 0.38 * scale, nr, tool.shape === 'S' ? nr : 0.38 * scale];
      pLeadEnd = p1;
      pTrailEnd = p2;
      pBackSeat = p3;
      screwRawCenter = { z: p3.z * 0.5, r: p3.r * 0.5 };
    }

    const idCornerSegs = 18;
    const unshiftedInsert = roundPolygonCorners(rawInsert, cornerRadii, idCornerSegs);

    const idHalfRad = ((epsDeg * 0.5) * Math.PI) / 180;
    const idBisZ = u1.z + u2.z;
    const idBisR = u1.r + u2.r;
    const idBisLen = Math.hypot(idBisZ, idBisR) || 1;
    const idEdgeLen = Math.hypot(rawInsert[1].z, rawInsert[1].r);
    const idActualR = Math.min(nr / Math.tan(idHalfRad), idEdgeLen * 0.38) * Math.tan(idHalfRad);
    const idCenterDist = idActualR / Math.sin(idHalfRad);
    const idCz = (idBisZ / idBisLen) * idCenterDist;
    const idCr = (idBisR / idBisLen) * idCenterDist;
    const nosePts = unshiftedInsert.slice(0, idCornerSegs + 1);
    const maxNoseR = Math.max(idCr + idActualR, ...nosePts.map((pt) => pt.r));
    const minNoseZ = Math.min(idCz - idActualR, ...nosePts.map((pt) => pt.z));
    const shiftZ = hand === 'N' ? -idCz : -minNoseZ;
    const shiftR = -maxNoseR;

    const shiftVec = (v: Vec2D): Vec2D => ({ z: v.z + shiftZ, r: v.r + shiftR });
    const insertPolygon = unshiftedInsert.map(shiftVec);
    const screwCenter: Vec2D = shiftVec(screwRawCenter);
    const sLead = shiftVec(pLeadEnd);
    const sTrail = shiftVec(pTrailEnd);
    const sBack = shiftVec(pBackSeat);

    const frontCornerR = Math.max(barBotR + 0.65 * scale, sLead.r - 0.25 * scale);
    const frontBotZ = Math.max(2.0 * scale, sLead.z + 2.6 * scale) + localAxialOffZ;
    const maxPocketZ = Math.max(sTrail.z, sBack.z);
    const neckStartZ = Math.max(idNeckReachZ, maxPocketZ + 3.6 * scale) + localAxialOffZ;
    const shoulderR = Math.min(-0.65 * scale, Math.max(barTopR, sTrail.r * 0.72));

    // Clean, non-self-intersecting ISO boring bar silhouette (tucked behind leading edge, exact cylindrical barD height)
    const holderPolygon: Vec2D[] = [
      { z: sLead.z * 0.62, r: Math.min(-0.75 * scale, sLead.r * 0.62) },
      { z: sLead.z + 0.2 * scale, r: frontCornerR },
      { z: frontBotZ, r: barBotR },
      { z: barLen, r: barBotR },
      { z: barLen, r: barTopR },
      { z: neckStartZ, r: barTopR },
      { z: maxPocketZ + 1.1 * scale, r: shoulderR },
      { z: sTrail.z * 0.65, r: Math.min(-0.7 * scale, sTrail.r * 0.65) },
    ];

    // Milled pocket shoulder behind insert walls (strictly non-overlapping with insertPolygon)
    const holderBodyPolygon: Vec2D[] = [
      { z: sLead.z + 0.14 * scale, r: Math.max(barBotR + 0.55 * scale, sLead.r - 0.1 * scale) },
      { z: frontBotZ, r: barBotR },
      { z: barLen, r: barBotR },
      { z: barLen, r: barTopR },
      { z: neckStartZ, r: barTopR },
      { z: maxPocketZ + 1.1 * scale, r: shoulderR },
      { z: sTrail.z + 0.14 * scale, r: sTrail.r - 0.08 * scale },
      ...(tool.shape === 'T'
        ? []
        : [
            {
              z: sBack.z + 0.12 * scale,
              r: Math.max(barBotR + 0.55 * scale, sBack.r - 0.12 * scale),
            },
          ]),
    ];

    // Subtle pocket relief / chip-gash shadow around the back seat in 2D views
    const shimPolygon: Vec2D[] =
      tool.shape === 'T'
        ? [
            { z: sLead.z + 0.05 * scale, r: sLead.r - 0.45 * scale },
            { z: sTrail.z + 0.45 * scale, r: sTrail.r - 0.45 * scale },
            { z: sTrail.z + 0.45 * scale, r: sTrail.r },
            { z: sLead.z * 0.7, r: sLead.r * 0.7 },
          ]
        : [
            { z: sLead.z + 0.1 * scale, r: Math.max(barBotR + 0.5 * scale, sLead.r - 0.45 * scale) },
            { z: sBack.z + 0.55 * scale, r: Math.max(barBotR + 0.5 * scale, sBack.r - 0.48 * scale) },
            { z: sTrail.z + 0.55 * scale, r: sTrail.r - 0.15 * scale },
            { z: sBack.z * 0.75, r: sBack.r * 0.75 },
          ];

    const idProfile: Tool2DProfile = {
      category: 'ID_BORE',
      insertPolygon,
      shimPolygon,
      holderPolygon,
      holderBodyPolygon,
      screwCenter,
      screwRadius: Math.max(0.95 * scale, icDia * 0.19),
      noseRadius: idActualR,
      leadAngleDeg: hand === 'N' ? 90 - epsDeg * 0.5 : krDeg,
      trailAngleDeg: epsDeg,
      clearanceDeg: Math.max(0, 180 - krDeg - epsDeg),
    };
    return idBackBore
      ? buildIdBackBoreHookProfile(idProfile, barTopR, barBotR, barLen, idNeckReachZ, scale)
      : idProfile;
  }

  // 4. OD THREADING TOOL (16ER/L AG60: Equilateral 60° laydown triangle pointing straight down in -R)
  if (tool.category === 'THREAD' || tool.shape === 'TH') {
    const icDia = Math.max(6.35 * scale, (tool.ic || 9.525) * scale);
    const edgeL = icDia * Math.sqrt(3);
    const halfAng = (30 * Math.PI) / 180;
    const threadNoseR = Math.min(nr, edgeL * 0.38 * Math.tan(halfAng));

    const p0: Vec2D = { z: 0, r: 0 };
    const p1: Vec2D = {
      z: -Math.sin(halfAng) * edgeL,
      r: Math.cos(halfAng) * edgeL,
    };
    const p2: Vec2D = {
      z: Math.sin(halfAng) * edgeL,
      r: Math.cos(halfAng) * edgeL,
    };

    const rawInsert = [p0, p1, p2];
    const thCornerSegs = 16;
    const unshiftedInsert = roundPolygonCorners(
      rawInsert,
      [threadNoseR, 0.55 * scale, 0.55 * scale],
      thCornerSegs
    );
    const nosePts = unshiftedInsert.slice(0, thCornerSegs + 1);
    const minNoseR = Math.min(...nosePts.map((pt) => pt.r));
    const shiftR = -minNoseR;
    const shiftVec = (v: Vec2D): Vec2D => ({ z: v.z, r: v.r + shiftR });

    const insertPolygon = unshiftedInsert.map(shiftVec);
    const shimPolygon: Vec2D[] = rawInsert.map((pt, idx) => ({
      z: pt.z,
      r: pt.r + (idx === 0 ? 0.6 * scale : 0.3 * scale) + shiftR,
    }));

    const screwCenter: Vec2D = {
      z: 0,
      r: edgeL * Math.cos(halfAng) * (2 / 3) + shiftR,
    };

    const shankLeftZ =
      (hand === 'N' ? -s * 0.5 : Math.max(-2.5 * scale, p1.z + 2.5 * scale)) + localAxialOffZ;
    const shankRightZ = (hand === 'N' ? s * 0.5 : shankLeftZ + s) + (hand === 'N' ? localAxialOffZ : 0);
    const shankTopR = Math.max(28 * scale, (hg?.shankLengthMm ?? 70) * scale + radialOffR);
    const thNeckDeltaR = ((hg?.neckReachMm ?? 18) - 18) * scale + radialOffR;

    const holderPolygon: Vec2D[] = [
      { z: p1.z * 0.52, r: p1.r * 0.52 + shiftR },
      { z: p1.z - 1.2 * scale, r: p1.r + 2.2 * scale + shiftR },
      { z: shankLeftZ, r: Math.max(p1.r + 3 * scale, p1.r + 9 * scale + thNeckDeltaR) + shiftR },
      { z: shankLeftZ, r: shankTopR },
      { z: shankRightZ, r: shankTopR },
      { z: shankRightZ, r: Math.max(p2.r + 3 * scale, p2.r + (hand === 'N' ? 9 : 12) * scale + thNeckDeltaR) + shiftR },
      { z: p2.z + (hand === 'N' ? 1.2 : 3) * scale, r: p2.r + 1.5 * scale + shiftR },
      { z: p2.z * 0.52, r: p2.r * 0.52 + shiftR },
    ];

    const holderBodyPolygon: Vec2D[] = [
      { z: p1.z - 0.1 * scale, r: p1.r + 0.12 * scale + shiftR },
      { z: p1.z - 1.2 * scale, r: p1.r + 2.2 * scale + shiftR },
      { z: shankLeftZ, r: Math.max(p1.r + 3 * scale, p1.r + 9 * scale + thNeckDeltaR) + shiftR },
      { z: shankLeftZ, r: shankTopR },
      { z: shankRightZ, r: shankTopR },
      { z: shankRightZ, r: Math.max(p2.r + 3 * scale, p2.r + (hand === 'N' ? 9 : 12) * scale + thNeckDeltaR) + shiftR },
      { z: p2.z + (hand === 'N' ? 1.2 : 3) * scale, r: p2.r + 1.5 * scale + shiftR },
      { z: p2.z + 0.12 * scale, r: p2.r + 0.12 * scale + shiftR },
    ];

    const thProfile: Tool2DProfile = {
      category: 'THREAD',
      insertPolygon,
      shimPolygon,
      holderPolygon,
      holderBodyPolygon,
      screwCenter,
      screwRadius: Math.max(1.8 * scale, icDia * 0.21),
      noseRadius: threadNoseR,
      leadAngleDeg: 60,
      trailAngleDeg: 60,
      clearanceDeg: 30,
    };
    return extMirrorZ ? mirrorToolProfileZ(thProfile) : thProfile;
  }

  // 5. OD ROUND INSERT (RCMT / RNMG)
  const icDia = (tool.ic || 12.7) * scale;
  if (tool.shape === 'R') {
    const rad = icDia * 0.5;
    const cz = hand === 'N' ? 0 : rad;
    const insertPolygon: Vec2D[] = [];
    const segs = 36;
    for (let i = 0; i < segs; i++) {
      const a = Math.PI * 1.5 - (Math.PI * 2 * i) / segs;
      insertPolygon.push({ z: cz + Math.cos(a) * rad, r: rad + Math.sin(a) * rad });
    }
    const screwCenter: Vec2D = { z: cz, r: rad };
    const shankLeftZ = (hand === 'N' ? -s * 0.5 : 0.6 * scale) + localAxialOffZ;
    const shankRightZ = (hand === 'N' ? s * 0.5 : 0.6 * scale + s) + localAxialOffZ;
    const shankTopR = Math.max(24 * scale, (hg?.shankLengthMm ?? 72) * scale + radialOffR);
    const leftPocketZ = cz - rad;
    const rightPocketZ = cz + rad;
    const rNeckH = Math.max(icDia + 3 * scale, icDia + 8 * scale + ((hg?.neckReachMm ?? 18) - 18) * scale + radialOffR);

    const holderPolygon: Vec2D[] = [
      { z: leftPocketZ + 0.4 * scale, r: rad },
      { z: shankLeftZ, r: rNeckH },
      { z: shankLeftZ, r: shankTopR },
      { z: shankRightZ, r: shankTopR },
      { z: shankRightZ, r: rNeckH + (hand === 'N' ? 0 : 2) * scale },
      { z: rightPocketZ + (hand === 'N' ? -0.4 : 3) * scale, r: rad },
    ];
    const holderBodyPolygon: Vec2D[] = [
      { z: leftPocketZ - 0.2 * scale, r: rad },
      { z: shankLeftZ, r: rNeckH },
      { z: shankLeftZ, r: shankTopR },
      { z: shankRightZ, r: shankTopR },
      { z: shankRightZ, r: rNeckH + (hand === 'N' ? 0 : 2) * scale },
      { z: rightPocketZ + 0.2 * scale, r: rad },
    ];
    const odRoundProfile: Tool2DProfile = {
      category: 'OD_TURN',
      insertPolygon,
      holderPolygon,
      holderBodyPolygon,
      screwCenter,
      screwRadius: Math.max(1.8 * scale, rad * 0.36),
      noseRadius: rad,
      leadAngleDeg: 90,
      trailAngleDeg: 90,
      clearanceDeg: 85,
    };
    return extMirrorZ ? mirrorToolProfileZ(odRoundProfile) : odRoundProfile;
  }

  // 6. OD TURNING TOOL HOLDERS (CNMG 80°, DNMG 55°, VNMG 35°, WNMG 80° Trigon, TNMG 60°, SNMG 90°)
  const krDeg = tool.kr || 95;
  const epsDeg = INSERT_POINT_ANGLES[tool.shape] || 80;
  const clearanceDeg = Math.max(1, 180 - krDeg - epsDeg);

  // Neutral ('N') centers bisector vertically (+90°) with T8 apex at (0,0); RH ('R') / LH ('L') anchor T3 / T4
  const leadRad =
    hand === 'N'
      ? Math.PI * 0.5 + ((epsDeg * 0.5) * Math.PI) / 180
      : ((180 - krDeg) * Math.PI) / 180;
  const trailRad =
    hand === 'N'
      ? Math.PI * 0.5 - ((epsDeg * 0.5) * Math.PI) / 180
      : ((180 - krDeg - epsDeg) * Math.PI) / 180;

  const u1: Vec2D = { z: Math.cos(leadRad), r: Math.sin(leadRad) };
  const u2: Vec2D = { z: Math.cos(trailRad), r: Math.sin(trailRad) };

  let rawInsert: Vec2D[] = [];
  let cornerRadii: number[] = [];
  let pLeadShoulder: Vec2D;
  let pTrailFlank: Vec2D;
  let pBackSeat: Vec2D;
  let screwRawCenter: Vec2D;

  if (tool.shape === 'T') {
    const edgeLen = icDia * Math.sqrt(3);
    const p0 = { z: 0, r: 0 };
    const p1 = { z: u1.z * edgeLen, r: u1.r * edgeLen };
    const p2 = { z: u2.z * edgeLen, r: u2.r * edgeLen };
    rawInsert = [p0, p1, p2];
    cornerRadii = [nr, nr, nr];
    pLeadShoulder = p1;
    pTrailFlank = p2;
    pBackSeat = { z: (p1.z + p2.z) * 0.5, r: (p1.r + p2.r) * 0.5 };
    screwRawCenter = { z: (p1.z + p2.z) / 3, r: (p1.r + p2.r) / 3 };
  } else if (tool.shape === 'W') {
    const rIc = icDia * 0.5;
    const bisRad = (leadRad + trailRad) * 0.5;
    const sinHalfNose = Math.sin((40 * Math.PI) / 180);
    const cos10 = Math.cos((10 * Math.PI) / 180);
    const centerDist = rIc / sinHalfNose;
    const cz = Math.cos(bisRad) * centerDist;
    const cr = Math.sin(bisRad) * centerDist;
    const backR = rIc / cos10;

    const ptFromCenter = (degOffset: number, rad: number): Vec2D => {
      const a = bisRad + (degOffset * Math.PI) / 180;
      return { z: cz + Math.cos(a) * rad, r: cr + Math.sin(a) * rad };
    };

    const p0 = { z: 0, r: 0 };
    const p1 = ptFromCenter(120, backR);
    const p2 = ptFromCenter(60, centerDist);
    const p3 = ptFromCenter(0, backR);
    const p4 = ptFromCenter(-60, centerDist);
    const p5 = ptFromCenter(-120, backR);

    rawInsert = [p0, p1, p2, p3, p4, p5];
    cornerRadii = [nr, 0.45 * scale, nr, 0.45 * scale, nr, 0.45 * scale];
    pLeadShoulder = p2;
    pTrailFlank = p4;
    pBackSeat = p3;
    screwRawCenter = { z: cz, r: cr };
  } else {
    const edgeLen = icDia / Math.sin((epsDeg * Math.PI) / 180);
    const p0 = { z: 0, r: 0 };
    const p1 = { z: u1.z * edgeLen, r: u1.r * edgeLen };
    const p2 = { z: u2.z * edgeLen, r: u2.r * edgeLen };
    const p3 = { z: p1.z + p2.z, r: p1.r + p2.r };
    rawInsert = [p0, p1, p3, p2];
    cornerRadii = [nr, tool.shape === 'S' ? nr : 0.55 * scale, nr, tool.shape === 'S' ? nr : 0.55 * scale];
    pLeadShoulder = p1;
    pTrailFlank = p2;
    pBackSeat = p3;
    screwRawCenter = { z: p3.z * 0.5, r: p3.r * 0.5 };
  }

  const odCornerSegs = 20;
  const unshiftedInsert = roundPolygonCorners(rawInsert, cornerRadii, odCornerSegs);
  const odHalfRad = ((epsDeg * 0.5) * Math.PI) / 180;
  const odBisZ = u1.z + u2.z;
  const odBisR = u1.r + u2.r;
  const odBisLen = Math.hypot(odBisZ, odBisR) || 1;
  const odEdgeLen = Math.hypot(rawInsert[1].z, rawInsert[1].r);
  const odActualR = Math.min(nr / Math.tan(odHalfRad), odEdgeLen * 0.38) * Math.tan(odHalfRad);
  const odCenterDist = odActualR / Math.sin(odHalfRad);
  const odCz = (odBisZ / odBisLen) * odCenterDist;
  const odCr = (odBisR / odBisLen) * odCenterDist;
  const nosePts = unshiftedInsert.slice(0, odCornerSegs + 1);
  const minNoseR = Math.min(odCr - odActualR, ...nosePts.map((pt) => pt.r));
  const minNoseZ = Math.min(odCz - odActualR, ...nosePts.map((pt) => pt.z));
  const shiftZ = hand === 'N' ? -odCz : -minNoseZ;
  const shiftR = -minNoseR;
  const shiftVec = (v: Vec2D): Vec2D => ({ z: v.z + shiftZ, r: v.r + shiftR });

  const insertPolygon = unshiftedInsert.map(shiftVec);

  const shimPolygon: Vec2D[] = rawInsert.map((pt, idx) =>
    shiftVec(
      idx === 0
        ? {
            z: (u1.z + u2.z) * 0.9 * scale,
            r: (u1.r + u2.r) * 0.9 * scale,
          }
        : {
            z: pt.z + (u1.z + u2.z) * 0.25 * scale,
            r: pt.r + (u1.r + u2.r) * 0.25 * scale,
          }
    )
  );

  const screwCenter: Vec2D = shiftVec(screwRawCenter);

  const pocketLeadStart: Vec2D = shiftVec({
    z: rawInsert[1].z * 0.3,
    r: rawInsert[1].r * 0.3,
  });
  const pocketTrailStart: Vec2D = shiftVec({
    z: rawInsert[rawInsert.length - 1].z * 0.3,
    r: rawInsert[rawInsert.length - 1].r * 0.3,
  });

  const minSafeShankZ = krDeg >= 90 ? 0.5 * scale : -8 * scale;
  const baseShankLeftZ =
    hand === 'N'
      ? -s * 0.5
      : Math.max(
          minSafeShankZ,
          Math.min(pLeadShoulder.z + shiftZ - 0.5 * scale, 1.5 * scale + shiftZ)
        );
  const shankLeftZ = baseShankLeftZ + localAxialOffZ;
  const shankRightZ = shankLeftZ + s;
  const shankTopR = Math.max(24 * scale, (hg?.shankLengthMm ?? 72) * scale + radialOffR);
  const neckDeltaR = ((hg?.neckReachMm ?? 18) - 18) * scale + radialOffR;
  const neckLeftR = Math.max(
    pLeadShoulder.r + shiftR + 1.5 * scale,
    (hand === 'N'
      ? Math.max(pLeadShoulder.r + 5 * scale, pTrailFlank.r + 5 * scale, 16 * scale) + shiftR
      : Math.max(pLeadShoulder.r + 3.5 * scale, 15 * scale) + shiftR) + neckDeltaR
  );
  const neckRightR = Math.max(
    pTrailFlank.r + shiftR + 1.5 * scale,
    (hand === 'N'
      ? Math.max(pLeadShoulder.r + 5 * scale, pTrailFlank.r + 5 * scale, 16 * scale) + shiftR
      : Math.max(pTrailFlank.r + 10 * scale, 19 * scale) + shiftR) + neckDeltaR
  );

  const holderPolygon: Vec2D[] = [
    pocketLeadStart,
    shiftVec({
      z: pLeadShoulder.z - (hand === 'N' ? 3.5 : 0.5) * scale,
      r: pLeadShoulder.r + (hand === 'N' ? 1.5 : 0.8) * scale,
    }),
    {
      z: shankLeftZ,
      r: neckLeftR,
    },
    {
      z: shankLeftZ,
      r: shankTopR,
    },
    {
      z: shankRightZ,
      r: shankTopR,
    },
    {
      z: shankRightZ,
      r: neckRightR,
    },
    shiftVec({
      z: Math.max(pTrailFlank.z + 3.5 * scale, pBackSeat.z + 2.5 * scale),
      r: Math.max(pTrailFlank.r + 1.5 * scale, 3.5 * scale),
    }),
    pocketTrailStart,
  ];

  const holderBodyPolygon: Vec2D[] = [
    shiftVec({
      z: pLeadShoulder.z - 0.1 * scale,
      r: pLeadShoulder.r + 0.15 * scale,
    }),
    {
      z: shankLeftZ,
      r: neckLeftR,
    },
    {
      z: shankLeftZ,
      r: shankTopR,
    },
    {
      z: shankRightZ,
      r: shankTopR,
    },
    {
      z: shankRightZ,
      r: neckRightR,
    },
    shiftVec({
      z: Math.max(pTrailFlank.z + 3.5 * scale, pBackSeat.z + 2.5 * scale),
      r: Math.max(pTrailFlank.r + 1.5 * scale, 3.5 * scale),
    }),
    shiftVec({
      z: pTrailFlank.z + 0.15 * scale,
      r: pTrailFlank.r + 0.12 * scale,
    }),
    ...(tool.shape === 'T'
      ? []
      : [
          shiftVec({
            z: pBackSeat.z + 0.12 * scale,
            r: pBackSeat.r + 0.12 * scale,
          }),
        ]),
  ];

  const odProfile: Tool2DProfile = {
    category: 'OD_TURN',
    insertPolygon,
    shimPolygon,
    holderPolygon,
    holderBodyPolygon,
    screwCenter,
    screwRadius: Math.max(1.8 * scale, icDia * 0.19),
    noseRadius: odActualR,
    leadAngleDeg: hand === 'N' ? 90 - epsDeg * 0.5 : krDeg,
    trailAngleDeg: epsDeg,
    clearanceDeg,
  };

  return extMirrorZ ? mirrorToolProfileZ(odProfile) : odProfile;
}

export interface ResolvedToolNoseGeometry {
  /** Effective physical nose radius (mm) — equals ic/2 for round ('R') inserts */
  noseRadius: number;
  /** Nose circle center Z relative to final programmed datum (0, 0) in mm */
  noseCenterZ: number;
  /** Nose circle center R relative to final programmed datum (0, 0) in mm */
  noseCenterR: number;
  /** True when the tool's primary cutting orientation is mirrored toward +Z (back-turning / back-boring) */
  mirrorsZ: boolean;
  /** Maximum safe contour slope angle (deg from Z axis) on the -Z (chuck) side of the nose */
  leftFlankDeg: number;
  /** Maximum safe contour slope angle (deg from Z axis) on the +Z (tailstock) side of the nose */
  rightFlankDeg: number;
}

function computeContourTipDatumShift(
  tool: IsoTool,
  rNose: number,
  extMirrorZ: boolean,
  idBackBore: boolean
): { dz: number; dr: number; desiredCz: number; desiredCr: number } {
  const isId = tool.category === 'ID_BORE';
  const hand = tool.hand || 'R';
  const mirrorsZ = isId ? idBackBore : extMirrorZ;
  const baseNoseCz = hand === 'N' ? 0 : mirrorsZ ? -rNose : rNose;
  const baseNoseCr = isId ? -rNose : rNose;

  const isContourTool =
    (tool.category === 'OD_TURN' || tool.category === 'ID_BORE') &&
    tool.shape !== 'G' &&
    tool.shape !== 'TH' &&
    tool.shape !== 'DR';
  if (!isContourTool) {
    return { dz: 0, dr: 0, desiredCz: baseNoseCz, desiredCr: baseNoseCr };
  }

  const tip = Number.isFinite(tool.tip) ? Math.round(tool.tip) : isId ? 2 : 3;
  let desiredCz = baseNoseCz;
  let desiredCr = baseNoseCr;

  if (tip === 0 || tip === 9) {
    desiredCz = 0;
    desiredCr = 0;
  } else if (tip === 8) {
    desiredCz = 0;
    desiredCr = rNose;
  } else if (tip === 6) {
    desiredCz = 0;
    desiredCr = -rNose;
  } else if (tip === 5) {
    desiredCz = -rNose;
    desiredCr = 0;
  } else if (tip === 7) {
    desiredCz = rNose;
    desiredCr = 0;
  } else if (tip >= 1 && tip <= 4) {
    if (hand === 'N') {
      desiredCz = tip === 1 || tip === 4 ? -rNose : rNose;
      desiredCr = tip === 1 || tip === 2 ? -rNose : rNose;
    } else {
      const naturalTipForState = isId ? (mirrorsZ ? 1 : 2) : mirrorsZ ? 4 : 3;
      const defaultUnmirroredTip = isId
        ? hand === 'L' && tool.mounting === 'INVERTED'
          ? 1
          : 2
        : hand === 'L' && tool.mounting !== 'FACE_UP'
        ? 4
        : 3;
      if (tip === naturalTipForState || tip === defaultUnmirroredTip) {
        desiredCz = baseNoseCz;
        desiredCr = baseNoseCr;
      } else {
        desiredCz = tip === 1 || tip === 4 ? -rNose : rNose;
        desiredCr = tip === 1 || tip === 2 ? -rNose : rNose;
      }
    }
  }

  return {
    dz: desiredCz - baseNoseCz,
    dr: desiredCr - baseNoseCr,
    desiredCz,
    desiredCr,
  };
}

/**
 * Resolves exact nose-circle center `(noseCenterZ, noseCenterR)`, effective nose radius,
 * turret/mounting axial mirroring, and left/right flank clearance angles in `computeTool2DGeometry(tool, 1.0, turret)` space.
 */
export function resolveToolNoseGeometry(
  tool: IsoTool,
  turret: 'REAR' | 'FRONT' = 'REAR'
): ResolvedToolNoseGeometry {
  const base = computeBaseTool2DGeometry(tool, 1.0, turret);
  const rNose = base.noseRadius > 0 ? base.noseRadius : tool.nr > 0 ? tool.nr : 0.4;
  const extMirrorZ = doesExternalToolMirrorZ(tool, turret);
  const idBackBore = doesIdToolBackBore(tool, turret);
  const isId = tool.category === 'ID_BORE';
  const mirrorsZ = isId ? idBackBore : extMirrorZ;
  const hand = tool.hand || 'R';

  const { desiredCz, desiredCr } = computeContourTipDatumShift(
    tool,
    rNose,
    extMirrorZ,
    idBackBore
  );

  const hg = tool.holderGeometry;
  const netOffZ = (hg?.insertOffsetZMm ?? 0) - (hg?.tipOffsetZMm ?? 0);
  const netOffR = (hg?.insertOffsetRMm ?? 0) - (hg?.tipOffsetRMm ?? 0);

  const epsDeg = INSERT_POINT_ANGLES[tool.shape] || 80;
  const krDeg = tool.kr || 95;
  const psiDeg = Math.max(1.0, 180 - krDeg - epsDeg);

  let leftFlankDeg = 90;
  let rightFlankDeg = 90;
  if (
    tool.category === 'GROOVE' ||
    tool.category === 'FACE_GROOVE' ||
    tool.category === 'DRILL' ||
    tool.shape === 'G' ||
    tool.shape === 'DR'
  ) {
    leftFlankDeg = 90;
    rightFlankDeg = 90;
  } else if (tool.category === 'THREAD' || tool.shape === 'TH') {
    leftFlankDeg = 60;
    rightFlankDeg = 60;
  } else if (tool.shape === 'R') {
    leftFlankDeg = 85;
    rightFlankDeg = 85;
  } else if (hand === 'N') {
    const symDeg = Math.max(5, 90 - epsDeg * 0.5);
    leftFlankDeg = symDeg;
    rightFlankDeg = symDeg;
  } else if (mirrorsZ) {
    leftFlankDeg = psiDeg;
    rightFlankDeg = Math.min(180, Math.max(15, krDeg));
  } else {
    leftFlankDeg = Math.min(180, Math.max(15, krDeg));
    rightFlankDeg = psiDeg;
  }

  return {
    noseRadius: rNose,
    noseCenterZ: desiredCz + netOffZ,
    noseCenterR: desiredCr + netOffR,
    mirrorsZ,
    leftFlankDeg,
    rightFlankDeg,
  };
}

/**
 * Computes approximate 2D (z, r) geometry for a lathe tool & holder assembly
 * with the programmed cutting tip at (z = 0, r = 0), honoring ISO T1..T9 tip numbers, custom parametric
 * or polygon holderGeometry, rigid insert repositioning, and custom tool tip datum offsets.
 */
export function computeTool2DGeometry(
  tool: IsoTool,
  scale = 1.0,
  turret: 'REAR' | 'FRONT' = 'REAR'
): Tool2DProfile {
  const base = computeBaseTool2DGeometry(tool, scale, turret);
  const extMirrorZ = doesExternalToolMirrorZ(tool, turret);
  const idBackBore = doesIdToolBackBore(tool, turret);
  const tipShift = computeContourTipDatumShift(
    tool,
    base.noseRadius,
    extMirrorZ,
    idBackBore
  );
  const hg = tool.holderGeometry;

  const translatePts = (pts: Vec2D[] | undefined, dz: number, dr: number): Vec2D[] | undefined =>
    pts?.map((p) => ({ z: p.z + dz, r: p.r + dr }));

  let profile: Tool2DProfile = base;

  if (hg && hg.mode === 'CUSTOM_POLYGON' && hg.customPolygon && hg.customPolygon.length >= 3) {
    const customPts = hg.customPolygon.map((pt) => ({
      z: pt.z * scale,
      r: pt.r * scale,
    }));
    profile = {
      ...profile,
      holderPolygon: customPts,
      holderBodyPolygon: customPts,
    };
  }

  // 1. Apply ISO T1..T9 imaginary tool nose datum alignment if non-default tip selected
  if (Math.abs(tipShift.dz) > 1e-6 || Math.abs(tipShift.dr) > 1e-6) {
    profile = {
      ...profile,
      insertPolygon: profile.insertPolygon.map((p) => ({
        z: p.z + tipShift.dz,
        r: p.r + tipShift.dr,
      })),
      extraInsertPolygons: profile.extraInsertPolygons?.map((poly) =>
        poly.map((p) => ({ z: p.z + tipShift.dz, r: p.r + tipShift.dr }))
      ),
      shimPolygon: translatePts(profile.shimPolygon, tipShift.dz, tipShift.dr),
      holderPolygon: profile.holderPolygon.map((p) => ({
        z: p.z + tipShift.dz,
        r: p.r + tipShift.dr,
      })),
      holderBodyPolygon: translatePts(profile.holderBodyPolygon, tipShift.dz, tipShift.dr),
      screwCenter: profile.screwCenter
        ? { z: profile.screwCenter.z + tipShift.dz, r: profile.screwCenter.r + tipShift.dr }
        : undefined,
      extraScrewCenters: profile.extraScrewCenters?.map((sc) => ({
        z: sc.z + tipShift.dz,
        r: sc.r + tipShift.dr,
      })),
    };
  }

  if (!hg) return profile;

  // 2. Rigidly reposition insert(s) (+ associated hardware) without altering insert shape geometry
  const insDz = (hg.insertOffsetZMm ?? 0) * scale;
  const insDr = (hg.insertOffsetRMm ?? 0) * scale;
  const hasPrimaryInsShift = Math.abs(insDz) > 1e-6 || Math.abs(insDr) > 1e-6;
  const hasExtraInsShift = Boolean(
    hg.extraInsertOffsets?.some((o) => Math.abs(o.z) > 1e-6 || Math.abs(o.r) > 1e-6)
  );

  if (hasPrimaryInsShift || hasExtraInsShift) {
    const shiftUnderShim = profile.category !== 'DRILL';
    profile = {
      ...profile,
      insertPolygon: hasPrimaryInsShift
        ? profile.insertPolygon.map((p) => ({ z: p.z + insDz, r: p.r + insDr }))
        : profile.insertPolygon,
      shimPolygon:
        hasPrimaryInsShift && shiftUnderShim
          ? translatePts(profile.shimPolygon, insDz, insDr)
          : profile.shimPolygon,
      screwCenter:
        hasPrimaryInsShift && profile.screwCenter
          ? { z: profile.screwCenter.z + insDz, r: profile.screwCenter.r + insDr }
          : profile.screwCenter,
      extraInsertPolygons: profile.extraInsertPolygons?.map((poly, idx) => {
        const off = hg.extraInsertOffsets?.[idx];
        if (!off || (Math.abs(off.z) <= 1e-6 && Math.abs(off.r) <= 1e-6)) return poly;
        const oz = off.z * scale;
        const or = off.r * scale;
        return poly.map((p) => ({ z: p.z + oz, r: p.r + or }));
      }),
      extraScrewCenters: profile.extraScrewCenters?.map((sc, idx) => {
        const off = hg.extraInsertOffsets?.[idx];
        if (!off || (Math.abs(off.z) <= 1e-6 && Math.abs(off.r) <= 1e-6)) return sc;
        return { z: sc.z + off.z * scale, r: sc.r + off.r * scale };
      }),
    };
  }

  // 3. Apply custom Tool Tip datum position: moving tip to (+tipDz, +tipDr) shifts assembly by (-tipDz, -tipDr)
  const tipDz = (hg.tipOffsetZMm ?? 0) * scale;
  const tipDr = (hg.tipOffsetRMm ?? 0) * scale;
  if (Math.abs(tipDz) > 1e-6 || Math.abs(tipDr) > 1e-6) {
    profile = {
      ...profile,
      insertPolygon: profile.insertPolygon.map((p) => ({ z: p.z - tipDz, r: p.r - tipDr })),
      extraInsertPolygons: profile.extraInsertPolygons?.map((poly) =>
        poly.map((p) => ({ z: p.z - tipDz, r: p.r - tipDr }))
      ),
      shimPolygon: translatePts(profile.shimPolygon, -tipDz, -tipDr),
      holderPolygon: profile.holderPolygon.map((p) => ({ z: p.z - tipDz, r: p.r - tipDr })),
      holderBodyPolygon: translatePts(profile.holderBodyPolygon, -tipDz, -tipDr),
      screwCenter: profile.screwCenter
        ? { z: profile.screwCenter.z - tipDz, r: profile.screwCenter.r - tipDr }
        : undefined,
      extraScrewCenters: profile.extraScrewCenters?.map((sc) => ({
        z: sc.z - tipDz,
        r: sc.r - tipDr,
      })),
    };
  }

  return profile;
}
