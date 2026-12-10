import { InsertShapeCode, IsoTool, PartPreset, PostConfig, StockConfig, ToolCategory } from '../types/cam';
import { computeWorkholdingGeometry } from './latheData';

export const INSERT_POINT_ANGLES: Record<InsertShapeCode, number> = {
  C: 80,
  W: 80,
  D: 55,
  V: 35,
  T: 60,
  S: 90,
  R: 180,
  G: 0,
  TH: 60,
  DR: 118,
};

export const ISO_HOLDER_ENTER_ANGLES: Record<string, number> = {
  A: 90,
  B: 75,
  C: 90,
  D: 45,
  E: 60,
  F: 90,
  G: 90,
  J: 93,
  K: 75,
  L: 95,
  M: 50,
  N: 63,
  R: 75,
  S: 45,
  T: 60,
  U: 93,
  V: 72.5,
  W: 60,
  Y: 85,
};

export function computeToolBackClearance(tool: IsoTool): number {
  const eps = INSERT_POINT_ANGLES[tool.shape] ?? 55;
  if (tool.category === 'DRILL' || tool.shape === 'G' || tool.shape === 'TH' || tool.shape === 'DR')
    return 90;
  if (tool.shape === 'R') return 85;
  return Math.max(0, 180 - tool.kr - eps);
}

export function formatStockSummary(stock: StockConfig): string {
  const wh = computeWorkholdingGeometry(stock);
  if (stock.stockRunsThrough) {
    return `Bar stock (Ø${stock.od} mm): through-spindle bore (${stock.stickout} mm free stick-out, ${wh.anchorLabel}).`;
  }
  const inside = stock.length - stock.stickout;
  if (inside <= 0) {
    return `Length ${stock.length} mm: stick-out (${stock.stickout} mm) exceeds total length! Seated on ${wh.anchorLabel} (Z${wh.shoulderZ.toFixed(1)} mm).`;
  }
  return `Stick-out ${stock.stickout} mm + ${wh.gripDepthMm.toFixed(0)} mm on ${wh.anchorLabel} (Shoulder Z${wh.shoulderZ.toFixed(1)} mm).`;
}

export type ResolvedToolMounting = 'INVERTED' | 'FACE_UP';

/**
 * Resolves the physical pocket/rake mounting orientation of a tool in the lathe turret.
 * - On a Slant-Bed Rear Turret ('REAR', +X above spindle):
 *   - 'INVERTED' (face-down): insert rake face points toward +X_three (into rear slant bed),
 *     meeting oncoming M03 (Forward CW) metal over the top in compression.
 *   - 'FACE_UP' (pocket facing operator -X_three): requires M04 (Reverse CCW) spindle rotation.
 * - On a Conventional Front Turret ('FRONT', -X):
 *   - 'FACE_UP' runs M03 (Forward CW); 'INVERTED' runs M04 (Reverse CCW).
 */
export function resolveRearTurretToolMounting(
  tool: Pick<IsoTool, 'category' | 'hand' | 'tip' | 'mounting' | 'shape'>,
  turret: 'REAR' | 'FRONT' = 'REAR'
): ResolvedToolMounting {
  if (tool.mounting === 'INVERTED' || tool.mounting === 'FACE_UP') {
    return tool.mounting;
  }
  const hand = tool.hand || (tool.category === 'DRILL' || tool.shape === 'DR' ? 'N' : 'R');

  if (turret === 'FRONT') {
    if (tool.category === 'DRILL' || tool.shape === 'DR') return 'FACE_UP';
    if (hand === 'R' || hand === 'N') return 'FACE_UP';
    if (tool.category === 'ID_BORE') return tool.tip === 1 ? 'FACE_UP' : 'INVERTED';
    if (tool.category === 'THREAD') return tool.tip === 4 ? 'FACE_UP' : 'INVERTED';
    return tool.category === 'OD_TURN' && tool.tip === 3 ? 'INVERTED' : 'FACE_UP';
  }

  // Standard Slant-Bed Rear Turret ('REAR')
  if (tool.category === 'DRILL' || tool.shape === 'DR') return 'INVERTED';
  if (hand === 'R' || hand === 'N') return 'INVERTED';

  // Left-Hand ('L') tools on Rear Turret:
  // - Standard LH Boring / ID Threading / ID Grooving bars (SCLCL, SIL, MGIVL) clamp in +Z and cut
  //   the upper +R bore wall with pocket facing the operator ('FACE_UP') under M04 CCW,
  //   UNLESS explicitly configured as a Tip T1 back-boring bar ('INVERTED', M03 CW).
  if (tool.category === 'ID_BORE') {
    return tool.tip === 1 ? 'INVERTED' : 'FACE_UP';
  }
  // - LH External Threading (SEL + 16EL): cuts right-to-left (-Z) face-up under M04 CCW (Tip T3),
  //   unless configured as Tip T4 left-to-right (+Z) inverted under M03 CW.
  if (tool.category === 'THREAD') {
    return tool.tip === 4 ? 'INVERTED' : 'FACE_UP';
  }
  // - LH External Turning / Grooving (PCLNL, PDJNL, MVJNL, MGEHL, LF123G):
  //   Default on Rear Turret is 'INVERTED' under M03 CW for +Z back-turning (Tip T4) or shoulder-clear grooving,
  //   unless explicitly set to Tip T3 forward turning ('FACE_UP', M04 CCW).
  if (tool.category === 'OD_TURN' && tool.tip === 3) {
    return 'FACE_UP';
  }
  return 'INVERTED';
}

/**
 * Returns the required spindle rotation ('CW' = M03, 'CCW' = M04) so workpiece surface velocity
 * meets the tool's cutting rake face rather than slamming into the back of the steel shank.
 */
export function resolveRequiredSpindleDir(
  tool: Pick<IsoTool, 'category' | 'hand' | 'tip' | 'mounting' | 'shape'>,
  turret: 'REAR' | 'FRONT' = 'REAR'
): 'CW' | 'CCW' {
  if (tool.category === 'DRILL' || tool.shape === 'DR') return 'CW';
  const mounting = resolveRearTurretToolMounting(tool, turret);
  return turret === 'REAR'
    ? mounting === 'INVERTED'
      ? 'CW'
      : 'CCW'
    : mounting === 'FACE_UP'
    ? 'CW'
    : 'CCW';
}

/**
 * SO(3) rigid-body law for external radial tools (OD_TURN, GROOVE, THREAD):
 * Returns true when the cutting edge faces +Z (back-turning toward tailstock) and shank sits toward -Z.
 * - Rear Turret: RH Inverted (M03) -> false (-Z); LH Inverted (M03) -> true (+Z);
 *                LH Face-Up (M04) -> false (-Z); RH Face-Up (M04) -> true (+Z).
 */
export function doesExternalToolMirrorZ(
  tool: Pick<IsoTool, 'category' | 'hand' | 'tip' | 'mounting' | 'shape'>,
  turret: 'REAR' | 'FRONT' = 'REAR'
): boolean {
  if (
    tool.category === 'DRILL' ||
    tool.shape === 'DR' ||
    tool.category === 'FACE_GROOVE' ||
    tool.category === 'ID_BORE'
  ) {
    return false;
  }
  const hand = tool.hand || 'R';
  if (hand === 'N') return false;
  const mounting = resolveRearTurretToolMounting(tool, turret);
  return turret === 'REAR'
    ? (hand === 'L') !== (mounting === 'FACE_UP')
    : (hand === 'L') !== (mounting === 'INVERTED');
}

/**
 * Returns true when an ID_BORE bar is configured as a back-boring hook head (cutting toward +Z, Tip T1)
 * while its cylindrical shank still extends in +Z to the rear turret.
 */
export function doesIdToolBackBore(
  tool: Pick<IsoTool, 'category' | 'hand' | 'tip' | 'mounting' | 'shape'>,
  turret: 'REAR' | 'FRONT' = 'REAR'
): boolean {
  if (tool.category !== 'ID_BORE') return false;
  const hand = tool.hand || 'R';
  if (hand === 'N') return false;
  const mounting = resolveRearTurretToolMounting(tool, turret);
  return turret === 'REAR'
    ? (hand === 'L' && mounting === 'INVERTED') || (hand === 'R' && mounting === 'FACE_UP')
    : (hand === 'L' && mounting === 'FACE_UP') || (hand === 'R' && mounting === 'INVERTED');
}

export function describeRearTurretToolSetup(
  tool: Pick<IsoTool, 'category' | 'hand' | 'tip' | 'mounting' | 'shape'>,
  turret: 'REAR' | 'FRONT' = 'REAR'
): {
  mounting: ResolvedToolMounting;
  spindleDir: 'CW' | 'CCW';
  mCode: 'M03' | 'M04';
  shortBadge: string;
  detailLabel: string;
} {
  const isDrill = tool.category === 'DRILL' || tool.shape === 'DR';
  const mounting = resolveRearTurretToolMounting(tool, turret);
  const spindleDir = resolveRequiredSpindleDir(tool, turret);
  const mCode = spindleDir === 'CW' ? 'M03' : 'M04';
  if (isDrill) {
    return {
      mounting,
      spindleDir,
      mCode: 'M03',
      shortBadge: 'Axial · M03',
      detailLabel: 'Centerline Axial · M03 CW',
    };
  }
  if (turret === 'REAR') {
    return mounting === 'INVERTED'
      ? {
          mounting,
          spindleDir,
          mCode,
          shortBadge: `Inv · ${mCode}`,
          detailLabel: `Inverted (Face-Down) · ${mCode} CW`,
        }
      : {
          mounting,
          spindleDir,
          mCode,
          shortBadge: `Face-Up · ${mCode}`,
          detailLabel: `Face-Up (Pocket Front) · ${mCode} CCW`,
        };
  }
  return mounting === 'FACE_UP'
    ? {
        mounting,
        spindleDir,
        mCode,
        shortBadge: `Top · ${mCode}`,
        detailLabel: `Front Face-Up · ${mCode} CW`,
      }
    : {
        mounting,
        spindleDir,
        mCode,
        shortBadge: `Inv · ${mCode}`,
        detailLabel: `Front Inverted · ${mCode} CCW`,
      };
}

