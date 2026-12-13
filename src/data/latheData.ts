import { CamWarning, CustomJawProfile, PostConfig, StockConfig, WorkholdingItem, WorkMaterial } from '../types/cam';

// Block Color Palette
export const BLOCK_COLORS = [
  '#5a9bff', // Block 1: Blue
  '#4fd17f', // Block 2: Green
  '#d08bff', // Block 3: Purple
  '#ff6fa0', // Block 4: Rose Pink
  '#3fd6d6', // Block 5: Cyan
  '#f59e0b', // Block 6: Amber
];

// Built-In Materials with Specific Cutting Force kc1.1 (N/mm^2) & Realistic 3D PBR Appearance
export const WORK_MATERIALS: WorkMaterial[] = [
  {
    id: 'steel_4140',
    name: '4140 Alloy Steel (Annealed)',
    isoGroup: 'P',
    kc1_1: 2500,
    defaultCssRough: 200,
    defaultCssFinish: 260,
    matFactor: 1.0,
    colorHex: '#8d9dad',
    viewportColorHex: '#858c94',
    capColorHex: '#778796',
    stockColorHex: '#64748b',
    metalness: 0.87,
    roughness: 0.32,
    clearcoat: 0,
  },
  {
    id: 'mild_steel',
    name: 'Mild Steel (1018 / S235JR)',
    isoGroup: 'P',
    kc1_1: 2100,
    defaultCssRough: 240,
    defaultCssFinish: 300,
    matFactor: 1.35,
    colorHex: '#b3b8c0',
    viewportColorHex: '#9ca1a5',
    capColorHex: '#9ba1aa',
    stockColorHex: '#71717a',
    metalness: 0.85,
    roughness: 0.36,
    clearcoat: 0,
  },
  {
    id: 'stainless_316',
    name: 'Stainless Steel (316L / 1.4404)',
    isoGroup: 'M',
    kc1_1: 2650,
    defaultCssRough: 145,
    defaultCssFinish: 185,
    matFactor: 0.65,
    colorHex: '#e6e8ec',
    viewportColorHex: '#b9bec3',
    capColorHex: '#d2d6dc',
    stockColorHex: '#94a3b8',
    metalness: 0.96,
    roughness: 0.24,
    clearcoat: 0,
  },
  {
    id: 'cast_iron_gg25',
    name: 'Grey Cast Iron (GG25 / EN-GJL-250)',
    isoGroup: 'K',
    kc1_1: 1350,
    defaultCssRough: 190,
    defaultCssFinish: 240,
    matFactor: 1.15,
    colorHex: '#565a61',
    viewportColorHex: '#4d5054',
    capColorHex: '#464950',
    stockColorHex: '#3f3f46',
    metalness: 0.62,
    roughness: 0.7,
    clearcoat: 0,
  },
  {
    id: 'alu_6061',
    name: 'Aluminum Alloy (6061-T6 / AlMg1SiCu)',
    isoGroup: 'N',
    kc1_1: 750,
    defaultCssRough: 420,
    defaultCssFinish: 550,
    matFactor: 2.4,
    colorHex: '#f1f5f9',
    viewportColorHex: '#c5cbd0',
    capColorHex: '#dfe6ee',
    stockColorHex: '#38bdf8',
    metalness: 0.8,
    roughness: 0.3,
    clearcoat: 0,
  },
  {
    id: 'brass_c360',
    name: 'Free-Machining Brass (C360 / CuZn39Pb3)',
    isoGroup: 'N',
    kc1_1: 880,
    defaultCssRough: 320,
    defaultCssFinish: 400,
    matFactor: 1.8,
    colorHex: '#e8b931',
    viewportColorHex: '#b89445',
    capColorHex: '#d4a324',
    stockColorHex: '#f59e0b',
    metalness: 0.93,
    roughness: 0.28,
    clearcoat: 0,
  },
  {
    id: 'copper_c110',
    name: 'Electrolytic Copper (C110 / Cu-ETP)',
    isoGroup: 'N',
    kc1_1: 920,
    defaultCssRough: 280,
    defaultCssFinish: 350,
    matFactor: 1.65,
    colorHex: '#dc7653',
    viewportColorHex: '#ad7056',
    capColorHex: '#c66240',
    stockColorHex: '#ea580c',
    metalness: 0.94,
    roughness: 0.3,
    clearcoat: 0,
  },
  {
    id: 'bronze_c932',
    name: 'Bearing Bronze (C932 / SAE 660)',
    isoGroup: 'N',
    kc1_1: 1050,
    defaultCssRough: 240,
    defaultCssFinish: 310,
    matFactor: 1.5,
    colorHex: '#c4864f',
    viewportColorHex: '#a27a50',
    capColorHex: '#ad713c',
    stockColorHex: '#d97706',
    metalness: 0.9,
    roughness: 0.36,
    clearcoat: 0,
  },
  {
    id: 'ti_6al4v',
    name: 'Titanium Alloy (Ti-6Al-4V Grade 5)',
    isoGroup: 'S',
    kc1_1: 1950,
    defaultCssRough: 65,
    defaultCssFinish: 90,
    matFactor: 0.45,
    colorHex: '#9e9689',
    viewportColorHex: '#89867f',
    capColorHex: '#8a8275',
    stockColorHex: '#a8a29e',
    metalness: 0.87,
    roughness: 0.34,
    clearcoat: 0,
  },
  {
    id: 'pom_delrin',
    name: 'Acetal / Delrin (POM-C Engineering Plastic)',
    isoGroup: 'N',
    kc1_1: 280,
    defaultCssRough: 450,
    defaultCssFinish: 600,
    matFactor: 3.0,
    colorHex: '#f5f2eb',
    viewportColorHex: '#dfdbd1',
    capColorHex: '#e5e0d5',
    stockColorHex: '#a3e635',
    metalness: 0.04,
    roughness: 0.45,
    clearcoat: 0,
  },
];

export function getWorkMaterial(materialId?: string): WorkMaterial {
  return WORK_MATERIALS.find((m) => m.id === materialId) || WORK_MATERIALS[0];
}

// Workholding Library (Chuck bodies & Stepped Jaws with named anchor points)
export const DEFAULT_WORKHOLDING_LIBRARY: WorkholdingItem[] = [
  {
    id: 'chuck_160_3jaw',
    name: 'Röhm Ø160 3-Jaw Scroll Chuck',
    kind: 'chuck',
    jawCount: 3,
    jawWidthDeg: 28,
    outline: [
      { z: -42, r: 16 },
      { z: 0, r: 16 },
      { z: 0, r: 80 },
      { z: -42, r: 80 },
    ],
    anchors: [
      { name: 'face', z: 0, r: 45 },
      { name: 'spindle_flange', z: -42, r: 65 },
    ],
  },
  {
    id: 'chuck_200_power',
    name: 'Kitagawa B-208 Ø210 Recess-Mount Power Chuck',
    kind: 'chuck',
    jawCount: 3,
    jawWidthDeg: 32,
    outline: [
      { z: -91, r: 26 },
      { z: 0, r: 26 },
      { z: 0, r: 105 },
      { z: -91, r: 105 },
    ],
    anchors: [
      { name: 'face', z: 0, r: 52 },
      { name: 'spindle_flange', z: -91, r: 85 },
    ],
  },
  {
    id: 'jaws_kitagawa_hb08a1',
    name: 'Kitagawa HB08A1 Hard Jaws (B208)',
    kind: 'jaws',
    jawCount: 3,
    jawWidthDeg: 26,
    outline: [
      { z: 1, r: 0 }, { z: 28, r: 0 }, { z: 28, r: 31 },
      { z: 40, r: 31 }, { z: 40, r: 49 }, { z: 52, r: 49 },
      { z: 52, r: 86 }, { z: 1, r: 86 },
    ],
    anchors: [
      { name: 'nose_grip', z: 1, r: 0 },
      { name: 'step_2_shoulder', z: 28, r: 31 },
      { name: 'step_1_shoulder', z: 40, r: 49 },
    ],
  },
  {
    id: 'jaws_kitagawa_sb08b1',
    name: 'Kitagawa SB08B1 Soft Jaws (B208, Bored)',
    kind: 'jaws',
    jawCount: 3,
    jawWidthDeg: 26,
    outline: [
      { z: 1, r: 0 }, { z: 39, r: 0 }, { z: 39, r: 95 }, { z: 1, r: 95 },
    ],
    anchors: [
      { name: 'bore_pocket', z: 23, r: 9 },
      { name: 'front_face', z: 39, r: 9 },
    ],
  },
  {
    id: 'jaws_outside_stepped',
    name: 'Hardened Outside Stepped Jaws (3-Step)',
    kind: 'jaws',
    jawCount: 3,
    jawWidthDeg: 26,
    outline: [
      { z: 0, r: 0 },
      { z: 11, r: 0 },
      { z: 11, r: 9 },
      { z: 22, r: 9 },
      { z: 22, r: 18 },
      { z: 36, r: 18 },
      { z: 36, r: 30 },
      { z: 22, r: 30 },
      { z: 22, r: 35 },
      { z: 11, r: 35 },
      { z: 11, r: 40 },
      { z: 0, r: 40 },
    ],
    anchors: [
      { name: 'nose_grip', z: 30, r: 18 },
      { name: 'step_1_shoulder', z: 22, r: 18 },
      { name: 'step_2_shoulder', z: 11, r: 9 },
      { name: 'mount', z: 0, r: 20 },
    ],
  },
  {
    id: 'jaws_soft_bored',
    name: 'Soft Blank Jaws (Bored to Part Ø)',
    kind: 'jaws',
    jawCount: 3,
    jawWidthDeg: 34,
    outline: [
      { z: 0, r: 0 },
      { z: 14, r: 0 },
      { z: 14, r: 10 },
      { z: 30, r: 10 },
      { z: 30, r: 28 },
      { z: 0, r: 28 },
    ],
    anchors: [
      { name: 'bore_pocket', z: 14, r: 10 },
      { name: 'front_face', z: 30, r: 10 },
      { name: 'mount', z: 0, r: 18 },
    ],
  },
];

