import {
  BLOCK_COLORS,
  computeWorkholdingGeometry,
  validateWorkholdingSetup,
  WORK_MATERIALS,
} from '../data/latheData';
import {
  ArcGeometry,
  CamWarning,
  CompiledCamResult,
  CompiledLine,
  IsoTool,
  PostConfig,
  StockConfig,
  ToolCollisionInfo,
  ToolpathMoveType,
  ToolpathSegment,
} from '../types/cam';
import { doesExternalToolMirrorZ } from '../data/presets';
import { computeTool2DGeometry } from '../utils/toolGeometry';
import { dist2D, rasterizePolygonIntervalsAtZ, solveArcCenter } from './camEngine';

interface ParsedNcLine {
  lineIdx: number;
  rawText: string;
  cleanUpper: string;
  nNum: number | null;
  words: Array<{ letter: string; value: number; rawVal: string }>;
}

function parseNcLines(ncText: string): ParsedNcLine[] {
  const rawArr = ncText.replace(/\r\n/g, '\n').split('\n');
  return rawArr.map((rawText, lineIdx) => {
    // Strip (...) comments and ; end-of-line comments
    const stripped = rawText
      .replace(/\([^)]*\)/g, ' ')
      .replace(/;.*$/, ' ')
      .trim()
      .toUpperCase();
    const words: Array<{ letter: string; value: number; rawVal: string }> = [];
    let nNum: number | null = null;
    if (stripped && !stripped.startsWith('%') && !stripped.startsWith('O')) {
      const regex = /([A-Z])([+-]?(?:\d+\.?\d*|\.\d+))/g;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(stripped)) !== null) {
        const letter = m[1];
        const rawVal = m[2];
        const value = Number(rawVal);
        if (!Number.isFinite(value)) continue;
        if (letter === 'N' && nNum === null) {
          nNum = Math.round(value);
        }
        words.push({ letter, value, rawVal });
      }
    }
    return {
      lineIdx,
      rawText,
      cleanUpper: stripped,
      nNum,
      words,
    };
  });
}

export function backplotLimitations(ncText: string, activeOffset?: StockConfig['workOffset']): string[] {
  const issues: string[] = [];
  const supportedGCodes = new Set([
    0, 1, 2, 3, 4, 7, 8, 18, 20, 21, 28, 32, 33, 33.1, 40, 50,
    54, 55, 56, 57, 58, 59, 70, 71, 72, 73, 74, 75, 76, 80, 81, 82,
    83, 84, 90, 92, 94, 95, 96, 97, 98, 99, 184,
  ]);
  let workOffset = activeOffset ? Number(activeOffset.slice(1)) : undefined;
  for (const line of parseNcLines(ncText)) {
    const codes = line.words.filter((word) =>
      (word.letter === 'G' && !supportedGCodes.has(word.value)) ||
      (word.letter === 'M' && [98, 99].includes(word.value))
    );
    for (const word of line.words) {
      if (word.letter === 'G' && word.value >= 54 && word.value <= 59 && Number.isInteger(word.value)) {
        if (workOffset !== undefined && workOffset !== word.value) codes.push(word);
        workOffset = word.value;
      }
    }
    const home = line.words.find((word) => word.letter === 'G' && word.value === 28);
    if (home) {
      const axes = line.words.filter((word) => ['X', 'Z', 'U', 'W'].includes(word.letter));
      if (axes.length === 0 || axes.some((word) => !['U', 'W'].includes(word.letter) || word.value !== 0)) {
        codes.push(home);
      }
    }
    if (codes.length || /#|\[|\]/.test(line.cleanUpper)) {
      const features = codes.map((word) => `${word.letter}${word.rawVal}`);
      if (/#|\[|\]/.test(line.cleanUpper)) features.push('macro expression');
      issues.push(`Line ${line.lineIdx + 1}: ${features.join(', ')}`);
    }
  }
  return issues;
}

function polygonsOverlapSimple(
  polyA: Array<{ z: number; r: number }>,
  polyB: Array<{ z: number; r: number }>
): boolean {
  if (polyA.length < 3 || polyB.length < 3) return false;
  const polys = [polyA, polyB];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const nz = -(p2.r - p1.r);
      const nr = p2.z - p1.z;
      if (Math.hypot(nz, nr) < 1e-9) continue;
      let minA = Infinity;
      let maxA = -Infinity;
      for (const v of polyA) {
        const proj = v.z * nz + v.r * nr;
        if (proj < minA) minA = proj;
        if (proj > maxA) maxA = proj;
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const v of polyB) {
        const proj = v.z * nz + v.r * nr;
        if (proj < minB) minB = proj;
        if (proj > maxB) maxB = proj;
      }
      if (maxA < minB + 1e-4 || maxB < minA + 1e-4) return false;
    }
  }
  return true;
}