export function parseIsoDesignation(holderCode: string, insertCode: string): Partial<IsoTool> {
  const result: Partial<IsoTool> = {};
  const cleanHolder = holderCode.trim().toUpperCase();
  const cleanInsert = insertCode.trim().toUpperCase();

  const boreMatch = cleanHolder.match(/^[SAEC](\d{2})[A-Z]-([A-Z])([CDVTSWR])([A-Z])[A-Z]([RLN])/);
  const idThreadMatch = cleanHolder.match(/^SI([RLN])\s*\d{2}(\d{2})/);
  const idGrooveMatch = cleanHolder.match(/^MGIV([RLN])\s*(\d{2})(\d{2})/);
  const odThreadMatch = cleanHolder.match(/^SE([RLN])\s*(\d{2})\d{2}/);
  const odGrooveMatch = cleanHolder.match(/^(?:MGEH|TGH)([RLN])\s*(\d{2})\d{2}/);
  const corocutMatch = cleanHolder.match(/^([RL])F123([EFGHJKL])\d{2}-(\d{2})\d{2}/);
  const extMatch = cleanHolder.match(/^([PMCSD])([CDVTSWR])([A-Z])[A-Z]([RLN])\s*(\d{2})(\d{2})/);

  if (boreMatch) {
    result.shank = parseInt(boreMatch[1], 10);
    const shapeChar = boreMatch[3] as InsertShapeCode;
    if (INSERT_POINT_ANGLES[shapeChar]) result.shape = shapeChar;
    const styleChar = boreMatch[4];
    if (ISO_HOLDER_ENTER_ANGLES[styleChar]) result.kr = ISO_HOLDER_ENTER_ANGLES[styleChar];
    result.hand = boreMatch[5] as 'R' | 'L' | 'N';
    result.category = 'ID_BORE';
    if (result.hand === 'L' && styleChar === 'F') {
      result.tip = 1;
      result.mounting = 'INVERTED';
    } else {
      result.tip = result.hand === 'N' ? 6 : 2;
      if (result.hand === 'L') result.mounting = 'FACE_UP';
    }
  } else if (idThreadMatch) {
    result.hand = idThreadMatch[1] as 'R' | 'L' | 'N';
    result.shank = parseInt(idThreadMatch[2], 10);
    result.category = 'ID_BORE';
    result.shape = 'TH';
    result.kr = 90;
    result.tip = 2;
    if (result.hand === 'L') result.mounting = 'FACE_UP';
  } else if (idGrooveMatch) {
    result.hand = idGrooveMatch[1] as 'R' | 'L' | 'N';
    result.shank = parseInt(idGrooveMatch[3], 10);
    result.category = 'ID_BORE';
    result.shape = 'G';
    result.kr = 90;
    result.tip = 6;
    if (result.hand === 'L') result.mounting = 'FACE_UP';
  } else if (odThreadMatch) {
    result.hand = odThreadMatch[1] as 'R' | 'L' | 'N';
    result.shank = parseInt(odThreadMatch[2], 10);
    result.category = 'THREAD';
    result.shape = 'TH';
    result.kr = 90;
    result.tip = result.hand === 'N' ? 8 : 3;
    if (result.hand === 'L') result.mounting = 'FACE_UP';
  } else if (odGrooveMatch) {
    result.hand = odGrooveMatch[1] as 'R' | 'L' | 'N';
    result.shank = parseInt(odGrooveMatch[2], 10);
    result.category = 'GROOVE';
    result.shape = 'G';
    result.kr = 90;
    result.tip = 8;
  } else if (corocutMatch) {
    const hChar = corocutMatch[1] as 'R' | 'L';
    const typeChar = corocutMatch[2];
    result.shank = parseInt(corocutMatch[3], 10);
    result.shape = 'G';
    result.kr = 90;
    if (typeChar === 'F') {
      result.category = 'FACE_GROOVE';
      result.hand = hChar;
      result.tip = 3;
    } else {
      result.category = 'GROOVE';
      // Sandvik CoroCut 1-2-3: RF123G is Right-Hand (standard inverted M03 on slant-bed rear turret); LF123G is Left-Hand
      result.hand = hChar;
      result.tip = 8;
    }
  } else if (extMatch) {
    const shapeChar = extMatch[2] as InsertShapeCode;
    if (INSERT_POINT_ANGLES[shapeChar]) result.shape = shapeChar;
    const styleChar = extMatch[3];
    if (ISO_HOLDER_ENTER_ANGLES[styleChar]) result.kr = ISO_HOLDER_ENTER_ANGLES[styleChar];
    result.hand = extMatch[4] as 'R' | 'L' | 'N';
    result.shank = parseInt(extMatch[5], 10);
    result.category = 'OD_TURN';
    result.tip = result.hand === 'L' ? 4 : result.hand === 'N' ? 8 : 3;
  }

  const insMatch = cleanInsert.match(/^([CDVTSWR])([NCPEB])([MGAU])([A-Z])\s*(\d{2})(?:[0-9T]{2})(\d{2})/);
  if (insMatch) {
    const shapeChar = insMatch[1] as InsertShapeCode;
    if (INSERT_POINT_ANGLES[shapeChar]) result.shape = shapeChar;
    result.reliefAngle = insMatch[2];
    const edgeCode = parseInt(insMatch[5], 10);
    const nrCode = parseInt(insMatch[6], 10);
    if (!isNaN(nrCode)) {
      result.nr = nrCode === 0 ? (shapeChar === 'R' ? 6.0 : 0.05) : nrCode / 10;
    }
    if (!isNaN(edgeCode)) {
      if (shapeChar === 'C') {
        result.ic =
          edgeCode === 4 ? 4.76 : edgeCode === 5 ? 5.56 : edgeCode === 6 ? 6.35 : edgeCode === 9 ? 9.525 : edgeCode === 12 ? 12.7 : edgeCode === 16 ? 15.875 : edgeCode === 19 ? 19.05 : edgeCode;
      } else if (shapeChar === 'D') {
        result.ic =
          edgeCode === 4 ? 3.97 : edgeCode === 5 ? 4.76 : edgeCode === 6 ? 5.56 : edgeCode === 7 ? 6.35 : edgeCode === 11 ? 9.525 : edgeCode === 15 ? 12.7 : edgeCode === 19 ? 15.875 : edgeCode;
      } else if (shapeChar === 'V') {
        result.ic =
          edgeCode === 8 ? 4.76 : edgeCode === 9 ? 5.56 : edgeCode === 11 ? 6.35 : edgeCode === 16 ? 9.525 : edgeCode === 22 ? 12.7 : edgeCode;
      } else if (shapeChar === 'T') {
        result.ic =
          edgeCode === 6 ? 3.97 : edgeCode === 7 ? 4.37 : edgeCode === 8 ? 4.76 : edgeCode === 9 ? 5.56 : edgeCode === 11 ? 6.35 : edgeCode === 16 ? 9.525 : edgeCode === 22 ? 12.7 : edgeCode === 27 ? 15.875 : edgeCode;
      } else if (shapeChar === 'W') {
        result.ic =
          edgeCode === 3
            ? 5.56
            : edgeCode === 4
            ? 6.35
            : edgeCode === 5
            ? 7.94
            : edgeCode === 6
            ? 9.525
            : edgeCode === 8
            ? 12.7
            : edgeCode === 10
            ? 15.875
            : edgeCode;
      } else if (shapeChar === 'S') {
        result.ic =
          edgeCode === 9 ? 9.525 : edgeCode === 12 ? 12.7 : edgeCode === 15 ? 15.875 : edgeCode === 19 ? 19.05 : edgeCode;
      } else {
        result.ic = edgeCode;
        if (shapeChar === 'R' && nrCode === 0) {
          result.nr = edgeCode * 0.5;
        }
      }
    }
  }

  const thInsMatch = cleanInsert.match(/^(06|08|11|16|22)([EI])([RLN])/);
  if (thInsMatch) {
    const icMap: Record<string, number> = { '06': 3.97, '08': 4.76, '11': 6.35, '16': 9.525, '22': 12.7 };
    result.ic = icMap[thInsMatch[1]] ?? 9.525;
    result.shape = 'TH';
    if (!result.category) result.category = thInsMatch[2] === 'I' ? 'ID_BORE' : 'THREAD';
    if (!result.hand) result.hand = thInsMatch[3] as 'R' | 'L' | 'N';
  }

  const mgmnMatch = cleanInsert.match(/MGMN\s*(\d{3})/);
  const grvMatch = cleanInsert.match(/N123[A-Z]\d-0(\d{3})|0(\d)00/);
  if (mgmnMatch) {
    const w = parseInt(mgmnMatch[1], 10) / 100;
    if (!isNaN(w) && w > 0) {
      result.ic = w;
      result.shape = 'G';
      if (!result.category) result.category = 'GROOVE';
      if (!result.tip) result.tip = 8;
    }
  } else if (grvMatch) {
    const raw = grvMatch[1] ? parseInt(grvMatch[1], 10) / 100 : parseInt(grvMatch[2], 10);
    if (!isNaN(raw) && raw > 0) {
      result.ic = raw;
      result.shape = 'G';
      if (!result.category) result.category = 'GROOVE';
      if (!result.tip) result.tip = 8;
    }
  }

  return result;
}