export const DEFAULT_CUSTOM_JAW_TEMPLATES: CustomJawProfile[] = [
  {
    id: 'tpl_soft_relief_45',
    name: 'Soft Jaw — 45° Nose Relief',
    radialMode: 'RELATIVE_TO_GRIP',
    jawLengthMm: 40,
    jawWidthMm: 22,
    shoulderOffsetFromNoseMm: 16,
    gripRadiusOffsetOrAbsMm: 0,
    vertices: [
      { z: 0, r: -9 },
      { z: 24, r: -9 },
      { z: 24, r: 0 },
      { z: 40, r: 0 },
      { z: 40, r: 7 },
      { z: 30, r: 19 },
      { z: 0, r: 19 },
    ],
  },
  {
    id: 'tpl_extended_slim_nose',
    name: 'Extended Long-Nose Clearance Jaw',
    radialMode: 'RELATIVE_TO_GRIP',
    jawLengthMm: 48,
    jawWidthMm: 18,
    shoulderOffsetFromNoseMm: 12,
    gripRadiusOffsetOrAbsMm: 0,
    vertices: [
      { z: 0, r: -8 },
      { z: 36, r: -8 },
      { z: 36, r: 0 },
      { z: 48, r: 0 },
      { z: 48, r: 5 },
      { z: 33, r: 9 },
      { z: 24, r: 21 },
      { z: 0, r: 21 },
    ],
  },
  {
    id: 'tpl_dovetail_clearance',
    name: 'Swept Back-Angle Relief Jaw',
    radialMode: 'RELATIVE_TO_GRIP',
    jawLengthMm: 38,
    jawWidthMm: 20,
    shoulderOffsetFromNoseMm: 14,
    gripRadiusOffsetOrAbsMm: 0,
    vertices: [
      { z: 0, r: -8 },
      { z: 24, r: -8 },
      { z: 24, r: 0 },
      { z: 38, r: 0 },
      { z: 38, r: 4 },
      { z: 16, r: 22 },
      { z: 0, r: 22 },
    ],
  },
  {
    id: 'tpl_tall_pie_jaw',
    name: 'Tall Soft Pie Jaw (High Profile)',
    radialMode: 'RELATIVE_TO_GRIP',
    jawLengthMm: 34,
    jawWidthMm: 28,
    shoulderOffsetFromNoseMm: 18,
    gripRadiusOffsetOrAbsMm: 0,
    vertices: [
      { z: 0, r: -10 },
      { z: 16, r: -10 },
      { z: 16, r: 0 },
      { z: 34, r: 0 },
      { z: 34, r: 30 },
      { z: 30, r: 34 },
      { z: 0, r: 34 },
    ],
  },
  {
    id: 'tpl_stepped_custom_2step',
    name: 'Custom 2-Step Hard Jaw',
    radialMode: 'RELATIVE_TO_GRIP',
    jawLengthMm: 36,
    jawWidthMm: 18,
    shoulderOffsetFromNoseMm: 12,
    gripRadiusOffsetOrAbsMm: 0,
    vertices: [
      { z: 0, r: -11 },
      { z: 14, r: -11 },
      { z: 14, r: -5 },
      { z: 24, r: -5 },
      { z: 24, r: 0 },
      { z: 36, r: 0 },
      { z: 36, r: 10 },
      { z: 24, r: 10 },
      { z: 24, r: 18 },
      { z: 12, r: 18 },
      { z: 12, r: 24 },
      { z: 0, r: 24 },
    ],
  },
];

export interface WorkholdingStepGeometry {
  chuckId: string;
  chuckName: string;
  jawsId: string;
  jawsName: string;
  jawAnchor: string;
  anchorLabel: string;
  /** Front nose Z of the chuck jaws (= -stock.stickout) */
  jawNoseZ: number;
  /** Active axial locating shoulder Z where the workpiece back face seats */
  shoulderZ: number;
  /** Front Z of the active clamping land on the jaw */
  clampLandEndZ: number;
  /** Axial grip depth from jawNoseZ to shoulderZ (positive mm) */
  gripDepthMm: number;
  /** Front face Z of the chuck body (= jawNoseZ - jawLength) */
  chuckFaceZ: number;
  /** Back face Z of the chuck body */
  chuckBackZ: number;
  /** Actual back Z of the stock bar inside the chuck/jaws */
  barBackZ: number;
  /** Clamping radius on the workpiece (stock.od / 2 for outside clamping) */
  gripR: number;
  /** Outer radius of the chuck body (mm) */
  chuckOuterR: number;
  /** Inner through-bore radius of the chuck body (mm) */
  chuckBoreR: number;
  /** Tangential width of each jaw in 3D (mm) */
  jawWidthMm: number;
  /** Exact 2D cross-section polygon of the upper jaw in world (z, r) coordinates */
  jawPolygon2D: Array<{ z: number; r: number }>;
  /** Radial swept envelope including tangential width, when different from the centre section. */
  jawCollisionPolygon2D?: Array<{ z: number; r: number }>;
  /** Step corner markers on the jaw for 2D CAD/simulation visualization */
  stepAnchors2D: Array<{ id: string; label: string; z: number; r: number; active: boolean }>;
}

export function validateWorkholdingSetup(stock: StockConfig, geometry: WorkholdingStepGeometry): CamWarning[] {
  const warnings: CamWarning[] = [];
  const error = (msg: string, remedy: string) => warnings.push({ level: 'error', msg, remedy });
  if (stock.chuckId === 'chuck_200_power' && stock.stockRunsThrough && stock.od > 52) {
    error('B208 through-stock diameter exceeds the fixed 52 mm chuck bore.',
      'Use stock no larger than the actual through-bore, or use a non-through setup.');
  }
  if (stock.jawsId === 'jaws_kitagawa_hb08a1' || stock.jawsId === 'jaws_kitagawa_sb08b1') {
    if (stock.chuckId !== 'chuck_200_power') {
      error('Kitagawa B208 jaws are assigned to a different chuck.',
        'Select the B208 chuck or jaws compatible with the actual chuck.');
    }
    if (geometry.jawPolygon2D.some((point) => point.r < 0)) {
      error('Selected B208 jaw step or bored pocket places the jaw across the spindle centreline.',
        'Select the inner hard-jaw land, a larger grip diameter, or a measured custom jaw profile.');
    }
    if (stock.gripMode === 'INSIDE') {
      error('The B208 named jaw models currently represent outside gripping only.',
        'Use a measured custom jaw profile for reversed or inside gripping.');
    }
    if (!stock.stockRunsThrough && stock.length < -geometry.barBackZ) {
      error('Stock is too short to seat on the selected B208 jaw shoulder at this stick-out.',
        'Reduce stick-out, increase stock length, or select a shallower reachable jaw land.');
    }
    if (stock.jawsId === 'jaws_kitagawa_sb08b1' && !stock.stockRunsThrough &&
        ((stock.borePocketDepthMm ?? 16) <= 0 || (stock.borePocketDepthMm ?? 16) >= 38)) {
      error('SB08B1 pocket depth must leave material within the 38 mm axial blank height.',
        'Use a pocket depth greater than zero and less than 38 mm, or a taller custom blank.');
    }
  }
  return warnings;
}

