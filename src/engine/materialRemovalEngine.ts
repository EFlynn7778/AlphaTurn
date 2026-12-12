import { computeWorkholdingGeometry } from '../data/latheData';
import { doesExternalToolMirrorZ, doesIdToolBackBore } from '../data/presets';
import { IsoTool, StockConfig, ToolpathSegment } from '../types/cam';
import { computeTool2DGeometry, resolveToolNoseGeometry, Vec2D } from '../utils/toolGeometry';

export interface RadialInterval {
  r0: number;
  r1: number;
}

export interface LiveWorkpieceResult {
  /** Primary closed cross-section polygon (backward-compatible) */
  primaryPoly: Array<{ z: number; r: number }>;
  /** Solid stock still held by the chuck. */
  polygons: Array<Array<{ z: number; r: number }>>;
  /** Separated pieces retained only for display, not further machining. */
  detachedPolygons?: Array<Array<{ z: number; r: number }>>;
}

interface PrecomputedToolCutter {
  toolId: string;
  category: IsoTool['category'];
  insertPolygon: Vec2D[];
  cutterPolygon: Vec2D[];
  uMin: number;
  uMax: number;
  lutStep: number;
  lutCount: number;
  vMinLut: Float64Array;
  vMaxLut: Float64Array;
}

/**
 * Builds an approximate 2D cutting profile polygon and a 5-micron vertical slice LUT `[vMin(u), vMax(u)]`
 * for any ISO turning, grooving, threading, boring, or drilling tool.
 */
function buildPrecomputedToolCutter(
  tool: IsoTool,
  maxStockR: number,
  turret: 'REAR' | 'FRONT' = 'REAR'
): PrecomputedToolCutter {
  const geom = computeTool2DGeometry(tool, 1.0, turret);
  const insertPoly = geom.insertPolygon;
  const clearanceTopR = Math.max(65, maxStockR * 2.4 + 25);

  let cutterPoly: Vec2D[] = [];

  const extMirrorsZ = doesExternalToolMirrorZ(tool, turret);
  const idBackBore = doesIdToolBackBore(tool, turret);
  const netInsDz =
    (tool.holderGeometry?.insertOffsetZMm ?? 0) - (tool.holderGeometry?.tipOffsetZMm ?? 0);
  const netInsDr =
    (tool.holderGeometry?.insertOffsetRMm ?? 0) - (tool.holderGeometry?.tipOffsetRMm ?? 0);
  const shiftAnalytic = (pts: Vec2D[]) =>
    Math.abs(netInsDz) > 1e-6 || Math.abs(netInsDr) > 1e-6
      ? pts.map((p) => ({ z: p.z + netInsDz, r: p.r + netInsDr }))
      : pts;

  if (geom.category === 'FACE_GROOVE') {
    const w = Math.max(0.5, tool.ic || 3.0);
    const cornerR = Math.min(tool.nr > 0 ? tool.nr : 0.8, w * 0.32);
    const segs = 12;
    const pts: Vec2D[] = [];
    // Inner face-groove corner arc at z=0, r=cornerR..0
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI * 1.5 - (Math.PI * 0.5 * s) / segs; // 1.5*PI to PI
      pts.push({
        z: cornerR + Math.cos(a) * cornerR,
        r: cornerR + Math.sin(a) * cornerR,
      });
    }
    // Outer face-groove corner arc at z=0, r=w-cornerR..w
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI - (Math.PI * 0.5 * s) / segs; // PI to 0.5*PI
      pts.push({
        z: cornerR + Math.cos(a) * cornerR,
        r: w - cornerR + Math.sin(a) * cornerR,
      });
    }
    pts.push({ z: 36, r: w });
    pts.push({ z: 36, r: 0 });
    cutterPoly = shiftAnalytic(pts);
  } else if (geom.category === 'GROOVE' || (geom.category !== 'ID_BORE' && tool.shape === 'G')) {
    const w = Math.max(0.5, tool.ic || 3.0);
    const cornerR = Math.min(tool.nr > 0 ? tool.nr : 0.8, w * 0.32);
    const segs = 14;
    const pts: Vec2D[] = [];
    // Left bottom corner arc (u from 0 to cornerR)
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI + (Math.PI * 0.5 * s) / segs; // PI to 1.5*PI
      pts.push({
        z: cornerR + Math.cos(a) * cornerR,
        r: cornerR + Math.sin(a) * cornerR,
      });
    }
    // Right bottom corner arc (u from w - cornerR to w)
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI * 1.5 + (Math.PI * 0.5 * s) / segs; // 1.5*PI to 2*PI
      pts.push({
        z: w - cornerR + Math.cos(a) * cornerR,
        r: cornerR + Math.sin(a) * cornerR,
      });
    }
    // Extend straight up the grooving blade walls so deep grooves & parting cuts have parallel walls
    pts.push({ z: w, r: clearanceTopR });
    pts.push({ z: 0, r: clearanceTopR });
    cutterPoly = shiftAnalytic(extMirrorsZ ? pts.map((p) => ({ z: -p.z, r: p.r })) : pts);
  } else if (geom.category === 'ID_BORE' && tool.shape === 'G') {
    const w = Math.max(0.5, tool.ic || 3.0);
    const cornerR = Math.min(tool.nr > 0 ? tool.nr : 0.8, w * 0.32);
    const segs = 12;
    const pts: Vec2D[] = [];
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI - (Math.PI * 0.5 * s) / segs; // PI to 0.5*PI
      pts.push({
        z: cornerR + Math.cos(a) * cornerR,
        r: -cornerR + Math.sin(a) * cornerR,
      });
    }
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI * 0.5 - (Math.PI * 0.5 * s) / segs; // 0.5*PI to 0
      pts.push({
        z: w - cornerR + Math.cos(a) * cornerR,
        r: -cornerR + Math.sin(a) * cornerR,
      });
    }
    pts.push({ z: w, r: -clearanceTopR });
    pts.push({ z: 0, r: -clearanceTopR });
    cutterPoly = shiftAnalytic(idBackBore ? pts.map((p) => ({ z: -p.z, r: p.r })) : pts);
  } else if (geom.category === 'ID_BORE' && tool.shape === 'TH') {
    cutterPoly = insertPoly.slice();
  } else if (geom.category === 'ID_BORE' && tool.shape === 'R') {
    const nose = resolveToolNoseGeometry(tool, turret);
    const rad = nose.noseRadius;
    const cz = nose.noseCenterZ;
    const cr = nose.noseCenterR;
    const pts: Vec2D[] = [];
    const segs = 24;
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI - (Math.PI * s) / segs; // PI to 0 (upper hemisphere)
      pts.push({ z: cz + Math.cos(a) * rad, r: cr + Math.sin(a) * rad });
    }
    pts.push({ z: cz + rad, r: -clearanceTopR });
    pts.push({ z: cz - rad, r: -clearanceTopR });
    cutterPoly = pts;
  } else if (geom.category === 'ID_BORE') {
    const idLeadEndIdx = Math.min(insertPoly.length - 1, 19);
    const pLeadEnd = insertPoly[idLeadEndIdx];
    const pTrailEnd = insertPoly[insertPoly.length - 1];
    const pts: Vec2D[] = [];
    for (let i = 0; i <= idLeadEndIdx; i++) {
      pts.push(insertPoly[i]);
    }
    pts.push({ z: pLeadEnd.z, r: -clearanceTopR });
    pts.push({
      z:
        idBackBore
          ? Math.min(pLeadEnd.z - 2, pTrailEnd.z)
          : Math.max(pLeadEnd.z + 2, pTrailEnd.z),
      r: -clearanceTopR,
    });
    pts.push(pTrailEnd);
    cutterPoly = pts;
  } else if (geom.category === 'THREAD' || tool.shape === 'TH') {
    cutterPoly = insertPoly.slice();
  } else if (geom.category === 'DRILL' || tool.shape === 'DR') {
    cutterPoly = insertPoly.slice();
  } else if (tool.shape === 'R') {
    const nose = resolveToolNoseGeometry(tool, turret);
    const rad = nose.noseRadius;
    const cz = nose.noseCenterZ;
    const cr = nose.noseCenterR;
    const pts: Vec2D[] = [];
    const segs = 24;
    for (let s = 0; s <= segs; s++) {
      const a = Math.PI + (Math.PI * s) / segs; // PI to 2*PI (lower hemisphere)
      pts.push({ z: cz + Math.cos(a) * rad, r: cr + Math.sin(a) * rad });
    }
    pts.push({ z: cz + rad, r: clearanceTopR });
    pts.push({ z: cz - rad, r: clearanceTopR });
    cutterPoly = pts;
  } else {
    const odLeadEndIdx = Math.min(insertPoly.length - 1, 21);
    const pLeadTop = insertPoly[odLeadEndIdx];
    const pTrailEnd = insertPoly[insertPoly.length - 1];
    const pts: Vec2D[] = [];
    for (let i = 0; i <= odLeadEndIdx; i++) {
      pts.push(insertPoly[i]);
    }
    pts.push({ z: pLeadTop.z, r: clearanceTopR });
    pts.push({
      z:
        extMirrorsZ
          ? Math.min(pLeadTop.z - 2, pTrailEnd.z)
          : Math.max(pLeadTop.z + 2, pTrailEnd.z),
      r: clearanceTopR,
    });
    pts.push(pTrailEnd);
    cutterPoly = pts;
  }

  let uMin = Infinity;
  let uMax = -Infinity;
  for (const p of cutterPoly) {
    if (p.z < uMin) uMin = p.z;
    if (p.z > uMax) uMax = p.z;
  }
  if (!Number.isFinite(uMin) || uMax <= uMin) {
    uMin = -2;
    uMax = 10;
  }

  const lutStep = 0.008; // 8-micron axial slice LUT
  const lutCount = Math.max(16, Math.ceil((uMax - uMin) / lutStep) + 1);
  const vMinLut = new Float64Array(lutCount).fill(Infinity);
  const vMaxLut = new Float64Array(lutCount).fill(-Infinity);

  const n = cutterPoly.length;
  for (let e = 0; e < n; e++) {
    const pA = cutterPoly[e];
    const pB = cutterPoly[(e + 1) % n];
    const za = pA.z;
    const zb = pB.z;
    const minE = Math.min(za, zb);
    const maxE = Math.max(za, zb);
    const idx0 = Math.max(0, Math.floor((minE - uMin) / lutStep));
    const idx1 = Math.min(lutCount - 1, Math.ceil((maxE - uMin) / lutStep));
    const dz = zb - za;
    const absDz = Math.abs(dz);

    if (absDz < 1e-6) {
      const idx = Math.max(0, Math.min(lutCount - 1, Math.round((za - uMin) / lutStep)));
      vMinLut[idx] = Math.min(vMinLut[idx], pA.r, pB.r);
      vMaxLut[idx] = Math.max(vMaxLut[idx], pA.r, pB.r);
      continue;
    }

    for (let idx = idx0; idx <= idx1; idx++) {
      const u = uMin + idx * lutStep;
      if (u < minE - 1e-5 || u > maxE + 1e-5) continue;
      const t = Math.max(0, Math.min(1, (u - za) / dz));
      const r = pA.r + t * (pB.r - pA.r);
      if (r < vMinLut[idx]) vMinLut[idx] = r;
      if (r > vMaxLut[idx]) vMaxLut[idx] = r;
    }
  }

  return {
    toolId: tool.id,
    category: geom.category,
    insertPolygon: insertPoly,
    cutterPolygon: cutterPoly,
    uMin,
    uMax,
    lutStep,
    lutCount,
    vMinLut,
    vMaxLut,
  };
}
/**
 * Evaluates the precomputed tool cutter vertical span `[vMin, vMax]` at local axial offset `u = z - tipZ`.
 */