export const DEFAULT_TOOLS: IsoTool[] = [
  {
    id: 't1',
    station: 1,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'OD_TURN',
    holder: 'PCLNR 2525 M12',
    insert: 'CNMG 120408-PM',
    name: 'OD Roughing 80° Rhombic',
    shape: 'C',
    kr: 95,
    nr: 0.8,
    ic: 12.7,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    id: 't2',
    station: 2,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'OD_TURN',
    holder: 'PDJNR 2525 M15',
    insert: 'DNMG 150604-PF',
    name: 'OD Semi/Finish 55° Rhombic',
    shape: 'D',
    kr: 93,
    nr: 0.4,
    ic: 12.7,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    id: 't3',
    station: 3,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'OD_TURN',
    holder: 'MVJNR 2525 M16',
    insert: 'VNMG 160404-SF',
    name: 'OD Profiling 35° V-Insert',
    shape: 'V',
    kr: 93,
    nr: 0.4,
    ic: 9.525,
    shank: 25,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    id: 't4',
    station: 4,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'GROOVE',
    holder: 'MGEHR 2525-3',
    insert: 'MGMN 300-M',
    name: 'OD Grooving 3.0mm Blade',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 8,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    id: 't5',
    station: 5,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'THREAD',
    holder: 'SER 2525 M16',
    insert: '16ER AG60',
    name: 'OD 60° Threading Tool',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 25,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    id: 't6',
    station: 6,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CORODRILL Ø14.0',
    name: 'Solid Carbide Drill Ø14mm',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 14.0,
    shank: 20,
    tip: 7,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 75,
  },
  {
    id: 't7',
    station: 7,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'ID_BORE',
    holder: 'S10K-SCLCR 06',
    insert: 'CCMT 060204-PM',
    name: 'ID Boring Bar Ø10 (80°)',
    shape: 'C',
    kr: 95,
    nr: 0.4,
    ic: 6.35,
    shank: 10,
    tip: 2,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    id: 't8',
    station: 9,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'ID_BORE',
    holder: 'S10K-SDUCR 07',
    insert: 'DCMT 070204-PF',
    name: 'ID Finish Boring Bar Ø10 (55°)',
    shape: 'D',
    kr: 93,
    nr: 0.4,
    ic: 6.35,
    shank: 10,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    id: 't9',
    station: 8,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'GROOVE',
    holder: 'RF123G20-2525B',
    insert: 'N123G2-0300-0002-CM',
    name: 'Parting / Cutoff Blade 3.0mm',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 8,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    id: 't10',
    station: 10,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'ID_BORE',
    holder: 'SNR 0016 M16',
    insert: '16IR AG60',
    name: 'ID Threading Bar Ø16 (60°)',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 16,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    id: 't11',
    station: 11,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'ID_BORE',
    holder: 'MGIVR 2016-3',
    insert: 'MGMN 300-M',
    name: 'ID Grooving Bar Ø16 (3.0mm)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 16,
    tip: 6,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    id: 't12',
    station: 12,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'FACE_GROOVE',
    holder: 'RF123F20-2525B',
    insert: 'N123F2-0300-0002',
    name: 'Face Grooving Tool (Axial 3.0mm)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    id: 't13',
    station: 13,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CENTER DRILL #4 (Ø3.15/8.0)',
    name: 'Combined Center Drill #4 (60°)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 8.0,
    shank: 20,
    tip: 7,
    grade: 'H13A',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 50,
    centerDrillPilotDia: 3.15,
    centerDrillAngleDeg: 60,
  },
  {
    id: 't14',
    station: 14,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'DRILL',
    holder: 'WC25-3D-C25',
    insert: 'WCMX 050308',
    name: 'Indexable U-Drill Ø25 × 3D (WCMX 050308)',
    shape: 'W',
    kr: 90,
    nr: 0.8,
    ic: 25.0,
    shank: 25,
    tip: 7,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'C',
    drillLength: 75,
    drillType: 'U_DRILL',
    uDrillInsertIc: 7.94,
    uDrillFlangeDia: 34.0,
    uDrillPointAngleDeg: 140,
  },
  {
    id: 't15',
    station: 15,
    offsetNumber: 0,
    toolbox: 'Standard Slant-Bed Turret',
    category: 'DRILL',
    holder: 'ER32 Rigid Tap Collet',
    insert: 'TAP M10x1.5 SP',
    name: 'M10×1.5 Spiral-Point Rigid Tap (Ø8.5 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 10.0,
    shank: 20,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 60,
    drillType: 'TAP',
    tapPitchMm: 1.5,
  },
];

export interface InsertCatalogOption {
  code: string;
  shape: InsertShapeCode;
  label: string;
  nr: number;
  ic: number;
  grade: string;
  reliefAngle: string;
}