export function backplotNcProgram(
  ncText: string,
  stock: StockConfig,
  tools: IsoTool[],
  post: PostConfig
): CompiledCamResult {
  const parsed = parseNcLines(ncText || '');
  const lines: CompiledLine[] = parsed.map((p) => ({
    text: p.rawText,
    segIdx: null,
  }));
  const segments: ToolpathSegment[] = [];
  const warnings: CamWarning[] = [];

  const workMat = WORK_MATERIALS.find((m) => m.id === stock.materialId) || WORK_MATERIALS[0];
  const whGeom = computeWorkholdingGeometry(stock);
  warnings.push(...validateWorkholdingSetup(stock, whGeom));
  const chuckBoxPoly = [
    { z: whGeom.chuckBackZ, r: whGeom.chuckBoreR },
    { z: whGeom.chuckFaceZ, r: whGeom.chuckBoreR },
    { z: whGeom.chuckFaceZ, r: whGeom.chuckOuterR },
    { z: whGeom.chuckBackZ, r: whGeom.chuckOuterR },
  ];
  const chuckJawPolys = [chuckBoxPoly, whGeom.jawCollisionPolygon2D ?? whGeom.jawPolygon2D].filter((p) => p.length >= 3);

  // Stock 1D radial heightmap for rapid-collision & Kienzle MRR estimation
  const numBins = 512;
  let zMapMin = -(stock.stickout + 45.0);
  let zMapMax = Math.max(stock.faceAllow, 0) + 12.0;
  if (stock.customStockPoly && stock.customStockPoly.length >= 3) {
    for (const pt of stock.customStockPoly) {
      if (pt.z - 10 < zMapMin) zMapMin = pt.z - 10;
      if (pt.z + 6 > zMapMax) zMapMax = pt.z + 6;
    }
  }
  const binStep = (zMapMax - zMapMin) / numBins;
  const currentOuterR = new Float64Array(numBins + 1);
  const currentInnerR = new Float64Array(numBins + 1);
  let currentFrontZ = stock.faceAllow;
  const stockBackZ = -(stock.stickout + 38.0);

  if (stock.customStockPoly && stock.customStockPoly.length >= 3) {
    let maxCustomZ = -Infinity;
    for (const pt of stock.customStockPoly) {
      if (pt.r > 0.05 && pt.z > maxCustomZ) maxCustomZ = pt.z;
    }
    if (Number.isFinite(maxCustomZ)) currentFrontZ = maxCustomZ;
    for (let i = 0; i <= numBins; i++) {
      const zb = zMapMin + i * binStep;
      const ivs = rasterizePolygonIntervalsAtZ(stock.customStockPoly, zb);
      if (ivs.length > 0) {
        currentInnerR[i] = Math.max(0, ivs[0].r0);
        currentOuterR[i] = Math.max(0, ivs[ivs.length - 1].r1);
      }
    }
  } else {
    for (let i = 0; i <= numBins; i++) {
      const zb = zMapMin + i * binStep;
      if (zb <= stock.faceAllow + 1e-4 && zb >= stockBackZ) {
        currentOuterR[i] = stock.od * 0.5;
        currentInnerR[i] = stock.id * 0.5;
      }
    }
  }

  const zToBin = (z: number) =>
    Math.max(0, Math.min(numBins, Math.round((z - zMapMin) / binStep)));
  const binToZ = (b: number) => zMapMin + b * binStep;

  const updateStockFromCut = (from: { x: number; z: number }, to: { x: number; z: number }, tool: IsoTool | undefined, moveType: ToolpathMoveType, isArc: boolean) => {
    if (moveType === 'RAPID') return;
    const isDrill = moveType === 'DRILL' || tool?.category === 'DRILL';
    const isId = tool?.category === 'ID_BORE';
    if (isDrill) {
      const dR = Math.max(1.0, (tool?.ic || 12) * 0.5);
      const zMin = Math.min(from.z, to.z);
      const b0 = zToBin(zMin);
      const b1 = zToBin(zMapMax);
      for (let b = b0; b <= b1; b++) {
        currentInnerR[b] = Math.max(currentInnerR[b], dR);
      }
      return;
    }
    const dz = Math.abs(to.z - from.z);
    const dr = Math.abs(to.x - from.x) * 0.5;
    if (moveType === 'GROOVE' && tool?.category === 'GROOVE' && dz < 0.2 && !isArc) {
      const w = Math.max(0.5, tool.ic || 3.0);
      const mirrored = doesExternalToolMirrorZ(tool, post.turret);
      const zLo = mirrored ? to.z - w : to.z;
      const zHi = mirrored ? to.z : to.z + w;
      const offsetZ = (tool.holderGeometry?.insertOffsetZMm ?? 0) - (tool.holderGeometry?.tipOffsetZMm ?? 0);
      const offsetR = (tool.holderGeometry?.insertOffsetRMm ?? 0) - (tool.holderGeometry?.tipOffsetRMm ?? 0);
      const cornerR = Math.min(tool.nr > 0 ? tool.nr : 0.8, w * 0.32);
      const b0 = zToBin(zLo);
      const b1 = zToBin(zHi);
      const targetR = Math.max(0, Math.min(from.x, to.x) * 0.5);
      let splitBin = -1;
      for (let b = b0; b <= b1; b++) {
        if (binToZ(b) >= zLo + offsetZ + cornerR && binToZ(b) <= zHi + offsetZ - cornerR &&
            to.x < from.x && currentOuterR[b] > currentInnerR[b] + 1e-6 &&
            Math.max(0, Math.min(from.x, to.x) * 0.5 + offsetR) <= currentInnerR[b] + 1e-6) {
          splitBin = b;
        }
        currentOuterR[b] = Math.min(currentOuterR[b], targetR);
      }
      if (splitBin >= 0) {
        const hasBehind = currentOuterR.some((r, b) => binToZ(b) < zLo && r > currentInnerR[b] + 1e-6);
        const hasAhead = currentOuterR.some((r, b) => binToZ(b) > zHi && r > currentInnerR[b] + 1e-6);
        if (hasBehind && hasAhead) {
          const splitZ = binToZ(splitBin);
          for (let b = splitBin + 1; b <= numBins; b++) {
            currentOuterR[b] = 0;
            currentInnerR[b] = 0;
          }
          currentFrontZ = Math.min(currentFrontZ, splitZ);
          return splitZ;
        }
      }
      return;
    }
    if (dz < 0.25 && dr > 0.5 && Math.min(from.x, to.x) <= Math.max(1.0, stock.id + 1.0)) {
      // Facing cut across front
      const zCut = (from.z + to.z) * 0.5;
      const b0 = zToBin(zCut + 0.02);
      const b1 = zToBin(zMapMax);
      for (let b = b0; b <= b1; b++) currentOuterR[b] = 0;
      currentFrontZ = Math.min(currentFrontZ, zCut);
      return;
    }
    if (moveType === 'GROOVE' && dz < 0.2) {
      const w = Math.max(1.0, tool?.ic || 3.0);
      // A mirrored (+Z) blade extends toward the chuck from its programmed edge.
      const mirrored = !isId && tool ? doesExternalToolMirrorZ(tool, post.turret) : false;
      const b0 = zToBin(mirrored ? to.z - w : to.z);
      const b1 = zToBin(mirrored ? to.z : to.z + w);
      const targetR = Math.max(0, Math.min(from.x, to.x) * 0.5);
      for (let b = b0; b <= b1; b++) {
        if (isId) currentInnerR[b] = Math.max(currentInnerR[b], Math.max(from.x, to.x) * 0.5);
        else currentOuterR[b] = Math.min(currentOuterR[b], targetR);
      }
      return;
    }
    const zLo = Math.min(from.z, to.z);
    const zHi = Math.max(from.z, to.z);
    if (zHi - zLo < 1e-4) return;
    const b0 = zToBin(zLo);
    const b1 = zToBin(zHi);
    for (let b = b0; b <= b1; b++) {
      const zb = binToZ(b);
      const t = Math.max(0, Math.min(1, (zb - from.z) / (to.z - from.z)));
      const rAtZ = Math.max(0, (from.x + t * (to.x - from.x)) * 0.5);
      if (isId) currentInnerR[b] = Math.max(currentInnerR[b], rAtZ);
      else currentOuterR[b] = Math.min(currentOuterR[b], rAtZ);
    }
  };

  // Precompute tool collision polygons
  const toolPolysMap = new Map<string, Array<Array<{ z: number; r: number }>>>();
  for (const t of tools) {
    const g2d = computeTool2DGeometry(t, 1.0, post.turret);
    const polys: Array<Array<{ z: number; r: number }>> = [];
    if (g2d.holderPolygon.length >= 3) polys.push(g2d.holderPolygon);
    if (g2d.insertPolygon.length >= 3) polys.push(g2d.insertPolygon);
    toolPolysMap.set(t.id, polys);
  }

  // Index N block numbers for G71/G72/G70 P..Q.. lookup
  const nBlockToLineIdx = new Map<number, number>();
  for (let i = 0; i < parsed.length; i++) {
    const n = parsed[i].nNum;
    if (n !== null && !nBlockToLineIdx.has(n)) {
      nBlockToLineIdx.set(n, i);
    }
  }

  // Modal state
  let unitScale = post.units === 'INCH' ? 25.4 : 1.0;
  let xDiaFactor = post.xMode === 'RAD' ? 2.0 : 1.0;
  const parseCannedWordMm = (w: { value: number; rawVal: string }) =>
    (w.rawVal.includes('.') ? w.value : w.value / (unitScale > 2 ? 10000 : 1000)) * unitScale;
  let motionMode: 'G00' | 'G01' | 'G02' | 'G03' | 'G32' = 'G00';
  let spindleMode: 'CSS' | 'RPM' = 'RPM';
  let spindleVal = 1000;
  let maxSpindleClamp = stock.maxSpindleRpm || 3500;
  let spindleDir: 'CW' | 'CCW' = 'CW';
  let feedMode: 'PER_REV' | 'PER_MIN' =
    post.dialect === 'GENERIC_PLAIN' ? 'PER_MIN' : 'PER_REV';
  let modalFeed = post.dialect === 'GENERIC_PLAIN' ? 200.0 : 0.2;
  let rigidTapArmed = false;

  let curPos = {
    x: (stock.changeRadiusMm ?? Math.max(stock.od * 0.5 + 35, 65)) * 2,
    z: stock.changeZMm ?? 90,
  };
  let activeTool: IsoTool = tools[0];
  let activeStation = activeTool?.station || 1;
  let activeTCode = `T${String(activeStation).padStart(2, '0')}${String(activeStation).padStart(2, '0')}`;
  let blockCounter = 1;
  let activeOpId = 'nc_op_1';
  let activeColor = BLOCK_COLORS[0];

  // Two-line canned cycle memory
  let pendingG71Doc = 2.0;
  let pendingG71Retract = 0.8;
  let pendingG72DocZ = 1.0;
  let pendingG72Retract = 0.8;
  let pendingG74Retract = 0.8;
  let pendingG75Retract = 0.5;
  let pendingG76Spring = 2;
  let pendingG76Angle = 60;
  let pendingG76MinDepth = 0.08;

  const emittedAlertKeys = new Set<string>();

  const computeEffectiveRpm = (diaMm: number): number => {
    if (spindleMode === 'RPM') {
      return Math.min(maxSpindleClamp, Math.max(80, Math.round(spindleVal)));
    }
    const vcMMin = unitScale > 2 ? spindleVal * 0.3048 : spindleVal;
    const effDia = Math.max(4.0, Math.abs(diaMm));
    const calc = (vcMMin * 1000) / (Math.PI * effDia);
    return Math.min(maxSpindleClamp, Math.max(80, Math.round(calc)));
  };

  const emitSegment = (
    from: { x: number; z: number },
    to: { x: number; z: number },
    type: ToolpathMoveType,
    lineIdx: number,
    opts?: {
      arc?: ArcGeometry | null;
      feedOverride?: number;
      spindleDirOverride?: 'CW' | 'CCW';
      skipStockRapidCheck?: boolean;
    }
  ) => {
    const dist = opts?.arc
      ? Math.abs(opts.arc.endA - opts.arc.startA) * opts.arc.r
      : dist2D(from.z, from.x * 0.5, to.z, to.x * 0.5);
    if (dist < 1e-5) return;

    const midDia = (Math.abs(from.x) + Math.abs(to.x)) * 0.5;
    const rpm = computeEffectiveRpm(midDia);
    const rawF = opts?.feedOverride ?? modalFeed;
    const feedPerRev =
      type === 'RAPID'
        ? 0
        : type === 'THREAD'
        ? Math.max(0.01, rawF)
        : feedMode === 'PER_MIN'
        ? Math.max(0.01, rawF / Math.max(100, rpm))
        : Math.max(0.01, rawF);
    const feedRateMmMin =
      type === 'RAPID' ? 9000 : Math.max(15, feedPerRev * Math.max(120, rpm));
    const duration = Math.max(0.015, (dist / feedRateMmMin) * 60);

    // Collision Checks
    let collision: ToolCollisionInfo | null = null;
    const toolPolys = activeTool ? toolPolysMap.get(activeTool.id) : undefined;
    const sampleFracs = [0.25, 0.6, 1.0];
    for (const sf of sampleFracs) {
      let sz: number;
      let sr: number;
      if (opts?.arc) {
        const ang = opts.arc.startA + (opts.arc.endA - opts.arc.startA) * sf;
        sz = opts.arc.cz + opts.arc.r * Math.cos(ang);
        sr = opts.arc.cr + opts.arc.r * Math.sin(ang);
      } else {
        sz = from.z + (to.z - from.z) * sf;
        sr = (from.x + (to.x - from.x) * sf) * 0.5;
      }
      if (toolPolys && sz < whGeom.jawNoseZ + 35) {
        for (const poly of toolPolys) {
          const shifted = poly.map((v) => ({ z: sz + v.z, r: sr + v.r }));
          for (const jawPoly of chuckJawPolys) {
            if (polygonsOverlapSimple(shifted, jawPoly)) {
              collision = {
                kind: 'chuck_jaw',
                message: `NC Backplot Line ${lineIdx + 1}: Tool (${activeTCode}) collides with chuck jaw at Z${sz.toFixed(2)}mm!`,
                z: sz,
                r: sr,
              };
              break;
            }
          }
          if (collision) break;
        }
      }
      if (collision) break;

      if (type === 'RAPID' && !opts?.skipStockRapidCheck) {
        if (sz <= currentFrontZ - 0.12 && sz >= stockBackZ + 0.1) {
          const b = zToBin(sz);
          const outR = currentOuterR[b];
          const inR = currentInnerR[b];
          if (outR > 0.2 && sr < outR - 0.15 && Math.abs(sr) > inR + 0.15) {
            collision = {
              kind: 'stock_shoulder',
              message: `NC Backplot Line ${lineIdx + 1}: RAPID CRASH into remaining stock (Ø${(outR * 2).toFixed(1)}mm) at Z${sz.toFixed(2)}mm!`,
              z: sz,
              r: sr,
            };
            break;
          }
        }
      }
    }

    if (collision) {
      const key = `${activeOpId}_${collision.kind}`;
      if (!emittedAlertKeys.has(key)) {
        emittedAlertKeys.add(key);
        warnings.push({
          level: 'error',
          opId: activeOpId,
          collisionKind: collision.kind,
          blockNumber: blockCounter,
          z: collision.z,
          r: collision.r,
          msg: collision.message,
          remedy:
            collision.kind === 'chuck_jaw'
              ? 'Increase Stick-out in Setup or adjust Z coordinates away from chuck jaws.'
              : 'Verify G00 rapid retract clearance before traversing into workpiece envelope.',
        });
      }
    }

    // Analytical Kienzle MRR & Spindle Power
    let mrrCm3Min = 0;
    let powerKw = 0;
    let spindleLoadPct = 0;
    if (type !== 'RAPID' && dist > 0.02) {
      const ratedKw = Math.max(1.0, Number(stock.spindlePowerKw) || 11.0);
      const kc11 = Math.max(250, workMat.kc1_1 || 1800);
      const kc = Math.min(kc11 * 2.3, kc11 * Math.pow(Math.max(0.03, feedPerRev * 0.85), -0.25));
      const vcMMin = (Math.PI * Math.max(2.0, midDia) * rpm) / 1000.0;
      const midZ = (from.z + to.z) * 0.5;
      const bMid = zToBin(midZ);
      if (type === 'DRILL') {
        const dDrill = Math.max(2.0, activeTool?.ic || 12.0);
        const exDia = currentInnerR[bMid] * 2;
        if (to.z < from.z - 0.05 && to.z < currentFrontZ + 0.2) {
          mrrCm3Min = (Math.max(0, Math.PI * 0.25 * (dDrill * dDrill - exDia * exDia)) * feedPerRev * rpm) / 1000.0;
        }
      } else if (type === 'GROOVE') {
        if (midZ <= currentFrontZ + 0.3) {
          mrrCm3Min = Math.max(1.2, activeTool?.ic || 3.0) * feedPerRev * vcMMin;
        }
      } else {
        const isId = activeTool?.category === 'ID_BORE';
        const srMid = (from.x + to.x) * 0.25;
        const ap =
          midZ <= currentFrontZ + 0.2
            ? isId
              ? srMid - currentInnerR[bMid]
              : currentOuterR[bMid] - srMid
            : 0;
        const isEscape = !isId
          ? to.x > from.x + 0.4 && to.z > from.z + 0.15
          : to.x < from.x - 0.4 && to.z > from.z + 0.15;
        if (ap > 0.04 && !isEscape) {
          mrrCm3Min = Math.min(8.5, ap) * feedPerRev * vcMMin;
        }
      }
      if (mrrCm3Min > 0.001) {
        powerKw = Number(((mrrCm3Min * kc) / (60000.0 * 0.85)).toFixed(2));
        mrrCm3Min = Number(mrrCm3Min.toFixed(2));
        spindleLoadPct = Number(((powerKw / ratedKw) * 100).toFixed(1));
        if (spindleLoadPct > 100 && !emittedAlertKeys.has(`${activeOpId}_overload`)) {
          emittedAlertKeys.add(`${activeOpId}_overload`);
          warnings.push({
            level: 'caution',
            opId: activeOpId,
            blockNumber: blockCounter,
            z: midZ,
            r: midDia * 0.5,
            msg: `NC Backplot Line ${lineIdx + 1}: Spindle Load ${spindleLoadPct.toFixed(0)}% (${powerKw.toFixed(1)} kW / ${ratedKw} kW rated).`,
            remedy: 'Check DOC, feed F, or G96 surface speed in NC program.',
          });
        }
      }
    }

    const segIdx = segments.length;
    segments.push({
      from: { x: from.x, z: from.z },
      to: { x: to.x, z: to.z },
      type,
      opId: activeOpId,
      opIndex: blockCounter,
      blockColor: activeColor,
      toolId: activeTool?.id || tools[0]?.id || 't1',
      tCode: activeTCode,
      toolStation: activeStation,
      rpm,
      spindleDir: opts?.spindleDirOverride ?? spindleDir,
      feed: feedPerRev,
      duration,
      arc: opts?.arc || null,
      gcodeIdx: lineIdx,
      collision,
      mrrCm3Min,
      powerKw,
      spindleLoadPct,
    });
    if (lines[lineIdx] && lines[lineIdx].segIdx === null) {
      lines[lineIdx].segIdx = segIdx;
    }
    if (lines[lineIdx] && !lines[lineIdx].opId) {
      lines[lineIdx].opId = activeOpId;
    }

    const splitZ = updateStockFromCut(from, to, activeTool, type, Boolean(opts?.arc));
    if (splitZ !== undefined) segments[segIdx].partOffSeparation = { z: splitZ };
    curPos = { x: to.x, z: to.z };
  };

  // Helper to extract contour points from P..Q.. subroutine lines
  const extractSubroutineMoves = (pNum: number, qNum: number) => {
    const startIdx = nBlockToLineIdx.get(pNum);
    const endIdx = nBlockToLineIdx.get(qNum);
    if (startIdx === undefined || endIdx === undefined || endIdx < startIdx) return [];
    const subMoves: Array<{
      lineIdx: number;
      motion: 'G00' | 'G01' | 'G02' | 'G03';
      x: number;
      z: number;
      rArc?: number;
      iVal?: number;
      kVal?: number;
    }> = [];
    let subMotion: 'G00' | 'G01' | 'G02' | 'G03' = 'G01';
    let sx = curPos.x;
    let sz = curPos.z;
    for (let k = startIdx; k <= endIdx; k++) {
      const pl = parsed[k];
      let hasCoord = false;
      let rWord: number | undefined;
      let iWord: number | undefined;
      let kWord: number | undefined;
      for (const w of pl.words) {
        if (w.letter === 'G') {
          const g = Math.round(w.value);
          if (g === 0) subMotion = 'G00';
          else if (g === 1) subMotion = 'G01';
          else if (g === 2) subMotion = 'G02';
          else if (g === 3) subMotion = 'G03';
        } else if (w.letter === 'X') {
          sx = w.value * xDiaFactor * unitScale;
          hasCoord = true;
        } else if (w.letter === 'U') {
          sx += w.value * unitScale;
          hasCoord = true;
        } else if (w.letter === 'Z') {
          sz = w.value * unitScale;
          hasCoord = true;
        } else if (w.letter === 'W') {
          sz += w.value * unitScale;
          hasCoord = true;
        } else if (w.letter === 'R') {
          rWord = w.value * unitScale;
        } else if (w.letter === 'I') {
          iWord = w.value * unitScale;
        } else if (w.letter === 'K') {
          kWord = w.value * unitScale;
        }
      }
      if (hasCoord) {
        subMoves.push({
          lineIdx: k,
          motion: subMotion,
          x: sx,
          z: sz,
          rArc: rWord,
          iVal: iWord,
          kVal: kWord,
        });
      }
    }
    return subMoves;
  };

  const computeArcFromWords = (
    from: { x: number; z: number },
    to: { x: number; z: number },
    gMode: 'G02' | 'G03',
    rWord?: number,
    iWord?: number,
    kWord?: number
  ): ArcGeometry | null => {
    const dir2D: 'CW' | 'CCW' =
      post.turret === 'FRONT'
        ? gMode === 'G02'
          ? 'CCW'
          : 'CW'
        : gMode === 'G02'
        ? 'CW'
        : 'CCW';
    if (iWord !== undefined || kWord !== undefined) {
      const cz = from.z + (kWord ?? 0);
      const cr = from.x * 0.5 + (iWord ?? 0);
      const rCalc = Math.hypot(from.z - cz, from.x * 0.5 - cr);
      if (rCalc > 1e-4) {
        const startA = Math.atan2(from.x * 0.5 - cr, from.z - cz);
        let endA = Math.atan2(to.x * 0.5 - cr, to.z - cz);
        if (dir2D === 'CCW') {
          while (endA <= startA) endA += Math.PI * 2;
        } else {
          while (endA >= startA) endA -= Math.PI * 2;
        }
        return { cz, cr, r: rCalc, startA, endA, ccw: dir2D === 'CCW' };
      }
    }
    if (rWord !== undefined && Math.abs(rWord) > 1e-4) {
      return solveArcCenter(from.z, from.x * 0.5, to.z, to.x * 0.5, Math.abs(rWord), dir2D);
    }
    return null;
  };

  // Track subroutine line ranges consumed by G71/G72 so main loop skips executing P..Q.. raw contour twice!
  const skippedSubroutineLines = new Set<number>();
  for (const pl of parsed) {
    const gCodes = pl.words.filter((w) => w.letter === 'G').map((w) => Math.round(w.value));
    if (gCodes.includes(71) || gCodes.includes(72)) {
      const pW = pl.words.find((w) => w.letter === 'P');
      const qW = pl.words.find((w) => w.letter === 'Q');
      if (pW && qW) {
        const sIdx = nBlockToLineIdx.get(Math.round(pW.value));
        const eIdx = nBlockToLineIdx.get(Math.round(qW.value));
        if (sIdx !== undefined && eIdx !== undefined && eIdx >= sIdx) {
          for (let k = sIdx; k <= eIdx; k++) skippedSubroutineLines.add(k);
        }
      }
    }
  }

  for (let i = 0; i < parsed.length; i++) {
    const pl = parsed[i];
    if (pl.words.length === 0) continue;
    if (skippedSubroutineLines.has(i)) {
      lines[i].opId = activeOpId;
      continue;
    }

    const gExactWords = pl.words.filter((w) => w.letter === 'G').map((w) => w.value);
    const gWords = gExactWords.map((v) => Math.round(v));
    const mWords = pl.words.filter((w) => w.letter === 'M').map((w) => Math.round(w.value));
    const getWord = (letChar: string) => pl.words.find((w) => w.letter === letChar);

    // Units G20 / G21 & LinuxCNC G7 / G8 X-mode & G80 cancel
    if (gWords.includes(20)) unitScale = 25.4;
    if (gWords.includes(21)) unitScale = 1.0;
    if (gWords.includes(7)) xDiaFactor = 1.0;
    if (gWords.includes(8)) xDiaFactor = 2.0;
    if (gWords.includes(80)) rigidTapArmed = false;

    // Feed mode
    if (
      gWords.includes(98) ||
      (gWords.includes(94) &&
        (post.dialect === 'LINUXCNC' ||
          post.dialect === 'GENERIC_PLAIN' ||
          (!getWord('X') && !getWord('Z'))))
    ) {
      feedMode = 'PER_MIN';
    }
    if (gWords.includes(99) || gWords.includes(95)) {
      feedMode = 'PER_REV';
    }

    // Tool selection Txxxx
    const tWord = getWord('T');
    if (tWord && !gWords.includes(50)) {
      const rawT = tWord.rawVal.replace(/\D/g, '');
      let station = 1;
      if (rawT.length >= 4) {
        station = parseInt(rawT.slice(0, rawT.length - 2), 10) || 1;
      } else {
        station = Math.max(1, Math.round(tWord.value));
      }
      const matched =
        tools.find((t) => t.station === station) ||
        tools[(station - 1) % Math.max(1, tools.length)];
      if (matched) {
        if (segments.length > 0 && station !== activeStation) {
          blockCounter++;
          activeOpId = `nc_op_${blockCounter}`;
          activeColor = BLOCK_COLORS[(blockCounter - 1) % BLOCK_COLORS.length];
        }
        activeTool = matched;
        activeStation = station;
        activeTCode = `T${rawT.padStart(4, '0')}`;
      }
    }

    // Spindle direction M03 / M04 & Rigid Tap Synchronization M29
    if (mWords.includes(3)) spindleDir = 'CW';
    if (mWords.includes(4)) spindleDir = 'CCW';
    if (mWords.includes(29)) {
      rigidTapArmed = true;
      spindleMode = 'RPM';
      const sTap = getWord('S');
      if (sTap) spindleVal = sTap.value;
      if (!getWord('G') && !getWord('X') && !getWord('Z')) {
        lines[i].opId = activeOpId;
        continue;
      }
    }

    // Spindle clamp G50 Sxxxx or Haas G50
    const sWord = getWord('S');
    if (gWords.includes(50) && sWord) {
      maxSpindleClamp = Math.max(100, Math.round(sWord.value));
      // If pure G50 S clamp block without X/Z work coordinate shift, continue
      if (!getWord('X') && !getWord('Z')) {
        lines[i].opId = activeOpId;
        continue;
      }
    }
    if (gWords.includes(96)) {
      spindleMode = 'CSS';
      const dClamp = getWord('D');
      if (dClamp) maxSpindleClamp = Math.max(100, Math.round(dClamp.value));
      if (sWord) spindleVal = sWord.value;
    } else if (gWords.includes(97)) {
      spindleMode = 'RPM';
      if (sWord) spindleVal = sWord.value;
    } else if (sWord && !gWords.includes(50)) {
      spindleVal = sWord.value;
    }

    // Feed word F
    const fWord = getWord('F');
    if (fWord && !gWords.includes(76)) {
      modalFeed = fWord.value * unitScale;
    }

    // Dwell G04
    if (gWords.includes(4)) {
      const pDw = getWord('P');
      const xDw = getWord('X') || getWord('U');
      const sec = pDw
        ? pDw.value > 50
          ? pDw.value / 1000
          : pDw.value
        : xDw
        ? xDw.value
        : 0.3;
      if (segments.length > 0) {
        segments[segments.length - 1].duration += Math.max(0, sec);
      }
      lines[i].opId = activeOpId;
      continue;
    }

    // Machine Home Return G28 U0 W0
    if (gWords.includes(28) || gWords.includes(53)) {
      const hasU = Boolean(getWord('U') || getWord('X'));
      const hasW = Boolean(getWord('W') || getWord('Z'));
      const homeX = (stock.changeRadiusMm ?? Math.max(stock.od * 0.5 + 35, 65)) * 2;
      const homeZ = stock.changeZMm ?? 90;
      const nextX = hasU ? homeX : curPos.x;
      const nextZ = hasW ? homeZ : curPos.z;
      emitSegment(curPos, { x: nextX, z: nextZ }, 'RAPID', i, { skipStockRapidCheck: true });
      continue;
    }

    // Canned Cycle: G71 Stock Removal in Turning / Boring
    if (gWords.includes(71)) {
      const pW = getWord('P');
      const qW = getWord('Q');
      if (!pW || !qW) {
        // First block of 2-line G71: G71 U(doc) R(retract)
        const uW = getWord('U');
        const rW = getWord('R');
        if (uW) pendingG71Doc = Math.max(0.2, Math.abs(uW.value) * unitScale);
        if (rW) pendingG71Retract = Math.max(0.15, Math.abs(rW.value) * unitScale);
        lines[i].opId = activeOpId;
        continue;
      }
      // Execution block of G71
      const dW = getWord('D');
      const doc = dW ? Math.max(0.2, parseCannedWordMm(dW)) : pendingG71Doc;
      const uAllow = (getWord('U')?.value ?? 0) * unitScale; // Diameter allowance (signed: +OD, -ID)
      const wAllow = (getWord('W')?.value ?? 0) * unitScale;
      const sub = extractSubroutineMoves(Math.round(pW.value), Math.round(qW.value));
      if (sub.length > 0) {
        const startPt = { x: curPos.x, z: curPos.z };
        const isIdCycle = uAllow < -1e-4 || activeTool?.category === 'ID_BORE' || sub[0].x > startPt.x + 0.5;
        const poly = sub.map((m) => ({
          z: m.z + wAllow,
          r: Math.max(0.5, (m.x + uAllow) * 0.5),
        }));
        if (!isIdCycle) {
          const minR = poly.reduce((acc, p) => Math.min(acc, p.r), Infinity);
          let rPass = startPt.x * 0.5 - doc;
          let safety = 0;
          while (rPass > minR - doc * 0.8 && safety < 100) {
            safety++;
            const cr = Math.max(minR, rPass);
            // Find axial stop along contour
            let zStop = poly[poly.length - 1].z;
            for (let s = 1; s < poly.length; s++) {
              const p1 = poly[s - 1];
              const p2 = poly[s];
              if ((p1.r <= cr && p2.r >= cr) || (p1.r >= cr && p2.r <= cr)) {
                const dr = p2.r - p1.r;
                const t = Math.abs(dr) > 1e-5 ? (cr - p1.r) / dr : 0;
                if (t >= -0.01 && t <= 1.01) {
                  zStop = p1.z + Math.max(0, Math.min(1, t)) * (p2.z - p1.z);
                  break;
                }
              }
            }
            emitSegment(curPos, { x: cr * 2, z: startPt.z }, 'RAPID', i);
            emitSegment(curPos, { x: cr * 2, z: zStop }, 'ROUGH', i);
            emitSegment(
              curPos,
              { x: (cr + pendingG71Retract) * 2, z: zStop + pendingG71Retract },
              'ROUGH',
              i
            );
            emitSegment(curPos, { x: (cr + pendingG71Retract) * 2, z: startPt.z }, 'RAPID', i);
            if (cr <= minR + 1e-4) break;
            rPass -= doc;
          }
        } else {
          const maxR = poly.reduce((acc, p) => Math.max(acc, p.r), 0);
          let rPass = startPt.x * 0.5 + doc;
          let safety = 0;
          while (rPass < maxR + doc * 0.8 && safety < 100) {
            safety++;
            const cr = Math.min(maxR, rPass);
            let zStop = poly[poly.length - 1].z;
            for (let s = 1; s < poly.length; s++) {
              const p1 = poly[s - 1];
              const p2 = poly[s];
              if ((p1.r >= cr && p2.r <= cr) || (p1.r <= cr && p2.r >= cr)) {
                const dr = p2.r - p1.r;
                const t = Math.abs(dr) > 1e-5 ? (cr - p1.r) / dr : 0;
                if (t >= -0.01 && t <= 1.01) {
                  zStop = p1.z + Math.max(0, Math.min(1, t)) * (p2.z - p1.z);
                  break;
                }
              }
            }
            emitSegment(curPos, { x: cr * 2, z: startPt.z }, 'RAPID', i);
            emitSegment(curPos, { x: cr * 2, z: zStop }, 'ROUGH', i);
            const retR = Math.max(1.0, cr - pendingG71Retract);
            emitSegment(curPos, { x: retR * 2, z: zStop + pendingG71Retract }, 'ROUGH', i);
            emitSegment(curPos, { x: retR * 2, z: startPt.z }, 'RAPID', i);
            if (cr >= maxR - 1e-4) break;
            rPass += doc;
          }
        }
        // Semi-finish pass along offset contour
        for (const sm of sub) {
          const target = { x: sm.x + uAllow, z: sm.z + wAllow };
          const arc =
            sm.motion === 'G02' || sm.motion === 'G03'
              ? computeArcFromWords(curPos, target, sm.motion, sm.rArc, sm.iVal, sm.kVal)
              : null;
          emitSegment(curPos, target, sm.motion === 'G00' ? 'RAPID' : 'ROUGH', sm.lineIdx, { arc });
        }
        emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
      }
      continue;
    }

    // Canned Cycle: G72 Stock Removal in Facing
    if (gWords.includes(72)) {
      const pW = getWord('P');
      const qW = getWord('Q');
      if (!pW || !qW) {
        const wWord = getWord('W');
        const rWord = getWord('R');
        if (wWord) pendingG72DocZ = Math.max(0.15, Math.abs(wWord.value) * unitScale);
        if (rWord) pendingG72Retract = Math.max(0.2, Math.abs(rWord.value) * unitScale);
        lines[i].opId = activeOpId;
        continue;
      }
      const sub = extractSubroutineMoves(Math.round(pW.value), Math.round(qW.value));
      if (sub.length > 0) {
        const dW = getWord('D');
        const docZ = dW ? Math.max(0.15, parseCannedWordMm(dW)) : pendingG72DocZ;
        const uAllow = (getWord('U')?.value ?? 0) * unitScale;
        const wAllow = (getWord('W')?.value ?? 0) * unitScale;
        const startPt = { x: curPos.x, z: curPos.z };
        // Contour from the far end (after the Z-only first block) back toward the start, arcs sampled.
        const contour: Array<{ x: number; z: number }> = [];
        let contourPrev = { x: startPt.x, z: startPt.z };
        for (const sm of sub) {
          const target = { x: sm.x + uAllow, z: sm.z + wAllow };
          const arc =
            sm.motion === 'G02' || sm.motion === 'G03'
              ? computeArcFromWords(contourPrev, target, sm.motion, sm.rArc, sm.iVal, sm.kVal)
              : null;
          if (arc) {
            for (let s = 1; s < 16; s++) {
              const ang = arc.startA + (arc.endA - arc.startA) * (s / 16);
              contour.push({ x: (arc.cr + arc.r * Math.sin(ang)) * 2, z: arc.cz + arc.r * Math.cos(ang) });
            }
          }
          contour.push(target);
          contourPrev = target;
        }
        const farZ = contour[0].z;
        const dirZ = farZ > startPt.z + 1e-6 ? 1 : farZ < startPt.z - 1e-6 ? -1 : 0;
        const contourXAt = (z: number) => {
          for (let s = 1; s < contour.length; s++) {
            const p1 = contour[s - 1];
            const p2 = contour[s];
            const dz = p2.z - p1.z;
            if (Math.abs(dz) < 1e-9) continue;
            const t = (z - p1.z) / dz;
            if (t >= -1e-9 && t <= 1 + 1e-9) return p1.x + Math.max(0, Math.min(1, t)) * (p2.x - p1.x);
          }
          return contour[contour.length - 1].x;
        };
        const isGrooveTool = activeTool?.category === 'GROOVE';
        const escape = Math.min(pendingG72Retract, docZ);
        for (let k = 1; dirZ !== 0 && k <= 200; k++) {
          const zCut = startPt.z + dirZ * docZ * k;
          if (dirZ * (farZ - zCut) <= 1e-6) break;
          const xCut = contourXAt(zCut);
          emitSegment(curPos, { x: startPt.x, z: zCut }, 'RAPID', i);
          if (xCut >= startPt.x - 1e-6) continue;
          emitSegment(curPos, { x: xCut, z: zCut }, isGrooveTool ? 'GROOVE' : 'FEED', i);
          if (!isGrooveTool && xCut > Math.max(1.0, stock.id + 1.0)) {
            // A turning insert removes the strip between this pass and the previous one.
            const b0 = zToBin(Math.min(zCut, zCut - dirZ * docZ));
            const b1 = zToBin(Math.max(zCut, zCut - dirZ * docZ));
            for (let b = b0; b <= b1; b++) currentOuterR[b] = Math.min(currentOuterR[b], xCut * 0.5);
          }
          emitSegment(
            curPos,
            { x: Math.min(startPt.x, xCut + escape * 2), z: zCut - dirZ * escape },
            'FEED',
            i
          );
          emitSegment(curPos, { x: startPt.x, z: curPos.z }, 'RAPID', i, { skipStockRapidCheck: true });
        }
        // Final pass along the programmed contour
        for (const sm of sub) {
          const target = { x: sm.x + uAllow, z: sm.z + wAllow };
          const arc =
            sm.motion === 'G02' || sm.motion === 'G03'
              ? computeArcFromWords(curPos, target, sm.motion, sm.rArc, sm.iVal, sm.kVal)
              : null;
          const isPlunge = !arc && Math.abs(target.z - curPos.z) < 1e-6;
          emitSegment(
            curPos,
            target,
            sm.motion === 'G00' ? 'RAPID' : isPlunge && isGrooveTool ? 'GROOVE' : 'ROUGH',
            sm.lineIdx,
            { arc }
          );
        }
        emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
      }
      continue;
    }

    // Canned Cycle: G70 Finishing Cycle
    if (gWords.includes(70)) {
      const pW = getWord('P');
      const qW = getWord('Q');
      if (pW && qW) {
        const startPt = { x: curPos.x, z: curPos.z };
        const sub = extractSubroutineMoves(Math.round(pW.value), Math.round(qW.value));
        for (const sm of sub) {
          const target = { x: sm.x, z: sm.z };
          const arc =
            sm.motion === 'G02' || sm.motion === 'G03'
              ? computeArcFromWords(curPos, target, sm.motion, sm.rArc, sm.iVal, sm.kVal)
              : null;
          emitSegment(curPos, target, sm.motion === 'G00' ? 'RAPID' : 'FINISH', sm.lineIdx, { arc });
        }
        emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
      }
      continue;
    }

    // Canned Cycle: G74 Axial Peck Drilling / Face Grooving (skip if M29 armed for LH Rigid Tap)
    if (gWords.includes(74) && !rigidTapArmed) {
      const zW = getWord('Z');
      if (!zW) {
        const rW = getWord('R');
        if (rW) pendingG74Retract = Math.max(0.2, Math.abs(rW.value) * unitScale);
        lines[i].opId = activeOpId;
        continue;
      }
      const startPt = { x: curPos.x, z: curPos.z };
      const zEnd = zW.value * unitScale;
      const qW = getWord('Q');
      const peckZ = qW ? Math.max(0.3, parseCannedWordMm(qW)) : 3.0;
      const isDrill = Math.abs(startPt.x) < 0.5 || activeTool?.category === 'DRILL';
      let zc = startPt.z;
      let safety = 0;
      while (zc > zEnd + 0.01 && safety < 120) {
        safety++;
        const nextZ = Math.max(zEnd, zc - peckZ);
        emitSegment(curPos, { x: startPt.x, z: nextZ }, isDrill ? 'DRILL' : 'GROOVE', i);
        const retZ = nextZ > zEnd + 0.01 ? Math.min(startPt.z, nextZ + pendingG74Retract) : startPt.z;
        emitSegment(curPos, { x: startPt.x, z: retZ }, 'RAPID', i, { skipStockRapidCheck: true });
        zc = nextZ;
      }
      emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
      continue;
    }

    // Canned Cycle: G75 Radial Peck Grooving / Parting
    if (gWords.includes(75)) {
      const xW = getWord('X');
      if (!xW) {
        const rW = getWord('R');
        if (rW) pendingG75Retract = Math.max(0.2, Math.abs(rW.value) * unitScale);
        lines[i].opId = activeOpId;
        continue;
      }
      const startPt = { x: curPos.x, z: curPos.z };
      const xTarget = xW.value * xDiaFactor * unitScale;
      const zEnd = getWord('Z') ? getWord('Z')!.value * unitScale : startPt.z;
      const pW = getWord('P');
      const qW = getWord('Q');
      const peckR = pW ? Math.max(0.3, parseCannedWordMm(pW)) : 2.0;
      const stepZ = qW
        ? Math.max(0.3, parseCannedWordMm(qW))
        : Math.max(1.0, Math.abs(startPt.z - zEnd) + 1.0);
      const isInward = xTarget < startPt.x;
      const zPositions: number[] = [];
      let zCur = startPt.z;
      let zSaf = 0;
      while (Math.abs(zCur - zEnd) > 0.02 && zSaf < 50) {
        zSaf++;
        zPositions.push(zCur);
        zCur += zEnd < startPt.z ? -stepZ : stepZ;
        if ((zEnd < startPt.z && zCur < zEnd) || (zEnd >= startPt.z && zCur > zEnd)) break;
      }
      zPositions.push(zEnd);

      for (const zp of zPositions) {
        emitSegment(curPos, { x: startPt.x, z: zp }, 'RAPID', i);
        let xc = startPt.x;
        let pSaf = 0;
        while ((isInward ? xc > xTarget + 0.01 : xc < xTarget - 0.01) && pSaf < 80) {
          pSaf++;
          const nextX = isInward
            ? Math.max(xTarget, xc - peckR * 2)
            : Math.min(xTarget, xc + peckR * 2);
          emitSegment(curPos, { x: nextX, z: zp }, 'GROOVE', i);
          const done = Math.abs(nextX - xTarget) <= 0.01;
          const retX = done
            ? startPt.x
            : isInward
            ? Math.min(startPt.x, nextX + pendingG75Retract * 2)
            : Math.max(startPt.x, nextX - pendingG75Retract * 2);
          emitSegment(curPos, { x: retX, z: zp }, 'RAPID', i, { skipStockRapidCheck: true });
          xc = nextX;
        }
      }
      emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
      continue;
    }

    // Canned Cycle: G76 Threading (Fanuc 0i 2-line, Fanuc 0T 1-line, Haas NGC 1-line, LinuxCNC RS274NGC)
    if (gWords.includes(76)) {
      const zW = getWord('Z');
      if (!zW) {
        const pW = getWord('P');
        const qW = getWord('Q');
        if (pW) {
          const pStr = String(Math.round(pW.value)).padStart(6, '0');
          pendingG76Spring = parseInt(pStr.slice(0, 2), 10) || 1;
          pendingG76Angle = parseInt(pStr.slice(4, 6), 10) || 60;
        }
        if (qW) {
          pendingG76MinDepth = Math.max(0.02, parseCannedWordMm(qW));
        }
        lines[i].opId = activeOpId;
        continue;
      }

      const startPt = { x: curPos.x, z: curPos.z };
      const zEnd = zW.value * unitScale;

      // LinuxCNC RS274NGC G76: P<pitch> Z<end> I<peakOffset> J<firstCut> K<fullDepth> [Q<compoundDeg>] [H<spring>]
      const jWord = getWord('J');
      const iWord = getWord('I');
      const kWord = getWord('K');
      const pWord = getWord('P');
      if (jWord && iWord && kWord && pWord && !getWord('X')) {
        const lead = Math.max(0.2, pWord.value * unitScale);
        const iOffsetDia = iWord.value * xDiaFactor * unitScale;
        const isIdThread = iOffsetDia > 0;
        const peakDia = startPt.x + iOffsetDia;
        const firstDepth = Math.max(0.02, Math.abs(jWord.value) * xDiaFactor * unitScale * 0.5);
        const totalDepth = Math.max(0.05, Math.abs(kWord.value) * xDiaFactor * unitScale * 0.5);
        const spring = Math.max(0, Math.round(getWord('H')?.value ?? 1));
        const compDeg = getWord('Q')?.value ?? 29.5;
        const estPasses = Math.max(
          2,
          Math.min(16, Math.round(Math.pow(totalDepth / Math.max(0.04, firstDepth), 1.8)))
        );
        const compoundTan = compDeg > 0 ? Math.tan((compDeg * Math.PI) / 180) : 0;

        for (let p = 1; p <= estPasses + spring; p++) {
          const frac = p >= estPasses ? 1.0 : Math.sqrt(p / estPasses);
          const curDepth = Math.min(totalDepth, Math.max(firstDepth, totalDepth * frac));
          const xpEnd = isIdThread ? peakDia + 2 * curDepth : peakDia - 2 * curDepth;
          const zShift = compDeg > 0 ? (totalDepth - curDepth) * Math.max(0, compoundTan) : 0;
          const zPassStart = startPt.z + zShift;
          emitSegment(curPos, { x: xpEnd, z: zPassStart }, 'RAPID', i, { skipStockRapidCheck: true });
          emitSegment(curPos, { x: xpEnd, z: zEnd }, 'THREAD', i, { feedOverride: lead });
          emitSegment(curPos, { x: startPt.x, z: zEnd }, 'RAPID', i, { skipStockRapidCheck: true });
          emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
        }
        continue;
      }

      // Fanuc 0i / Fanuc 0T / Haas NGC G76
      const xTarget = (getWord('X')?.value ?? startPt.x / (xDiaFactor * unitScale)) * xDiaFactor * unitScale;
      const rOrIW = getWord('R') || getWord('I');
      const rTaper = rOrIW ? parseCannedWordMm(rOrIW) : 0;
      const aWord = getWord('A');
      const effAngle = aWord ? aWord.value : pendingG76Angle;
      const pDepthW = getWord('P') || getWord('K');
      const qFirstW = getWord('Q') || getWord('D');
      const lead = Math.max(0.25, (getWord('F')?.value ?? 2.0) * unitScale);
      const totalDepth = pDepthW ? Math.max(0.1, parseCannedWordMm(pDepthW)) : 0.6134 * lead;
      const firstDepth = qFirstW
        ? Math.max(pendingG76MinDepth, parseCannedWordMm(qFirstW))
        : totalDepth * 0.35;
      const isIdThread = xTarget > startPt.x;
      const crestEndDia = isIdThread ? xTarget - 2 * totalDepth : xTarget + 2 * totalDepth;
      const estPasses = Math.max(
        2,
        Math.min(16, Math.round(Math.pow(totalDepth / Math.max(0.05, firstDepth), 1.8)))
      );
      const compoundTan =
        effAngle > 0 ? Math.tan(((effAngle * 0.5 - 0.5) * Math.PI) / 180) : 0;

      for (let p = 1; p <= estPasses + pendingG76Spring; p++) {
        const frac = p >= estPasses ? 1.0 : Math.sqrt(p / estPasses);
        const curDepth = Math.min(totalDepth, Math.max(firstDepth, totalDepth * frac));
        const xpEnd = isIdThread ? crestEndDia + 2 * curDepth : crestEndDia - 2 * curDepth;
        const xpStart = xpEnd + 2 * rTaper;
        const zShift = effAngle > 0 ? (totalDepth - curDepth) * Math.max(0, compoundTan) : 0;
        const zPassStart = startPt.z + zShift;
        emitSegment(curPos, { x: xpStart, z: zPassStart }, 'RAPID', i, { skipStockRapidCheck: true });
        emitSegment(curPos, { x: xpEnd, z: zEnd }, 'THREAD', i, { feedOverride: lead });
        emitSegment(curPos, { x: startPt.x, z: zEnd }, 'RAPID', i, { skipStockRapidCheck: true });
        emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
      }
      continue;
    }

    // ISO Drilling Cycles G81 / G82 / G83 / G73
    if (gWords.includes(81) || gWords.includes(82) || gWords.includes(83) || gWords.includes(73)) {
      const zW = getWord('Z');
      if (zW) {
        const startPt = { x: curPos.x, z: curPos.z };
        const zEnd = zW.value * unitScale;
        const rPlane = getWord('R') ? getWord('R')!.value * unitScale : startPt.z;
        const qPeck = getWord('Q') ? Math.max(0.5, getWord('Q')!.value * unitScale) : Math.abs(rPlane - zEnd) + 1;
        emitSegment(curPos, { x: 0, z: rPlane }, 'RAPID', i);
        let zc = rPlane;
        let saf = 0;
        while (zc > zEnd + 0.01 && saf < 120) {
          saf++;
          const nextZ = Math.max(zEnd, zc - qPeck);
          emitSegment(curPos, { x: 0, z: nextZ }, 'DRILL', i);
          const retZ = gWords.includes(73) && nextZ > zEnd + 0.01 ? Math.min(rPlane, nextZ + 1.0) : rPlane;
          emitSegment(curPos, { x: 0, z: retZ }, 'RAPID', i, { skipStockRapidCheck: true });
          zc = nextZ;
        }
        emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
      }
      continue;
    }

    // Rigid Tapping Cycles: Fanuc/Haas G84, Fanuc M29+G74 LH, Haas LH G184, LinuxCNC G33.1
    const isLinuxCncG331 = gExactWords.some((v) => Math.abs(v - 33.1) < 0.05);
    const isFanucLhTapG74 = gWords.includes(74) && rigidTapArmed;
    if (gWords.includes(84) || gWords.includes(184) || isLinuxCncG331 || isFanucLhTapG74) {
      const zW = getWord('Z');
      if (zW) {
        const startPt = { x: curPos.x, z: curPos.z };
        const zEnd = zW.value * unitScale;
        const rPlane = getWord('R') ? getWord('R')!.value * unitScale : startPt.z;
        const kPitch = getWord('K') ? Math.abs(getWord('K')!.value) * unitScale : undefined;
        const fPitch =
          kPitch ||
          (getWord('F')
            ? feedMode === 'PER_MIN'
              ? (getWord('F')!.value * unitScale) / Math.max(40, spindleVal)
              : getWord('F')!.value * unitScale
            : activeTool.tapPitchMm || 1.5);
        const qWord = getWord('Q');
        const qPeck = qWord ? Math.max(0.5, parseCannedWordMm(qWord)) : Math.abs(rPlane - zEnd) + 1;

        if (Math.hypot(curPos.x, curPos.z - rPlane) > 1e-3) {
          emitSegment(curPos, { x: 0, z: rPlane }, 'RAPID', i);
        }
        let zc = rPlane;
        let saf = 0;
        const isLhTap = gWords.includes(184) || isFanucLhTapG74 || spindleDir === 'CCW';
        while (zc > zEnd + 0.01 && saf < 80) {
          saf++;
          const nextZ = Math.max(zEnd, zc - Math.max(0.5, qPeck));
          emitSegment(curPos, { x: 0, z: nextZ }, 'DRILL', i, {
            feedOverride: fPitch,
            spindleDirOverride: isLhTap ? 'CCW' : 'CW',
          });
          emitSegment(curPos, { x: 0, z: rPlane }, 'DRILL', i, {
            feedOverride: fPitch,
            spindleDirOverride: isLhTap ? 'CW' : 'CCW',
            skipStockRapidCheck: true,
          });
          zc = nextZ;
        }
        if (Math.hypot(curPos.x - startPt.x, curPos.z - startPt.z) > 1e-3) {
          emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
        }
      }
      continue;
    }

    // Single-Pass Canned Cycles: G90 (Turning Box), G92 (Single Thread Pass), G94 (Facing Box)
    // Skip G90/G94 box interpretation on dialects where G90=absolute and G94=feed/min
    const allowFanucBoxSinglePass =
      post.dialect !== 'LINUXCNC' && post.dialect !== 'GENERIC_PLAIN';
    if (
      gWords.includes(92) ||
      (allowFanucBoxSinglePass && (gWords.includes(90) || gWords.includes(94)))
    ) {
      const xW = getWord('X');
      const zW = getWord('Z');
      if (xW && zW) {
        const startPt = { x: curPos.x, z: curPos.z };
        const xEnd = xW.value * xDiaFactor * unitScale;
        const zEnd = zW.value * unitScale;
        const rTap = (getWord('R')?.value ?? 0) * unitScale;
        if (gWords.includes(94)) {
          emitSegment(curPos, { x: startPt.x, z: zEnd + rTap }, 'RAPID', i);
          emitSegment(curPos, { x: xEnd, z: zEnd }, 'FEED', i);
          emitSegment(curPos, { x: xEnd, z: startPt.z }, 'RAPID', i, { skipStockRapidCheck: true });
          emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
        } else {
          const mvType: ToolpathMoveType = gWords.includes(92) ? 'THREAD' : 'ROUGH';
          const xPassStart = xEnd + 2 * rTap;
          emitSegment(curPos, { x: xPassStart, z: startPt.z }, 'RAPID', i, {
            skipStockRapidCheck: mvType === 'THREAD',
          });
          emitSegment(curPos, { x: xEnd, z: zEnd }, mvType, i);
          emitSegment(curPos, { x: startPt.x, z: zEnd }, 'RAPID', i, { skipStockRapidCheck: true });
          emitSegment(curPos, startPt, 'RAPID', i, { skipStockRapidCheck: true });
        }
        continue;
      }
    }

    // Standard Modal Motion G00 / G01 / G02 / G03 / G32 / G33
    if (gWords.includes(0)) motionMode = 'G00';
    else if (gWords.includes(1)) motionMode = 'G01';
    else if (gWords.includes(2)) motionMode = 'G02';
    else if (gWords.includes(3)) motionMode = 'G03';
    else if (gWords.includes(32) || gWords.includes(33)) motionMode = 'G32';

    let nextX = curPos.x;
    let nextZ = curPos.z;
    let hasMotionCoord = false;
    const xW = getWord('X');
    const uW = getWord('U');
    const zW = getWord('Z');
    const wW = getWord('W');

    if (xW) {
      nextX = xW.value * xDiaFactor * unitScale;
      hasMotionCoord = true;
    } else if (uW) {
      nextX += uW.value * unitScale;
      hasMotionCoord = true;
    }
    if (zW) {
      nextZ = zW.value * unitScale;
      hasMotionCoord = true;
    } else if (wW) {
      nextZ += wW.value * unitScale;
      hasMotionCoord = true;
    }

    if (hasMotionCoord) {
      const target = { x: nextX, z: nextZ };
      if (motionMode === 'G00') {
        emitSegment(curPos, target, 'RAPID', i);
      } else if (motionMode === 'G32') {
        const kPitch = getWord('K') ? Math.abs(getWord('K')!.value) * unitScale : undefined;
        const fPitch = getWord('F') ? Math.abs(getWord('F')!.value) * unitScale : undefined;
        emitSegment(curPos, target, 'THREAD', i, {
          feedOverride: kPitch ?? fPitch ?? modalFeed,
        });
      } else if (motionMode === 'G02' || motionMode === 'G03') {
        const rWord = getWord('R') ? getWord('R')!.value * unitScale : undefined;
        const iWord = getWord('I') ? getWord('I')!.value * unitScale : undefined;
        const kWord = getWord('K') ? getWord('K')!.value * unitScale : undefined;
        const arc = computeArcFromWords(curPos, target, motionMode, rWord, iWord, kWord);
        emitSegment(curPos, target, 'FEED', i, { arc });
      } else {
        const mvType: ToolpathMoveType =
          activeTool?.category === 'DRILL'
            ? 'DRILL'
            : activeTool?.category === 'GROOVE' || activeTool?.category === 'FACE_GROOVE'
            ? 'GROOVE'
            : 'FEED';
        emitSegment(curPos, target, mvType, i);
      }
    } else {
      lines[i].opId = activeOpId;
    }
  }

  let totalDur = 0;
  let totalPathLen = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let peakPowerKw = 0;
  let peakLoadPct = 0;
  let peakMrrCm3Min = 0;

  for (const s of segments) {
    totalDur += s.duration;
    totalPathLen += dist2D(s.from.z, s.from.x * 0.5, s.to.z, s.to.x * 0.5);
    minX = Math.min(minX, s.from.x, s.to.x);
    maxX = Math.max(maxX, s.from.x, s.to.x);
    minZ = Math.min(minZ, s.from.z, s.to.z);
    maxZ = Math.max(maxZ, s.from.z, s.to.z);
    if ((s.powerKw ?? 0) > peakPowerKw) peakPowerKw = s.powerKw ?? 0;
    if ((s.spindleLoadPct ?? 0) > peakLoadPct) peakLoadPct = s.spindleLoadPct ?? 0;
    if ((s.mrrCm3Min ?? 0) > peakMrrCm3Min) peakMrrCm3Min = s.mrrCm3Min ?? 0;
  }

  return {
    lines,
    segments,
    warnings: warnings.filter((warning) => warning.level === 'error' || warning.critical),
    residualPolyAfterBlock: {},
    stats: {
      timeSec: totalDur,
      minX: Number.isFinite(minX) ? minX : 0,
      maxX: Number.isFinite(maxX) ? maxX : 0,
      minZ: Number.isFinite(minZ) ? minZ : 0,
      maxZ: Number.isFinite(maxZ) ? maxZ : 0,
      pathLengthMm: Math.round(totalPathLen),
      peakPowerKw,
      peakLoadPct,
      peakMrrCm3Min,
    },
    hookError: null,
  };
}