function sampleToolSpanAtU(
  cutter: PrecomputedToolCutter,
  u: number
): { vMin: number; vMax: number } | null {
  if (u < cutter.uMin - 1e-4 || u > cutter.uMax + 1e-4) return null;
  const fIdx = (u - cutter.uMin) / cutter.lutStep;
  const idx = Math.max(0, Math.min(cutter.lutCount - 1, Math.round(fIdx)));
  const vMin = cutter.vMinLut[idx];
  const vMax = cutter.vMaxLut[idx];
  if (!Number.isFinite(vMin) || !Number.isFinite(vMax) || vMax < vMin) return null;
  return { vMin, vMax };
}

/**
 * Subtracts a radial cut interval `[cut0, cut1]` from a column's disjoint solid intervals `col`.
 * Performs exact 1D Boolean difference: trims, deletes, or splits intervals (supporting overhangs & grooves).
 */
function subtractIntervalFromColumn(
  col: RadialInterval[],
  cut0: number,
  cut1: number
): void {
  const c0 = Math.max(0, cut0);
  const c1 = cut1;
  if (c1 <= c0 + 1e-4 || col.length === 0) return;

  for (let i = col.length - 1; i >= 0; i--) {
    const iv = col[i];
    if (c1 <= iv.r0 + 1e-5 || c0 >= iv.r1 - 1e-5) {
      continue;
    }
    const keepBottom = c0 > iv.r0 + 0.008;
    const keepTop = c1 < iv.r1 - 0.008;

    if (keepBottom && keepTop) {
      // Split interval into two disjoint solid intervals (undercut / overhang / face groove)
      const topPart: RadialInterval = { r0: c1, r1: iv.r1 };
      iv.r1 = c0;
      col.splice(i + 1, 0, topPart);
    } else if (keepBottom) {
      iv.r1 = c0;
    } else if (keepTop) {
      iv.r0 = c1;
    } else {
      col.splice(i, 1);
    }
  }
}

function lowerBound(arr: Float64Array, val: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < val) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Stamps a static tool cutter at `(tipZ, tipR)` onto the multi-interval voxel/dexel columns.
 */
function stampCutterOnGrid(
  cols: RadialInterval[][],
  zStations: Float64Array,
  cutter: PrecomputedToolCutter,
  tipZ: number,
  tipR: number
): void {
  const zStart = tipZ + cutter.uMin;
  const zEnd = tipZ + cutter.uMax;
  const b0 = Math.max(0, lowerBound(zStations, zStart) - 1);
  const b1 = Math.min(zStations.length - 1, lowerBound(zStations, zEnd) + 1);

  for (let b = b0; b <= b1; b++) {
    const u = zStations[b] - tipZ;
    const span = sampleToolSpanAtU(cutter, u);
    if (!span) continue;
    subtractIntervalFromColumn(cols[b], tipR + span.vMin, tipR + span.vMax);
  }
}

/**
 * Sweeps a 2D tool cutter linearly from `(z1, r1)` to `(z2, r2)` using exact Minkowski sum prism slicing:
 * At each axial station `z`, the swept radial interval is the union/hull of:
 * 1. The cutter polygon at start `(z1, r1)`,
 * 2. The cutter polygon at end `(z2, r2)`, and
 * 3. The swept trajectories of the cutter polygon vertices along `(z1, r1) -> (z2, r2)`.
 */
function sweepCutterLinearOnGrid(
  cols: RadialInterval[][],
  zStations: Float64Array,
  cutter: PrecomputedToolCutter,
  z1: number,
  r1: number,
  z2: number,
  r2: number
): void {
  const dz = z2 - z1;
  const dr = r2 - r1;
  const dist = Math.hypot(dz, dr);
  if (dist < 1e-4) {
    stampCutterOnGrid(cols, zStations, cutter, z2, r2);
    return;
  }

  const zSweepMin = Math.min(z1, z2) + cutter.uMin;
  const zSweepMax = Math.max(z1, z2) + cutter.uMax;
  const b0 = Math.max(0, lowerBound(zStations, zSweepMin) - 1);
  const b1 = Math.min(zStations.length - 1, lowerBound(zStations, zSweepMax) + 1);

  // Pure radial plunge / facing move (|dz| < 0.005mm)
  if (Math.abs(dz) < 0.005) {
    const rLowTip = Math.min(r1, r2);
    const rHighTip = Math.max(r1, r2);
    const midZ = (z1 + z2) * 0.5;
    for (let b = b0; b <= b1; b++) {
      const u = zStations[b] - midZ;
      const span = sampleToolSpanAtU(cutter, u);
      if (!span) continue;
      subtractIntervalFromColumn(cols[b], rLowTip + span.vMin, rHighTip + span.vMax);
    }
    return;
  }

  const poly = cutter.cutterPolygon;
  const nVerts = poly.length;
  const invDz = 1.0 / dz;

  for (let b = b0; b <= b1; b++) {
    const z = zStations[b];
    let cMin = Infinity;
    let cMax = -Infinity;

    // 1. Start cap: cutter at (z1, r1)
    const span1 = sampleToolSpanAtU(cutter, z - z1);
    if (span1) {
      if (r1 + span1.vMin < cMin) cMin = r1 + span1.vMin;
      if (r1 + span1.vMax > cMax) cMax = r1 + span1.vMax;
    }

    // 2. End cap: cutter at (z2, r2)
    const span2 = sampleToolSpanAtU(cutter, z - z2);
    if (span2) {
      if (r2 + span2.vMin < cMin) cMin = r2 + span2.vMin;
      if (r2 + span2.vMax > cMax) cMax = r2 + span2.vMax;
    }

    // 3. Swept trajectories of cutter polygon vertices & edges from (z1, r1) to (z2, r2)
    for (let v = 0; v < nVerts; v++) {
      const pt = poly[v];
      const s = (z - z1 - pt.z) * invDz;
      if (s >= 0.0 && s <= 1.0) {
        const rSwept = r1 + pt.r + s * dr;
        if (rSwept < cMin) cMin = rSwept;
        if (rSwept > cMax) cMax = rSwept;
      }
    }

    if (cMax >= cMin) {
      subtractIntervalFromColumn(cols[b], cMin, cMax);
    }
  }
}