export const INSERT_CATALOG: InsertCatalogOption[] = [
  // C - 80° Rhombic
  { code: 'CNMG 120408-PM', shape: 'C', label: 'CNMG 120408-PM (R0.8 Rough/Medium)', nr: 0.8, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'CNMG 120404-PF', shape: 'C', label: 'CNMG 120404-PF (R0.4 Semi-Finish)', nr: 0.4, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'CNMG 120412-PR', shape: 'C', label: 'CNMG 120412-PR (R1.2 Heavy Rough)', nr: 1.2, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'CNMG 090304', shape: 'C', label: 'CNMG 090304 (R0.4 Compact)', nr: 0.4, ic: 9.525, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'CCMT 09T304-PF', shape: 'C', label: 'CCMT 09T304-PF (R0.4 Positive 7°)', nr: 0.4, ic: 9.525, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'CCGT 09T302-AL', shape: 'C', label: 'CCGT 09T302-AL (R0.2 Aluminum Sharp)', nr: 0.2, ic: 9.525, grade: 'H13A', reliefAngle: 'C' },
  { code: 'CCMT 060204-PF', shape: 'C', label: 'CCMT 060204-PF (R0.4 Small Bore Ø8–12)', nr: 0.4, ic: 6.35, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'CCMT 060202-PF', shape: 'C', label: 'CCMT 060202-PF (R0.2 Fine Small Bore)', nr: 0.2, ic: 6.35, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'CCGT 060202-AL', shape: 'C', label: 'CCGT 060202-AL (R0.2 Micro Bore Alum)', nr: 0.2, ic: 6.35, grade: 'H13A', reliefAngle: 'C' },
  { code: 'CPGT 050202-AL', shape: 'C', label: 'CPGT 050202-AL (R0.2 11° Micro-Bore Ø6–8)', nr: 0.2, ic: 5.56, grade: 'H13A', reliefAngle: 'P' },
  { code: 'CCMT 04T102-PF', shape: 'C', label: 'CCMT 04T102-PF (R0.2 Micro Bore Ø6)', nr: 0.2, ic: 4.76, grade: 'GC1125', reliefAngle: 'C' },
  // D - 55° Rhombic
  { code: 'DNMG 150604-PF', shape: 'D', label: 'DNMG 150604-PF (R0.4 Semi/Finish)', nr: 0.4, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'DNMG 150608-PM', shape: 'D', label: 'DNMG 150608-PM (R0.8 Medium Turn)', nr: 0.8, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'DCMT 11T304-PF', shape: 'D', label: 'DCMT 11T304-PF (R0.4 Positive Bore/OD)', nr: 0.4, ic: 9.525, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'DCMT 070204-PF', shape: 'D', label: 'DCMT 070204-PF (R0.4 Compact Bore Ø10+)', nr: 0.4, ic: 6.35, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'DCMT 070202-PF', shape: 'D', label: 'DCMT 070202-PF (R0.2 Small Bore Ø8–10)', nr: 0.2, ic: 6.35, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'DCGT 070202-AL', shape: 'D', label: 'DCGT 070202-AL (R0.2 Alum Small Bore)', nr: 0.2, ic: 6.35, grade: 'H13A', reliefAngle: 'C' },
  { code: 'DCMT 050202-PF', shape: 'D', label: 'DCMT 050202-PF (R0.2 Micro Bore Ø6–8)', nr: 0.2, ic: 4.76, grade: 'GC1125', reliefAngle: 'C' },
  // V - 35° Rhombic
  { code: 'VNMG 160404-SF', shape: 'V', label: 'VNMG 160404-SF (R0.4 Copy/Finish)', nr: 0.4, ic: 9.525, grade: 'GC1125', reliefAngle: 'N' },
  { code: 'VNMG 160408-PM', shape: 'V', label: 'VNMG 160408-PM (R0.8 Undercut)', nr: 0.8, ic: 9.525, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'VBMT 110304-PF', shape: 'V', label: 'VBMT 110304-PF (R0.4 Positive Profile)', nr: 0.4, ic: 6.35, grade: 'GC1125', reliefAngle: 'B' },
  { code: 'VBMT 110302-PF', shape: 'V', label: 'VBMT 110302-PF (R0.2 Fine Small Bore Ø10+)', nr: 0.2, ic: 6.35, grade: 'GC1125', reliefAngle: 'B' },
  { code: 'VCGT 110302-AL', shape: 'V', label: 'VCGT 110302-AL (R0.2 Sharp Alum Bore/OD)', nr: 0.2, ic: 6.35, grade: 'H13A', reliefAngle: 'C' },
  { code: 'VCGT 160402-AL', shape: 'V', label: 'VCGT 160402-AL (R0.2 Polished Non-Ferrous)', nr: 0.2, ic: 9.525, grade: 'H13A', reliefAngle: 'C' },
  { code: 'VCMT 080202', shape: 'V', label: 'VCMT 080202 (R0.2 Compact Profiling)', nr: 0.2, ic: 4.76, grade: 'GC1125', reliefAngle: 'C' },
  // W - 80° Trigon (Turning & Indexable U-Drill Inserts)
  { code: 'WNMG 080408-PM', shape: 'W', label: 'WNMG 080408-PM (R0.8 6-Edge Heavy)', nr: 0.8, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'WNMG 080404-PF', shape: 'W', label: 'WNMG 080404-PF (R0.4 6-Edge Finish)', nr: 0.4, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'WNMG 060408-PM', shape: 'W', label: 'WNMG 060408-PM (R0.8 Compact Trigon)', nr: 0.8, ic: 9.525, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'WCMX 040208', shape: 'W', label: 'WCMX 040208 (R0.8 U-Drill Ø20–23.5mm)', nr: 0.8, ic: 6.35, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'WCMX 050308', shape: 'W', label: 'WCMX 050308 (R0.8 U-Drill Ø24–30.5mm)', nr: 0.8, ic: 7.94, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'WCMX 06T308', shape: 'W', label: 'WCMX 06T308 (R0.8 U-Drill Ø31–41.5mm)', nr: 0.8, ic: 9.525, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'WCMX 080412', shape: 'W', label: 'WCMX 080412 (R1.2 U-Drill Ø42mm+)', nr: 1.2, ic: 12.7, grade: 'GC4325', reliefAngle: 'C' },
  // T - 60° Triangle
  { code: 'TNMG 160408-PM', shape: 'T', label: 'TNMG 160408-PM (R0.8 6-Edge Economy)', nr: 0.8, ic: 9.525, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'TNMG 160404-PF', shape: 'T', label: 'TNMG 160404-PF (R0.4 60° Chamfer/Turn)', nr: 0.4, ic: 9.525, grade: 'GC1125', reliefAngle: 'N' },
  { code: 'TNMG 110304', shape: 'T', label: 'TNMG 110304 (R0.4 Compact Triangle)', nr: 0.4, ic: 6.35, grade: 'GC1125', reliefAngle: 'N' },
  { code: 'TCMT 110204-PF', shape: 'T', label: 'TCMT 110204-PF (R0.4 Positive Small Bore)', nr: 0.4, ic: 6.35, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'TCMT 110202-PF', shape: 'T', label: 'TCMT 110202-PF (R0.2 Fine 60° Bore Ø10)', nr: 0.2, ic: 6.35, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'TPMT 090204-PF', shape: 'T', label: 'TPMT 090204-PF (R0.4 11° Small Bore Ø8–10)', nr: 0.4, ic: 5.56, grade: 'GC1125', reliefAngle: 'P' },
  { code: 'TPGT 090202-AL', shape: 'T', label: 'TPGT 090202-AL (R0.2 Alum Small Bore Ø8)', nr: 0.2, ic: 5.56, grade: 'H13A', reliefAngle: 'P' },
  { code: 'TPGH 080202-PF', shape: 'T', label: 'TPGH 080202-PF (R0.2 11° Micro-Bore Ø6)', nr: 0.2, ic: 4.76, grade: 'GC1125', reliefAngle: 'P' },
  // S - 90° Square
  { code: 'SNMG 120408-PR', shape: 'S', label: 'SNMG 120408-PR (R0.8 8-Edge Heavy)', nr: 0.8, ic: 12.7, grade: 'GC4325', reliefAngle: 'N' },
  { code: 'SCMT 09T308-PM', shape: 'S', label: 'SCMT 09T308-PM (R0.8 Positive Square)', nr: 0.8, ic: 9.525, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'SCMT 060204', shape: 'S', label: 'SCMT 060204 (R0.4 Compact Square)', nr: 0.4, ic: 6.35, grade: 'GC1125', reliefAngle: 'C' },
  // R - Round Button
  { code: 'RCMT 120400-M', shape: 'R', label: 'RCMT 120400-M (Ø12mm Full-Radius Sweep)', nr: 6.0, ic: 12.0, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'RCMT 10T300-M', shape: 'R', label: 'RCMT 10T300-M (Ø10mm Contouring Button)', nr: 5.0, ic: 10.0, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'RCMT 060200', shape: 'R', label: 'RCMT 060200 (Ø6mm Compact Button; verify diameter)', nr: 3.0, ic: 6.0, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'RNGN 120400-CBN', shape: 'R', label: 'RNGN 120400-CBN (Ø12.7mm Hardened CBN)', nr: 6.35, ic: 12.7, grade: 'CBN7015', reliefAngle: 'N' },
  // G - Grooving / Parting
  { code: 'MGMN 150-G', shape: 'G', label: 'MGMN 150-G (1.5mm Micro Groove / Small ID)', nr: 0.1, ic: 1.5, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'MGMN 200-G', shape: 'G', label: 'MGMN 200-G (2.0mm Precision Groove)', nr: 0.2, ic: 2.0, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'MGMN 300-M', shape: 'G', label: 'MGMN 300-M (3.0mm Standard Groove)', nr: 0.2, ic: 3.0, grade: 'GC1125', reliefAngle: 'C' },
  { code: 'MGMN 400-M', shape: 'G', label: 'MGMN 400-M (4.0mm Heavy Groove/Part)', nr: 0.3, ic: 4.0, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'N123E2-0200-0002-CM', shape: 'G', label: 'N123E2-0200-0002-CM (2.0mm Thin-Kerf Parting)', nr: 0.2, ic: 2.0, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'N123G2-0300-0002-CM', shape: 'G', label: 'N123G2-0300-0002-CM (3.0mm Parting Blade)', nr: 0.2, ic: 3.0, grade: 'GC4325', reliefAngle: 'C' },
  { code: 'N123F2-0300-0002', shape: 'G', label: 'N123F2-0300-0002 (3.0mm Axial Face Groove)', nr: 0.2, ic: 3.0, grade: 'GC4325', reliefAngle: 'C' },
  // TH - Threading (laydown inserts: size code = cutting edge length; E = external, I = internal)
  { code: '16ER AG60', shape: 'TH', label: '16ER AG60 (RH OD 60° Partial Profile 0.5-3.0mm)', nr: 0.15, ic: 9.525, grade: 'GC1125', reliefAngle: 'P' },
  { code: '16EL AG60', shape: 'TH', label: '16EL AG60 (LH OD 60° Partial Profile 0.5-3.0mm)', nr: 0.15, ic: 9.525, grade: 'GC1125', reliefAngle: 'P' },
  { code: '11ER A60', shape: 'TH', label: '11ER A60 (RH OD 60° Partial Profile 0.5-1.5mm)', nr: 0.12, ic: 6.35, grade: 'GC1125', reliefAngle: 'P' },
  { code: '11EL A60', shape: 'TH', label: '11EL A60 (LH OD 60° Partial Profile 0.5-1.5mm)', nr: 0.12, ic: 6.35, grade: 'GC1125', reliefAngle: 'P' },
  { code: '22ER N60', shape: 'TH', label: '22ER N60 (RH OD 60° Partial Profile 3.5-5.0mm)', nr: 0.5, ic: 12.7, grade: 'GC1125', reliefAngle: 'P' },
  { code: '22EL N60', shape: 'TH', label: '22EL N60 (LH OD 60° Partial Profile 3.5-5.0mm)', nr: 0.5, ic: 12.7, grade: 'GC1125', reliefAngle: 'P' },
  { code: '16ER 1.5ISO', shape: 'TH', label: '16ER 1.5ISO (RH OD Full-Profile 1.5mm Pitch)', nr: 0.2, ic: 9.525, grade: 'GC1125', reliefAngle: 'P' },
  { code: '16ER G55', shape: 'TH', label: '16ER G55 (RH OD 55° BSP / Whitworth Thread)', nr: 0.15, ic: 9.525, grade: 'GC1125', reliefAngle: 'P' },
  { code: '16IR AG60', shape: 'TH', label: '16IR AG60 (RH ID 60° Partial Profile 0.5-3.0mm, Ø19+ bore)', nr: 0.15, ic: 9.525, grade: 'GC1125', reliefAngle: 'P' },
  { code: '16IL AG60', shape: 'TH', label: '16IL AG60 (LH ID 60° Partial Profile 0.5-3.0mm, Ø19+ bore)', nr: 0.15, ic: 9.525, grade: 'GC1125', reliefAngle: 'P' },
  { code: '11IR A60', shape: 'TH', label: '11IR A60 (RH ID 60° Partial Profile 0.5-1.5mm, Ø12+ bore)', nr: 0.12, ic: 6.35, grade: 'GC1125', reliefAngle: 'P' },
  { code: '11IL A60', shape: 'TH', label: '11IL A60 (LH ID 60° Partial Profile 0.5-1.5mm, Ø12+ bore)', nr: 0.12, ic: 6.35, grade: 'GC1125', reliefAngle: 'P' },
  { code: '22IR N60', shape: 'TH', label: '22IR N60 (RH ID 60° Partial Profile 3.5-5.0mm, Ø29+ bore)', nr: 0.5, ic: 12.7, grade: 'GC1125', reliefAngle: 'P' },
  { code: '22IL N60', shape: 'TH', label: '22IL N60 (LH ID 60° Partial Profile 3.5-5.0mm, Ø29+ bore)', nr: 0.5, ic: 12.7, grade: 'GC1125', reliefAngle: 'P' },
  { code: '08IR A60', shape: 'TH', label: '08IR A60 (RH Mini ID 60° Partial Profile 0.5-1.5mm, Ø10+ bore)', nr: 0.1, ic: 4.76, grade: 'GC1125', reliefAngle: 'P' },
  // DR - Drills
  { code: 'CENTER DRILL #4 (Ø3.15/8.0)', shape: 'DR', label: 'Center Drill #4 Ø3.15/8.0mm (60° Spot)', nr: 0.0, ic: 8.0, grade: 'H13A', reliefAngle: 'P' },
  { code: 'CARBIDE DRILL Ø5.0', shape: 'DR', label: 'Carbide Twist Drill Ø5.0 × 40mm (Pilot Ø6 Bar)', nr: 0.0, ic: 5.0, grade: 'GC1125', reliefAngle: 'P' },
  { code: 'CARBIDE DRILL Ø6.8', shape: 'DR', label: 'Carbide Twist Drill Ø6.8 × 48mm (M8 / Ø8 Bar)', nr: 0.0, ic: 6.8, grade: 'GC1125', reliefAngle: 'P' },
  { code: 'CARBIDE DRILL Ø8.5', shape: 'DR', label: 'Carbide Twist Drill Ø8.5 × 55mm (M10 Tap)', nr: 0.0, ic: 8.5, grade: 'GC1125', reliefAngle: 'P' },
  { code: 'CARBIDE DRILL Ø10.2', shape: 'DR', label: 'Carbide Twist Drill Ø10.2 × 65mm (M12 Tap)', nr: 0.0, ic: 10.2, grade: 'GC1125', reliefAngle: 'P' },
  { code: 'CORODRILL Ø14.0', shape: 'DR', label: 'Solid Carbide Drill Ø14.0 × 75mm', nr: 0.0, ic: 14.0, grade: 'GC1125', reliefAngle: 'P' },
  { code: 'CARBIDE DRILL Ø20.0', shape: 'DR', label: 'Solid Carbide Drill Ø20.0 × 90mm', nr: 0.0, ic: 20.0, grade: 'GC4325', reliefAngle: 'P' },
  // DR - Rigid Taps (Metric & Imperial)
  { code: 'TAP M6x1.0 SP', shape: 'DR', label: 'Rigid Tap M6×1.0 Spiral-Point (Ø5.0 Pilot)', nr: 0.0, ic: 6.0, grade: 'HSS-E-PM', reliefAngle: 'P' },
  { code: 'TAP M8x1.25 SP', shape: 'DR', label: 'Rigid Tap M8×1.25 Spiral-Point (Ø6.8 Pilot)', nr: 0.0, ic: 8.0, grade: 'HSS-E-PM', reliefAngle: 'P' },
  { code: 'TAP M10x1.5 SP', shape: 'DR', label: 'Rigid Tap M10×1.5 Spiral-Point (Ø8.5 Pilot)', nr: 0.0, ic: 10.0, grade: 'HSS-E-PM', reliefAngle: 'P' },
  { code: 'TAP M12x1.75 SP', shape: 'DR', label: 'Rigid Tap M12×1.75 Spiral-Point (Ø10.2 Pilot)', nr: 0.0, ic: 12.0, grade: 'HSS-E-PM', reliefAngle: 'P' },
  { code: 'TAP 1/4-20 UNC', shape: 'DR', label: 'Rigid Tap 1/4-20 UNC (Ø5.1 / #7 Pilot)', nr: 0.0, ic: 6.35, grade: 'HSS-E-PM', reliefAngle: 'P' },
  { code: 'TAP 3/8-16 UNC', shape: 'DR', label: 'Rigid Tap 3/8-16 UNC (Ø7.9 / 5/16 Pilot)', nr: 0.0, ic: 9.525, grade: 'HSS-E-PM', reliefAngle: 'P' },
  { code: 'TAP 1/2-13 UNC', shape: 'DR', label: 'Rigid Tap 1/2-13 UNC (Ø10.8 / 27/64 Pilot)', nr: 0.0, ic: 12.7, grade: 'HSS-E-PM', reliefAngle: 'P' },
];