/**
 * Computes the external workholding envelope (chuck body, stepped or soft-bored jaws,
 * active step locating shoulder Z, and gripped stock bar back Z) honoring `stock.chuckId`,
 * `stock.jawsId`, `stock.jawAnchor`, `stock.stickout`, and `stock.stockRunsThrough`.
 */
export function computeWorkholdingGeometry(stock: {
  od: number;
  id: number;
  length: number;
  stickout: number;
  stockRunsThrough?: boolean;
  chuckId?: string;
  jawsId?: string;
  jawAnchor?: string;
  borePocketDepthMm?: number;
  customJawProfile?: CustomJawProfile;
  gripMode?: 'OUTSIDE' | 'INSIDE';
}): WorkholdingStepGeometry {
  const stockR = Math.max(2, stock.od * 0.5);
  const innerR = Math.max(0, Math.min(stockR - 0.5, (stock.id || 0) * 0.5));
  const gripR = stock.gripMode === 'INSIDE' && innerR > 4 ? innerR : stockR;

  const chuckId = stock.chuckId || 'chuck_160_3jaw';
  const jawsId = stock.jawsId || 'jaws_outside_stepped';
  const jawAnchor = stock.jawAnchor || 'step_1_shoulder';

  const isPowerChuck = chuckId === 'chuck_200_power';
  const chuckName = isPowerChuck
    ? 'Kitagawa B-208 Ø210 Recess-Mount Power Chuck'
    : 'Röhm Ø160 3-Jaw Scroll Chuck';
  const chuckBodyLen = isPowerChuck ? 91 : 42;
  const baseChuckOuterR = isPowerChuck ? 105 : Math.max(gripR + 36, 80);
  const chuckBoreR = isPowerChuck
    ? 26
    : Math.max(8, stock.stockRunsThrough ? stockR + 1.5 : Math.min(stockR * 0.65, 18));

  const kitagawaHard = jawsId === 'jaws_kitagawa_hb08a1';
  const kitagawaSoft = jawsId === 'jaws_kitagawa_sb08b1';
  if (kitagawaHard || kitagawaSoft) {
    const jawNoseZ = -stock.stickout;
    const chuckFaceZ = jawNoseZ - (kitagawaHard ? 52 : 39);
    const chuckBackZ = chuckFaceZ - chuckBodyLen;
    const pocketDepth = stock.borePocketDepthMm ?? 16;
    const step = stock.stockRunsThrough || jawAnchor === 'nose_grip'
      ? 0 : jawAnchor === 'step_2_shoulder' ? 31 : 49;
    const baseR = kitagawaHard ? gripR - step : gripR - 9;
    const shoulderZ = kitagawaHard
      ? chuckFaceZ + (step === 0 ? 1 : step === 31 ? 28 : 40)
      : Math.max(chuckFaceZ + 1, jawNoseZ - pocketDepth);
    const clampLandEndZ = kitagawaHard
      ? chuckFaceZ + (step === 0 ? 28 : step === 31 ? 40 : 52)
      : jawNoseZ;
    const localOutline = kitagawaHard
      ? DEFAULT_WORKHOLDING_LIBRARY.find((item) => item.id === jawsId)!.outline
      : stock.stockRunsThrough
      ? [{ z: 1, r: 9 }, { z: 39, r: 9 }, { z: 39, r: 95 }, { z: 1, r: 95 }]
      : [
          { z: 1, r: 0 }, { z: shoulderZ - chuckFaceZ, r: 0 },
          { z: shoulderZ - chuckFaceZ, r: 9 }, { z: 39, r: 9 },
          { z: 39, r: 95 }, { z: 1, r: 95 },
        ];
    const anchorLabel = kitagawaSoft ? 'SB08B1 Bored Pocket'
      : step === 0 ? 'HB08A1 Inner Land' : step === 31 ? 'HB08A1 Middle Step' : 'HB08A1 Outer Step';
    const jawPolygon2D = localOutline.map((point) => ({ z: chuckFaceZ + point.z, r: baseR + point.r }));
    const noseIndex = jawPolygon2D.findIndex((point) => Math.abs(point.z - jawNoseZ) < 0.000001);
    return {
      chuckId, chuckName, jawsId,
      jawsName: kitagawaHard ? 'Kitagawa HB08A1 Hard Jaws' : 'Kitagawa SB08B1 Soft Jaws',
      jawAnchor, anchorLabel, jawNoseZ, shoulderZ, clampLandEndZ,
      gripDepthMm: jawNoseZ - shoulderZ,
      chuckFaceZ, chuckBackZ,
      barBackZ: stock.stockRunsThrough ? chuckBackZ - 14 : shoulderZ,
      gripR, chuckOuterR: baseChuckOuterR, chuckBoreR, jawWidthMm: 35,
      jawPolygon2D,
      jawCollisionPolygon2D: jawPolygon2D.map((point, index) => ({
        z: point.z,
        r: index <= noseIndex ? point.r : Math.hypot(point.r, 17.5),
      })),
      stepAnchors2D: [
        { id: jawAnchor, label: anchorLabel, z: shoulderZ, r: gripR, active: true },
      ],
    };
  }

  const customJaw = stock.customJawProfile;
  const isCustomJaw =
    !!customJaw &&
    customJaw.vertices.length >= 3 &&
    (jawsId === 'jaws_custom' || jawsId === customJaw.id || jawAnchor === 'custom_profile');

  if (isCustomJaw && customJaw) {
    const jawLen = Math.max(10, Number(customJaw.jawLengthMm) || 36);
    const jawNoseZ = -stock.stickout;
    const chuckFaceZ = jawNoseZ - jawLen;
    const chuckBackZ = chuckFaceZ - chuckBodyLen;
    const jawWidthMm = Math.max(6, Math.min(45, Number(customJaw.jawWidthMm) || 20));
    const shoulderOffset = stock.stockRunsThrough
      ? jawLen
      : Math.max(0, Math.min(jawLen, Number(customJaw.shoulderOffsetFromNoseMm) || 14));
    const shoulderZ = stock.stockRunsThrough ? chuckFaceZ : jawNoseZ - shoulderOffset;
    const clampLandEndZ = jawNoseZ;
    const effectiveGripR =
      customJaw.radialMode === 'ABSOLUTE_RADIUS'
        ? Math.max(1, Number(customJaw.gripRadiusOffsetOrAbsMm) || gripR)
        : Math.max(1, gripR + (Number(customJaw.gripRadiusOffsetOrAbsMm) || 0));

    const jawPolygon2D: Array<{ z: number; r: number }> = [];
    for (const pt of customJaw.vertices) {
      const worldZ = Number((chuckFaceZ + pt.z).toFixed(3));
      const worldR =
        customJaw.radialMode === 'ABSOLUTE_RADIUS'
          ? Math.max(0.5, Number(pt.r.toFixed(3)))
          : Math.max(0.5, Number((gripR + pt.r).toFixed(3)));
      const prev = jawPolygon2D[jawPolygon2D.length - 1];
      if (!prev || Math.hypot(worldZ - prev.z, worldR - prev.r) > 0.05) {
        jawPolygon2D.push({ z: worldZ, r: worldR });
      }
    }
    if (jawPolygon2D.length >= 3) {
      const first = jawPolygon2D[0];
      const last = jawPolygon2D[jawPolygon2D.length - 1];
      if (Math.hypot(first.z - last.z, first.r - last.r) <= 0.05) {
        jawPolygon2D.pop();
      }
    }

    const maxJawR = jawPolygon2D.reduce((m, p) => Math.max(m, p.r), gripR + 18);
    const chuckOuterR = isPowerChuck ? baseChuckOuterR : Math.max(baseChuckOuterR, maxJawR + 6);
    const barBackZ = stock.stockRunsThrough ? chuckBackZ - 14 : shoulderZ;
    const anchorLabel = stock.stockRunsThrough
      ? 'Through-Spindle Custom Jaw'
      : `Custom: ${customJaw.name}`;

    return {
      chuckId,
      chuckName,
      jawsId,
      jawsName: customJaw.name,
      jawAnchor,
      anchorLabel,
      jawNoseZ,
      shoulderZ,
      clampLandEndZ,
      gripDepthMm: stock.stockRunsThrough ? jawLen : shoulderOffset,
      chuckFaceZ,
      chuckBackZ,
      barBackZ,
      gripR: effectiveGripR,
      chuckOuterR,
      chuckBoreR,
      jawWidthMm,
      jawPolygon2D,
      stepAnchors2D: [
        {
          id: 'custom_profile',
          label: customJaw.name,
          z: shoulderZ,
          r: effectiveGripR,
          active: true,
        },
      ],
    };
  }

  const chuckOuterR = baseChuckOuterR;
  const isSoftJaws = jawsId === 'jaws_soft_bored' || jawAnchor === 'bore_pocket';
  const jawsName = isSoftJaws
    ? 'Soft Blank Jaws (Bored to Part Ø)'
    : 'Hardened Outside Stepped Jaws (3-Step)';

  const defaultSoftDepth =
    jawAnchor === 'nose_grip'
      ? 7
      : jawAnchor === 'step_1_shoulder'
      ? 12
      : jawAnchor === 'step_2_shoulder'
      ? 21
      : 16;
  const configuredPocketDepth = Math.max(
    0,
    Math.min(
      80,
      Number.isFinite(stock.borePocketDepthMm)
        ? Number(stock.borePocketDepthMm)
        : defaultSoftDepth
    )
  );

  const jawLen = isSoftJaws ? Math.max(30, configuredPocketDepth + 12) : 36;
  const jawNoseZ = -stock.stickout;
  const chuckFaceZ = jawNoseZ - jawLen;
  const chuckBackZ = chuckFaceZ - chuckBodyLen;
  const jawWidthMm = Math.max(12, Math.min(24, stockR * 0.52 + (isSoftJaws ? 4 : 0)));

  if (isSoftJaws) {
    // Soft Blank Jaws with configurable precision bored pocket depth matched to part OD
    const pocketDepth = configuredPocketDepth;
    const shoulderZ = jawNoseZ - pocketDepth;
    const clampLandEndZ = jawNoseZ;
    const rOuter = gripR + 18;
    const rUnboredInner = stock.stockRunsThrough
      ? gripR
      : Math.max(2, gripR - 9);

    const jawPolygon2D: Array<{ z: number; r: number }> = stock.stockRunsThrough
      ? [
          { z: chuckFaceZ, r: gripR },
          { z: jawNoseZ, r: gripR },
          { z: jawNoseZ, r: rOuter - 2.5 },
          { z: jawNoseZ - 2.5, r: rOuter },
          { z: chuckFaceZ, r: rOuter },
        ]
      : [
          { z: chuckFaceZ, r: rUnboredInner },
          { z: shoulderZ, r: rUnboredInner },
          { z: shoulderZ, r: gripR },
          { z: jawNoseZ, r: gripR },
          { z: jawNoseZ, r: rOuter - 2.5 },
          { z: jawNoseZ - 2.5, r: rOuter },
          { z: chuckFaceZ, r: rOuter },
        ];

    const barBackZ = stock.stockRunsThrough ? chuckBackZ - 14 : shoulderZ;
    const anchorLabel = `Bored Pocket (${Number(pocketDepth.toFixed(1))}mm)`;

    return {
      chuckId,
      chuckName,
      jawsId,
      jawsName,
      jawAnchor,
      anchorLabel,
      jawNoseZ,
      shoulderZ,
      clampLandEndZ,
      gripDepthMm: pocketDepth,
      chuckFaceZ,
      chuckBackZ,
      barBackZ,
      gripR,
      chuckOuterR,
      chuckBoreR,
      jawWidthMm,
      jawPolygon2D,
      stepAnchors2D: [
        {
          id: jawAnchor,
          label: anchorLabel,
          z: shoulderZ,
          r: gripR,
          active: true,
        },
      ],
    };
  }

  // Hardened 3-Step Outside Clamping Jaws (jawLen = 36mm, chuckFaceZ = jawNoseZ - 36)
  // Step stations along the jaw from chuckFaceZ (z_local = 0) to jawNoseZ (z_local = 36):
  // - Base Bore: chuckFaceZ .. jawNoseZ - 25 (11 mm)
  // - Step 2 (Mid/Deep Step): jawNoseZ - 25 .. jawNoseZ - 14 (11 mm, shoulder at jawNoseZ - 25)
  // - Step 1 (Outer/Front Step): jawNoseZ - 14 .. jawNoseZ (14 mm, shoulder at jawNoseZ - 14)
  // - Nose Grip Step: jawNoseZ - 6 .. jawNoseZ (6 mm front nose land, shoulder at jawNoseZ - 6)
  const zStep2 = jawNoseZ - 25;
  const zStep1 = jawNoseZ - 14;
  const zNose = jawNoseZ - 6;
  const stepRadDelta = Math.min(8, Math.max(4.5, stockR * 0.24));

  let shoulderZ = zStep1;
  let clampLandEndZ = jawNoseZ;
  let gripDepthMm = 14;
  let anchorLabel = 'Step 1 Shoulder (Outer)';

  let rBase: number;
  let rStep2: number;
  let rStep1: number;
  let rNose: number;

  if (stock.stockRunsThrough) {
    // Through-bar: all inner lands open to gripR so the bar passes cleanly through the spindle
    rBase = gripR;
    rStep2 = gripR;
    rStep1 = gripR;
    rNose = gripR;
    shoulderZ = chuckFaceZ;
    clampLandEndZ = jawNoseZ;
    gripDepthMm = jawLen;
    anchorLabel = 'Through-Spindle Bore Grip';
  } else if (jawAnchor === 'step_2_shoulder') {
    // Seated on Step 2 Shoulder (deep middle step: Z = jawNoseZ - 25 .. jawNoseZ - 14)
    rStep2 = gripR;
    rBase = Math.max(2, gripR - stepRadDelta);
    rStep1 = gripR + stepRadDelta;
    rNose = gripR + stepRadDelta;
    shoulderZ = zStep2;
    clampLandEndZ = zStep1;
    gripDepthMm = 25;
    anchorLabel = 'Step 2 Shoulder (Mid)';
  } else if (jawAnchor === 'nose_grip') {
    // Seated on Front Nose Grip (shallow 6mm tip step: Z = jawNoseZ - 6 .. jawNoseZ)
    rNose = gripR;
    rStep1 = Math.max(3, gripR - stepRadDelta * 0.75);
    rStep2 = Math.max(2, gripR - stepRadDelta * 1.5);
    rBase = Math.max(1.5, gripR - stepRadDelta * 2.25);
    shoulderZ = zNose;
    clampLandEndZ = jawNoseZ;
    gripDepthMm = 6;
    anchorLabel = 'Jaw Nose Grip';
  } else {
    // Default 'step_1_shoulder': Seated on Step 1 Shoulder (outer step: Z = jawNoseZ - 14 .. jawNoseZ)
    rStep1 = gripR;
    rNose = gripR;
    rStep2 = Math.max(2.5, gripR - stepRadDelta);
    rBase = Math.max(1.5, gripR - stepRadDelta * 2);
    shoulderZ = zStep1;
    clampLandEndZ = jawNoseZ;
    gripDepthMm = 14;
    anchorLabel = 'Step 1 Shoulder (Outer)';
  }

  // Outer back staircase of the 3-step jaw (steps down toward the jaw nose for tool clearance)
  const rTopFront = Math.max(rNose, rStep1) + 11;
  const rTopMid = rTopFront + 6;
  const rTopBase = rTopMid + 6;

  const jawPolygon2D: Array<{ z: number; r: number }> = [];
  const pushPt = (z: number, r: number) => {
    const prev = jawPolygon2D[jawPolygon2D.length - 1];
    if (!prev || Math.hypot(z - prev.z, r - prev.r) > 1e-3) {
      jawPolygon2D.push({ z, r });
    }
  };

  // Bottom/inner clamping profile from chuckFaceZ to jawNoseZ
  pushPt(chuckFaceZ, rBase);
  pushPt(zStep2, rBase);
  pushPt(zStep2, rStep2);
  pushPt(zStep1, rStep2);
  pushPt(zStep1, rStep1);
  if (Math.abs(rNose - rStep1) > 1e-2) {
    pushPt(zNose, rStep1);
    pushPt(zNose, rNose);
  }
  pushPt(jawNoseZ, rNose);

  // Front nose face & stepped outer back from jawNoseZ back to chuckFaceZ
  pushPt(jawNoseZ, rTopFront - 2);
  pushPt(jawNoseZ - 2, rTopFront);
  pushPt(zStep1, rTopFront);
  pushPt(zStep1, rTopMid);
  pushPt(zStep2, rTopMid);
  pushPt(zStep2, rTopBase);
  pushPt(chuckFaceZ, rTopBase);

  const barBackZ = stock.stockRunsThrough ? chuckBackZ - 14 : shoulderZ;

  return {
    chuckId,
    chuckName,
    jawsId,
    jawsName,
    jawAnchor,
    anchorLabel,
    jawNoseZ,
    shoulderZ,
    clampLandEndZ,
    gripDepthMm,
    chuckFaceZ,
    chuckBackZ,
    barBackZ,
    gripR,
    chuckOuterR,
    chuckBoreR,
    jawWidthMm,
    jawPolygon2D,
    stepAnchors2D: [
      {
        id: 'step_2_shoulder',
        label: 'Step 2',
        z: zStep2,
        r: rStep2,
        active: jawAnchor === 'step_2_shoulder',
      },
      {
        id: 'step_1_shoulder',
        label: 'Step 1',
        z: zStep1,
        r: rStep1,
        active: jawAnchor === 'step_1_shoulder',
      },
      {
        id: 'nose_grip',
        label: 'Nose',
        z: zNose,
        r: rNose,
        active: jawAnchor === 'nose_grip',
      },
    ],
  };
}