function simplifyClosedPolygonDP(
  pts: Array<{ z: number; r: number }>,
  tol: number
): Array<{ z: number; r: number }> {
  if (pts.length <= 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  // Always preserve sharp corners (> 10 deg turn) and local extrema so nose arcs and shoulders stay crisp
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const dz1 = curr.z - prev.z;
    const dr1 = curr.r - prev.r;
    const dz2 = next.z - curr.z;
    const dr2 = next.r - curr.r;
    const l1 = Math.hypot(dz1, dr1);
    const l2 = Math.hypot(dz2, dr2);
    if (l1 > 1e-5 && l2 > 1e-5) {
      const dot = (dz1 * dz2 + dr1 * dr2) / (l1 * l2);
      if (dot < 0.985) {
        keep[i] = 1;
      }
    }
  }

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

/**
 * Extracts closed, non-self-intersecting 2D boundary polygons from the Multi-Interval Radial Dexel Grid
 * using the exact planar interval-ribbon half-edge bijection, after filtering out detached flying chips.
 */
function extractPolygonsFromDexelGrid(
  cols: RadialInterval[][],
  zStations: Float64Array,
  stock: StockConfig,
  keepAllComponents = false
): Array<Array<{ z: number; r: number }>> {
  const numBins = cols.length;

  // 1. Clean tiny slivers (< 0.015mm) and merge micro-gaps (< 0.015mm) in each column
  for (let b = 0; b < numBins; b++) {
    const col = cols[b];
    if (col.length === 0) continue;
    const cleaned: RadialInterval[] = [];
    for (let i = 0; i < col.length; i++) {
      const iv = col[i];
      if (iv.r1 - iv.r0 < 0.015) continue;
      if (cleaned.length > 0 && iv.r0 - cleaned[cleaned.length - 1].r1 < 0.015) {
        cleaned[cleaned.length - 1].r1 = Math.max(cleaned[cleaned.length - 1].r1, iv.r1);
      } else {
        cleaned.push({ r0: iv.r0, r1: iv.r1 });
      }
    }
    cols[b] = cleaned;
  }

  // Assign flat node IDs to all intervals across all columns
  const colNodeOffsets = new Int32Array(numBins + 1);
  let totalNodes = 0;
  for (let b = 0; b < numBins; b++) {
    colNodeOffsets[b] = totalNodes;
    totalNodes += cols[b].length;
  }
  colNodeOffsets[numBins] = totalNodes;

  if (totalNodes === 0) return [];

  const nodeCol = new Int32Array(totalNodes);
  const nodeIdxInCol = new Int32Array(totalNodes);
  for (let b = 0; b < numBins; b++) {
    const base = colNodeOffsets[b];
    for (let k = 0; k < cols[b].length; k++) {
      nodeCol[base + k] = b;
      nodeIdxInCol[base + k] = k;
    }
  }

  // 2. Connected-Component Analysis to discard detached flying chips / severed face-allowance scrap rings
  const adj: number[][] = Array.from({ length: totalNodes }, () => []);
  for (let b = 0; b < numBins - 1; b++) {
    const L = cols[b];
    const R = cols[b + 1];
    const baseL = colNodeOffsets[b];
    const baseR = colNodeOffsets[b + 1];
    for (let p = 0; p < L.length; p++) {
      for (let q = 0; q < R.length; q++) {
        const overlap = Math.min(L[p].r1, R[q].r1) - Math.max(L[p].r0, R[q].r0);
        if (overlap > 0.02) {
          adj[baseL + p].push(baseR + q);
          adj[baseR + q].push(baseL + p);
        }
      }
    }
  }

  const compId = new Int32Array(totalNodes).fill(-1);
  const validNode = new Uint8Array(totalNodes);
  let numComps = 0;
  const stockArea = Math.max(1, (stock.stickout + stock.faceAllow) * (stock.od * 0.5));

  for (let start = 0; start < totalNodes; start++) {
    if (compId[start] !== -1) continue;
    const cid = numComps++;
    const queue = [start];
    compId[start] = cid;
    let head = 0;
    let area = 0;
    let minCol = numBins;
    let minZ = Infinity;
    let maxZ = -Infinity;

    while (head < queue.length) {
      const u = queue[head++];
      const b = nodeCol[u];
      const k = nodeIdxInCol[u];
      const iv = cols[b][k];
      const z = zStations[b];
      const dz =
        b < numBins - 1
          ? zStations[b + 1] - zStations[b]
          : b > 0
          ? zStations[b] - zStations[b - 1]
          : 0.1;
      area += (iv.r1 - iv.r0) * dz;
      if (b < minCol) minCol = b;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;

      for (const v of adj[u]) {
        if (compId[v] === -1) {
          compId[v] = cid;
          queue.push(v);
        }
      }
    }

    // Keep chuck-clamped stock (minCol <= 2) OR major parted-off workpiece body (minZ < -3mm and area > 3% of stock)
    const isClampedAtChuck = minCol <= 2;
    const isMajorPartedBody = minZ < -3.0 && maxZ - minZ > 3.5 && area > stockArea * 0.03;
    if (keepAllComponents || isClampedAtChuck || isMajorPartedBody) {
      for (const u of queue) validNode[u] = 1;
    }
  }

  // Filter out invalid scrap nodes and rebuild clean cols
  for (let b = 0; b < numBins; b++) {
    const base = colNodeOffsets[b];
    const nextCol: RadialInterval[] = [];
    for (let k = 0; k < cols[b].length; k++) {
      if (validNode[base + k]) nextCol.push(cols[b][k]);
    }
    cols[b] = nextCol;
  }

  // Re-index surviving solid intervals
  totalNodes = 0;
  for (let b = 0; b < numBins; b++) {
    colNodeOffsets[b] = totalNodes;
    totalNodes += cols[b].length;
  }
  colNodeOffsets[numBins] = totalNodes;
  if (totalNodes === 0) return [];

  const survCol = new Int32Array(totalNodes);
  const survIdx = new Int32Array(totalNodes);
  for (let b = 0; b < numBins; b++) {
    const base = colNodeOffsets[b];
    for (let k = 0; k < cols[b].length; k++) {
      survCol[base + k] = b;
      survIdx[base + k] = k;
    }
  }

  // 3. Build Planar Half-Edge Next Pointers:
  // Half-edge 2 * u     = Top(u)    (directed left -> right along r1)
  // Half-edge 2 * u + 1 = Bottom(u) (directed right -> left along r0)
  const numHalfEdges = totalNodes * 2;
  const nextHalfEdge = new Int32Array(numHalfEdges).fill(-1);

  // Left boundary of column 0
  for (let k = 0; k < cols[0].length; k++) {
    const u = colNodeOffsets[0] + k;
    nextHalfEdge[2 * u + 1] = 2 * u; // Bottom(0, k) -> Top(0, k)
  }

  // Right boundary of column numBins - 1
  const lastB = numBins - 1;
  for (let k = 0; k < cols[lastB].length; k++) {
    const u = colNodeOffsets[lastB] + k;
    nextHalfEdge[2 * u] = 2 * u + 1; // Top(lastB, k) -> Bottom(lastB, k)
  }

  // Internal column interfaces b | b + 1
  for (let b = 0; b < numBins - 1; b++) {
    const L = cols[b];
    const R = cols[b + 1];
    const baseL = colNodeOffsets[b];
    const baseR = colNodeOffsets[b + 1];
    const nL = L.length;
    const nR = R.length;

    const visitedL = new Uint8Array(nL);
    const visitedR = new Uint8Array(nR);

    for (let pStart = 0; pStart < nL; pStart++) {
      if (visitedL[pStart]) continue;
      // Find connected overlap cluster of L and R
      const compL: number[] = [pStart];
      const compR: number[] = [];
      visitedL[pStart] = 1;

      let changed = true;
      while (changed) {
        changed = false;
        for (const p of compL) {
          for (let q = 0; q < nR; q++) {
            if (visitedR[q]) continue;
            if (Math.min(L[p].r1, R[q].r1) - Math.max(L[p].r0, R[q].r0) > 0.015) {
              visitedR[q] = 1;
              compR.push(q);
              changed = true;
            }
          }
        }
        for (const q of compR) {
          for (let p = 0; p < nL; p++) {
            if (visitedL[p]) continue;
            if (Math.min(L[p].r1, R[q].r1) - Math.max(L[p].r0, R[q].r0) > 0.015) {
              visitedL[p] = 1;
              compL.push(p);
              changed = true;
            }
          }
        }
      }

      compL.sort((a, c) => a - c);
      compR.sort((a, c) => a - c);

      if (compR.length === 0) {
        // Right termination cap: Top(b, pStart) -> Bottom(b, pStart)
        const u = baseL + pStart;
        nextHalfEdge[2 * u] = 2 * u + 1;
      } else {
        // 1. Top-most L connects to Top-most R
        const pTop = compL[compL.length - 1];
        const qTop = compR[compR.length - 1];
        nextHalfEdge[2 * (baseL + pTop)] = 2 * (baseR + qTop);

        // 2. Bottom-most R connects to Bottom-most L
        const pBot = compL[0];
        const qBot = compR[0];
        nextHalfEdge[2 * (baseR + qBot) + 1] = 2 * (baseL + pBot) + 1;

        // 3. Adjacent L intervals turn around their right crotch: Top(L_m) -> Bottom(L_{m+1})
        for (let m = 0; m < compL.length - 1; m++) {
          const uLow = baseL + compL[m];
          const uHigh = baseL + compL[m + 1];
          nextHalfEdge[2 * uLow] = 2 * uHigh + 1;
        }

        // 4. Adjacent R intervals turn around their left crotch: Bottom(R_n) -> Top(R_{n-1})
        for (let n = 1; n < compR.length; n++) {
          const vHigh = baseR + compR[n];
          const vLow = baseR + compR[n - 1];
          nextHalfEdge[2 * vHigh + 1] = 2 * vLow;
        }
      }
    }

    // Any R interval not overlapping any L interval forms a left termination cap
    for (let q = 0; q < nR; q++) {
      if (!visitedR[q]) {
        const v = baseR + q;
        nextHalfEdge[2 * v + 1] = 2 * v; // Bottom(b+1, q) -> Top(b+1, q)
      }
    }
  }

  // 4. Trace closed half-edge loops into 2D polygons
  const visitedHe = new Uint8Array(numHalfEdges);
  const rawPolys: Array<{ poly: Array<{ z: number; r: number }>; area: number }> = [];

  for (let startHe = 0; startHe < numHalfEdges; startHe++) {
    if (visitedHe[startHe] || nextHalfEdge[startHe] === -1) continue;

    const loopPts: Array<{ z: number; r: number }> = [];
    let currHe = startHe;
    let safety = 0;
    while (!visitedHe[currHe] && currHe !== -1 && safety < numHalfEdges + 10) {
      visitedHe[currHe] = 1;
      safety++;
      const node = currHe >> 1;
      const isBottom = (currHe & 1) === 1;
      const b = survCol[node];
      const k = survIdx[node];
      const iv = cols[b][k];
      const z = zStations[b];
      const r = isBottom ? iv.r0 : iv.r1;

      const prevPt = loopPts[loopPts.length - 1];
      if (!prevPt || Math.hypot(z - prevPt.z, r - prevPt.r) > 1e-4) {
        // Snap true 90-degree vertical wall steps (slope > 88 deg across a fine shoulder station)
        if (
          prevPt &&
          Math.abs(z - prevPt.z) > 1e-5 &&
          Math.abs(z - prevPt.z) < 0.03 &&
          Math.abs(r - prevPt.r) > 0.9
        ) {
          loopPts.push({ z, r: prevPt.r });
        }
        loopPts.push({ z, r });
      }
      currHe = nextHalfEdge[currHe];
    }

    if (loopPts.length >= 3) {
      const simplified = simplifyClosedPolygonDP(loopPts, 0.004);
      // Compute signed shoelace area
      let signedArea = 0;
      for (let i = 0; i < simplified.length; i++) {
        const p1 = simplified[i];
        const p2 = simplified[(i + 1) % simplified.length];
        signedArea += p1.z * p2.r - p2.z * p1.r;
      }
      const absArea = Math.abs(signedArea) * 0.5;
      if (absArea > 0.25) {
        rawPolys.push({ poly: simplified, area: absArea });
      }
    }
  }

  // Sort polygons by area descending so the main workpiece is first
  rawPolys.sort((a, b) => b.area - a.area);
  return rawPolys.map((p) => p.poly);
}

/**
 * Evaluates all solid radial intervals `[r0, r1]` of a closed 2D upper-half cross-section polygon at axial station `z`.
 */
export function rasterizePolygonIntervalsAtZ(
  poly: Array<{ z: number; r: number }>,
  z: number
): RadialInterval[] {
  const n = poly.length;
  if (n < 3) return [];

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const pz = poly[i].z;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  if (z < minZ - 1e-3 || z > maxZ + 1e-3) return [];

  // Nudge exact boundary queries slightly inward so vertical end-cap faces remain solid
  const zQuery = Math.max(minZ + 2e-4, Math.min(maxZ - 2e-4, z));
  const crossings: number[] = [];

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if ((a.z <= zQuery && zQuery < b.z) || (b.z <= zQuery && zQuery < a.z)) {
      const dz = b.z - a.z;
      if (Math.abs(dz) > 1e-9) {
        const t = (zQuery - a.z) / dz;
        crossings.push(Math.max(0, a.r + t * (b.r - a.r)));
      }
    }
  }

  if (crossings.length < 2) return [];
  crossings.sort((x, y) => x - y);

  const intervals: RadialInterval[] = [];
  for (let k = 0; k + 1 < crossings.length; k += 2) {
    const r0 = Math.max(0, crossings[k]);
    const r1 = Math.max(0, crossings[k + 1]);
    if (r1 - r0 > 0.015) {
      if (intervals.length > 0 && r0 - intervals[intervals.length - 1].r1 < 0.015) {
        intervals[intervals.length - 1].r1 = Math.max(intervals[intervals.length - 1].r1, r1);
      } else {
        intervals.push({ r0, r1 });
      }
    }
  }
  return intervals;
}