type CatalogTool = Omit<IsoTool, 'id' | 'station' | 'offsetNumber' | 'toolbox'>;

/** Schematic models only: these are not manufacturer holder or pocket designations. */
export function genericSmallHolders(ins: InsertCatalogOption): CatalogTool[] {
  if (ins.shape === 'DR' || ins.code.startsWith('WCMX') ||
      (ins.shape === 'TH' && (ins.code.includes('IR ') || ins.code.includes('IL ')))) return [];
  const category: ToolCategory = ins.shape === 'TH' ? 'THREAD'
    : ins.shape === 'G' ? (ins.code.startsWith('N123F') ? 'FACE_GROOVE' : 'GROOVE')
    : 'OD_TURN';
  const angle = ins.shape === 'C' || ins.shape === 'W' ? 95
    : ins.shape === 'D' || ins.shape === 'V' ? 93
    : ins.shape === 'T' ? 91 : ins.shape === 'S' ? 75 : 90;
  const neutralAngle = ins.shape === 'D' ? 63 : ins.shape === 'V' ? 72.5
    : ins.shape === 'T' ? 60 : 90;
  return [16, 12, 8, 6].flatMap((shank) =>
    (['R', 'L', 'N'] as const).map((hand) => ({
      category,
      holder: `GENERIC ${shank}x${shank} ${hand} / ${ins.code}`,
      insert: ins.code,
      name: `Generic ${shank}x${shank} ${hand === 'R' ? 'RH' : hand === 'L' ? 'LH' : 'neutral'} — verify fit`,
      shape: ins.shape,
      kr: category === 'OD_TURN' ? (hand === 'N' ? neutralAngle : angle) : 90,
      nr: ins.nr,
      ic: ins.ic,
      shank,
      tip: category === 'GROOVE' || category === 'FACE_GROOVE' || hand === 'N' ? 8 : hand === 'L' ? 4 : 3,
      grade: ins.grade,
      hand,
      reliefAngle: ins.reliefAngle,
    }))
  );
}