// Thread Designation Table & Parser (ISO Metric, UNC/UNF, BSPP G, NPT/BSPT Pipe Taper,
// Multi-Start Trapezoidal Tr, and barrel / muzzle-device threads).
export interface ParsedThreadSpec {
  designation: string;
  majorDia: number;
  pitch: number;
  threadDepth: number;
  minorDia: number;
  firstCut: number;
  angle: number;
  taperDeg?: number;
  starts?: number;
  standard: string;
}

export interface ThreadPresetGroup {
  label: string;
  keys: string[];
}

export const STANDARD_THREADS: Record<
  string,
  { major: number; pitch: number; angle: number; taperDeg?: number; starts?: number; std: string }
> = {
  'M6 x 1.0': { major: 6.0, pitch: 1.0, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M8 x 1.25': { major: 8.0, pitch: 1.25, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M10 x 1.5': { major: 10.0, pitch: 1.5, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M12 x 1.75': { major: 12.0, pitch: 1.75, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M14 x 2.0': { major: 14.0, pitch: 2.0, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M16 x 2.0': { major: 16.0, pitch: 2.0, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M16 x 1.5': { major: 16.0, pitch: 1.5, angle: 60, std: 'ISO 261 Metric Fine' },
  'M20 x 2.5': { major: 20.0, pitch: 2.5, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M20 x 1.5': { major: 20.0, pitch: 1.5, angle: 60, std: 'ISO 261 Metric Fine' },
  'M24 x 3.0': { major: 24.0, pitch: 3.0, angle: 60, std: 'ISO 261 Metric Coarse' },
  'M24 x 1.5': { major: 24.0, pitch: 1.5, angle: 60, std: 'ISO 261 Metric Fine' },
  'M30 x 3.5': { major: 30.0, pitch: 3.5, angle: 60, std: 'ISO 261 Metric Coarse' },
  '1/2-13 UNC': { major: 12.7, pitch: 25.4 / 13, angle: 60, std: 'ASME B1.1 Unified Coarse' },
  '3/4-10 UNC': { major: 19.05, pitch: 25.4 / 10, angle: 60, std: 'ASME B1.1 Unified Coarse' },
  'G 1/2 (BSPP)': { major: 20.955, pitch: 25.4 / 14, angle: 55, std: 'ISO 228-1 Whitworth 55°' },
  '1/4-18 NPT': { major: 13.716, pitch: 25.4 / 18, angle: 60, taperDeg: 1.7899, std: 'ASME B1.20.1 NPT 1:16 Taper' },
  '1/2-14 NPT': { major: 21.336, pitch: 25.4 / 14, angle: 60, taperDeg: 1.7899, std: 'ASME B1.20.1 NPT 1:16 Taper' },
  '3/4-14 NPT': { major: 26.67, pitch: 25.4 / 14, angle: 60, taperDeg: 1.7899, std: 'ASME B1.20.1 NPT 1:16 Taper' },
  'R 1/2 (BSPT)': { major: 20.955, pitch: 25.4 / 14, angle: 55, taperDeg: 1.7899, std: 'ISO 7-1 BSPT 1:16 Taper 55°' },
  'Tr 24 x 5': { major: 24.0, pitch: 5.0, angle: 30, std: 'ISO 2901 Metric Trapezoidal 30°' },
  'Tr 24 x 6 (P3 2-Start)': { major: 24.0, pitch: 3.0, angle: 30, starts: 2, std: 'ISO 2901 2-Start Lead Screw' },
  // Barrel external threads and matching muzzle-device internal threads (60 deg V).
  // Unified majors are the ASME B1.1 basic major diameter. LH callouts match the RH
  // form; the designation records hand because the cycle does not reverse the spindle.
  '1/2-28 UNEF': { major: 12.7, pitch: 25.4 / 28, angle: 60, std: 'Barrel / muzzle device 60 deg - .22 / .223 / 9mm' },
  '5/8-24 UNEF': { major: 15.875, pitch: 25.4 / 24, angle: 60, std: 'Barrel / muzzle device 60 deg - .30 cal / 6.5 / .308' },
  '9/16-24 UNEF': { major: 14.2875, pitch: 25.4 / 24, angle: 60, std: 'Barrel / muzzle device 60 deg - Mini-14 / .40' },
  '1/2-20 UNF': { major: 12.7, pitch: 25.4 / 20, angle: 60, std: 'Barrel / muzzle device 60 deg - rimfire / airgun' },
  '.578-28': { major: 14.6812, pitch: 25.4 / 28, angle: 60, std: 'Barrel / muzzle device 60 deg - .45 ACP / Contender' },
  '1/2-36 UNS': { major: 12.7, pitch: 25.4 / 36, angle: 60, std: 'Barrel / muzzle device 60 deg - Colt 9mm / PCC' },
  '11/16-24 UNEF': { major: 17.4625, pitch: 25.4 / 24, angle: 60, std: 'Barrel / muzzle device 60 deg - magnum / .450' },
  '3/4-24 UNS': { major: 19.05, pitch: 25.4 / 24, angle: 60, std: 'Barrel / muzzle device 60 deg - .338 / MRAD' },
  '5/8-18 UNF': { major: 15.875, pitch: 25.4 / 18, angle: 60, std: 'Barrel / muzzle device 60 deg - UNF .30' },
  '5/8-32 UNS': { major: 15.875, pitch: 25.4 / 32, angle: 60, std: 'Barrel / muzzle device 60 deg - .350 Legend' },
  'M13 x 1.0 LH': { major: 13.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - AUG LH' },
  'M13.5 x 1.0 LH': { major: 13.5, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - HK / Glock 9mm LH' },
  'M14 x 1.0': { major: 14.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - Euro .223' },
  'M14 x 1.0 LH': { major: 14.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - AKM LH' },
  'M14.5 x 1.0 LH': { major: 14.5, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - HK .40 LH' },
  'M15 x 1.0': { major: 15.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - Euro .30 / HK 5.56' },
  'M16 x 1.0': { major: 16.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - Mark 23' },
  'M16 x 1.0 LH': { major: 16.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - .45 USP / Glock LH' },
  'M17 x 1.0': { major: 17.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - Euro precision' },
  'M18 x 1.0': { major: 18.0, pitch: 1.0, angle: 60, std: 'Barrel / muzzle device 60 deg - Sako TRG' },
  'M18 x 1.5': { major: 18.0, pitch: 1.5, angle: 60, std: 'Barrel / muzzle device 60 deg - Accuracy International' },
  'M24 x 1.5 (AK-74)': { major: 24.0, pitch: 1.5, angle: 60, std: 'Barrel / muzzle device 60 deg - AK-74' },
};

/** Preset dropdown groups shared by internal and external thread selectors. */
export function threadPresetGroups(): ThreadPresetGroup[] {
  const buckets: Record<string, string[]> = {
    'ISO Metric': [],
    Unified: [],
    Pipe: [],
    Trapezoidal: [],
    'Barrel & Muzzle Device': [],
  };
  for (const key of Object.keys(STANDARD_THREADS)) {
    const std = STANDARD_THREADS[key].std;
    if (std.startsWith('Barrel')) buckets['Barrel & Muzzle Device'].push(key);
    else if (std.includes('Trapezoidal') || key.startsWith('Tr')) buckets.Trapezoidal.push(key);
    else if (/NPT|BSP|Whitworth/i.test(std)) buckets.Pipe.push(key);
    else if (/Unified/i.test(std) || /\bUN[CF]\b/.test(key)) buckets.Unified.push(key);
    else buckets['ISO Metric'].push(key);
  }
  return Object.entries(buckets)
    .filter(([, keys]) => keys.length > 0)
    .map(([label, keys]) => ({ label, keys }));
}

export function parseThreadDesignation(input: string): ParsedThreadSpec | null {
  const clean = input.trim();
  if (STANDARD_THREADS[clean]) {
    const s = STANDARD_THREADS[clean];
    const depth = s.angle === 55 ? 0.6403 * s.pitch : s.angle === 30 ? 0.5 * s.pitch : 0.6134 * s.pitch;
    return {
      designation: clean,
      majorDia: Number(s.major.toFixed(3)),
      pitch: Number(s.pitch.toFixed(3)),
      threadDepth: Number(depth.toFixed(3)),
      minorDia: Number((s.major - 2 * depth).toFixed(3)),
      firstCut: Number((depth / Math.sqrt(7)).toFixed(3)),
      angle: s.angle,
      taperDeg: s.taperDeg ?? 0,
      starts: s.starts ?? 1,
      standard: s.std,
    };
  }
  // Parse custom M<dia>x<pitch> or Tr<dia>x<pitch> (with optional P<pitch> multi-start lead)
  const mMatch = clean.match(/^(M|Tr)\s*(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)(?:\s*\(?P\s*(\d+(?:\.\d+)?))?/i);
  if (mMatch) {
    const isTr = mMatch[1].toLowerCase() === 'tr';
    const major = parseFloat(mMatch[2]);
    const rawLeadOrPitch = parseFloat(mMatch[3]);
    const explicitPitch = mMatch[4] ? parseFloat(mMatch[4]) : rawLeadOrPitch;
    const pitch = explicitPitch > 0 ? explicitPitch : rawLeadOrPitch;
    const starts = explicitPitch > 0 ? Math.max(1, Math.round(rawLeadOrPitch / explicitPitch)) : 1;
    const angle = isTr ? 30 : 60;
    const depth = isTr ? 0.5 * pitch : 0.6134 * pitch;
    return {
      designation: clean,
      majorDia: major,
      pitch,
      threadDepth: Number(depth.toFixed(3)),
      minorDia: Number((major - 2 * depth).toFixed(3)),
      firstCut: Number((depth / Math.sqrt(7)).toFixed(3)),
      angle,
      taperDeg: /\b(NPT|BSPT)\b/i.test(clean) ? 1.7899 : 0,
      starts,
      standard: isTr ? 'ISO Metric Trapezoidal 30°' : 'ISO Metric 60°',
    };
  }
  return null;
}

// Postprocessor Concept & Token Catalog
export interface PostConceptInfo {
  name: string;
  description: string;
  needed: boolean;
  defaultTemplate: string;
  sampleVarsPresent: Record<string, string>;
  sampleVarsModal: Record<string, string>;
}

export const POST_CONCEPTS: PostConceptInfo[] = [
  {
    name: 'header',
    description: 'Start of the file, before everything',
    needed: false,
    defaultTemplate: '%\n<program number> (<project title safe>)\n(POSTPROCESSOR: <post name safe>)\n(MATERIAL: <material> | STOCK: O<part diameter> X <part length>MM)',
    sampleVarsPresent: {
      'program number': 'O1001',
      'project title safe': 'STEPPED DRIVE SHAFT',
      'post name safe': 'FANUC 0I-TF / 31I-T',
      material: '4140 ALLOY STEEL',
      'part diameter': '50',
      'part length': '82',
    },
    sampleVarsModal: {
      'program number': 'O1001',
      'project title safe': 'STEPPED DRIVE SHAFT',
      'post name safe': 'FANUC 0I-TF / 31I-T',
      material: '4140 ALLOY STEEL',
      'part diameter': '50',
      'part length': '82',
    },
  },
  {
    name: 'setup',
    description: 'Units, plane, absolute mode, cancel compensation, feed mode',
    needed: false,
    defaultTemplate: '<code units_mm> <code plane_zx> <code comp_off> <code cycle_cancel> <code feed_per_rev>\n<code work_offset_1>',
    sampleVarsPresent: {
      'code units_mm': 'G21',
      'code plane_zx': 'G18',
      'code comp_off': 'G40',
      'code cycle_cancel': 'G80',
      'code feed_per_rev': 'G99',
      'code work_offset_1': 'G54',
    },
    sampleVarsModal: {
      'code units_mm': 'G21',
      'code plane_zx': 'G18',
      'code comp_off': 'G40',
      'code cycle_cancel': 'G80',
      'code feed_per_rev': 'G99',
      'code work_offset_1': 'G54',
    },
  },
  {
    name: 'block_start',
    description: 'Start of a machining block of the program',
    needed: false,
    defaultTemplate: '(BLOCK <block number>: <block type safe> — <block name safe>)',
    sampleVarsPresent: {
      'block number': '2',
      'block type safe': 'CONTOUR TURNING',
      'block name safe': 'OD ROUGH TURNING',
    },
    sampleVarsModal: {
      'block number': '2',
      'block type safe': 'CONTOUR TURNING',
      'block name safe': 'OD ROUGH TURNING',
    },
  },
  {
    name: 'tool_change',
    description: 'Change the turret tool (with wear/geometry offset)',
    needed: true,
    defaultTemplate: 'G28 U0. W0.\nT<tool number 2><tool offset 2> (<tool description safe>)',
    sampleVarsPresent: {
      'tool number 2': '01',
      'tool offset 2': '01',
      'tool description safe': 'PCLNR 2525 M12 / CNMG 120408-PM',
    },
    sampleVarsModal: {
      'tool number 2': '02',
      'tool offset 2': '02',
      'tool description safe': 'PDJNR 2525 M15 / DNMG 150604-PF',
    },
  },
  {
    name: 'spindle_css',
    description: 'Start spindle with constant surface speed (G96 + G50 clamp)',
    needed: true,
    defaultTemplate: 'G50 S<S max>\n<code css> S<S> <code spindle_dir>',
    sampleVarsPresent: { 'S max': '2800', 'code css': 'G96', S: '210', 'code spindle_dir': 'M03', 'code spindle_cw': 'M03' },
    sampleVarsModal: { 'S max': '2800', 'code css': 'G96', S: '260', 'code spindle_dir': 'M03', 'code spindle_cw': 'M03' },
  },
  {
    name: 'spindle_rpm',
    description: 'Start spindle with fixed RPM speed (G97, M03/M04)',
    needed: true,
    defaultTemplate: '<code rpm> S<S> <code spindle_dir>',
    sampleVarsPresent: { 'code rpm': 'G97', S: '850', 'code spindle_dir': 'M03', 'code spindle_cw': 'M03' },
    sampleVarsModal: { 'code rpm': 'G97', S: '1400', 'code spindle_dir': 'M04', 'code spindle_cw': 'M03' },
  },
  {
    name: 'rapid',
    description: 'Rapid positioning move (G00)',
    needed: true,
    defaultTemplate: '<code rapid>[ X<X>][ Z<Z>]',
    sampleVarsPresent: {
      'code rapid': 'G00',
      X: '52.',
      Z: '2.',
      'X changed': '52.',
      'Z changed': '2.',
    },
    sampleVarsModal: {
      'code rapid': 'G00',
      X: '',
      Z: '2.',
      'X changed': '',
      'Z changed': '2.',
    },
  },
  {
    name: 'feed',
    description: 'Straight linear cutting feed move (G01)',
    needed: true,
    defaultTemplate: '<code feed>[ X<X>][ Z<Z>][ F<F changed>]',
    sampleVarsPresent: {
      'code feed': 'G01',
      X: '24.',
      Z: '-24.',
      'X changed': '24.',
      'Z changed': '-24.',
      F: '0.28',
      'F changed': '0.28',
    },
    sampleVarsModal: {
      'code feed': 'G01',
      X: '34.',
      Z: '-50.',
      'X changed': '',
      'Z changed': '-50.',
      F: '0.28',
      'F changed': '',
    },
  },
  {
    name: 'arc_cw',
    description: 'Clockwise circular interpolation (G02)',
    needed: true,
    defaultTemplate: '<code arc_cw> X<X> Z<Z> R<R>[ F<F changed>]',
    sampleVarsPresent: {
      'code arc_cw': 'G02',
      X: '34.',
      Z: '-31.',
      R: '2.',
      I: '0.',
      K: '-2.',
      F: '0.12',
      'F changed': '0.12',
    },
    sampleVarsModal: {
      'code arc_cw': 'G02',
      X: '34.',
      Z: '-31.',
      R: '2.',
      I: '0.',
      K: '-2.',
      F: '0.12',
      'F changed': '',
    },
  },
  {
    name: 'arc_ccw',
    description: 'Counter-clockwise circular interpolation (G03)',
    needed: true,
    defaultTemplate: '<code arc_ccw> X<X> Z<Z> R<R>[ F<F changed>]',
    sampleVarsPresent: {
      'code arc_ccw': 'G03',
      X: '24.',
      Z: '-12.',
      R: '12.',
      I: '-12.',
      K: '0.',
      F: '0.12',
      'F changed': '0.12',
    },
    sampleVarsModal: {
      'code arc_ccw': 'G03',
      X: '24.',
      Z: '-12.',
      R: '12.',
      I: '-12.',
      K: '0.',
      F: '0.12',
      'F changed': '',
    },
  },
  {
    name: 'grooving_cycle',
    description: 'Radial peck grooving & parting cycle (Fanuc / Haas G75)',
    needed: false,
    defaultTemplate: 'G75 R0.5\nG75 X<X> Z<Z> P<groove peck um>[ Q<groove step um>] F<F>',
    sampleVarsPresent: {
      X: '19.',
      Z: '-27.',
      'groove peck um': '1500',
      'groove step um': '2400',
      F: '0.08',
    },
    sampleVarsModal: {
      X: '0.',
      Z: '-58.',
      'groove peck um': '2000',
      'groove step um': '',
      F: '0.07',
    },
  },
  {
    name: 'thread_two_block',
    description: 'Two-block canned threading cycle (Fanuc G76)',
    needed: false,
    defaultTemplate: 'G76 P<spring passes 2>00<compound angle 2> Q<min cut um> R<finish allow>\nG76 X<X> Z<Z>[ R<thread taper>] P<thread depth um> Q<first cut um> F<pitch>',
    sampleVarsPresent: {
      'spring passes 2': '02',
      'compound angle 2': '60',
      'min cut um': '80',
      'finish allow': '0.04',
      X: '20.32',
      Z: '-25.',
      'thread taper': '',
      'thread depth um': '1840',
      'first cut um': '450',
      pitch: '3.',
    },
    sampleVarsModal: {
      'spring passes 2': '02',
      'compound angle 2': '60',
      'min cut um': '80',
      'finish allow': '0.04',
      X: '20.32',
      Z: '-25.',
      'thread taper': '-0.781',
      'thread depth um': '1840',
      'first cut um': '450',
      pitch: '3.',
    },
  },
  {
    name: 'peck_drill_cycle',
    description: 'Canned peck drilling cycle on spindle axis (G74 / G83)',
    needed: false,
    defaultTemplate: 'G74 R1.0\nG74 X0. Z<Z> Q<drill peck um> F<F>',
    sampleVarsPresent: { X: '0.', Z: '-58.', R: '2.', 'drill peck um': '5000', F: '0.14' },
    sampleVarsModal: { X: '0.', Z: '-58.', R: '2.', 'drill peck um': '5000', F: '0.14' },
  },
  {
    name: 'rigid_tap_cycle',
    description: 'Synchronized rigid tapping cycle (Fanuc M29/G84, Haas G84/G184, LinuxCNC G33.1)',
    needed: false,
    defaultTemplate: '<code feed_per_rev> M29 S<tap rpm>\n<code tap_cycle> Z<Z> R<R>[ Q<tap peck um>][ P<tap dwell ms>] F<tap pitch>\n<code cycle_cancel>',
    sampleVarsPresent: {
      'code feed_per_rev': 'G99',
      'tap rpm': '500',
      'code tap_cycle': 'G84',
      Z: '-20.',
      R: '3.',
      'tap peck um': '6000',
      'tap dwell ms': '200',
      'tap pitch': '1.5',
      'code cycle_cancel': 'G80',
    },
    sampleVarsModal: {
      'code feed_per_rev': 'G99',
      'tap rpm': '500',
      'code tap_cycle': 'G84',
      Z: '-20.',
      R: '3.',
      'tap peck um': '',
      'tap dwell ms': '',
      'tap pitch': '1.5',
      'code cycle_cancel': 'G80',
    },
  },
  {
    name: 'footer',
    description: 'Spindle off, coolant off, return to reference, program end',
    needed: true,
    defaultTemplate: '<code coolant_off>\nG28 U0. W0.\n<code spindle_stop>\n<code program_end>\n%',
    sampleVarsPresent: {
      'code coolant_off': 'M09',
      'code spindle_stop': 'M05',
      'code program_end': 'M30',
    },
    sampleVarsModal: {
      'code coolant_off': 'M09',
      'code spindle_stop': 'M05',
      'code program_end': 'M30',
    },
  },
];

export interface PostTokenGroup {
  group: string;
  tokens: Array<{ token: string; label: string; help: string }>;
}

export const POST_TOKEN_GROUPS: PostTokenGroup[] = [
  {
    group: 'Position',
    tokens: [
      { token: '<X>', label: 'X', help: 'Target X coordinate (diameter or radius per post setting)' },
      { token: '<Z>', label: 'Z', help: 'Target Z axial coordinate' },
      { token: '<X changed>', label: 'X changed', help: 'Target X coordinate only when changed from previous modal X' },
      { token: '<Z changed>', label: 'Z changed', help: 'Target Z coordinate only when changed from previous modal Z' },
      { token: '<X start>', label: 'X start', help: 'Start X of the move or cycle' },
      { token: '<Z start>', label: 'Z start', help: 'Start Z of the move or cycle' },
      { token: '<I>', label: 'I', help: 'Arc center offset along X from start' },
      { token: '<K>', label: 'K', help: 'Arc center offset along Z from start' },
      { token: '<R>', label: 'R', help: 'Arc radius or cycle retract plane value' },
    ],
  },
  {
    group: 'Feed and speed',
    tokens: [
      { token: '<F>', label: 'F', help: 'Cutting feedrate (per rev or per min per post dialect)' },
      { token: '<F changed>', label: 'F changed', help: 'Feedrate only when changed from previous move' },
      { token: '<S>', label: 'S', help: 'Spindle speed (RPM or surface speed CSS)' },
      { token: '<S max>', label: 'S max', help: 'Maximum spindle RPM clamp (G50 / G96 D)' },
      { token: '<dwell>', label: 'dwell', help: 'Dwell time in seconds' },
    ],
  },
  {
    group: 'Codes and numbers',
    tokens: [
      { token: '<code motion_changed>', label: 'motion changed', help: 'Active G00/G01/G02/G03 code only when changed from previous modal group-1 motion' },
      { token: '<code rapid>', label: 'code rapid', help: 'Rapid G-code from [codes] table (G00)' },
      { token: '<code feed>', label: 'code feed', help: 'Linear feed G-code from [codes] table (G01)' },
      { token: '<code arc_cw>', label: 'code arc_cw', help: 'CW arc G-code (G02)' },
      { token: '<code arc_ccw>', label: 'code arc_ccw', help: 'CCW arc G-code (G03)' },
      { token: '<code css>', label: 'code css', help: 'Constant surface speed G-code (G96)' },
      { token: '<code rpm>', label: 'code rpm', help: 'Fixed RPM G-code (G97)' },
      { token: '<code spindle_dir>', label: 'spindle dir', help: 'Active spindle rotation M-code (M03 CW or M04 CCW per tool mounting)' },
      { token: '<code spindle_cw>', label: 'code M03', help: 'Forward CW spindle M-code (M03)' },
      { token: '<code spindle_ccw>', label: 'code M04', help: 'Reverse CCW spindle M-code (M04)' },
      { token: '<code spindle_stop>', label: 'code M05', help: 'Spindle stop M-code (M05)' },
      { token: '<code coolant_flood>', label: 'coolant flood', help: 'Flood coolant M-code (M08)' },
      { token: '<code coolant_mist>', label: 'coolant mist', help: 'Mist coolant M-code (M07)' },
      { token: '<code coolant_off>', label: 'coolant off', help: 'Coolant off M-code (M09)' },
      { token: '<code cycle_cancel>', label: 'cycle cancel', help: 'Canned cycle cancel G-code (G80)' },
      { token: '<code feed_per_rev>', label: 'feed mode', help: 'Feed mode G-code (G99, G95, or G94)' },
      { token: '<code units_active>', label: 'units G20/G21', help: 'Active unit system G-code (G21 metric / G20 inch)' },
      { token: '<code work_offset_1>', label: 'work offset', help: 'Active work coordinate offset (G54..G59)' },
      { token: '<code program_end>', label: 'program end', help: 'Program end M-code (M30)' },
      { token: '<N>', label: 'N', help: 'Current block sequence number' },
    ],
  },
  {
    group: 'Project and time',
    tokens: [
      { token: '<project title safe>', label: 'project title', help: 'Project title sanitized for G-code comments' },
      { token: '<post name safe>', label: 'post name', help: 'Active postprocessor name' },
      { token: '<material>', label: 'material', help: 'Workpiece material name' },
      { token: '<part diameter>', label: 'part diameter', help: 'Raw stock outer diameter' },
      { token: '<part length>', label: 'part length', help: 'Raw stock length' },
      { token: '<program number>', label: 'program number', help: 'Program number (e.g. O1001)' },
      { token: '<estimated time>', label: 'estimated time', help: 'Estimated machining cycle time' },
    ],
  },
  {
    group: 'Tools & Blocks',
    tokens: [
      { token: '<tool number 2>', label: 'tool number', help: '2-digit turret station number (01..24)' },
      { token: '<tool offset 2>', label: 'tool offset', help: '2-digit wear/geometry offset number' },
      { token: '<tool code>', label: 'tool word', help: 'Formatted tool word (e.g. T0101 or T01001)' },
      { token: '<tool description safe>', label: 'tool desc', help: 'ISO holder and insert designation' },
      { token: '<block number>', label: 'block number', help: '1-based index of the block in the flow' },
      { token: '<block type safe>', label: 'block type', help: 'Operation block category' },
      { token: '<block name safe>', label: 'block name', help: 'User title of the block' },
    ],
  },
  {
    group: 'Cycles, Thread, Groove & Tap',
    tokens: [
      { token: '<pitch>', label: 'pitch', help: 'Thread lead/pitch' },
      { token: '<thread depth um>', label: 'thread depth', help: 'Radial thread depth in integer units (P word)' },
      { token: '<first cut um>', label: 'first cut', help: 'First pass depth in integer units (Q word)' },
      { token: '<min cut um>', label: 'min cut', help: 'Minimum pass depth in integer units (Q word)' },
      { token: '<spring passes 2>', label: 'finishing passes', help: 'FANUC G76 finishing repetitions (01–99)' },
      { token: '<compound angle 2>', label: 'tool tip angle', help: '2-digit FANUC G76 tool-tip angle (80, 60, 55, 30, 29, 00)' },
      { token: '<finish allow>', label: 'finish allow', help: 'Threading finishing allowance R word in active units' },
      { token: '<thread taper>', label: 'thread taper', help: 'Radial thread taper R/I word when tapered' },
      { token: '<drill peck um>', label: 'drill peck', help: 'Peck depth in integer units for G74' },
      { token: '<groove peck um>', label: 'groove peck', help: 'Radial groove peck depth in integer units for G75' },
      { token: '<groove step um>', label: 'groove step', help: 'Axial groove stepover in integer units for G75' },
      { token: '<code tap_cycle>', label: 'tap G-code', help: 'Active rigid tap G-code (G84 RH, G74/G184 LH, or G33.1)' },
      { token: '<tap rpm>', label: 'tap RPM', help: 'Synchronized rigid tapping spindle RPM' },
      { token: '<tap pitch>', label: 'tap pitch', help: 'Rigid tap thread pitch feedrate' },
      { token: '<tap peck um>', label: 'tap peck', help: 'Rigid tap peck depth (only present when pecking enabled)' },
      { token: '<tap dwell ms>', label: 'tap dwell ms', help: 'Bottom reversal dwell in milliseconds' },
    ],
  },
];

export const SHIPPED_POSTS: Record<string, PostConfig> = {
  fanuc_0i: {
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
    useModalWords: true,
    fileExtension: '.nc',
    header: '%\n{PROG} ({TITLE} - FANUC 0I-TF | EST {EST_TIME})\nG21 G18 G40 G80 G99\nG54',
    toolChange: 'G28 U0. W0.\n{T} ({DESC})\nG50 S{SMAX}\n{SPINDLE} {COOLANT}',
    footer: 'M09\nG28 U0. W0.\nM05\nM30\n%',
    script: `// Custom JS Postprocessor Hook\n// Modify NC lines or inject macros before output\nfunction onBlock(line, ctx) {\n  return line;\n}\nfunction onPostEnd(lines, ctx) {\n  return lines;\n}`,
  },
  fanuc_0t: {
    id: 'fanuc_0t',
    name: 'Fanuc 0T (System A)',
    shipped: true,
    dialect: 'FANUC_0T',
    progNum: 'O1001',
    units: 'MM',
    xMode: 'DIA',
    turret: 'REAR',
    arcFmt: 'IK',
    tDigits: '4',
    nStep: 10,
    useCss: true,
    useCoolant: true,
    useCanned: true,
    fanuc0tG71Type2: false,
    useModalWords: true,
    fileExtension: '.nc',
    header: '%\n{PROG} ({TITLE} - FANUC 0T | EST {EST_TIME})\nG21\nG18 G40 G80 G99\nG54',
    toolChange: 'G28 U0. W0.\n{T} ({DESC})\nG50 S{SMAX}\n{SPINDLE} {COOLANT}',
    footer: 'M09\nG28 U0. W0.\nM05\nM30\n%',
    script: `// Custom JS Postprocessor Hook\nfunction onBlock(line, ctx) {\n  return line;\n}\nfunction onPostEnd(lines, ctx) {\n  return lines;\n}`,
  },
  haas_ngc: {
    id: 'haas_ngc',
    name: 'Haas NGC Lathe (1-Line G76 + G71/G83/G84)',
    shipped: true,
    dialect: 'HAAS_NGC',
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
    useModalWords: true,
    fileExtension: '.nc',
    header: '%\n{PROG} ({TITLE} - HAAS NGC | EST {EST_TIME})\nG21 G18 G40 G80 G99\nG54',
    toolChange: 'G53 G00 X0. Z0.\n{T} ({DESC})\nG50 S{SMAX}\n{SPINDLE} {COOLANT}',
    footer: 'M09\nG53 G00 X0. Z0.\nM05\nM30\n%',
    script: `// Custom JS Postprocessor Hook\nfunction onBlock(line, ctx) {\n  return line;\n}\nfunction onPostEnd(lines, ctx) {\n  return lines;\n}`,
  },
  linuxcnc_lathe: {
    id: 'linuxcnc_lathe',
    name: 'LinuxCNC Lathe (G7/G8, G95, G76/G83/G33.1)',
    shipped: true,
    dialect: 'LINUXCNC',
    progNum: 'O1001',
    units: 'MM',
    xMode: 'DIA',
    turret: 'REAR',
    arcFmt: 'IK',
    tDigits: '4',
    nStep: 0,
    useCss: true,
    useCoolant: true,
    useCanned: true,
    useModalWords: true,
    fileExtension: '.ngc',
    header: '({TITLE} - LINUXCNC LATHE | EST {EST_TIME})\nG21 G18 G7 G90 G40 G80 G95\nG54',
    toolChange: 'M9\nM5\nG53 G0 X80. Z50.\n{T} M6 G43 ({DESC})\n{SPINDLE} {COOLANT}',
    footer: 'M9\nM5\nG53 G0 X80. Z50.\nM30\n%',
    script: `// Convert Fanuc T0101 / T1212 / T01001 tool words to LinuxCNC T1..T24\nfunction onBlock(line, ctx) {\n  if (line.trim().startsWith('(')) return line;\n  return line.replace(/\\bT0*(\\d{1,2})\\d{2,3}\\b/g, 'T$1');\n}\nfunction onPostEnd(lines, ctx) {\n  return lines;\n}`,
  },
  generic_plain: {
    id: 'generic_plain',
    name: 'Generic Plain G-Code (G94 Feed/Min, Expanded)',
    shipped: true,
    dialect: 'GENERIC_PLAIN',
    progNum: 'O1001',
    units: 'MM',
    xMode: 'RAD',
    turret: 'REAR',
    arcFmt: 'IK',
    tDigits: '4',
    nStep: 0,
    useCss: false,
    useCoolant: true,
    useCanned: false,
    useModalWords: true,
    fileExtension: '.ngc',
    header: '({TITLE} - GENERIC PLAIN G-CODE | EST {EST_TIME})\nG21 G90 G94 G18 G40\nG54',
    toolChange: '(CHANGE TOOL: {T} - {DESC})\nM00\n{SPINDLE} {COOLANT}',
    footer: 'M09\nM05\nM30',
    script: `// Custom JS Postprocessor Hook\nfunction onBlock(line, ctx) {\n  return line;\n}\nfunction onPostEnd(lines, ctx) {\n  return lines;\n}`,
  },
};