function initializeDexelColumns(
  stock: StockConfig,
  zStations: Float64Array,
  zMin: number,
  zMax: number
): RadialInterval[][] {
  const numBins = zStations.length;
  const cols: RadialInterval[][] = new Array(numBins);
  const customPoly = stock.customStockPoly;

  if (customPoly && customPoly.length >= 3) {
    for (let b = 0; b < numBins; b++) {
      cols[b] = rasterizePolygonIntervalsAtZ(customPoly, zStations[b]);
    }
    return cols;
  }

  const maxStockR = stock.od * 0.5;
  const initInnerR = stock.id * 0.5;
  for (let b = 0; b < numBins; b++) {
    const zb = zStations[b];
    if (zb >= zMin - 1e-3 && zb <= zMax + 1e-3 && maxStockR > initInnerR + 0.01) {
      cols[b] = [{ r0: initInnerR, r1: maxStockR }];
    } else {
      cols[b] = [];
    }
  }
  return cols;
}

function cloneDexelColumns(cols: RadialInterval[][]): RadialInterval[][] {
  const out: RadialInterval[][] = new Array(cols.length);
  for (let b = 0; b < cols.length; b++) {
    const src = cols[b];
    const dst: RadialInterval[] = new Array(src.length);
    for (let k = 0; k < src.length; k++) {
      dst[k] = { r0: src[k].r0, r1: src[k].r1 };
    }
    out[b] = dst;
  }
  return out;
}

function separatePartedStock(
  cols: RadialInterval[][],
  zStations: Float64Array,
  stock: StockConfig,
  splitZ: number,
  detachedPolygons: Array<Array<{ z: number; r: number }>>
): void {
  const detachedCols = cols.map((col, b) => {
    if (zStations[b] <= splitZ) return [];
    cols[b] = [];
    return col;
  });
  detachedPolygons.push(...extractPolygonsFromDexelGrid(detachedCols, zStations, stock, true));
}

function extractHeldStock(
  cols: RadialInterval[][],
  zStations: Float64Array,
  stock: StockConfig,
  separated: boolean
): Array<Array<{ z: number; r: number }>> {
  const polygons = extractPolygonsFromDexelGrid(cloneDexelColumns(cols), zStations, stock);
  return separated && polygons.length === 0
    ? extractPolygonsFromDexelGrid(cloneDexelColumns(cols), zStations, stock, true)
    : polygons;
}