export const TOOL_CATALOG: Array<Omit<IsoTool, 'id' | 'station' | 'offsetNumber' | 'toolbox'>> = [
  // OD TURNING — RIGHT HAND
  {
    category: 'OD_TURN',
    holder: 'PCLNR 2525 M12',
    insert: 'CNMG 120408-PM',
    name: 'OD Roughing 80° Rhombic (RH)',
    shape: 'C',
    kr: 95,
    nr: 0.8,
    ic: 12.7,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'MWLNR 2525 M08',
    insert: 'WNMG 080408-PM',
    name: 'OD Heavy Roughing 80° Trigon (RH)',
    shape: 'W',
    kr: 95,
    nr: 0.8,
    ic: 12.7,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'PDJNR 2525 M15',
    insert: 'DNMG 150604-PF',
    name: 'OD Semi/Finish 55° Rhombic (RH)',
    shape: 'D',
    kr: 93,
    nr: 0.4,
    ic: 12.7,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'MVJNR 2525 M16',
    insert: 'VNMG 160404-SF',
    name: 'OD Profiling 35° V-Insert (RH)',
    shape: 'V',
    kr: 93,
    nr: 0.4,
    ic: 9.525,
    shank: 25,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'PTGNR 2525 M16',
    insert: 'TNMG 160408-PM',
    name: 'OD 60° Triangle General Turn (RH)',
    shape: 'T',
    kr: 91,
    nr: 0.8,
    ic: 9.525,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'PSRNR 2525 M12',
    insert: 'SNMG 120408-PR',
    name: 'OD 75° Heavy Chamfer/Square (RH)',
    shape: 'S',
    kr: 75,
    nr: 0.8,
    ic: 12.7,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'SRDCR 2525 M12',
    insert: 'RCMT 120400-M',
    name: 'OD Round Button Sweep (RH)',
    shape: 'R',
    kr: 90,
    nr: 6.0,
    ic: 12.0,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'C',
  },

  // OD TURNING — LEFT HAND
  {
    category: 'OD_TURN',
    holder: 'PCLNL 2525 M12',
    insert: 'CNMG 120408-PM',
    name: 'OD Back-Turning 80° Rhombic (LH)',
    shape: 'C',
    kr: 95,
    nr: 0.8,
    ic: 12.7,
    shank: 25,
    tip: 4,
    grade: 'GC4325',
    hand: 'L',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'MWLNL 2525 M08',
    insert: 'WNMG 080408-PM',
    name: 'OD Back-Roughing 80° Trigon (LH)',
    shape: 'W',
    kr: 95,
    nr: 0.8,
    ic: 12.7,
    shank: 25,
    tip: 4,
    grade: 'GC4325',
    hand: 'L',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'PDJNL 2525 M15',
    insert: 'DNMG 150604-PF',
    name: 'OD Back-Facing 55° Rhombic (LH)',
    shape: 'D',
    kr: 93,
    nr: 0.4,
    ic: 12.7,
    shank: 25,
    tip: 4,
    grade: 'GC4325',
    hand: 'L',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'MVJNL 2525 M16',
    insert: 'VNMG 160404-SF',
    name: 'OD Back-Profiling 35° V-Insert (LH)',
    shape: 'V',
    kr: 93,
    nr: 0.4,
    ic: 9.525,
    shank: 25,
    tip: 4,
    grade: 'GC1125',
    hand: 'L',
    reliefAngle: 'N',
  },

  // OD TURNING — STRAIGHT / NEUTRAL
  {
    category: 'OD_TURN',
    holder: 'PDNNN 2525 M15',
    insert: 'DNMG 150604-PF',
    name: 'OD Straight 55° Copy/Finish (Neutral)',
    shape: 'D',
    kr: 63,
    nr: 0.4,
    ic: 12.7,
    shank: 25,
    tip: 8,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'MVUNN 2525 M16',
    insert: 'VNMG 160404-SF',
    name: 'OD Straight 35° Copy Profiling (Neutral)',
    shape: 'V',
    kr: 72.5,
    nr: 0.4,
    ic: 9.525,
    shank: 25,
    tip: 8,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'MTNNN 2525 M16',
    insert: 'TNMG 160408-PM',
    name: 'OD Straight 60° Bidirectional (Neutral)',
    shape: 'T',
    kr: 60,
    nr: 0.8,
    ic: 9.525,
    shank: 25,
    tip: 8,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'N',
  },
  {
    category: 'OD_TURN',
    holder: 'SRDCN 2525 M12',
    insert: 'RCMT 120400-M',
    name: 'OD Straight Round Button (Neutral)',
    shape: 'R',
    kr: 90,
    nr: 6.0,
    ic: 12.0,
    shank: 25,
    tip: 8,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'C',
  },

  // ID BORING — MICRO (Ø6, Ø8, Ø10), STANDARD (Ø12, Ø16), RIGHT, LEFT & STRAIGHT
  {
    category: 'ID_BORE',
    holder: 'S06H-SCLCR 04',
    insert: 'CCMT 04T102-PF',
    name: 'ID Micro Boring Bar Ø6 80° (RH)',
    shape: 'C',
    kr: 95,
    nr: 0.2,
    ic: 4.76,
    shank: 6,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S06H-SDUCR 05',
    insert: 'DCMT 050202-PF',
    name: 'ID Micro Finish Bar Ø6 55° (RH)',
    shape: 'D',
    kr: 93,
    nr: 0.2,
    ic: 4.76,
    shank: 6,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'E06H-STUPR 08',
    insert: 'TPGH 080202-PF',
    name: 'ID Micro Carbide Bar Ø6 60° (RH)',
    shape: 'T',
    kr: 91,
    nr: 0.2,
    ic: 4.76,
    shank: 6,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'S06H-SCLCL 04',
    insert: 'CCMT 04T102-PF',
    name: 'ID Micro Boring Bar Ø6 80° (LH · Face-Up M04)',
    shape: 'C',
    kr: 95,
    nr: 0.2,
    ic: 4.76,
    shank: 6,
    tip: 2,
    grade: 'GC1125',
    hand: 'L',
    mounting: 'FACE_UP',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S08K-SCLCR 06',
    insert: 'CCMT 060204-PF',
    name: 'ID Small Boring Bar Ø8 80° (RH)',
    shape: 'C',
    kr: 95,
    nr: 0.4,
    ic: 6.35,
    shank: 8,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S08K-SDUCR 07',
    insert: 'DCMT 070202-PF',
    name: 'ID Small Finish Bar Ø8 55° (RH)',
    shape: 'D',
    kr: 93,
    nr: 0.2,
    ic: 6.35,
    shank: 8,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S08K-STUPR 09',
    insert: 'TPMT 090204-PF',
    name: 'ID Small Bore Bar Ø8 60° (RH)',
    shape: 'T',
    kr: 91,
    nr: 0.4,
    ic: 5.56,
    shank: 8,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'S08K-SCLCL 06',
    insert: 'CCMT 060204-PF',
    name: 'ID Small Boring Bar Ø8 80° (LH · Face-Up M04)',
    shape: 'C',
    kr: 95,
    nr: 0.4,
    ic: 6.35,
    shank: 8,
    tip: 2,
    grade: 'GC1125',
    hand: 'L',
    mounting: 'FACE_UP',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S10K-SCLCR 06',
    insert: 'CCMT 060204-PF',
    name: 'ID Boring Bar Ø10 80° (RH)',
    shape: 'C',
    kr: 95,
    nr: 0.4,
    ic: 6.35,
    shank: 10,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S10K-SDUCR 07',
    insert: 'DCMT 070204-PF',
    name: 'ID Finish Boring Bar Ø10 55° (RH)',
    shape: 'D',
    kr: 93,
    nr: 0.4,
    ic: 6.35,
    shank: 10,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S10K-SVUCR 11',
    insert: 'VBMT 110302-PF',
    name: 'ID Profiling Boring Bar Ø10 35° (RH)',
    shape: 'V',
    kr: 93,
    nr: 0.2,
    ic: 6.35,
    shank: 10,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'B',
  },
  {
    category: 'ID_BORE',
    holder: 'S10K-SCLCL 06',
    insert: 'CCMT 060204-PF',
    name: 'ID Boring Bar Ø10 80° (LH · Face-Up M04)',
    shape: 'C',
    kr: 95,
    nr: 0.4,
    ic: 6.35,
    shank: 10,
    tip: 2,
    grade: 'GC1125',
    hand: 'L',
    mounting: 'FACE_UP',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S16Q-SCLCR 09',
    insert: 'CCMT 09T304-PF',
    name: 'ID Boring Bar Ø16 80° (RH)',
    shape: 'C',
    kr: 95,
    nr: 0.4,
    ic: 9.525,
    shank: 16,
    tip: 2,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S12M-SDUCR 07',
    insert: 'DCMT 070204-PF',
    name: 'ID Finish Boring Bar Ø12 55° (RH)',
    shape: 'D',
    kr: 93,
    nr: 0.4,
    ic: 6.35,
    shank: 12,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S16Q-SVUCR 11',
    insert: 'VBMT 110304-PF',
    name: 'ID Profiling Boring Bar Ø16 35° (RH)',
    shape: 'V',
    kr: 93,
    nr: 0.4,
    ic: 6.35,
    shank: 16,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'B',
  },
  {
    category: 'ID_BORE',
    holder: 'S16Q-SCLCL 09',
    insert: 'CCMT 09T304-PF',
    name: 'ID Boring Bar Ø16 80° (LH · Face-Up M04)',
    shape: 'C',
    kr: 95,
    nr: 0.4,
    ic: 9.525,
    shank: 16,
    tip: 2,
    grade: 'GC4325',
    hand: 'L',
    mounting: 'FACE_UP',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S16Q-SCFCL 09',
    insert: 'CCMT 09T304-PF',
    name: 'ID Back-Boring Bar Ø16 80° (LH · Inverted M03)',
    shape: 'C',
    kr: 90,
    nr: 0.4,
    ic: 9.525,
    shank: 16,
    tip: 1,
    grade: 'GC4325',
    hand: 'L',
    mounting: 'INVERTED',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'S16Q-SDNCN 07',
    insert: 'DCMT 070204-PF',
    name: 'ID Straight Undercut Bar Ø16 55° (Neutral)',
    shape: 'D',
    kr: 63,
    nr: 0.4,
    ic: 6.35,
    shank: 16,
    tip: 6,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'C',
  },

  // GROOVING & PARTING — RIGHT, LEFT & STRAIGHT
  {
    category: 'GROOVE',
    holder: 'MGEHR 2525-3',
    insert: 'MGMN 300-M',
    name: 'OD Grooving 3.0mm Holder (RH · Inverted M03)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 8,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'GROOVE',
    holder: 'MGEHL 2525-3',
    insert: 'MGMN 300-M',
    name: 'OD Grooving 3.0mm Holder (LH · Shoulder-Clear)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 8,
    grade: 'GC1125',
    hand: 'L',
    reliefAngle: 'C',
  },
  {
    category: 'GROOVE',
    holder: 'MGEHN 2525-3',
    insert: 'MGMN 300-M',
    name: 'OD Straight Centered Groove/Part (Neutral)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 8,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'C',
  },
  {
    category: 'GROOVE',
    holder: 'RF123G20-2525B',
    insert: 'N123G2-0300-0002-CM',
    name: 'Parting / Cutoff Blade 3.0mm (RH · Inverted M03)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 8,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'GROOVE',
    holder: 'LF123G20-2525B',
    insert: 'N123G2-0300-0002-CM',
    name: 'Parting / Cutoff Blade 3.0mm (LH · Shoulder-Clear)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 8,
    grade: 'GC4325',
    hand: 'L',
    reliefAngle: 'C',
  },
  {
    category: 'FACE_GROOVE',
    holder: 'RF123F20-2525B',
    insert: 'N123F2-0300-0002',
    name: 'Face Grooving Tool 3.0mm (RH OD-Clear)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'FACE_GROOVE',
    holder: 'LF123F20-2525B',
    insert: 'N123F2-0300-0002',
    name: 'Face Grooving Tool 3.0mm (LH ID-Clear)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 25,
    tip: 3,
    grade: 'GC4325',
    hand: 'L',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'MGIVR 2008-1.5',
    insert: 'MGMN 150-G',
    name: 'ID Micro Grooving Bar Ø8 1.5mm (RH · Inverted M03)',
    shape: 'G',
    kr: 90,
    nr: 0.1,
    ic: 1.5,
    shank: 8,
    tip: 6,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'MGIVR 2010-1.5',
    insert: 'MGMN 150-G',
    name: 'ID Small Grooving Bar Ø10 1.5mm (RH · Inverted M03)',
    shape: 'G',
    kr: 90,
    nr: 0.1,
    ic: 1.5,
    shank: 10,
    tip: 6,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'MGIVR 2016-3',
    insert: 'MGMN 300-M',
    name: 'ID Grooving Bar Ø16 3.0mm (RH · Inverted M03)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 16,
    tip: 6,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'C',
  },
  {
    category: 'ID_BORE',
    holder: 'MGIVL 2016-3',
    insert: 'MGMN 300-M',
    name: 'ID Grooving Bar Ø16 3.0mm (LH · Face-Up M04)',
    shape: 'G',
    kr: 90,
    nr: 0.2,
    ic: 3.0,
    shank: 16,
    tip: 6,
    grade: 'GC1125',
    hand: 'L',
    mounting: 'FACE_UP',
    reliefAngle: 'C',
  },

  // THREADING — SER/SEL external and SNR/SNL internal laydown holders (11, 16 and 22 size inserts)
  {
    category: 'THREAD',
    holder: 'SER 2525 M16',
    insert: '16ER AG60',
    name: 'OD 60° Threading Holder 16ER (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 25,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'THREAD',
    holder: 'SEL 2525 M16',
    insert: '16EL AG60',
    name: 'OD 60° LH Threading Holder 16EL (LH · Face-Up M04)',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 25,
    tip: 3,
    grade: 'GC1125',
    hand: 'L',
    mounting: 'FACE_UP',
    reliefAngle: 'P',
  },
  {
    category: 'THREAD',
    holder: 'SER 2525 M16',
    insert: '16ER 1.5ISO',
    name: 'OD ISO Full-Profile 1.5mm Threading 16ER (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.2,
    ic: 9.525,
    shank: 25,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'THREAD',
    holder: 'SER 2020 K16',
    insert: '16ER AG60',
    name: 'OD 60° Threading Holder 20×20 16ER (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 20,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'THREAD',
    holder: 'SER 1616 H11',
    insert: '11ER A60',
    name: 'OD 60° Compact Threading Holder 16×16 11ER (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.12,
    ic: 6.35,
    shank: 16,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'THREAD',
    holder: 'SER 2525 M22',
    insert: '22ER N60',
    name: 'OD 60° Coarse-Pitch Threading Holder 22ER (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.5,
    ic: 12.7,
    shank: 25,
    tip: 3,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'SNR 0008 K08',
    insert: '08IR A60',
    name: 'ID Mini Threading Bar Ø8 08IR (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.1,
    ic: 4.76,
    shank: 8,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'SNR 0010 K11',
    insert: '11IR A60',
    name: 'ID Threading Bar Ø10 11IR, Ø12+ bore (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.12,
    ic: 6.35,
    shank: 10,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'SNR 0016 M16',
    insert: '16IR AG60',
    name: 'ID Threading Bar Ø16 16IR, Ø19+ bore (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 16,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'SNL 0016 M16',
    insert: '16IL AG60',
    name: 'ID LH Threading Bar Ø16 16IL, Ø19+ bore (LH · Face-Up M04)',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 16,
    tip: 2,
    grade: 'GC1125',
    hand: 'L',
    mounting: 'FACE_UP',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'SNR 0020 Q16',
    insert: '16IR AG60',
    name: 'ID Threading Bar Ø20 16IR, Ø24+ bore (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.15,
    ic: 9.525,
    shank: 20,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  {
    category: 'ID_BORE',
    holder: 'SNR 0025 R22',
    insert: '22IR N60',
    name: 'ID Coarse-Pitch Threading Bar Ø25 22IR, Ø29+ bore (RH · Inverted M03)',
    shape: 'TH',
    kr: 90,
    nr: 0.5,
    ic: 12.7,
    shank: 25,
    tip: 2,
    grade: 'GC1125',
    hand: 'R',
    reliefAngle: 'P',
  },
  // AXIAL DRILLS
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CARBIDE DRILL Ø5.0',
    name: 'Solid Carbide Drill Ø5.0 × 40mm',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 5.0,
    shank: 16,
    tip: 7,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 40,
    drillType: 'TWIST',
  },
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CARBIDE DRILL Ø6.8',
    name: 'Solid Carbide Drill Ø6.8 × 48mm',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 6.8,
    shank: 16,
    tip: 7,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 48,
    drillType: 'TWIST',
  },
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CARBIDE DRILL Ø8.5',
    name: 'Solid Carbide Drill Ø8.5 × 55mm',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 8.5,
    shank: 20,
    tip: 7,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 55,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CORODRILL Ø14.0',
    name: 'Solid Carbide Drill Ø14.0 × 75mm',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 14.0,
    shank: 20,
    tip: 7,
    grade: 'GC1125',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 75,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CARBIDE DRILL Ø20.0',
    name: 'Solid Carbide Drill Ø20.0 × 90mm',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 20.0,
    shank: 20,
    tip: 7,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 90,
  },

  // COMBINED CENTER DRILLS (60° DIN 333 Form A)
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CENTER DRILL #2 (Ø2.0/5.0)',
    name: 'Combined Center Drill #2 Ø2.0 / Ø5.0 (60°)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 5.0,
    shank: 20,
    tip: 7,
    grade: 'H13A',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 40,
    centerDrillPilotDia: 2.0,
    centerDrillAngleDeg: 60,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CENTER DRILL #4 (Ø3.15/8.0)',
    name: 'Combined Center Drill #4 Ø3.15 / Ø8.0 (60°)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 8.0,
    shank: 20,
    tip: 7,
    grade: 'H13A',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 50,
    centerDrillPilotDia: 3.15,
    centerDrillAngleDeg: 60,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Collet Chuck',
    insert: 'CENTER DRILL #5 (Ø4.0/10.0)',
    name: 'Combined Center Drill #5 Ø4.0 / Ø10.0 (60°)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 10.0,
    shank: 20,
    tip: 7,
    grade: 'H13A',
    hand: 'N',
    reliefAngle: 'P',
    drillLength: 56,
    centerDrillPilotDia: 4.0,
    centerDrillAngleDeg: 60,
  },

  // INDEXABLE U-DRILLS (WCMX / WCMT 80° W-TYPE TRIGON INSERTS · ISO 9766 SHANK)
  {
    category: 'DRILL',
    holder: 'WC20-3D-C25',
    insert: 'WCMX 040208',
    name: 'Indexable U-Drill Ø20 × 3D (WCMX 040208)',
    shape: 'W',
    kr: 90,
    nr: 0.8,
    ic: 20.0,
    shank: 25,
    tip: 7,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'C',
    drillLength: 60,
    drillType: 'U_DRILL',
    uDrillInsertIc: 6.35,
    uDrillFlangeDia: 32.0,
    uDrillPointAngleDeg: 140,
  },
  {
    category: 'DRILL',
    holder: 'WC25-3D-C25',
    insert: 'WCMX 050308',
    name: 'Indexable U-Drill Ø25 × 3D (WCMX 050308)',
    shape: 'W',
    kr: 90,
    nr: 0.8,
    ic: 25.0,
    shank: 25,
    tip: 7,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'C',
    drillLength: 75,
    drillType: 'U_DRILL',
    uDrillInsertIc: 7.94,
    uDrillFlangeDia: 34.0,
    uDrillPointAngleDeg: 140,
  },
  {
    category: 'DRILL',
    holder: 'WC32-3D-C32',
    insert: 'WCMX 06T308',
    name: 'Indexable U-Drill Ø32 × 3D (WCMX 06T308)',
    shape: 'W',
    kr: 90,
    nr: 0.8,
    ic: 32.0,
    shank: 32,
    tip: 7,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'C',
    drillLength: 96,
    drillType: 'U_DRILL',
    uDrillInsertIc: 9.525,
    uDrillFlangeDia: 42.0,
    uDrillPointAngleDeg: 140,
  },
  {
    category: 'DRILL',
    holder: 'WC42-3D-C40',
    insert: 'WCMX 080412',
    name: 'Indexable U-Drill Ø42 × 3D (WCMX 080412)',
    shape: 'W',
    kr: 90,
    nr: 1.2,
    ic: 42.0,
    shank: 40,
    tip: 7,
    grade: 'GC4325',
    hand: 'N',
    reliefAngle: 'C',
    drillLength: 126,
    drillType: 'U_DRILL',
    uDrillInsertIc: 12.7,
    uDrillFlangeDia: 52.0,
    uDrillPointAngleDeg: 140,
  },

  // AXIAL RIGID TAPS (METRIC & IMPERIAL)
  {
    category: 'DRILL',
    holder: 'ER20 Rigid Tap Collet',
    insert: 'TAP M6x1.0 SP',
    name: 'M6×1.0 Spiral-Point Rigid Tap (Ø5.0 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 6.0,
    shank: 16,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 45,
    drillType: 'TAP',
    tapPitchMm: 1.0,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Rigid Tap Collet',
    insert: 'TAP M8x1.25 SP',
    name: 'M8×1.25 Spiral-Point Rigid Tap (Ø6.8 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 8.0,
    shank: 20,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 52,
    drillType: 'TAP',
    tapPitchMm: 1.25,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Rigid Tap Collet',
    insert: 'TAP M10x1.5 SP',
    name: 'M10×1.5 Spiral-Point Rigid Tap (Ø8.5 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 10.0,
    shank: 20,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 60,
    drillType: 'TAP',
    tapPitchMm: 1.5,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Rigid Tap Collet',
    insert: 'TAP M12x1.75 SP',
    name: 'M12×1.75 Spiral-Point Rigid Tap (Ø10.2 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 12.0,
    shank: 20,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 68,
    drillType: 'TAP',
    tapPitchMm: 1.75,
  },
  {
    category: 'DRILL',
    holder: 'ER20 Rigid Tap Collet',
    insert: 'TAP 1/4-20 UNC',
    name: '1/4-20 UNC Rigid Tap (Ø5.1 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 6.35,
    shank: 16,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 48,
    drillType: 'TAP',
    tapPitchMm: 1.27,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Rigid Tap Collet',
    insert: 'TAP 3/8-16 UNC',
    name: '3/8-16 UNC Rigid Tap (Ø7.9 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 9.525,
    shank: 20,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 58,
    drillType: 'TAP',
    tapPitchMm: 1.5875,
  },
  {
    category: 'DRILL',
    holder: 'ER32 Rigid Tap Collet',
    insert: 'TAP 1/2-13 UNC',
    name: '1/2-13 UNC Rigid Tap (Ø10.8 Pilot)',
    shape: 'DR',
    kr: 90,
    nr: 0.0,
    ic: 12.7,
    shank: 20,
    tip: 7,
    grade: 'HSS-E-PM',
    hand: 'R',
    reliefAngle: 'P',
    drillLength: 70,
    drillType: 'TAP',
    tapPitchMm: 1.9538,
  },
  ...INSERT_CATALOG.flatMap(genericSmallHolders),
];