function sweepSingleSegmentOnGrid(
  cols: RadialInterval[][],
  zStations: Float64Array,
  seg: ToolpathSegment,
  localT: number,
  toolMap: Map<string, IsoTool>,
  cutterMap: Map<string, PrecomputedToolCutter>,
  fallbackTool: IsoTool | undefined,
  maxStockR: number,
  turret: 'REAR' | 'FRONT',
  hasDrilledBoreRef: { value: boolean }
): void {
  if (seg.type === 'RAPID' || localT <= 0) return;

  const tool = toolMap.get(seg.toolId) || fallbackTool;
  if (!tool) return;
  let cutter = cutterMap.get(tool.id);
  if (!cutter) {
    cutter = buildPrecomputedToolCutter(tool, maxStockR, turret);
    cutterMap.set(tool.id, cutter);
  }

  const numBins = zStations.length;
  const z1 = seg.from.z;
  const r1 = seg.from.x * 0.5;
  let z2 = seg.from.z + (seg.to.z - seg.from.z) * localT;
  let r2 = (seg.from.x + (seg.to.x - seg.from.x) * localT) * 0.5;

  if (seg.arc) {
    const ang = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * localT;
    z2 = seg.arc.cz + seg.arc.r * Math.cos(ang);
    r2 = seg.arc.cr + seg.arc.r * Math.sin(ang);
  }

  // 1. Axial Drilling / Combined Center Drilling / U-Drill / Rigid Tapping
  if (seg.type === 'DRILL' || cutter.category === 'DRILL') {
    hasDrilledBoreRef.value = true;
    const bodyR = Math.max(1, (tool.ic || 14) * 0.5);
    const isUDrill =
      tool.drillType === 'U_DRILL' || (tool.category === 'DRILL' && tool.shape === 'W');
    const isTap = !isUDrill && tool.drillType === 'TAP';

    if (isTap) {
      const pitch = Math.max(0.4, tool.tapPitchMm || seg.feed || 1.5);
      const threadDepthR = 0.541266 * pitch;
      const minorR = Math.max(0.5, bodyR - threadDepthR);
      const chamferLen = 2.5 * pitch;
      const minTapZ = Math.min(z1, z2);
      const b0 = Math.max(0, lowerBound(zStations, minTapZ) - 1);
      for (let b = b0; b < numBins; b++) {
        const zb = zStations[b];
        if (zb >= minTapZ) {
          const depthFromTip = zb - minTapZ;
          const leadFrac = Math.min(1, depthFromTip / Math.max(0.1, chamferLen));
          const maxCrestR = minorR + (bodyR - minorR) * leadFrac;
          // Periodic 60° internal V-thread profile locked to Z=0 phase so peck/retract passes stay synchronized
          const phase = (((-zb) % pitch) + pitch) % pitch;
          const tri = 1 - Math.abs(phase / pitch - 0.5) * 2; // 0 at root, 1 at crest
          const rCut = minorR + (maxCrestR - minorR) * Math.min(1, tri * 1.15);
          subtractIntervalFromColumn(cols[b], minorR * 0.96, rCut);
        }
      }
      return;
    }

    const isCenterDrill =
      !isUDrill &&
      tool.centerDrillPilotDia !== undefined &&
      tool.centerDrillPilotDia > 0 &&
      tool.centerDrillPilotDia < (tool.ic || 14);
    const pilotR = isCenterDrill ? Math.max(0.4, tool.centerDrillPilotDia! * 0.5) : bodyR;
    const halfPtDeg = isUDrill
      ? Math.max(55, Math.min(88, (tool.uDrillPointAngleDeg ?? 140) * 0.5))
      : 59;
    const tipLen = pilotR / Math.tan((halfPtDeg * Math.PI) / 180);
    const pilotFluteLen = isCenterDrill ? Math.max(1.2, pilotR * 2.1) : 0;
    const csHalfRad = (((tool.centerDrillAngleDeg || 60) * 0.5) * Math.PI) / 180;
    const csConeLen = isCenterDrill
      ? Math.max(0.5, (bodyR - pilotR) / Math.tan(csHalfRad))
      : 0;
    const minDrillZ = Math.min(z1, z2);
    const b0 = Math.max(0, lowerBound(zStations, minDrillZ) - 1);
    for (let b = b0; b < numBins; b++) {
      const zb = zStations[b];
      if (zb >= minDrillZ) {
        const depthFromTip = zb - minDrillZ;
        let rCone: number;
        if (!isCenterDrill) {
          rCone =
            depthFromTip >= tipLen
              ? bodyR
              : Math.max(0, (depthFromTip / Math.max(0.05, tipLen)) * bodyR);
        } else if (depthFromTip < tipLen) {
          rCone = Math.max(0, (depthFromTip / Math.max(0.05, tipLen)) * pilotR);
        } else if (depthFromTip < tipLen + pilotFluteLen) {
          rCone = pilotR;
        } else if (depthFromTip < tipLen + pilotFluteLen + csConeLen) {
          const frac = (depthFromTip - tipLen - pilotFluteLen) / Math.max(0.05, csConeLen);
          rCone = pilotR + frac * (bodyR - pilotR);
        } else {
          rCone = bodyR;
        }
        subtractIntervalFromColumn(cols[b], 0, rCone);
      }
    }
    return;
  }

  // Ensure pre-drilled pilot hole if ID_BORE runs without a prior DRILL op on solid stock
  if (cutter.category === 'ID_BORE' && !hasDrilledBoreRef.value) {
    hasDrilledBoreRef.value = true;
    const pilotR = Math.max(4, Math.min(r1, r2) - 1.2);
    for (let b = 0; b < numBins; b++) {
      subtractIntervalFromColumn(cols[b], 0, pilotR);
    }
  }

  // 2. Single-Point Threading: periodic V-thread insert teeth stamped at lead/pitch intervals
  if (seg.type === 'THREAD' || cutter.category === 'THREAD') {
    const pitch = Math.max(0.35, seg.feed || 2.0);
    const dzTotal = seg.to.z - seg.from.z;
    const drTotal = (seg.to.x - seg.from.x) * 0.5;
    if (z2 <= z1) {
      for (let zTooth = z1; zTooth >= z2; zTooth -= pitch) {
        const frac = Math.abs(dzTotal) > 1e-4 ? (zTooth - z1) / dzTotal : 0;
        const rTooth = r1 + Math.max(0, Math.min(1, frac)) * drTotal;
        stampCutterOnGrid(cols, zStations, cutter, zTooth, rTooth);
      }
    } else {
      for (let zTooth = z1; zTooth <= z2; zTooth += pitch) {
        const frac = Math.abs(dzTotal) > 1e-4 ? (zTooth - z1) / dzTotal : 0;
        const rTooth = r1 + Math.max(0, Math.min(1, frac)) * drTotal;
        stampCutterOnGrid(cols, zStations, cutter, zTooth, rTooth);
      }
    }
    stampCutterOnGrid(cols, zStations, cutter, z2, r2);
    return;
  }

  // 3. Circular Arc Interpolation (G02/G03) or Linear Interpolation (G01)
  if (seg.arc && localT > 0.002) {
    const arcSweep = Math.abs((seg.arc.endA - seg.arc.startA) * localT * seg.arc.r);
    const steps = Math.max(12, Math.min(48, Math.ceil(arcSweep / 0.25)));
    for (let s = 0; s < steps; s++) {
      const aA = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * localT * (s / steps);
      const aB = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * localT * ((s + 1) / steps);
      const za = seg.arc.cz + seg.arc.r * Math.cos(aA);
      const ra = seg.arc.cr + seg.arc.r * Math.sin(aA);
      const zbSeg = seg.arc.cz + seg.arc.r * Math.cos(aB);
      const rb = seg.arc.cr + seg.arc.r * Math.sin(aB);
      sweepCutterLinearOnGrid(cols, zStations, cutter, za, ra, zbSeg, rb);
    }
  } else {
    sweepCutterLinearOnGrid(cols, zStations, cutter, z1, r1, z2, r2);
  }
}

function resolveDexelBounds(stock: StockConfig): { zMin: number; zMax: number; maxStockR: number; initInnerR: number } {
  const wh = computeWorkholdingGeometry(stock);
  let zMin = wh.barBackZ;
  let zMax = stock.faceAllow;
  let maxStockR = stock.od * 0.5;
  const initInnerR = stock.id * 0.5;

  if (stock.customStockPoly && stock.customStockPoly.length >= 3) {
    let polyMinZ = Infinity;
    let polyMaxZ = -Infinity;
    let polyMaxR = 0;
    for (const p of stock.customStockPoly) {
      if (p.z < polyMinZ) polyMinZ = p.z;
      if (p.z > polyMaxZ) polyMaxZ = p.z;
      if (p.r > polyMaxR) polyMaxR = p.r;
    }
    if (Number.isFinite(polyMinZ) && Number.isFinite(polyMaxZ)) {
      zMin = Math.min(zMin, polyMinZ);
      zMax = Math.max(zMax, polyMaxZ);
      maxStockR = Math.max(maxStockR, polyMaxR);
    }
  }

  return { zMin, zMax, maxStockR, initInnerR };
}

function buildFallbackStockPoly(
  stock: StockConfig,
  zMin: number,
  zMax: number,
  initInnerR: number,
  maxStockR: number
): Array<{ z: number; r: number }> {
  if (stock.customStockPoly && stock.customStockPoly.length >= 3) {
    return stock.customStockPoly;
  }
  return [
    { z: zMin, r: initInnerR },
    { z: zMin, r: maxStockR },
    { z: zMax, r: maxStockR },
    { z: zMax, r: initInnerR },
  ];
}

const CHECKPOINT_STRIDE = 24;

export interface DexelCheckpointSession {
  stock: StockConfig;
  segments: ToolpathSegment[];
  turret: 'REAR' | 'FRONT';
  zMin: number;
  zMax: number;
  maxStockR: number;
  initInnerR: number;
  masterZStations: Float64Array;
  segStartTimes: Float64Array;
  totalDuration: number;
  toolMap: Map<string, IsoTool>;
  cutterMap: Map<string, PrecomputedToolCutter>;
  fallbackTool?: IsoTool;
  checkpoints: Array<{
    segStartIdx: number;
    cols: RadialInterval[][];
    hasDrilledBore: boolean;
    detachedPolygons: Array<Array<{ z: number; r: number }>>;
    separated: boolean;
  }>;
  initialResult: LiveWorkpieceResult;
  finalResult: LiveWorkpieceResult;
}

/**
 * Precomputes a checkpointed Multi-Interval Radial Dexel session with snapshots every 24 segments.
 * Enables < 1 ms 60 FPS scrubbing and playback on programs of arbitrary length while preserving
 * 25-micron active-tip sub-bin fidelity.
 */
export function buildDexelCheckpointSession(
  stock: StockConfig,
  segments: ToolpathSegment[],
  tools: IsoTool[],
  turret: 'REAR' | 'FRONT' = 'REAR'
): DexelCheckpointSession {
  const wh = computeWorkholdingGeometry(stock);
  const { zMin, zMax, maxStockR, initInnerR } = resolveDexelBounds(stock);

  const shoulderZs: number[] = [zMin, wh.shoulderZ, wh.jawNoseZ, 0, zMax];
  if (stock.customStockPoly) {
    for (const pt of stock.customStockPoly) {
      shoulderZs.push(pt.z);
    }
  }
  const segStartTimes = new Float64Array(segments.length);
  let totalDuration = 0;
  for (let i = 0; i < segments.length; i++) {
    segStartTimes[i] = totalDuration;
    const seg = segments[i];
    totalDuration += seg.duration;
    if (seg.type !== 'RAPID' && Math.abs(seg.to.z - seg.from.z) < 0.08) {
      shoulderZs.push(seg.to.z);
    }
  }

  const rawZ: number[] = [];
  const masterBins = 1280;
  const zSpan = Math.max(1e-3, zMax - zMin);
  for (let i = 0; i < masterBins; i++) {
    rawZ.push(zMin + (zSpan * i) / (masterBins - 1));
  }
  for (const sz of shoulderZs) {
    if (sz > zMin && sz < zMax) {
      rawZ.push(sz - 0.002, sz, sz + 0.002);
    }
  }
  rawZ.sort((a, b) => a - b);

  const dedupZ: number[] = [rawZ[0]];
  for (let i = 1; i < rawZ.length; i++) {
    if (rawZ[i] - dedupZ[dedupZ.length - 1] >= 0.0015) {
      dedupZ.push(rawZ[i]);
    }
  }
  const masterZStations = new Float64Array(dedupZ);

  const toolMap = new Map<string, IsoTool>();
  const cutterMap = new Map<string, PrecomputedToolCutter>();
  for (const t of tools) {
    toolMap.set(t.id, t);
    cutterMap.set(t.id, buildPrecomputedToolCutter(t, maxStockR, turret));
  }

  const masterCols = initializeDexelColumns(stock, masterZStations, zMin, zMax);
  const initPolys = extractPolygonsFromDexelGrid(cloneDexelColumns(masterCols), masterZStations, stock);
  const fallbackPoly = buildFallbackStockPoly(stock, zMin, zMax, initInnerR, maxStockR);
  const initialResult: LiveWorkpieceResult = {
    primaryPoly: initPolys.length > 0 ? initPolys[0] : fallbackPoly,
    polygons: initPolys.length > 0 ? initPolys : [fallbackPoly],
  };

  const hasInitialBore =
    initInnerR > 0.05 ||
    Boolean(
      stock.customStockPoly &&
        stock.customStockPoly.some((p) => p.r > 0.5 && p.r < maxStockR * 0.65)
    );
  const hasDrilledBoreRef = { value: hasInitialBore };

  const checkpoints: DexelCheckpointSession['checkpoints'] = [
    {
      segStartIdx: 0,
      cols: cloneDexelColumns(masterCols),
      hasDrilledBore: hasDrilledBoreRef.value,
      detachedPolygons: [],
      separated: false,
    },
  ];

  const detachedPolygons: Array<Array<{ z: number; r: number }>> = [];
  let separated = false;
  for (let i = 0; i < segments.length; i++) {
    sweepSingleSegmentOnGrid(
      masterCols,
      masterZStations,
      segments[i],
      1.0,
      toolMap,
      cutterMap,
      tools[0],
      maxStockR,
      turret,
      hasDrilledBoreRef
    );
    const separation = segments[i].partOffSeparation;
    if (separation) {
      separatePartedStock(masterCols, masterZStations, stock, separation.z, detachedPolygons);
      separated = true;
    }
    if ((i + 1) % CHECKPOINT_STRIDE === 0 && i + 1 < segments.length) {
      checkpoints.push({
        segStartIdx: i + 1,
        cols: cloneDexelColumns(masterCols),
        hasDrilledBore: hasDrilledBoreRef.value,
        detachedPolygons: [...detachedPolygons],
        separated,
      });
    }
  }

  const finalPolys = extractHeldStock(masterCols, masterZStations, stock, separated);
  const finalResult: LiveWorkpieceResult = {
    primaryPoly: finalPolys[0] ?? (separated ? [] : fallbackPoly),
    polygons: finalPolys.length > 0 || separated ? finalPolys : [fallbackPoly],
    detachedPolygons,
  };

  return {
    stock,
    segments,
    turret,
    zMin,
    zMax,
    maxStockR,
    initInnerR,
    masterZStations,
    segStartTimes,
    totalDuration,
    toolMap,
    cutterMap,
    fallbackTool: tools[0],
    checkpoints,
    initialResult,
    finalResult,
  };
}

function sampleCheckpointColumnsAtStations(
  cpCols: RadialInterval[][],
  masterZ: Float64Array,
  targetZ: Float64Array
): RadialInterval[][] {
  const nTarget = targetZ.length;
  const nMaster = masterZ.length;
  const out: RadialInterval[][] = new Array(nTarget);
  let mIdx = 0;

  for (let b = 0; b < nTarget; b++) {
    const z = targetZ[b];
    while (mIdx + 1 < nMaster && masterZ[mIdx + 1] <= z) {
      mIdx++;
    }
    const zLo = masterZ[mIdx];
    if (Math.abs(z - zLo) <= 1e-5 || mIdx + 1 >= nMaster) {
      const src = cpCols[mIdx];
      const dst: RadialInterval[] = new Array(src.length);
      for (let k = 0; k < src.length; k++) dst[k] = { r0: src[k].r0, r1: src[k].r1 };
      out[b] = dst;
      continue;
    }

    const zHi = masterZ[mIdx + 1];
    const dz = zHi - zLo;
    const t = dz > 1e-6 ? Math.max(0, Math.min(1, (z - zLo) / dz)) : 0;
    const colLo = cpCols[mIdx];
    const colHi = cpCols[mIdx + 1];

    // Linearly interpolate smooth tapers/arcs across fine sub-bins; preserve crisp vertical shoulders
    if (colLo.length === colHi.length && colLo.length > 0) {
      let smoothMatch = true;
      for (let k = 0; k < colLo.length; k++) {
        if (Math.abs(colHi[k].r0 - colLo[k].r0) > 0.65 || Math.abs(colHi[k].r1 - colLo[k].r1) > 0.65) {
          smoothMatch = false;
          break;
        }
      }
      if (smoothMatch) {
        const dst: RadialInterval[] = new Array(colLo.length);
        for (let k = 0; k < colLo.length; k++) {
          dst[k] = {
            r0: colLo[k].r0 + t * (colHi[k].r0 - colLo[k].r0),
            r1: colLo[k].r1 + t * (colHi[k].r1 - colLo[k].r1),
          };
        }
        out[b] = dst;
        continue;
      }
    }

    const nearest = t < 0.5 ? colLo : colHi;
    const dst: RadialInterval[] = new Array(nearest.length);
    for (let k = 0; k < nearest.length; k++) dst[k] = { r0: nearest[k].r0, r1: nearest[k].r1 };
    out[b] = dst;
  }

  return out;
}

/**
 * Evaluates a precomputed `DexelCheckpointSession` at `simProgress` in O(CHECKPOINT_STRIDE) time.
 */
export function evaluateDexelSession(
  session: DexelCheckpointSession,
  simProgress: number
): LiveWorkpieceResult {
  const { segments, segStartTimes, totalDuration } = session;
  if (segments.length === 0 || simProgress <= 1e-6) {
    return session.initialResult;
  }
  if (simProgress >= totalDuration - 1e-6) {
    return session.finalResult;
  }

  // Binary search active segment at simProgress
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segStartTimes[mid] <= simProgress) lo = mid;
    else hi = mid - 1;
  }
  const activeIdx = lo;
  const activeSeg = segments[activeIdx];
  const localActiveT =
    activeSeg.duration > 0
      ? Math.max(0, Math.min(1, (simProgress - segStartTimes[activeIdx]) / activeSeg.duration))
      : 1;

  let activeTipZ: number;
  if (activeSeg.arc) {
    const ang = activeSeg.arc.startA + (activeSeg.arc.endA - activeSeg.arc.startA) * localActiveT;
    activeTipZ = activeSeg.arc.cz + activeSeg.arc.r * Math.cos(ang);
  } else {
    activeTipZ = activeSeg.from.z + (activeSeg.to.z - activeSeg.from.z) * localActiveT;
  }

  // Build frame Z-stations by merging masterZStations with 25-micron active-tip window
  let zStations = session.masterZStations;
  if (activeTipZ >= session.zMin - 5 && activeTipZ <= session.zMax + 15) {
    const winStart = Math.max(session.zMin, activeTipZ - 3.0);
    const winEnd = Math.min(session.zMax, activeTipZ + 12.0);
    const fineStep = 0.025;
    const merged: number[] = [];
    const master = session.masterZStations;
    let mPtr = 0;
    while (mPtr < master.length && master[mPtr] < winStart) {
      merged.push(master[mPtr++]);
    }
    let fZ = winStart;
    while (fZ <= winEnd) {
      while (mPtr < master.length && master[mPtr] <= fZ) {
        const cand = master[mPtr++];
        if (merged.length === 0 || cand - merged[merged.length - 1] >= 0.0015) {
          merged.push(cand);
        }
      }
      if (merged.length === 0 || fZ - merged[merged.length - 1] >= 0.0015) {
        merged.push(fZ);
      }
      fZ += fineStep;
    }
    while (mPtr < master.length) {
      const cand = master[mPtr++];
      if (merged.length === 0 || cand - merged[merged.length - 1] >= 0.0015) {
        merged.push(cand);
      }
    }
    zStations = new Float64Array(merged);
  }

  // Find nearest checkpoint <= activeIdx
  const cpIdx = Math.min(
    session.checkpoints.length - 1,
    Math.floor(activeIdx / CHECKPOINT_STRIDE)
  );
  const cp = session.checkpoints[cpIdx];
  const cols =
    zStations === session.masterZStations
      ? cloneDexelColumns(cp.cols)
      : sampleCheckpointColumnsAtStations(cp.cols, session.masterZStations, zStations);
  const hasDrilledBoreRef = { value: cp.hasDrilledBore };
  const detachedPolygons = [...cp.detachedPolygons];
  let separated = cp.separated;

  for (let i = cp.segStartIdx; i <= activeIdx; i++) {
    const t = i < activeIdx ? 1.0 : localActiveT;
    sweepSingleSegmentOnGrid(
      cols,
      zStations,
      segments[i],
      t,
      session.toolMap,
      session.cutterMap,
      session.fallbackTool,
      session.maxStockR,
      session.turret,
      hasDrilledBoreRef
    );
    const separation = segments[i].partOffSeparation;
    if (t >= 1 && separation) {
      separatePartedStock(cols, zStations, session.stock, separation.z, detachedPolygons);
      separated = true;
    }
  }

  const polygons = extractHeldStock(cols, zStations, session.stock, separated);
  const fallbackPoly = buildFallbackStockPoly(
    session.stock,
    session.zMin,
    session.zMax,
    session.initInnerR,
    session.maxStockR
  );

  return {
    primaryPoly: polygons[0] ?? (separated ? [] : fallbackPoly),
    polygons: polygons.length > 0 || separated ? polygons : [fallbackPoly],
    detachedPolygons,
  };
}