export const PART_PRESETS: Record<string, PartPreset> = {
  stepped_shaft: {
    name: 'Stepped Drive Shaft + M24x3 Thread',
    description: 'External multi-stepped shaft with relief groove, M24x3.0 ISO thread, fillets, and cutoff.',
    stock: {
      projectTitle: 'Stepped Drive Shaft M24x3',
      materialId: 'steel_4140',
      od: 50,
      id: 0,
      length: 115,
      stickout: 85,
      stockRunsThrough: false,
      faceAllow: 1.5,
      matFactor: 1.0,
      chuckId: 'chuck_160_3jaw',
      jawsId: 'jaws_outside_stepped',
      jawAnchor: 'step_1_shoulder',
      gripMode: 'OUTSIDE',
      machineName: 'Slant-Bed CNC Lathe 11kW',
      spindlePowerKw: 11.0,
      maxSpindleRpm: 4000,
      clearanceMm: 1.5,
      safeRadiusMm: 35,
      safeZMm: 10,
      changeRadiusMm: 60,
      changeZMm: 45,
      workOffset: 'G54',
    },
    odProfile: [
      { type: 'LINE', x: 0, z: 0, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 24, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.5 },
      { type: 'LINE', x: 24, z: -24, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 19, z: -24, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 19, z: -29, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 34, z: -29, arcR: 0, corner: 'RADIUS', cr: 2.0 },
      { type: 'LINE', x: 34, z: -50, arcR: 0, corner: 'RADIUS', cr: 2.5 },
      { type: 'LINE', x: 46, z: -56, arcR: 0, corner: 'CHAMFER', cr: 1.0 },
      { type: 'LINE', x: 46, z: -78, arcR: 0, corner: 'NONE', cr: 0 },
    ],
    idProfile: [],
    ops: [
      {
        id: 'op1',
        enabled: true,
        type: 'FACE',
        name: 'Front Face to Z0',
        toolId: 't1',
        css: 200,
        maxRpm: 2800,
        feed: 0.22,
        docZ: 0.75,
        overtravelMm: 1.6,
        cycle: 'G94',
      },
      {
        id: 'op2',
        enabled: true,
        type: 'OD_ROUGH',
        name: 'Contour Turning — OD Rough',
        toolId: 't1',
        css: 210,
        maxRpm: 2800,
        feed: 0.28,
        doc: 2.0,
        allowX: 0.5,
        allowZ: 0.15,
        retract: 0.8,
        roughStyle: 'pockets_last',
        minFreeAngleDeg: 3.0,
        finishPass: true,
        cycle: 'AUTO',
      },
      {
        id: 'op3',
        enabled: true,
        type: 'OD_FINISH',
        name: 'Contour Turning — OD Finish',
        toolId: 't2',
        css: 260,
        maxRpm: 3200,
        feed: 0.12,
        tnrComp: 'G42',
        cycle: 'AUTO',
      },
      {
        id: 'op4',
        enabled: true,
        type: 'OD_GROOVE',
        name: 'Thread Relief Groove',
        toolId: 't4',
        css: 120,
        maxRpm: 1600,
        feed: 0.08,
        zStart: -24.0,
        width: 5.0,
        targetDia: 19.0,
        startDia: 24.5,
        peck: 1.5,
        dwell: 0.3,
        stepPct: 80,
      },
      {
        id: 'op5',
        enabled: true,
        type: 'OD_THREAD',
        name: 'M24 x 3.0 External Thread',
        toolId: 't5',
        threadDesignation: 'M24 x 3.0',
        rpm: 850,
        majorDia: 24.0,
        pitch: 3.0,
        zStart: 3.0,
        endZ: -25.0,
        zEnd: -25.0,
        passes: 7,
        springPasses: 2,
        firstDepth: 0.45,
        minDepth: 0.08,
        compoundAngleDeg: 29.5,
        angle: 60,
      },
      {
        id: 'op6',
        enabled: true,
        type: 'PART_OFF',
        name: 'Part Off at Z-78',
        toolId: 't9',
        css: 110,
        maxRpm: 1500,
        feed: 0.07,
        zCut: -78.0,
        startDia: 48.0,
        endDia: -1.0,
        peck: 2.5,
      },
    ],
  },
  flanged_bushing: {
    name: 'Flanged Hydraulic Bushing (C360 Brass)',
    description: 'Combined external flange turning, Ø14mm peck drilling, stepped internal boring, and part-off.',
    stock: {
      projectTitle: 'Flanged Hydraulic Bushing',
      materialId: 'brass_c360',
      od: 65,
      id: 0,
      length: 95,
      stickout: 68,
      stockRunsThrough: false,
      faceAllow: 1.5,
      matFactor: 1.8,
      chuckId: 'chuck_160_3jaw',
      jawsId: 'jaws_outside_stepped',
      jawAnchor: 'step_1_shoulder',
      gripMode: 'OUTSIDE',
      machineName: 'Slant-Bed CNC Lathe 11kW',
      spindlePowerKw: 11.0,
      maxSpindleRpm: 4000,
      clearanceMm: 1.5,
      safeRadiusMm: 42,
      safeZMm: 10,
      changeRadiusMm: 70,
      changeZMm: 45,
      workOffset: 'G54',
    },
    odProfile: [
      { type: 'LINE', x: 28, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.5 },
      { type: 'LINE', x: 44, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.5 },
      { type: 'LINE', x: 44, z: -32, arcR: 0, corner: 'RADIUS', cr: 3.0 },
      { type: 'LINE', x: 60, z: -32, arcR: 0, corner: 'CHAMFER', cr: 1.5 },
      { type: 'LINE', x: 60, z: -55, arcR: 0, corner: 'NONE', cr: 0 },
    ],
    idProfile: [
      { type: 'LINE', x: 30, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.0 },
      { type: 'LINE', x: 26, z: -20, arcR: 0, corner: 'RADIUS', cr: 1.5 },
      { type: 'LINE', x: 20, z: -20, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 20, z: -56, arcR: 0, corner: 'NONE', cr: 0 },
    ],
    ops: [
      {
        id: 'op1',
        enabled: true,
        type: 'FACE',
        name: 'Face Front',
        toolId: 't1',
        css: 220,
        maxRpm: 2500,
        feed: 0.22,
        docZ: 1.0,
        cycle: 'G94',
      },
      {
        id: 'op2',
        enabled: true,
        type: 'DRILL',
        name: 'Pilot Drill Ø14mm',
        toolId: 't6',
        rpm: 1400,
        feed: 0.14,
        startZ: 2.0,
        endZ: -56.0,
        peck: 5.0,
        drillMode: 'PECK',
        depthToFullDia: true,
      },
      {
        id: 'op3',
        enabled: true,
        type: 'OD_ROUGH',
        name: 'OD Rough Turning',
        toolId: 't1',
        css: 220,
        maxRpm: 2500,
        feed: 0.28,
        doc: 2.2,
        allowX: 0.6,
        allowZ: 0.15,
        retract: 0.8,
        roughStyle: 'standard',
        cycle: 'AUTO',
      },
      {
        id: 'op4',
        enabled: true,
        type: 'OD_FINISH',
        name: 'OD Finish Turning',
        toolId: 't2',
        css: 270,
        maxRpm: 3000,
        feed: 0.12,
        tnrComp: 'G42',
        cycle: 'AUTO',
      },
      {
        id: 'op5',
        enabled: true,
        type: 'ID_ROUGH',
        name: 'ID Rough Bore',
        toolId: 't7',
        css: 160,
        maxRpm: 2400,
        feed: 0.18,
        doc: 1.2,
        allowX: -0.4,
        allowZ: 0.1,
        pilotDia: 14.0,
      },
      {
        id: 'op6',
        enabled: true,
        type: 'ID_FINISH',
        name: 'ID Finish Bore',
        toolId: 't8',
        toolStation: 3,
        css: 190,
        maxRpm: 2800,
        feed: 0.09,
        tnrComp: 'G41',
      },
      {
        id: 'op7',
        enabled: true,
        type: 'PART_OFF',
        name: 'Part Off at Z-55',
        toolId: 't9',
        css: 110,
        maxRpm: 1400,
        feed: 0.07,
        zCut: -55.0,
        startDia: 62.0,
        endDia: 18.0,
        peck: 2.5,
      },
    ],
  },
  venturi_nozzle: {
    name: 'Aerospace Venturi Nozzle (G02/G03 Arcs)',
    description: 'Contoured aluminum nozzle featuring G03 CCW nose radius, blended fillet, and G02 CW bell contour.',
    stock: {
      projectTitle: 'Aerospace Venturi Nozzle',
      materialId: 'alu_6061',
      od: 56,
      id: 0,
      length: 105,
      stickout: 76,
      stockRunsThrough: false,
      faceAllow: 1.0,
      matFactor: 2.4,
      chuckId: 'chuck_160_3jaw',
      jawsId: 'jaws_soft_bored',
      jawAnchor: 'bore_pocket',
      gripMode: 'OUTSIDE',
      machineName: 'High-Speed Turn-Mill 15kW',
      spindlePowerKw: 15.0,
      maxSpindleRpm: 5000,
      clearanceMm: 1.5,
      safeRadiusMm: 38,
      safeZMm: 10,
      changeRadiusMm: 65,
      changeZMm: 45,
      workOffset: 'G54',
    },
    odProfile: [
      { type: 'LINE', x: 0, z: 0, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'CCW', x: 24, z: -12, arcR: 12, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 32, z: -26, arcR: 0, corner: 'RADIUS', cr: 3.0 },
      { type: 'CW', x: 46, z: -42, arcR: 18, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 52, z: -48, arcR: 0, corner: 'CHAMFER', cr: 1.2 },
      { type: 'LINE', x: 52, z: -64, arcR: 0, corner: 'NONE', cr: 0 },
    ],
    idProfile: [],
    ops: [
      {
        id: 'op1',
        enabled: true,
        type: 'FACE',
        name: 'Face Z0',
        toolId: 't1',
        css: 350,
        maxRpm: 3500,
        feed: 0.2,
        docZ: 1.0,
        cycle: 'G94',
      },
      {
        id: 'op2',
        enabled: true,
        type: 'OD_ROUGH',
        name: 'OD Rough Contour',
        toolId: 't3',
        css: 320,
        maxRpm: 3500,
        feed: 0.25,
        doc: 2.0,
        allowX: 0.5,
        allowZ: 0.15,
        retract: 0.8,
        roughStyle: 'pockets_last',
        cycle: 'AUTO',
      },
      {
        id: 'op3',
        enabled: true,
        type: 'OD_FINISH',
        name: 'OD Finish Contour',
        toolId: 't3',
        css: 400,
        maxRpm: 4000,
        feed: 0.1,
        tnrComp: 'G42',
        cycle: 'AUTO',
      },
    ],
  },
  pulley_hub: {
    name: 'Multi-Grooved Pulley Hub',
    description: 'Twin-belt pulley hub demonstrating G75 stepover grooving cycles and through-bore finishing.',
    stock: {
      projectTitle: 'Twin-Belt Pulley Hub',
      materialId: 'cast_iron_gg25',
      od: 70,
      id: 0,
      length: 90,
      stickout: 64,
      stockRunsThrough: false,
      faceAllow: 1.0,
      matFactor: 1.0,
      chuckId: 'chuck_200_power',
      jawsId: 'jaws_outside_stepped',
      jawAnchor: 'step_1_shoulder',
      gripMode: 'OUTSIDE',
      machineName: 'Slant-Bed CNC Lathe 11kW',
      spindlePowerKw: 11.0,
      maxSpindleRpm: 3500,
      clearanceMm: 1.5,
      safeRadiusMm: 45,
      safeZMm: 10,
      changeRadiusMm: 75,
      changeZMm: 45,
      workOffset: 'G54',
    },
    odProfile: [
      { type: 'LINE', x: 20, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.5 },
      { type: 'LINE', x: 66, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.2 },
      { type: 'LINE', x: 66, z: -10, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 52, z: -10, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 52, z: -17, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 66, z: -17, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 66, z: -25, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 52, z: -25, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 52, z: -32, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 66, z: -32, arcR: 0, corner: 'NONE', cr: 0 },
      { type: 'LINE', x: 66, z: -52, arcR: 0, corner: 'NONE', cr: 0 },
    ],
    idProfile: [
      { type: 'LINE', x: 22, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.0 },
      { type: 'LINE', x: 20, z: -53, arcR: 0, corner: 'NONE', cr: 0 },
    ],
    ops: [
      {
        id: 'op1',
        enabled: true,
        type: 'FACE',
        name: 'Face Z0',
        toolId: 't1',
        css: 200,
        maxRpm: 2500,
        feed: 0.22,
        docZ: 1.0,
        cycle: 'G94',
      },
      {
        id: 'op2',
        enabled: true,
        type: 'DRILL',
        name: 'Drill Ø14mm',
        toolId: 't6',
        rpm: 1300,
        feed: 0.14,
        startZ: 2.0,
        endZ: -55.0,
        peck: 5.0,
        drillMode: 'PECK',
        depthToFullDia: true,
      },
      {
        id: 'op3',
        enabled: true,
        type: 'OD_ROUGH',
        name: 'OD Rough Outer Dia',
        toolId: 't1',
        css: 210,
        maxRpm: 2600,
        feed: 0.28,
        doc: 2.0,
        allowX: 0.5,
        allowZ: 0.15,
        retract: 0.8,
        roughStyle: 'pockets_last',
        cycle: 'AUTO',
      },
      {
        id: 'op4',
        enabled: true,
        type: 'OD_GROOVE',
        name: 'Belt Groove #1 (Z-10..-17)',
        toolId: 't4',
        css: 120,
        maxRpm: 1500,
        feed: 0.08,
        zStart: -10.0,
        width: 7.0,
        targetDia: 52.0,
        startDia: 67.0,
        peck: 2.0,
        dwell: 0.25,
        stepPct: 80,
      },
      {
        id: 'op5',
        enabled: true,
        type: 'OD_GROOVE',
        name: 'Belt Groove #2 (Z-25..-32)',
        toolId: 't4',
        css: 120,
        maxRpm: 1500,
        feed: 0.08,
        zStart: -25.0,
        width: 7.0,
        targetDia: 52.0,
        startDia: 67.0,
        peck: 2.0,
        dwell: 0.25,
        stepPct: 80,
      },
      {
        id: 'op6',
        enabled: true,
        type: 'ID_ROUGH',
        name: 'ID Rough Bore',
        toolId: 't7',
        css: 160,
        maxRpm: 2200,
        feed: 0.18,
        doc: 1.2,
        allowX: -0.4,
        allowZ: 0.1,
        pilotDia: 14.0,
      },
      {
        id: 'op7',
        enabled: true,
        type: 'ID_FINISH',
        name: 'ID Finish Bore',
        toolId: 't8',
        toolStation: 8,
        css: 190,
        maxRpm: 2600,
        feed: 0.09,
        tnrComp: 'G41',
      },
    ],
  },
};

export const DEFAULT_POST: PostConfig = {
  id: 'fanuc_0i',
  name: 'Fanuc 0i-TF / 31i-T (Standard Slant-Bed)',
  shipped: true,
  dialect: 'FANUC_0I',
  progNum: 'O1001',
  units: 'MM',
  xMode: 'DIA',
  turret: 'REAR',
  arcFmt: 'R',
  tDigits: '4',
  nStep: 10,
  useCss: true,
  useCoolant: true,
  useCanned: true,
  fileExtension: '.nc',
  header: '%\n{PROG} ({TITLE} - FANUC 0I-TF | EST {EST_TIME})\nG21 G18 G40 G80 G99\nG54',
  toolChange: 'G28 U0. W0.\n{T} ({DESC})\nG50 S{SMAX}\n{SPINDLE} {COOLANT}',
  footer: 'M09\nG28 U0. W0.\nM05\nM30\n%',
  script: `// Custom JS Postprocessor Hook\n// Modify NC lines or inject macros before output\nfunction onBlock(line, ctx) {\n  return line;\n}\nfunction onPostEnd(lines, ctx) {\n  return lines;\n}`,
};