/**
 * Computes the exact live workpiece cross-section polygon(s) at any `simProgress` timestamp
 * using an adaptive Multi-Interval Radial Dexel / Voxel Boolean CSG Grid and exact swept
 * tool insert polygons (`insertPolygon`).
 */
export function computeLiveWorkpieceState(
  stock: StockConfig,
  segments: ToolpathSegment[],
  tools: IsoTool[],
  simProgress: number,
  turret: 'REAR' | 'FRONT' = 'REAR'
): LiveWorkpieceResult {
  const wh = computeWorkholdingGeometry(stock);
  const { zMin, zMax, maxStockR, initInnerR } = resolveDexelBounds(stock);

  let activeTipZ: number | null = null;
  const shoulderZs: number[] = [zMin, wh.shoulderZ, wh.jawNoseZ, 0, zMax];
  if (stock.customStockPoly) {
    for (const pt of stock.customStockPoly) {
      shoulderZs.push(pt.z);
    }
  }
  {
    let acc = 0;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.type !== 'RAPID' && Math.abs(seg.to.z - seg.from.z) < 0.06) {
        shoulderZs.push(seg.to.z);
      }
      if (activeTipZ === null && (simProgress <= acc + seg.duration || i === segments.length - 1)) {
        const localT =
          seg.duration > 0 ? Math.max(0, Math.min(1, (simProgress - acc) / seg.duration)) : 1;
        if (seg.arc) {
          const ang = seg.arc.startA + (seg.arc.endA - seg.arc.startA) * localT;
          activeTipZ = seg.arc.cz + seg.arc.r * Math.cos(ang);
        } else {
          activeTipZ = seg.from.z + (seg.to.z - seg.from.z) * localT;
        }
      }
      acc += seg.duration;
    }
  }

  const rawZ: number[] = [];
  const baseBins = 680;
  const zSpan = Math.max(1e-3, zMax - zMin);
  for (let i = 0; i < baseBins; i++) {
    rawZ.push(zMin + (zSpan * i) / (baseBins - 1));
  }
  if (activeTipZ !== null && activeTipZ >= zMin - 5 && activeTipZ <= zMax + 15) {
    const winStart = Math.max(zMin, activeTipZ - 3.0);
    const winEnd = Math.min(zMax, activeTipZ + 12.0);
    const fineStep = 0.025;
    for (let z = winStart; z <= winEnd; z += fineStep) {
      rawZ.push(z);
    }
  }
  for (const sz of shoulderZs) {
    if (sz > zMin && sz < zMax) {
      rawZ.push(sz - 0.002, sz, sz + 0.002);
    }
  }
  rawZ.sort((a, b) => a - b);

  const dedupZ: number[] = [rawZ[0]];
  for (let i = 1; i < rawZ.length; i++) {
    if (rawZ[i] - dedupZ[dedupZ.length - 1] >= 0.0015) {
      dedupZ.push(rawZ[i]);
    }
  }
  const zStations = new Float64Array(dedupZ);
  const cols = initializeDexelColumns(stock, zStations, zMin, zMax);

  const toolMap = new Map<string, IsoTool>();
  const cutterMap = new Map<string, PrecomputedToolCutter>();
  for (const t of tools) {
    toolMap.set(t.id, t);
    cutterMap.set(t.id, buildPrecomputedToolCutter(t, maxStockR, turret));
  }

  let acc = 0;
  const hasDrilledBoreRef = {
    value:
      initInnerR > 0.05 ||
      Boolean(
        stock.customStockPoly &&
          stock.customStockPoly.some((p) => p.r > 0.5 && p.r < maxStockR * 0.65)
      ),
  };

  const detachedPolygons: Array<Array<{ z: number; r: number }>> = [];
  let separated = false;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (acc >= simProgress && simProgress >= 0) break;
    const localT =
      seg.duration > 0 ? Math.max(0, Math.min(1, (simProgress - acc) / seg.duration)) : 1;
    acc += seg.duration;
    sweepSingleSegmentOnGrid(
      cols,
      zStations,
      seg,
      localT,
      toolMap,
      cutterMap,
      tools[0],
      maxStockR,
      turret,
      hasDrilledBoreRef
    );
    if (localT >= 1 && seg.partOffSeparation) {
      separatePartedStock(cols, zStations, stock, seg.partOffSeparation.z, detachedPolygons);
      separated = true;
    }
  }

  const polygons = extractHeldStock(cols, zStations, stock, separated);
  const fallbackPoly = buildFallbackStockPoly(stock, zMin, zMax, initInnerR, maxStockR);

  return {
    primaryPoly: polygons[0] ?? (separated ? [] : fallbackPoly),
    polygons: polygons.length > 0 || separated ? polygons : [fallbackPoly],
    detachedPolygons,
  };
}

export interface WorkpieceProbeSample {
  z: number;
  machinedOuterDia: number | null;
  machinedInnerDia: number | null;
  targetOdDia: number | null;
  targetIdDia: number | null;
  /** Signed radial stock excess on OD (mm): > 0 = unmachined stock remaining, < 0 = gouge / overcut */
  odExcessMm: number | null;
  /** Signed radial stock excess on ID (mm): > 0 = stock left in bore, < 0 = over-bored gouge */
  idExcessMm: number | null;
  wallThicknessMm: number | null;
}

function sampleOpenPolylineRadiusAtZ(
  poly: Array<{ z: number; r: number }>,
  z: number,
  preferOuter: boolean
): number | null {
  if (!poly || poly.length < 2) return null;
  let bestR: number | null = null;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i];
    const b = poly[i + 1];
    const zLo = Math.min(a.z, b.z);
    const zHi = Math.max(a.z, b.z);
    if (z < zLo - 1e-3 || z > zHi + 1e-3) continue;
    const dz = b.z - a.z;
    let rCand: number;
    if (Math.abs(dz) < 1e-5) {
      rCand = preferOuter ? Math.max(a.r, b.r) : Math.min(a.r, b.r);
    } else {
      const t = Math.max(0, Math.min(1, (z - a.z) / dz));
      rCand = a.r + t * (b.r - a.r);
    }
    if (bestR === null) {
      bestR = rCand;
    } else {
      bestR = preferOuter ? Math.max(bestR, rCand) : Math.min(bestR, rCand);
    }
  }
  return bestR;
}

/**
 * Probes the live machined Dexel cross-section polygon(s) and target OD/ID contours at axial station `z`
 * for high-precision (+/- 0.001 mm) 2D & 3D metrology inspection.
 */
export function probeWorkpieceAtZ(
  z: number,
  workpiecePolys: Array<Array<{ z: number; r: number }>>,
  odPoly: Array<{ z: number; r: number }>,
  idPoly: Array<{ z: number; r: number }>
): WorkpieceProbeSample {
  let maxOuterR = -Infinity;
  let minInnerR = Infinity;
  let hasMaterial = false;

  for (const poly of workpiecePolys) {
    const ivs = rasterizePolygonIntervalsAtZ(poly, z);
    for (const iv of ivs) {
      hasMaterial = true;
      if (iv.r1 > maxOuterR) maxOuterR = iv.r1;
      if (iv.r0 < minInnerR) minInnerR = iv.r0;
    }
  }

  const machinedOuterDia = hasMaterial && Number.isFinite(maxOuterR) ? maxOuterR * 2 : null;
  const machinedInnerDia =
    hasMaterial && Number.isFinite(minInnerR) ? (minInnerR > 0.025 ? minInnerR * 2 : 0) : null;

  const targetOdR = sampleOpenPolylineRadiusAtZ(odPoly, z, true);
  const targetIdR = idPoly.length >= 2 ? sampleOpenPolylineRadiusAtZ(idPoly, z, false) : null;

  const targetOdDia = targetOdR !== null ? targetOdR * 2 : null;
  const targetIdDia = targetIdR !== null ? targetIdR * 2 : null;

  const odExcessMm =
    machinedOuterDia !== null && targetOdDia !== null
      ? (machinedOuterDia - targetOdDia) * 0.5
      : null;
  const idExcessMm =
    machinedInnerDia !== null && targetIdDia !== null && targetIdDia > 0.05
      ? (targetIdDia - machinedInnerDia) * 0.5
      : null;
  const wallThicknessMm =
    machinedOuterDia !== null && machinedInnerDia !== null
      ? Math.max(0, (machinedOuterDia - machinedInnerDia) * 0.5)
      : null;

  return {
    z,
    machinedOuterDia,
    machinedInnerDia,
    targetOdDia,
    targetIdDia,
    odExcessMm,
    idExcessMm,
    wallThicknessMm,
  };
}

/**
 * Clips a closed 2D polygon to the half-plane `z >= zClipMin` using Sutherland-Hodgman clipping.
 */
function clipClosedPolyMinZ(
  poly: Array<{ z: number; r: number }>,
  zClipMin: number
): Array<{ z: number; r: number }> {
  if (poly.length < 3) return poly;
  const out: Array<{ z: number; r: number }> = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const prev = poly[(i + n - 1) % n];
    const currIn = curr.z >= zClipMin - 1e-5;
    const prevIn = prev.z >= zClipMin - 1e-5;
    if (currIn !== prevIn) {
      const dz = curr.z - prev.z;
      const t = Math.abs(dz) > 1e-9 ? (zClipMin - prev.z) / dz : 0.5;
      out.push({
        z: zClipMin,
        r: Math.max(0, prev.r + t * (curr.r - prev.r)),
      });
    }
    if (currIn) {
      out.push({ z: Math.max(zClipMin, curr.z), r: curr.r });
    }
  }
  return out;
}

export interface FlippedOp20Result {
  stock: StockConfig;
  suggestedOdStartDia: number;
  suggestedTurnEndZ: number;
  gripDiaMm: number;
}

/**
 * Builds the flipped Op 20 `StockConfig` (including `customStockPoly` and precision-bored soft jaws)
 * by mirroring Op 10's finished workpiece cross-section end-for-end (`Z -> Z_front - (Z - Z_back)`).
 */
export function buildFlippedOp20StockAndProfile(
  op10Stock: StockConfig,
  finalPolys: Array<Array<{ z: number; r: number }>>
): FlippedOp20Result {
  const wh10 = computeWorkholdingGeometry(op10Stock);

  // Pick the parted-off finished workpiece if multiple polygons exist; otherwise pick the front-most main polygon
  let chosenPoly = finalPolys[0] || [];
  let isPartedOff = false;
  if (finalPolys.length >= 2) {
    let bestMaxZ = -Infinity;
    for (const poly of finalPolys) {
      const pMaxZ = poly.reduce((m, p) => Math.max(m, p.z), -Infinity);
      const pMinZ = poly.reduce((m, p) => Math.min(m, p.z), Infinity);
      if (pMaxZ > bestMaxZ && pMinZ > wh10.barBackZ + 2.0) {
        bestMaxZ = pMaxZ;
        chosenPoly = poly;
        isPartedOff = true;
      }
    }
  }

  if (chosenPoly.length < 3) {
    chosenPoly = [
      { z: -op10Stock.length, r: (op10Stock.id || 0) * 0.5 },
      { z: -op10Stock.length, r: op10Stock.od * 0.5 },
      { z: 0, r: op10Stock.od * 0.5 },
      { z: 0, r: (op10Stock.id || 0) * 0.5 },
    ];
  }

  // If Op 10 did not part off, saw/trim the blank at -(op10Stock.length + 1.5mm back-face stock)
  const op20FaceAllow = isPartedOff ? 0.5 : 1.5;
  let workingPoly = chosenPoly;
  if (!isPartedOff) {
    const zSawCut = -(op10Stock.length + op20FaceAllow);
    const clipped = clipClosedPolyMinZ(chosenPoly, zSawCut);
    if (clipped.length >= 3) {
      workingPoly = clipped;
    }
  }

  let zBack = Infinity;
  let zFront = -Infinity;
  let maxR = 0;
  let minThruR = Infinity;
  for (const pt of workingPoly) {
    if (pt.z < zBack) zBack = pt.z;
    if (pt.z > zFront) zFront = pt.z;
    if (pt.r > maxR) maxR = pt.r;
    if (pt.r < minThruR) minThruR = pt.r;
  }

  const totalBlankLen = Math.max(10, zFront - zBack);
  const finishedLength = Math.max(8, Number((totalBlankLen - op20FaceAllow).toFixed(3)));
  const pocketDepth = Math.max(
    6,
    Math.min(24, Number((finishedLength * 0.36).toFixed(2)))
  );
  const stickout = Math.max(4, Number((finishedLength - pocketDepth).toFixed(3)));

  // Mirror Z end-for-end and reverse vertex order to preserve polygon winding
  const flippedPoly: Array<{ z: number; r: number }> = [];
  for (let i = workingPoly.length - 1; i >= 0; i--) {
    const pt = workingPoly[i];
    const zMirrored = Number((op20FaceAllow - (pt.z - zBack)).toFixed(4));
    const rClamped = Number(Math.max(0, pt.r).toFixed(4));
    flippedPoly.push({ z: zMirrored, r: rClamped });
  }

  // Measure actual outer diameter of the Op 10 nose seated inside the soft-jaw pocket [-finishedLength, -stickout]
  const jawNoseZ = -stickout;
  const shoulderZ = -finishedLength;
  let gripR = 0;
  const sampleCount = 12;
  for (let s = 1; s < sampleCount; s++) {
    const zs = shoulderZ + ((jawNoseZ - shoulderZ) * s) / sampleCount;
    const ivs = rasterizePolygonIntervalsAtZ(flippedPoly, zs);
    for (const iv of ivs) {
      if (iv.r1 > gripR) gripR = iv.r1;
    }
  }
  if (gripR < 2) {
    gripR = maxR;
  }

  const maxOdMm = Number((maxR * 2).toFixed(3));
  const jawLenMm = Math.max(32, Math.round(pocketDepth + 16));
  const jawOuterR = Math.max(gripR + 18, maxR + 10);
  const jawBackStepR = Math.max(2, gripR - 7);

  // Build custom precision-bored soft jaw profile matched to gripR (even when gripR < maxR on stepped parts!)
  const softJawCustomProfile = {
    id: 'tpl_op20_soft_bored',
    name: `Op 20 Soft Jaw (Bored Ø${(gripR * 2).toFixed(2)}mm × ${pocketDepth.toFixed(1)}mm)`,
    radialMode: 'ABSOLUTE_RADIUS' as const,
    jawLengthMm: jawLenMm,
    jawWidthMm: Math.round(Math.max(16, Math.min(28, gripR * 0.65 + 6))),
    shoulderOffsetFromNoseMm: pocketDepth,
    gripRadiusOffsetOrAbsMm: Number(gripR.toFixed(3)),
    vertices: [
      { z: 0, r: Number(jawBackStepR.toFixed(3)) },
      { z: Number((jawLenMm - pocketDepth).toFixed(3)), r: Number(jawBackStepR.toFixed(3)) },
      { z: Number((jawLenMm - pocketDepth).toFixed(3)), r: Number(gripR.toFixed(3)) },
      { z: jawLenMm, r: Number(gripR.toFixed(3)) },
      { z: jawLenMm, r: Number((jawOuterR - 2.5).toFixed(3)) },
      { z: jawLenMm - 2.5, r: Number(jawOuterR.toFixed(3)) },
      { z: 0, r: Number(jawOuterR.toFixed(3)) },
    ],
  };

  // Measure exposed front outer diameter near Z = 0 for suggesting clean Op 20 contour dimensions
  let frontExposedR = maxR;
  const frontIvs = rasterizePolygonIntervalsAtZ(flippedPoly, 0);
  if (frontIvs.length > 0) {
    frontExposedR = frontIvs[frontIvs.length - 1].r1;
  }

  const op20Stock: StockConfig = {
    ...op10Stock,
    setupNumber: 2,
    od: maxOdMm,
    id: minThruR > 0.25 ? Number((minThruR * 2).toFixed(3)) : 0,
    length: finishedLength,
    faceAllow: op20FaceAllow,
    stickout,
    stockRunsThrough: false,
    useTailstock: false,
    jawsId: 'jaws_custom',
    jawAnchor: 'custom_profile',
    borePocketDepthMm: pocketDepth,
    customJawProfile: softJawCustomProfile,
    customStockPoly: flippedPoly,
    workOffset: op10Stock.workOffset === 'G54' ? 'G55' : op10Stock.workOffset || 'G55',
  };

  return {
    stock: op20Stock,
    suggestedOdStartDia: Number((frontExposedR * 2).toFixed(2)),
    suggestedTurnEndZ: Number(Math.max(jawNoseZ + 3.0, -stickout * 0.75).toFixed(2)),
    gripDiaMm: Number((gripR * 2).toFixed(2)),
  };
}
