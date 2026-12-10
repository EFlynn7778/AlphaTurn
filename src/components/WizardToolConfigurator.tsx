import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Disc,
  GitFork,
  Layers,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  INSERT_CATALOG,
  INSERT_POINT_ANGLES,
  InsertCatalogOption,
  genericSmallHolders,
  TOOL_CATALOG,
} from '../data/presets';
import {
  CamOperation,
  InsertShapeCode,
  IsoTool,
  ToolCategory,
} from '../types/cam';
import { computeTool2DGeometry, roundPolygonCorners, Vec2D } from '../utils/toolGeometry';
import { NumericInput } from './NumericInput';
import { formatDisplayLen, lenUnitLabel, type UnitSystem } from '../utils/units';
import { formatStationTCode, TurretDiskWidget } from './TurretDiskWidget';

export type WizardRoleKey =
  | 'face'
  | 'odRough'
  | 'odFinish'
  | 'drill'
  | 'bore'
  | 'groove'
  | 'thread'
  | 'partOff';

export interface WizardToolRoleItem {
  key: WizardRoleKey;
  label: string;
  shortLabel: string;
  hint: string;
  active: boolean;
  value: string;
  onChange: (toolId: string) => void;
  recommendedPred: (t: IsoTool) => boolean;
  catalogCats: ToolCategory[];
}

export type WizardToolSubStep = 'INSERT' | 'HOLDER' | 'STATION';

type ShapeFilterKey = 'RECOMMENDED' | 'ALL' | InsertShapeCode;

const SHAPE_META: Record<
  InsertShapeCode,
  { short: string; name: string; angleLabel: string }
> = {
  C: { short: 'C · 80°', name: '80° Rhombic', angleLabel: '80°' },
  D: { short: 'D · 55°', name: '55° Rhombic', angleLabel: '55°' },
  V: { short: 'V · 35°', name: '35° Profiling', angleLabel: '35°' },
  W: { short: 'W · 80°', name: '80° Trigon', angleLabel: '80° (6-Edge)' },
  T: { short: 'T · 60°', name: '60° Triangle', angleLabel: '60°' },
  S: { short: 'S · 90°', name: '90° Square', angleLabel: '90°' },
  R: { short: 'R · Rnd', name: 'Round Button', angleLabel: 'Full R' },
  G: { short: 'G · Grv', name: 'Groove / Part', angleLabel: 'Slot' },
  TH: { short: 'TH · Thd', name: 'Thread Laydown', angleLabel: '60°/55°' },
  DR: { short: 'DR · Drl', name: 'Axial Drill', angleLabel: '140°/60°' },
};

function isInsertRecommendedForRole(
  ins: InsertCatalogOption,
  roleKey: WizardRoleKey,
  materialIsoGroup: 'P' | 'M' | 'K' | 'N' | 'S'
): { matchesRole: boolean; bestMatch: boolean; tag: string } {
  const isUDrillInsert = ins.code.startsWith('WCMX');
  const isFaceGrooveInsert = ins.code.startsWith('N123F');
  const isPartingBladeInsert = ins.code.startsWith('N123G') || ins.code.startsWith('N123E');
  const isInternalThread = ins.code.includes('IR ') || ins.code.includes('IL ');
  const isAlumGrade = ins.grade === 'H13A' && !ins.code.includes('CENTER DRILL');

  switch (roleKey) {
    case 'face': {
      if (isUDrillInsert) return { matchesRole: false, bestMatch: false, tag: 'U-Drill' };
      const matches = ['C', 'W', 'S', 'D', 'T'].includes(ins.shape);
      const best =
        (ins.shape === 'C' || ins.shape === 'W') &&
        (materialIsoGroup === 'N' ? isAlumGrade || ins.nr <= 0.8 : ins.nr >= 0.8);
      return {
        matchesRole: matches,
        bestMatch: best,
        tag: ins.shape === 'C' || ins.shape === 'W' ? 'Rigid Face/Rough' : 'General Face',
      };
    }
    case 'odRough': {
      if (isUDrillInsert) return { matchesRole: false, bestMatch: false, tag: 'U-Drill' };
      const matches = ['C', 'W', 'S', 'D', 'T', 'R'].includes(ins.shape);
      const best =
        materialIsoGroup === 'N'
          ? ins.code.startsWith('CCGT') || ins.code.startsWith('CNMG 120408')
          : ins.code.startsWith('CNMG 120408') ||
            ins.code.startsWith('CNMG 120412') ||
            ins.code.startsWith('WNMG 080408');
      return {
        matchesRole: matches,
        bestMatch: best,
        tag:
          ins.nr >= 1.2
            ? 'Heavy Stock'
            : ins.nr >= 0.8
            ? 'Bulk Roughing'
            : 'Light Roughing',
      };
    }
    case 'odFinish': {
      if (isUDrillInsert) return { matchesRole: false, bestMatch: false, tag: 'U-Drill' };
      const matches = ['V', 'D', 'C', 'T', 'R', 'W'].includes(ins.shape);
      const best =
        materialIsoGroup === 'N'
          ? ins.code.startsWith('VCGT') || ins.code.startsWith('CCGT')
          : (ins.shape === 'V' || ins.shape === 'D') && ins.nr <= 0.4;
      return {
        matchesRole: matches,
        bestMatch: best,
        tag:
          ins.shape === 'V'
            ? 'Fine Undercut/Finish'
            : ins.shape === 'D'
            ? '55° Profile Finish'
            : ins.shape === 'R'
            ? 'Contoured Sweep'
            : 'Semi-Finish',
      };
    }
    case 'drill': {
      const matches = ins.shape === 'DR' || isUDrillInsert;
      const best =
        ins.code.startsWith('CORODRILL') ||
        ins.code.startsWith('WCMX 050308') ||
        ins.code.startsWith('CARBIDE DRILL Ø14');
      return {
        matchesRole: matches,
        bestMatch: best,
        tag: isUDrillInsert
          ? 'Indexable U-Drill'
          : ins.code.includes('CENTER DRILL')
          ? '60° Spot/Center'
          : 'Solid Carbide Drill',
      };
    }
    case 'bore': {
      if (isUDrillInsert) return { matchesRole: false, bestMatch: false, tag: 'U-Drill' };
      const isPositiveSmall =
        ins.reliefAngle !== 'N' &&
        ['C', 'D', 'V', 'T'].includes(ins.shape) &&
        ins.ic <= 10.0;
      const matches =
        isPositiveSmall ||
        ins.code.startsWith('MGMN') ||
        isInternalThread;
      const best =
        ins.code.startsWith('CCMT 09') ||
        ins.code.startsWith('CCMT 06') ||
        ins.code.startsWith('CCMT 04') ||
        ins.code.startsWith('CPGT 05') ||
        ins.code.startsWith('DCMT 05') ||
        ins.code.startsWith('DCMT 07') ||
        ins.code.startsWith('DCMT 11') ||
        ins.code.startsWith('VBMT 11') ||
        ins.code.startsWith('TPGH 08') ||
        ins.code.startsWith('TPMT 09');
      return {
        matchesRole: matches,
        bestMatch: best,
        tag: isInternalThread
          ? 'ID Thread'
          : ins.shape === 'G'
          ? 'ID Groove'
          : ins.ic <= 5.6
          ? 'Micro Bore (Ø6–8)'
          : 'Positive Clearance Bore',
      };
    }
    case 'groove': {
      const matches = ins.shape === 'G' && !isFaceGrooveInsert;
      const best = ins.code === 'MGMN 300-M' || ins.code === 'MGMN 200-G';
      return {
        matchesRole: matches,
        bestMatch: best,
        tag: isPartingBladeInsert ? 'Deep Groove / Cutoff' : `${ins.ic.toFixed(1)}mm Radial Groove`,
      };
    }
    case 'partOff': {
      const matches = ins.shape === 'G' && !isFaceGrooveInsert;
      const best = isPartingBladeInsert || ins.code === 'MGMN 300-M';
      return {
        matchesRole: matches,
        bestMatch: best,
        tag: isPartingBladeInsert
          ? `${ins.ic.toFixed(1)}mm Parting Blade`
          : `${ins.ic.toFixed(1)}mm Cutoff/Groove`,
      };
    }
    case 'thread': {
      const matches = ins.shape === 'TH' && !isInternalThread;
      const best = ins.code === '16ER AG60' || ins.code === '16ER 1.5ISO';
      return {
        matchesRole: matches,
        bestMatch: best,
        tag: ins.code.includes('G55')
          ? '55° BSP/Whitworth'
          : ins.code.includes('EL')
          ? 'Left-Hand Thread'
          : '60° ISO Metric/UN',
      };
    }
  }
}

export interface HolderCandidate {
  idKey: string;
  category: ToolCategory;
  holder: string;
  name: string;
  hand: 'R' | 'L' | 'N';
  kr: number;
  shank: number;
  tip: number;
  reason: string;
  recommended: boolean;
  boreFits?: boolean;
  drillLength?: number;
  drillType?: 'TWIST' | 'CENTER' | 'U_DRILL' | 'TAP';
  centerDrillPilotDia?: number;
  centerDrillAngleDeg?: number;
  uDrillInsertIc?: number;
  uDrillFlangeDia?: number;
  uDrillPointAngleDeg?: number;
}

/**
 * Given a selected insert and wizard operation role, synthesize ranked compatible ISO holders
 * (and pick #1 automatically when the user clicks an insert).
 */
export function buildCompatibleHoldersForInsert(
  ins: InsertCatalogOption,
  roleKey: WizardRoleKey,
  holeDiaMm: number,
  units: UnitSystem = 'MM'
): HolderCandidate[] {
  const standard = buildStandardHoldersForInsert(ins, roleKey, holeDiaMm, units);
  if (roleKey === 'bore' || roleKey === 'drill') return standard;
  const categories = new Set(standard.map((holder) => holder.category));
  const generic = genericSmallHolders(ins)
    .filter((holder) => categories.has(holder.category))
    .map((holder): HolderCandidate => ({
      idKey: holder.holder,
      category: holder.category,
      holder: holder.holder,
      name: holder.name,
      hand: holder.hand || 'R',
      kr: holder.kr,
      shank: holder.shank,
      tip: holder.tip,
      reason: 'Schematic only — verify insert pocket, hand, dimensions and clearance with the manufacturer',
      recommended: false,
    }));
  return [...standard, ...generic];
}

function buildStandardHoldersForInsert(
  ins: InsertCatalogOption,
  roleKey: WizardRoleKey,
  holeDiaMm: number,
  units: UnitSystem = 'MM'
): HolderCandidate[] {
  const fmtLen = (mm: number) => `${formatDisplayLen(mm, units)}${lenUnitLabel(units)}`;
  const isPositive = ins.reliefAngle !== 'N';
  const isUDrillInsert = ins.code.startsWith('WCMX');

  // 1. Drilling & Indexable U-Drills
  if (roleKey === 'drill' || ins.shape === 'DR' || isUDrillInsert) {
    if (isUDrillInsert) {
      const targetDrillDia =
        ins.code.includes('0402')
          ? Math.max(20, Math.min(23.5, holeDiaMm || 20))
          : ins.code.includes('0503')
          ? Math.max(24, Math.min(30, holeDiaMm || 25))
          : ins.code.includes('06T3')
          ? Math.max(31, Math.min(40, holeDiaMm || 32))
          : Math.max(42, holeDiaMm || 42);
      const nomDia = Math.round(targetDrillDia);
      const shankDia = nomDia <= 26 ? 25 : nomDia <= 36 ? 32 : 40;
      return [
        {
          idKey: `udrill_3d_${nomDia}`,
          category: 'DRILL',
          holder: `WC${nomDia}-3D-C${shankDia}`,
          name: `Indexable U-Drill Ø${nomDia} × 3D (${ins.code})`,
          hand: 'N',
          kr: 90,
          shank: shankDia,
          tip: 7,
          reason: `Matched 3×D coolant-thru indexable U-drill body for ${ins.code} trigon pockets`,
          recommended: true,
          drillLength: nomDia * 3,
          drillType: 'U_DRILL',
          uDrillInsertIc: ins.ic,
          uDrillFlangeDia: shankDia + 9,
          uDrillPointAngleDeg: 140,
        },
        {
          idKey: `udrill_4d_${nomDia}`,
          category: 'DRILL',
          holder: `WC${nomDia}-4D-C${shankDia}`,
          name: `Indexable U-Drill Ø${nomDia} × 4D Deep (${ins.code})`,
          hand: 'N',
          kr: 90,
          shank: shankDia,
          tip: 7,
          reason: `Extended 4×D reach U-drill body for deeper through-holes`,
          recommended: false,
          drillLength: nomDia * 4,
          drillType: 'U_DRILL',
          uDrillInsertIc: ins.ic,
          uDrillFlangeDia: shankDia + 9,
          uDrillPointAngleDeg: 140,
        },
      ];
    }

    const isCenter = ins.code.includes('CENTER DRILL');
    const dLen = isCenter ? 50 : Math.max(55, Math.round(ins.ic * 5.2));
    return [
      {
        idKey: `er32_${ins.code}`,
        category: 'DRILL',
        holder: 'ER32 Collet Chuck',
        name: isCenter
          ? `Combined Center Drill #4 (60°)`
          : `Solid Carbide Drill Ø${ins.ic}mm (ER32)`,
        hand: 'N',
        kr: 90,
        shank: 20,
        tip: 7,
        reason: 'Concentric ER32 turret collet chuck aligned on spindle centerline X0',
        recommended: true,
        drillLength: dLen,
        drillType: isCenter ? 'CENTER' : 'TWIST',
        centerDrillPilotDia: isCenter ? 3.15 : undefined,
        centerDrillAngleDeg: isCenter ? 60 : undefined,
      },
      {
        idKey: `weldon_${ins.code}`,
        category: 'DRILL',
        holder: 'VDI/BMT Side-Lock Ø25',
        name: isCenter
          ? `Center Drill #4 (Rigid Sleeve)`
          : `Carbide Drill Ø${ins.ic}mm (Hydraulic Chuck)`,
        hand: 'N',
        kr: 90,
        shank: 25,
        tip: 7,
        reason: 'High-rigidity hydraulic / Weldon axial turret holder',
        recommended: false,
        drillLength: dLen,
        drillType: isCenter ? 'CENTER' : 'TWIST',
        centerDrillPilotDia: isCenter ? 3.15 : undefined,
        centerDrillAngleDeg: isCenter ? 60 : undefined,
      },
    ];
  }

  // 2. Internal Boring Bars (ID_BORE)
  if (roleKey === 'bore' || ins.code.includes('IR ') || ins.code.includes('IL ')) {
    if (ins.shape === 'TH') {
      const isLh = ins.code.includes('IL ');
      const is08 = ins.code.startsWith('08');
      const is11 = ins.code.startsWith('11');
      const is22 = ins.code.startsWith('22');
      const effectiveHole = holeDiaMm > 4 ? holeDiaMm : 22;
      const thBars = [
        {
          idKey: isLh ? 'snl_08' : 'snr_08',
          holder: isLh ? 'SNL 0008 K08' : 'SNR 0008 K08',
          shank: 8,
          minBore: 10,
          name: `ID Mini Threading Bar Ø8 (${isLh ? 'LH' : 'RH'})`,
          reason: `Mini Ø8mm laydown threading bar for 08 inserts (Ø10mm+ bores)`,
          matchIc: is08,
        },
        {
          idKey: isLh ? 'snl_10' : 'snr_10',
          holder: isLh ? 'SNL 0010 K11' : 'SNR 0010 K11',
          shank: 10,
          minBore: 12,
          name: `ID Threading Bar Ø10 (${isLh ? 'LH' : 'RH'})`,
          reason: `Ø10mm laydown threading bar for 11 inserts (Ø12mm+ bores)`,
          matchIc: is11,
        },
        {
          idKey: isLh ? 'snl_12' : 'snr_12',
          holder: isLh ? 'SNL 0012 K11' : 'SNR 0012 K11',
          shank: 12,
          minBore: 15,
          name: `ID Threading Bar Ø12 (${isLh ? 'LH' : 'RH'})`,
          reason: 'Ø12mm laydown threading bar for 11 inserts (Ø15mm+ bores)',
          matchIc: false,
        },
        {
          idKey: isLh ? 'snl_16' : 'snr_16',
          holder: isLh ? 'SNL 0016 M16' : 'SNR 0016 M16',
          shank: 16,
          minBore: 19,
          name: `ID Threading Bar Ø16 (${isLh ? 'LH' : 'RH'})`,
          reason: `Ø16mm laydown threading bar for ${ins.code} (Ø19mm+ bores)`,
          matchIc: !is08 && !is11 && !is22,
        },
        {
          idKey: isLh ? 'snl_25' : 'snr_25',
          holder: isLh ? 'SNL 0025 R22' : 'SNR 0025 R22',
          shank: 25,
          minBore: 29,
          name: `ID Coarse-Pitch Threading Bar Ø25 (${isLh ? 'LH' : 'RH'})`,
          reason: `Ø25mm laydown threading bar for 22 inserts (Ø29mm+ bores)`,
          matchIc: is22,
        },
      ];
      const fittingTh = thBars.filter((b) => b.minBore <= effectiveHole);
      const idealThShank =
        thBars.find((b) => b.matchIc && b.minBore <= effectiveHole)?.shank ??
        (fittingTh.length > 0 ? fittingTh[fittingTh.length - 1].shank : thBars[0].shank);

      const list: HolderCandidate[] = thBars.map((b) => ({
        idKey: b.idKey,
        category: 'ID_BORE',
        holder: b.holder,
        name: b.name,
        hand: isLh ? 'L' : 'R',
        kr: 90,
        shank: b.shank,
        tip: isLh ? 1 : 2,
        reason: b.reason,
        recommended: b.shank === idealThShank,
        boreFits: holeDiaMm <= 0 || b.minBore <= holeDiaMm,
      }));
      list.sort((a, b) => Number(b.recommended) - Number(a.recommended));
      return list;
    }

    if (ins.shape === 'G') {
      const wTag = ins.ic < 1.9 ? '1.5' : String(Math.max(2, Math.round(ins.ic)));
      const effectiveHole = holeDiaMm > 4 ? holeDiaMm : 22;
      const grvBars = [
        { shank: 8, code: `MGIVR 2008-${wTag}`, label: 'Micro' },
        { shank: 10, code: `MGIVR 2010-${wTag}`, label: 'Small' },
        { shank: 16, code: `MGIVR 2016-${wTag}`, label: 'Standard' },
      ];
      const fittingGrv = grvBars.filter((b) => b.shank <= effectiveHole - 1.8);
      const idealGrvShank =
        fittingGrv.length > 0 ? fittingGrv[fittingGrv.length - 1].shank : grvBars[0].shank;

      const candidates: HolderCandidate[] = [
        ...grvBars.map((b) => ({
          idKey: `mgivr_${b.shank}_${wTag}`,
          category: 'ID_BORE' as const,
          holder: b.code,
          name: `ID ${b.label} Grooving Bar Ø${b.shank} (${ins.ic.toFixed(1)}mm RH)`,
          hand: 'R' as const,
          kr: 90,
          shank: b.shank,
          tip: 6,
          reason: `Matched ${ins.ic.toFixed(1)}mm pocket Ø${b.shank}mm internal grooving bar`,
          recommended: b.shank === idealGrvShank,
          boreFits: holeDiaMm <= 0 || b.shank <= holeDiaMm - 1.5,
        })),
        {
          idKey: `mgivl_16_${wTag}`,
          category: 'ID_BORE',
          holder: `MGIVL 2016-${wTag}`,
          name: `ID Grooving Bar Ø16 (${ins.ic.toFixed(1)}mm LH)`,
          hand: 'L',
          kr: 90,
          shank: 16,
          tip: 1,
          reason: 'Left-hand internal grooving bar',
          recommended: false,
          boreFits: holeDiaMm <= 0 || 16 <= holeDiaMm - 1.5,
        },
      ];
      candidates.sort((a, b) => Number(b.recommended) - Number(a.recommended));
      return candidates;
    }

    // Standard ID Turning/Boring bars sized intelligently against holeDiaMm!
    const shapeCode =
      ins.shape === 'C'
        ? 'SCLCR'
        : ins.shape === 'D'
        ? 'SDUCR'
        : ins.shape === 'V'
        ? 'SVUCR'
        : ins.reliefAngle === 'P'
        ? 'STUPR'
        : 'STFCR';
    const krVal = ins.shape === 'C' ? 95 : ins.shape === 'T' ? 91 : 93;
    const barSizes = [
      {
        shank: 6,
        prefix: ins.shape === 'T' ? 'E06H' : 'S06H',
        minHole: 7.5,
        icTag: ins.shape === 'T' ? '08' : ins.shape === 'D' ? '05' : '04',
        matNote: 'Carbide Core Micro-Bore',
      },
      {
        shank: 8,
        prefix: 'S08K',
        minHole: 9.8,
        icTag: ins.shape === 'T' ? '09' : ins.shape === 'D' ? '07' : '06',
        matNote: 'Carbide Core Small-Bore',
      },
      {
        shank: 10,
        prefix: 'S10K',
        minHole: 12.0,
        icTag: ins.shape === 'D' ? '07' : ins.shape === 'V' || ins.shape === 'T' ? '11' : '06',
        matNote: 'Small-Bore Finish',
      },
      {
        shank: 12,
        prefix: 'S12M',
        minHole: 14.5,
        icTag: ins.shape === 'C' ? '06' : '07',
        matNote: 'Standard Medium-Small Bore',
      },
      {
        shank: 16,
        prefix: 'S16Q',
        minHole: 19.0,
        icTag: ins.shape === 'D' ? '07' : ins.shape === 'V' || ins.shape === 'T' ? '11' : '09',
        matNote: 'Rigid General Purpose Bore',
      },
      {
        shank: 20,
        prefix: 'S20R',
        minHole: 23.5,
        icTag: ins.shape === 'C' ? '09' : '11',
        matNote: 'Heavy Duty Stiff Boring Bar',
      },
    ];

    // Pick largest bar that safely fits inside holeDiaMm (with >= 1.8mm diametral/chip clearance)
    const effectiveHole = holeDiaMm > 4 ? holeDiaMm : 22;
    const fittingBars = barSizes.filter((b) => b.shank <= effectiveHole - 1.8);
    const idealShank =
      fittingBars.length > 0
        ? fittingBars[fittingBars.length - 1].shank
        : barSizes[0].shank;

    const list: HolderCandidate[] = barSizes.map((b) => {
      const fits = b.shank <= effectiveHole - 1.5;
      const isIdeal = b.shank === idealShank;
      return {
        idKey: `id_${b.prefix}_${shapeCode}`,
        category: 'ID_BORE',
        holder: `${b.prefix}-${shapeCode} ${b.icTag}`,
        name: `ID Boring Bar Ø${b.shank} (${SHAPE_META[ins.shape].angleLabel} RH)`,
        hand: 'R',
        kr: krVal,
        shank: b.shank,
        tip: 2,
        reason: isIdeal
          ? `Best rigidity that clears Ø${fmtLen(effectiveHole)} bore (${b.matNote})`
          : fits
          ? `Clears Ø${fmtLen(effectiveHole)} bore (${b.matNote})`
          : `Requires min Ø${fmtLen(b.minHole)} pilot hole`,
        recommended: isIdeal,
        boreFits: fits,
      };
    });

    // Put recommended bar first
    list.sort((a, b) => Number(b.recommended) - Number(a.recommended));
    return list;
  }

  // 3. Threading (External OD) — SER/SEL laydown holders sized to the insert (11 / 16 / 22)
  if (roleKey === 'thread' || ins.shape === 'TH') {
    const isLh = ins.code.includes('EL');
    const size = ins.code.startsWith('11') ? 11 : ins.code.startsWith('22') ? 22 : 16;
    if (isLh) {
      const lhHolder = size === 11 ? 'SEL 1616 H11' : size === 22 ? 'SEL 2525 M22' : 'SEL 2525 M16';
      const lhShank = size === 11 ? 16 : 25;
      return [
        {
          idKey: `sel_${lhShank}_${size}`,
          category: 'THREAD',
          holder: lhHolder,
          name: `OD Threading Holder ${lhShank}×${lhShank} (LH)`,
          hand: 'L',
          kr: 90,
          shank: lhShank,
          tip: 4,
          reason: `Matched Left-Hand laydown holder for ${ins.code}`,
          recommended: true,
        },
      ];
    }
    const rhHolders = size === 11
      ? [{ code: 'SER 1616 H11', shank: 16 }, { code: 'SER 2020 K11', shank: 20 }]
      : size === 22
      ? [{ code: 'SER 2525 M22', shank: 25 }, { code: 'SER 3232 P22', shank: 32 }]
      : [{ code: 'SER 2525 M16', shank: 25 }, { code: 'SER 2020 K16', shank: 20 }];
    return rhHolders.map((h, idx) => ({
      idKey: `ser_${h.shank}_${size}`,
      category: 'THREAD',
      holder: h.code,
      name: `OD Threading Holder ${h.shank}×${h.shank} (RH)`,
      hand: 'R',
      kr: 90,
      shank: h.shank,
      tip: 3,
      reason: idx === 0
        ? `Standard Right-Hand laydown holder for ${ins.code}`
        : `Alternative ${h.shank}mm square shank laydown holder for ${size} size inserts`,
      recommended: idx === 0,
    }));
  }

  // 4. Grooving & Part-Off
  if (roleKey === 'groove' || roleKey === 'partOff' || ins.shape === 'G') {
    if (ins.code.startsWith('N123F')) {
      return [
        {
          idKey: 'rf123f20',
          category: 'FACE_GROOVE',
          holder: 'RF123F20-2525B',
          name: `Axial Face Grooving Holder (${ins.ic.toFixed(1)}mm RH)`,
          hand: 'R',
          kr: 90,
          shank: 25,
          tip: 3,
          reason: 'Curved axial support blade for face grooving',
          recommended: true,
        },
      ];
    }

    const wInt = Math.max(2, Math.round(ins.ic));
    const isBladeInsert = ins.code.startsWith('N123G') || ins.code.startsWith('N123E');
    const bladeCandidate: HolderCandidate = {
      idKey: `rf123_${wInt}`,
      category: 'GROOVE',
      holder: wInt <= 2 ? 'RF123E15-2525B' : 'RF123G20-2525B',
      name: `Reinforced Parting / Cutoff Blade ${ins.ic.toFixed(1)}mm (RH · Inverted M03)`,
      hand: 'R',
      kr: 90,
      shank: 25,
      tip: 8,
      reason:
        roleKey === 'partOff'
          ? `Standard slant-bed rear-turret RH blade (chuck-side flush, M03 CW) matched to ${ins.ic.toFixed(1)}mm kerf`
          : `High-depth radial RH blade holder for ${ins.ic.toFixed(1)}mm seat`,
      recommended: roleKey === 'partOff' || isBladeInsert,
    };

    const mgehrCandidate: HolderCandidate = {
      idKey: `mgehr_2525_${wInt}`,
      category: 'GROOVE',
      holder: `MGEHR 2525-${wInt}`,
      name: `Integral OD Grooving Holder ${ins.ic.toFixed(1)}mm (RH · Inverted M03)`,
      hand: 'R',
      kr: 90,
      shank: 25,
      tip: 8,
      reason: `Rigid integral 25×25 RH grooving seat (inverted M03) matched to ${ins.ic.toFixed(1)}mm insert width`,
      recommended: roleKey !== 'partOff' && !isBladeInsert,
    };

    const mgehnCandidate: HolderCandidate = {
      idKey: `mgehn_2525_${wInt}`,
      category: 'GROOVE',
      holder: `MGEHN 2525-${wInt}`,
      name: `Straight Centered Groove Holder ${ins.ic.toFixed(1)}mm (Neutral)`,
      hand: 'N',
      kr: 90,
      shank: 25,
      tip: 8,
      reason: 'Symmetric clearance on both left and right groove walls',
      recommended: false,
    };

    const lf123Candidate: HolderCandidate = {
      idKey: `lf123_${wInt}`,
      category: 'GROOVE',
      holder: wInt <= 2 ? 'LF123E15-2525B' : 'LF123G20-2525B',
      name: `Left-Hand Parting / Groove Blade ${ins.ic.toFixed(1)}mm (LH)`,
      hand: 'L',
      kr: 90,
      shank: 25,
      tip: 8,
      reason: 'Left-hand blade for tailstock/sub-spindle side clearance or M04 face-up parting',
      recommended: false,
    };

    const mgehlCandidate: HolderCandidate = {
      idKey: `mgehl_2525_${wInt}`,
      category: 'GROOVE',
      holder: `MGEHL 2525-${wInt}`,
      name: `Left-Hand OD Groove Holder ${ins.ic.toFixed(1)}mm (LH)`,
      hand: 'L',
      kr: 90,
      shank: 25,
      tip: 8,
      reason: 'Left-hand offset shoulder clearance near tailstock',
      recommended: false,
    };

    const list = [bladeCandidate, mgehrCandidate, mgehnCandidate, lf123Candidate, mgehlCandidate];
    list.sort((a, b) => Number(b.recommended) - Number(a.recommended));
    return list;
  }

  // 5. External OD Turning / Facing (Shapes C, W, D, V, T, S, R)
  const clampPrefix = isPositive ? 'S' : ins.shape === 'W' || ins.shape === 'V' ? 'M' : 'P';
  const reliefChar = ins.reliefAngle || 'N';
  const icCode =
    ins.shape === 'C'
      ? isPositive
        ? '09'
        : '12'
      : ins.shape === 'D'
      ? isPositive
        ? '11'
        : '15'
      : ins.shape === 'V'
      ? isPositive
        ? '11'
        : '16'
      : ins.shape === 'W'
      ? '08'
      : ins.shape === 'T'
      ? isPositive
        ? '11'
        : '16'
      : '12';

  const leadLetter =
    ins.shape === 'C' || ins.shape === 'W'
      ? 'L' // 95°
      : ins.shape === 'D' || ins.shape === 'V'
      ? 'J' // 93°
      : ins.shape === 'T'
      ? 'G' // 91°
      : ins.shape === 'S'
      ? 'R' // 75°
      : 'D'; // Round

  const krRh =
    ins.shape === 'C' || ins.shape === 'W'
      ? 95
      : ins.shape === 'D' || ins.shape === 'V'
      ? 93
      : ins.shape === 'T'
      ? 91
      : ins.shape === 'S'
      ? 75
      : 90;

  const neutralLeadLetter =
    ins.shape === 'D' ? 'N' : ins.shape === 'V' ? 'U' : ins.shape === 'T' ? 'N' : 'D';
  const krNeutral =
    ins.shape === 'D'
      ? 63
      : ins.shape === 'V'
      ? 72.5
      : ins.shape === 'T'
      ? 60
      : 90;

  const rhHolderCode =
    ins.shape === 'R'
      ? `SRDCR 2525 M${icCode}`
      : `${clampPrefix}${ins.shape}${leadLetter}${reliefChar}R 2525 M${icCode}`;
  const lhHolderCode =
    ins.shape === 'R'
      ? `SRDCL 2525 M${icCode}`
      : `${clampPrefix}${ins.shape}${leadLetter}${reliefChar}L 2525 M${icCode}`;
  const neutralHolderCode =
    ins.shape === 'R'
      ? `SRDCN 2525 M${icCode}`
      : `${clampPrefix}${ins.shape}${neutralLeadLetter}${reliefChar}N 2525 M${icCode}`;

  const clampDesc = isPositive ? 'Screw-clamp positive' : 'Rigid lock negative';

  const candidates: HolderCandidate[] = [
    {
      idKey: `od_rh_${rhHolderCode}`,
      category: 'OD_TURN',
      holder: rhHolderCode,
      name: `OD ${SHAPE_META[ins.shape].name} Holder (RH, κr ${krRh}°)`,
      hand: 'R',
      kr: krRh,
      shank: 25,
      tip: 3,
      reason: `${clampDesc} RH holder — turns toward chuck (-Z) & faces cleanly`,
      recommended: true,
    },
    {
      idKey: `od_n_${neutralHolderCode}`,
      category: 'OD_TURN',
      holder: neutralHolderCode,
      name: `OD Straight Profiling Holder (Neutral, κr ${krNeutral}°)`,
      hand: 'N',
      kr: krNeutral,
      shank: 25,
      tip: 8,
      reason: 'Symmetric plunge & bidirectional profiling clearance',
      recommended: false,
    },
    {
      idKey: `od_lh_${lhHolderCode}`,
      category: 'OD_TURN',
      holder: lhHolderCode,
      name: `OD Back-Turning Holder (LH, κr ${krRh}°)`,
      hand: 'L',
      kr: krRh,
      shank: 25,
      tip: 4,
      reason: 'Left-hand orientation for cutting away from chuck (+Z) or back shoulders',
      recommended: false,
    },
  ];

  // Also include a compact 20x20mm shank option
  candidates.push({
    idKey: `od_rh20_${rhHolderCode}`,
    category: 'OD_TURN',
    holder: rhHolderCode.replace('2525 M', '2020 K'),
    name: `Compact 20×20mm ${SHAPE_META[ins.shape].name} Holder (RH)`,
    hand: 'R',
    kr: krRh,
    shank: 20,
    tip: 3,
    reason: 'Compact 20mm square shank for smaller turret blocks',
    recommended: false,
  });

  // Check if TOOL_CATALOG has an exact entry with custom geometry metadata
  const catExact = TOOL_CATALOG.find(
    (c) => c.category === 'OD_TURN' && c.shape === ins.shape && c.hand === 'R' && (c.reliefAngle === ins.reliefAngle)
  );
  if (catExact && catExact.holder !== rhHolderCode) {
    candidates[0].holder = catExact.holder;
  }

  return candidates;
}

/**
 * Precision SVG CAD rendering of a single ISO 1832 Carbide Insert or Axial Drill
 */
export const InsertGraphicSvg: React.FC<{
  insert: InsertCatalogOption;
  size?: number;
}> = ({ insert, size = 64 }) => {
  const fillPrimary =
    insert.grade === 'H13A'
      ? '#d4d4d8'
      : insert.grade === 'CBN7015'
      ? '#475569'
      : insert.grade === 'GC1125'
      ? '#f59e0b'
      : '#eab308';
  const strokeEdge =
    insert.grade === 'H13A'
      ? '#f8fafc'
      : insert.grade === 'CBN7015'
      ? '#38bdf8'
      : '#fef08a';
  const breakerStroke =
    insert.grade === 'H13A'
      ? '#71717a'
      : insert.grade === 'CBN7015'
      ? '#94a3b8'
      : '#92400e';

  const cx = 36;
  const cy = 36;
  const nrVisual = Math.max(1.2, Math.min(5.2, insert.nr * 3.2));
  const isPositive = insert.reliefAngle !== 'N';

  const toSvg = (pts: Vec2D[]) =>
    pts.map((p) => `${(cx + p.z).toFixed(1)},${(cy - p.r).toFixed(1)}`).join(' ');

  const renderShape = () => {
    // 1. Axial Drill / Center Drill
    if (insert.shape === 'DR') {
      const isCenter = insert.code.includes('CENTER DRILL');
      if (isCenter) {
        return (
          <g>
            {/* Shank body */}
            <polygon
              points="10,25 36,25 48,31 58,31 62,36 58,41 48,41 36,47 10,47"
              fill="#cbd5e1"
              stroke="#f8fafc"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            <path d="M 18 25 L 28 47 M 28 25 L 38 47" stroke="#64748b" strokeWidth="1.2" />
            <circle cx="62" cy="36" r="2.6" fill="#22c55e" stroke="#ffffff" strokeWidth="0.9" />
          </g>
        );
      }
      const halfDia = Math.max(5.5, Math.min(12.5, insert.ic * 0.58));
      return (
        <g>
          <polygon
            points={`8,${(cy - halfDia).toFixed(1)} 50,${(cy - halfDia).toFixed(1)} 62,${cy} 50,${(
              cy + halfDia
            ).toFixed(1)} 8,${(cy + halfDia).toFixed(1)}`}
            fill={fillPrimary}
            stroke={strokeEdge}
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          {/* Helical flute waves */}
          <path
            d={`M 14 ${(cy - halfDia + 2).toFixed(1)} Q 22 ${cy} 30 ${(cy + halfDia - 2).toFixed(
              1
            )} M 28 ${(cy - halfDia + 2).toFixed(1)} Q 36 ${cy} 44 ${(cy + halfDia - 2).toFixed(1)}`}
            fill="none"
            stroke={breakerStroke}
            strokeWidth="1.5"
          />
          <circle cx="62" cy={cy} r="2.6" fill="#22c55e" stroke="#ffffff" strokeWidth="0.9" />
        </g>
      );
    }

    // 2. Round Button (R)
    if (insert.shape === 'R') {
      const rad = 21;
      return (
        <g>
          <circle
            cx={cx}
            cy={cy}
            r={rad}
            fill={fillPrimary}
            stroke={strokeEdge}
            strokeWidth="1.5"
          />
          <circle
            cx={cx}
            cy={cy}
            r={rad * 0.74}
            fill="none"
            stroke={breakerStroke}
            strokeWidth="1.1"
            strokeDasharray="3 2"
          />
          {insert.grade === 'CBN7015' && (
            <path
              d={`M ${cx - 15} ${cy - 15} A ${rad} ${rad} 0 0 0 ${cx - 15} ${cy + 15}`}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.8"
            />
          )}
          <circle cx={cx} cy={cy} r="5.5" fill="#141517" stroke="#a1a1aa" strokeWidth="1.1" />
          <circle cx={cx - rad} cy={cy} r="2.6" fill="#22c55e" stroke="#ffffff" strokeWidth="0.9" />
        </g>
      );
    }

    // 3. Grooving / Parting Insert (G)
    if (insert.shape === 'G') {
      const halfW = Math.max(4.2, Math.min(8.5, insert.ic * 2.0));
      const isAxialFace = insert.code.startsWith('N123F');
      return (
        <g>
          <rect
            x="11"
            y={cy - halfW}
            width="50"
            height={halfW * 2}
            rx={Math.max(1, insert.nr * 3)}
            fill={fillPrimary}
            stroke={strokeEdge}
            strokeWidth="1.4"
          />
          {/* V-rail & twin chipbreaker pockets */}
          <line
            x1="22"
            y1={cy}
            x2="50"
            y2={cy}
            stroke={breakerStroke}
            strokeWidth="1.5"
          />
          <rect
            x="13.5"
            y={cy - halfW * 0.58}
            width="6.5"
            height={halfW * 1.16}
            rx="1"
            fill="none"
            stroke={breakerStroke}
            strokeWidth="1.1"
          />
          <rect
            x="52"
            y={cy - halfW * 0.58}
            width="6.5"
            height={halfW * 1.16}
            rx="1"
            fill="none"
            stroke={breakerStroke}
            strokeWidth="1.1"
          />
          {isAxialFace && (
            <path
              d={`M 11 ${cy - halfW} Q 6 ${cy} 11 ${cy + halfW}`}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="1.4"
            />
          )}
          <circle
            cx="11.5"
            cy={cy}
            r="2.6"
            fill="#22c55e"
            stroke="#ffffff"
            strokeWidth="0.9"
          />
        </g>
      );
    }

    // 4. Laydown Threading Insert (TH)
    if (insert.shape === 'TH') {
      const R = 24;
      const raw: Vec2D[] = [0, 1, 2].map((k) => {
        const ang = Math.PI + (k * Math.PI * 2) / 3;
        return { z: R * Math.cos(ang), r: R * Math.sin(ang) };
      });
      const rounded = roundPolygonCorners(raw, [0.9, 0.9, 0.9], 5);
      return (
        <g>
          <polygon
            points={toSvg(rounded)}
            fill={fillPrimary}
            stroke={strokeEdge}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          {/* Ground 60° V-profile notches near each tip */}
          <circle
            cx={cx}
            cy={cy}
            r="10"
            fill="none"
            stroke={breakerStroke}
            strokeWidth="1"
            strokeDasharray="2 2"
          />
          <circle cx={cx} cy={cy} r="5.2" fill="#141517" stroke="#a1a1aa" strokeWidth="1.1" />
          <circle
            cx={cx - R + 1}
            cy={cy}
            r="2.6"
            fill="#22c55e"
            stroke="#ffffff"
            strokeWidth="0.9"
          />
        </g>
      );
    }

    // 5. Polygon Turning Inserts: C (80°), D (55°), V (35°), W (Trigon), T (60°), S (90°)
    let rawPts: Vec2D[] = [];
    let radii: number[] = [];
    let tipPt: Vec2D = { z: -22, r: 0 };

    if (insert.shape === 'C' || insert.shape === 'D' || insert.shape === 'V') {
      const deg = INSERT_POINT_ANGLES[insert.shape] || 80;
      const halfRad = ((deg * 0.5) * Math.PI) / 180;
      const span = insert.shape === 'V' ? 27 : insert.shape === 'D' ? 25.5 : 23.5;
      const dz = span * Math.cos(halfRad);
      const dr = span * Math.sin(halfRad);
      // Orient slightly tilted (-12°) like an isometric catalog view with cutting nose at bottom-left
      const rot = (-22 * Math.PI) / 180;
      const base: Vec2D[] = [
        { z: -dz, r: 0 },
        { z: 0, r: dr },
        { z: dz, r: 0 },
        { z: 0, r: -dr },
      ];
      rawPts = base.map((p) => ({
        z: p.z * Math.cos(rot) - p.r * Math.sin(rot),
        r: p.z * Math.sin(rot) + p.r * Math.cos(rot),
      }));
      radii = [nrVisual, 1.8, nrVisual, 1.8];
      tipPt = rawPts[0];
    } else if (insert.shape === 'W') {
      // Exact 80° / 160° 6-vertex ISO Trigon
      const rTip = 24.5;
      const rMid = rTip * 0.6527;
      const rot = Math.PI + (-18 * Math.PI) / 180;
      for (let i = 0; i < 6; i++) {
        const ang = rot + (i * Math.PI) / 3;
        const rad = i % 2 === 0 ? rTip : rMid;
        rawPts.push({ z: rad * Math.cos(ang), r: rad * Math.sin(ang) });
        radii.push(i % 2 === 0 ? nrVisual : 1.2);
      }
      tipPt = rawPts[0];
    } else if (insert.shape === 'T') {
      const rTip = 25.5;
      const rot = Math.PI + (-15 * Math.PI) / 180;
      for (let i = 0; i < 3; i++) {
        const ang = rot + (i * Math.PI * 2) / 3;
        rawPts.push({ z: rTip * Math.cos(ang), r: rTip * Math.sin(ang) });
        radii.push(nrVisual);
      }
      tipPt = rawPts[0];
    } else {
      // S - 90° Square
      const rTip = 23.5;
      const rot = Math.PI + (-12 * Math.PI) / 180;
      for (let i = 0; i < 4; i++) {
        const ang = rot + (i * Math.PI) / 2;
        rawPts.push({ z: rTip * Math.cos(ang), r: rTip * Math.sin(ang) });
        radii.push(nrVisual);
      }
      tipPt = rawPts[0];
    }

    const outerRounded = roundPolygonCorners(rawPts, radii, 6);
    const innerRounded = outerRounded.map((p) => ({ z: p.z * 0.72, r: p.r * 0.72 }));

    return (
      <g>
        <polygon
          points={toSvg(outerRounded)}
          fill={fillPrimary}
          stroke={strokeEdge}
          strokeWidth="1.45"
          strokeLinejoin="round"
        />
        {/* Molded chipbreaker land */}
        <polygon
          points={toSvg(innerRounded)}
          fill="none"
          stroke={breakerStroke}
          strokeWidth="1.05"
        />
        {/* Clamping hole (countersunk ring for positive screw-clamp inserts) */}
        {isPositive && (
          <circle
            cx={cx}
            cy={cy}
            r="7.4"
            fill="none"
            stroke={breakerStroke}
            strokeWidth="0.9"
          />
        )}
        <circle cx={cx} cy={cy} r="5.1" fill="#141517" stroke="#a1a1aa" strokeWidth="1.1" />
        {/* Active cutting nose corner */}
        <circle
          cx={cx + tipPt.z * 0.88}
          cy={cy - tipPt.r * 0.88}
          r="2.6"
          fill="#22c55e"
          stroke="#ffffff"
          strokeWidth="0.9"
        />
      </g>
    );
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 72 72"
      className="block shrink-0 select-none bg-tc-s00 border border-tc-b1 rounded-xs"
      aria-hidden="true"
    >
      {/* Subtle crosshairs */}
      <line x1="6" y1="36" x2="66" y2="36" stroke="#1e2026" strokeWidth="0.8" />
      <line x1="36" y1="6" x2="36" y2="66" stroke="#1e2026" strokeWidth="0.8" />
      {renderShape()}
    </svg>
  );
};

/**
 * Compact SVG Assembly Preview of a Candidate Holder + Selected Insert
 */
const HolderMiniPreviewSvg: React.FC<{
  candidate: HolderCandidate;
  insert: InsertCatalogOption;
}> = ({ candidate, insert }) => {
  const previewTool: IsoTool = useMemo(
    () => ({
      id: 'preview',
      station: 1,
      offsetNumber: 0,
      toolbox: 'Preview',
      category: candidate.category,
      holder: candidate.holder,
      insert: insert.code,
      name: candidate.name,
      shape: insert.shape,
      kr: candidate.kr,
      nr: insert.nr,
      ic:
        candidate.drillType === 'U_DRILL'
          ? Number(candidate.holder.match(/WC(\d+)/)?.[1] || 25)
          : insert.ic,
      shank: candidate.shank,
      tip: candidate.tip,
      grade: insert.grade,
      hand: candidate.hand,
      reliefAngle: insert.reliefAngle,
      drillLength: candidate.drillLength,
      drillType: candidate.drillType,
      centerDrillPilotDia: candidate.centerDrillPilotDia,
      centerDrillAngleDeg: candidate.centerDrillAngleDeg,
      uDrillInsertIc: candidate.uDrillInsertIc,
      uDrillFlangeDia: candidate.uDrillFlangeDia,
      uDrillPointAngleDeg: candidate.uDrillPointAngleDeg,
    }),
    [candidate, insert]
  );

  const isInternal = previewTool.category === 'ID_BORE';
  const isDrill = previewTool.category === 'DRILL' || previewTool.shape === 'DR';
  const isLeft = previewTool.hand === 'L' && previewTool.category !== 'FACE_GROOVE';
  const isNeutral = previewTool.hand === 'N';

  const tx = isDrill ? 18 : isInternal ? (isLeft ? 88 : 24) : isLeft ? 86 : isNeutral ? 56 : 38;
  const ty = isDrill ? 34 : isInternal ? 17 : 54;
  const scale = isDrill ? 0.62 : isInternal ? 0.68 : 0.72;

  const geom = useMemo(() => computeTool2DGeometry(previewTool, scale), [previewTool, scale]);
  const toPts = (pts: Vec2D[]) =>
    pts.map((p) => `${(tx + p.z).toFixed(1)},${(ty - p.r).toFixed(1)}`).join(' ');

  const insFill =
    insert.grade === 'H13A' ? '#d4d4d8' : insert.grade === 'CBN7015' ? '#38bdf8' : '#eab308';

  return (
    <svg
      width="112"
      height="68"
      viewBox="0 0 112 68"
      className="block shrink-0 bg-tc-s00 border border-tc-b1 rounded-xs select-none"
      aria-hidden="true"
    >
      <line
        x1="4"
        y1={ty}
        x2="108"
        y2={ty}
        stroke="#2f323a"
        strokeWidth="0.9"
        strokeDasharray="3 2"
      />
      <polygon
        points={toPts(geom.holderPolygon)}
        fill="#2b2d33"
        stroke="#71717a"
        strokeWidth="1.15"
        strokeLinejoin="round"
      />
      <polygon
        points={toPts(geom.insertPolygon)}
        fill={insFill}
        stroke="#fef08a"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {geom.extraInsertPolygons?.map((ep, idx) => (
        <polygon
          key={idx}
          points={toPts(ep)}
          fill={insFill}
          stroke="#fef08a"
          strokeWidth="1"
          strokeLinejoin="round"
        />
      ))}
      <circle cx={tx} cy={ty} r="2.3" fill="#22c55e" stroke="#ffffff" strokeWidth="0.7" />
    </svg>
  );
};

interface WizardToolConfiguratorProps {
  roles: WizardToolRoleItem[];
  selectedRoleKey: WizardRoleKey;
  onSelectRoleKey: (key: WizardRoleKey) => void;
  wizardTools: IsoTool[];
  setWizardTools: React.Dispatch<React.SetStateAction<IsoTool[]>>;
  updateWizardTool: (toolId: string, patch: Partial<IsoTool>) => void;
  generatedOps: CamOperation[];
  units: 'MM' | 'INCH';
  tDigits: '4' | '5';
  materialIsoGroup: 'P' | 'M' | 'K' | 'N' | 'S';
  holeDiaMm: number;
  showAllToolRoles: boolean;
  onToggleShowAllToolRoles: (val: boolean) => void;
  onResetRecommended: () => void;
  onAdvanceWizardStep?: () => void;
}

export const WizardToolConfigurator: React.FC<WizardToolConfiguratorProps> = ({
  roles,
  selectedRoleKey,
  onSelectRoleKey,
  wizardTools,
  setWizardTools,
  updateWizardTool,
  generatedOps,
  units,
  tDigits,
  materialIsoGroup,
  holeDiaMm,
  showAllToolRoles,
  onToggleShowAllToolRoles,
  onResetRecommended,
  onAdvanceWizardStep,
}) => {
  const [viewMode, setViewMode] = useState<'GUIDED' | 'SUMMARY'>('GUIDED');
  const [subStep, setSubStep] = useState<WizardToolSubStep>('INSERT');
  const [shapeFilter, setShapeFilter] = useState<ShapeFilterKey>('RECOMMENDED');
  const [turretSize, setTurretSize] = useState<8 | 12>(8);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const lenScale = units === 'INCH' ? 1 / 25.4 : 1;
  const uLen = units === 'INCH' ? 'in' : 'mm';

  const visibleRoles = useMemo(
    () => roles.filter((r) => showAllToolRoles || r.active),
    [roles, showAllToolRoles]
  );

  const activeRole =
    visibleRoles.find((r) => r.key === selectedRoleKey) ||
    visibleRoles[0] ||
    roles[0];

  const activeRoleIdx = visibleRoles.findIndex((r) => r.key === activeRole?.key);
  const nextRole =
    activeRoleIdx >= 0 && activeRoleIdx < visibleRoles.length - 1
      ? visibleRoles[activeRoleIdx + 1]
      : null;

  const selectedTool = useMemo(
    () => wizardTools.find((t) => t.id === activeRole?.value) || wizardTools[0],
    [wizardTools, activeRole]
  );

  // Determine which active roles share this exact same physical tool ID
  const rolesSharingSelectedTool = useMemo(() => {
    if (!selectedTool) return [];
    return roles.filter(
      (r) => r.active && r.key !== activeRole?.key && r.value === selectedTool.id
    );
  }, [roles, activeRole, selectedTool]);

  // Match current selectedTool's insert against INSERT_CATALOG (or synthesize temporary option so custom/existing tools always appear cleanly)
  const currentInsertOption: InsertCatalogOption = useMemo(() => {
    if (!selectedTool) return INSERT_CATALOG[0];
    const found = INSERT_CATALOG.find((ins) => ins.code === selectedTool.insert);
    if (found) return found;
    return {
      code: selectedTool.insert,
      shape: selectedTool.shape,
      label: `${selectedTool.insert} (${selectedTool.name})`,
      nr: selectedTool.nr,
      ic: selectedTool.uDrillInsertIc ?? selectedTool.ic,
      grade: selectedTool.grade,
      reliefAngle: selectedTool.reliefAngle || 'N',
    };
  }, [selectedTool]);

  // Filtered Graphical Insert Cards for Sub-Step 1
  const filteredInserts = useMemo(() => {
    if (!activeRole) return [];
    return INSERT_CATALOG.map((ins) => ({
      insert: ins,
      evalInfo: isInsertRecommendedForRole(ins, activeRole.key, materialIsoGroup),
    }))
      .filter(({ insert, evalInfo }) => {
        if (shapeFilter === 'RECOMMENDED') return evalInfo.matchesRole;
        if (shapeFilter === 'ALL') return true;
        return insert.shape === shapeFilter;
      })
      .sort((a, b) => {
        if (a.evalInfo.bestMatch !== b.evalInfo.bestMatch) {
          return Number(b.evalInfo.bestMatch) - Number(a.evalInfo.bestMatch);
        }
        return Number(b.evalInfo.matchesRole) - Number(a.evalInfo.matchesRole);
      });
  }, [activeRole, materialIsoGroup, shapeFilter]);

  // Compatible ISO Holders for Sub-Step 2
  const compatibleHolders = useMemo(() => {
    if (!activeRole) return [];
    return buildCompatibleHoldersForInsert(
      currentInsertOption,
      activeRole.key,
      holeDiaMm,
      units
    );
  }, [currentInsertOption, activeRole, holeDiaMm, units]);

  // Find next open turret station not used by any active wizard role (prioritizing 1..turretSize, default 8)
  const findOpenTurretStation = (toolsSnapshot: IsoTool[]) => {
    const activeToolIds = new Set(roles.filter((r) => r.active).map((r) => r.value));
    const activeStations = new Set(
      toolsSnapshot.filter((t) => activeToolIds.has(t.id)).map((t) => t.station)
    );
    for (let s = 1; s <= turretSize; s++) {
      if (!activeStations.has(s)) return s;
    }
    for (let s = turretSize + 1; s <= 12; s++) {
      if (!activeStations.has(s)) return s;
    }
    return toolsSnapshot.reduce((m, t) => Math.max(m, t.station), 0) + 1;
  };

  /**
   * Sub-Step 1 Action: User clicks an insert in the Graphical Insert Library
   * -> Automatically selects the #1 matching ISO holder and updates (or forks) this role's tool!
   */
  const handleSelectInsert = (ins: InsertCatalogOption) => {
    if (!activeRole || !selectedTool) return;
    const holders = buildCompatibleHoldersForInsert(ins, activeRole.key, holeDiaMm, units);
    const bestHolder = holders[0];
    if (!bestHolder) return;

    const effectiveIc =
      bestHolder.drillType === 'U_DRILL'
        ? Number(bestHolder.holder.match(/WC(\d+)/)?.[1] || 25)
        : ins.ic;

    // Check if an identical (holder + insert) already exists in wizardTools
    const existingMatch = wizardTools.find(
      (t) => t.holder === bestHolder.holder && t.insert === ins.code
    );
    if (existingMatch) {
      activeRole.onChange(existingMatch.id);
      setStatusFeedback(
        `Selected ${ins.code} → Auto-matched holder ${bestHolder.holder} on ${formatStationTCode(
          existingMatch.station,
          existingMatch.offsetNumber,
          tDigits
        )}`
      );
      return;
    }

    // If another active role shares selectedTool (e.g., Front Facing & OD Rough sharing T01),
    // fork a dedicated tool for this role so we don't overwrite the other role's tool unexpectedly.
    const isSharedWithOtherActiveRole = rolesSharingSelectedTool.length > 0;
    if (isSharedWithOtherActiveRole) {
      const openSt = findOpenTurretStation(wizardTools);
      // Displace any unused standby tool sitting on openSt so turret has zero collisions
      const newToolId = `wiz_t_${Date.now().toString(36)}_${openSt}`;
      const createdTool: IsoTool = {
        id: newToolId,
        station: openSt,
        offsetNumber: 0,
        toolbox: 'Standard Slant-Bed Turret',
        category: bestHolder.category,
        holder: bestHolder.holder,
        insert: ins.code,
        name: bestHolder.name,
        shape: ins.shape,
        kr: bestHolder.kr,
        nr: ins.nr,
        ic: effectiveIc,
        shank: bestHolder.shank,
        tip: bestHolder.tip,
        grade: ins.grade,
        hand: bestHolder.hand,
        reliefAngle: ins.reliefAngle,
        drillLength: bestHolder.drillLength,
        drillType: bestHolder.drillType,
        centerDrillPilotDia: bestHolder.centerDrillPilotDia,
        centerDrillAngleDeg: bestHolder.centerDrillAngleDeg,
        uDrillInsertIc: bestHolder.uDrillInsertIc,
        uDrillFlangeDia: bestHolder.uDrillFlangeDia,
        uDrillPointAngleDeg: bestHolder.uDrillPointAngleDeg,
      };
      setWizardTools((prev) => {
        const usedStations = new Set(prev.map((p) => p.station));
        usedStations.add(openSt);
        let fallbackSt = turretSize + 1;
        while (usedStations.has(fallbackSt)) fallbackSt++;
        const adjusted = prev.map((t) =>
          t.station === openSt ? { ...t, station: fallbackSt } : t
        );
        return [...adjusted, createdTool];
      });
      activeRole.onChange(newToolId);
      setStatusFeedback(
        `Selected ${ins.code} → Auto-matched holder ${bestHolder.holder} (assigned to ${formatStationTCode(
          openSt,
          0,
          tDigits
        )})`
      );
    } else {
      updateWizardTool(selectedTool.id, {
        category: bestHolder.category,
        holder: bestHolder.holder,
        insert: ins.code,
        name: bestHolder.name,
        shape: ins.shape,
        kr: bestHolder.kr,
        nr: ins.nr,
        ic: effectiveIc,
        shank: bestHolder.shank,
        tip: bestHolder.tip,
        grade: ins.grade,
        hand: bestHolder.hand,
        reliefAngle: ins.reliefAngle,
        holderGeometry: selectedTool.holder === bestHolder.holder ? selectedTool.holderGeometry : undefined,
        drillLength: bestHolder.drillLength,
        drillType: bestHolder.drillType,
        centerDrillPilotDia: bestHolder.centerDrillPilotDia,
        centerDrillAngleDeg: bestHolder.centerDrillAngleDeg,
        uDrillInsertIc: bestHolder.uDrillInsertIc,
        uDrillFlangeDia: bestHolder.uDrillFlangeDia,
        uDrillPointAngleDeg: bestHolder.uDrillPointAngleDeg,
      });
      setStatusFeedback(
        `Selected ${ins.code} → Auto-selected ${bestHolder.holder} (${
          bestHolder.hand === 'L' ? 'LH' : bestHolder.hand === 'N' ? 'Neutral' : 'RH'
        })`
      );
    }
  };

  /**
   * Sub-Step 2 Action: User clicks one of the compatible ISO holders
   */
  const handleSelectHolder = (cand: HolderCandidate) => {
    if (!selectedTool) return;
    const effectiveIc =
      cand.drillType === 'U_DRILL'
        ? Number(cand.holder.match(/WC(\d+)/)?.[1] || selectedTool.ic)
        : currentInsertOption.ic;

    updateWizardTool(selectedTool.id, {
      category: cand.category,
      holder: cand.holder,
      name: cand.name,
      hand: cand.hand,
      kr: cand.kr,
      shank: cand.shank,
      tip: cand.tip,
      holderGeometry: selectedTool.holder === cand.holder ? selectedTool.holderGeometry : undefined,
      ic: effectiveIc,
      drillLength: cand.drillLength,
      drillType: cand.drillType,
      centerDrillPilotDia: cand.centerDrillPilotDia,
      centerDrillAngleDeg: cand.centerDrillAngleDeg,
      uDrillInsertIc: cand.uDrillInsertIc,
      uDrillFlangeDia: cand.uDrillFlangeDia,
      uDrillPointAngleDeg: cand.uDrillPointAngleDeg,
    });
    setStatusFeedback(
      `Holder set to ${cand.holder} (${
        cand.hand === 'L' ? 'LH' : cand.hand === 'N' ? 'Neutral' : 'RH'
      }, Shank ${formatDisplayLen(cand.shank, units)}${uLen})`
    );
  };

  /**
   * Sub-Step 3 Action: User assigns Turret Station (1..12+) with automatic conflict-free station swap
   */
  const handleAssignStation = (targetStation: number) => {
    if (!selectedTool) return;
    const cleanSt = Math.max(1, Math.min(24, Math.round(targetStation)));
    const prevStation = selectedTool.station;
    if (cleanSt === prevStation) return;

    const occupant = wizardTools.find(
      (t) => t.id !== selectedTool.id && t.station === cleanSt
    );

    setWizardTools((prev) =>
      prev.map((t) => {
        if (t.id === selectedTool.id) {
          return { ...t, station: cleanSt };
        }
        if (occupant && t.id === occupant.id) {
          return { ...t, station: prevStation };
        }
        return t;
      })
    );

    if (occupant) {
      const usedByActive = roles.find((r) => r.active && r.value === occupant.id);
      if (usedByActive) {
        setStatusFeedback(
          `Swapped turret pockets: ${activeRole.shortLabel} → T${String(cleanSt).padStart(
            2,
            '0'
          )}, ${usedByActive.shortLabel} → T${String(prevStation).padStart(2, '0')}`
        );
      } else {
        setStatusFeedback(
          `Assigned ${selectedTool.holder} to Turret Station ${formatStationTCode(
            cleanSt,
            selectedTool.offsetNumber,
            tDigits
          )}`
        );
      }
    } else {
      setStatusFeedback(
        `Assigned ${selectedTool.holder} to Turret Station ${formatStationTCode(
          cleanSt,
          selectedTool.offsetNumber,
          tDigits
        )}`
      );
    }
  };

  /**
   * Optional Split Action when 2 active roles share the same physical tool (e.g. Face + OD Rough)
   */
  const handleSplitSharedTool = () => {
    if (!selectedTool || !activeRole) return;
    const openSt = findOpenTurretStation(wizardTools);
    const copyId = `wiz_split_${Date.now().toString(36)}_${openSt}`;
    const cloned: IsoTool = {
      ...selectedTool,
      id: copyId,
      station: openSt,
    };
    setWizardTools((prev) => {
      const usedStations = new Set(prev.map((p) => p.station));
      usedStations.add(openSt);
      let fallbackSt = turretSize + 1;
      while (usedStations.has(fallbackSt)) fallbackSt++;
      const adjusted = prev.map((t) =>
        t.station === openSt ? { ...t, station: fallbackSt } : t
      );
      return [...adjusted, cloned];
    });
    activeRole.onChange(copyId);
    setStatusFeedback(
      `Dedicated copy created for ${activeRole.shortLabel} on Station ${formatStationTCode(
        openSt,
        0,
        tDigits
      )}`
    );
  };

  const activeTCode = selectedTool
    ? formatStationTCode(selectedTool.station, selectedTool.offsetNumber, tDigits)
    : 'T0101';

  return (
    <div className="space-y-3">
      {/* Top Mode & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-tc-s1 border border-tc-b2 rounded-sm p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('GUIDED')}
            className={`px-2.5 py-1 rounded-xs text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
              viewMode === 'GUIDED'
                ? 'bg-[#f59e0b] text-[#141517] font-semibold'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            Guided Tool Builder (3 Sub-Steps)
          </button>
          <button
            type="button"
            onClick={() => setViewMode('SUMMARY')}
            className={`px-2.5 py-1 rounded-xs text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
              viewMode === 'SUMMARY'
                ? 'bg-tc-s6 text-tc-fg1 border border-tc-b3'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
          >
            <Layers className="w-3 h-3" />
            All Operations List
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-tc-fg4 cursor-pointer">
            <input
              type="checkbox"
              checked={showAllToolRoles}
              onChange={(e) => onToggleShowAllToolRoles(e.target.checked)}
              className="accent-[#f59e0b]"
            />
            Show inactive
          </label>
          <button
            type="button"
            onClick={() => {
              onResetRecommended();
              setStatusFeedback('Reset all operations to recommended turret defaults');
            }}
            className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] font-mono text-tc-fg2 cursor-pointer"
          >
            Auto-Match Best
          </button>
        </div>
      </div>

      {viewMode === 'GUIDED' && activeRole && selectedTool ? (
        <div className="space-y-3">
          {/* 1. Operation Role Selector Cards */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                Machining Operation Role ({activeRoleIdx + 1} of {visibleRoles.length})
              </span>
              <span className="text-[10px] font-mono text-tc-fg5">
                Click any operation to customize its Insert → Holder → Station
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {visibleRoles.map((role, idx) => {
                const t = wizardTools.find((x) => x.id === role.value) || wizardTools[0];
                const code = t
                  ? formatStationTCode(t.station, t.offsetNumber, tDigits)
                  : 'T0101';
                const isSelected = role.key === activeRole.key;
                return (
                  <button
                    key={role.key}
                    type="button"
                    onClick={() => {
                      onSelectRoleKey(role.key);
                      setShapeFilter('RECOMMENDED');
                      setStatusFeedback(null);
                    }}
                    className={`p-2 rounded-sm border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-tc-s6 border-tc-amber text-tc-fg1'
                        : 'bg-tc-s1 border-tc-b2 hover:border-tc-b3 text-tc-fg3'
                    } ${!role.active ? 'opacity-60' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold truncate">
                        {idx + 1}. {role.shortLabel}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                          isSelected ? 'text-tc-amber' : 'text-tc-emerald'
                        }`}
                      >
                        {code}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-tc-fg4 truncate mt-0.5">
                      {t?.insert || '—'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Three Sub-Steps Bar: 4.1 Insert -> 4.2 Holder -> 4.3 Turret Station */}
          <div className="bg-tc-s1 border border-tc-b2 rounded-sm overflow-hidden">
            <div className="grid grid-cols-3 border-b border-tc-b2 bg-tc-s2">
              <button
                type="button"
                onClick={() => setSubStep('INSERT')}
                className={`px-3 py-2 text-left border-r border-tc-b2 transition-colors cursor-pointer ${
                  subStep === 'INSERT'
                    ? 'bg-tc-s6 border-b-2 border-b-tc-amber'
                    : 'hover:bg-tc-s4h'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[10px] font-mono uppercase font-semibold ${
                      subStep === 'INSERT' ? 'text-tc-amber' : 'text-tc-fg4'
                    }`}
                  >
                    Step 4.1 · Insert
                  </span>
                  <CheckCircle2 className="w-3 h-3 text-tc-emerald" />
                </div>
                <div className="text-[11px] font-mono text-tc-fg1 truncate mt-0.5">
                  {selectedTool.insert}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSubStep('HOLDER')}
                className={`px-3 py-2 text-left border-r border-tc-b2 transition-colors cursor-pointer ${
                  subStep === 'HOLDER'
                    ? 'bg-tc-s6 border-b-2 border-b-tc-amber'
                    : 'hover:bg-tc-s4h'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[10px] font-mono uppercase font-semibold ${
                      subStep === 'HOLDER' ? 'text-tc-amber' : 'text-tc-fg4'
                    }`}
                  >
                    Step 4.2 · Holder
                  </span>
                  <CheckCircle2 className="w-3 h-3 text-tc-emerald" />
                </div>
                <div className="text-[11px] font-mono text-tc-fg1 truncate mt-0.5">
                  {selectedTool.holder} ({selectedTool.hand === 'L' ? 'LH' : selectedTool.hand === 'N' ? 'N' : 'RH'})
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSubStep('STATION')}
                className={`px-3 py-2 text-left transition-colors cursor-pointer ${
                  subStep === 'STATION'
                    ? 'bg-tc-s6 border-b-2 border-b-tc-amber'
                    : 'hover:bg-tc-s4h'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[10px] font-mono uppercase font-semibold ${
                      subStep === 'STATION' ? 'text-tc-amber' : 'text-tc-fg4'
                    }`}
                  >
                    Step 4.3 · Turret
                  </span>
                  <Disc className="w-3 h-3 text-tc-sky" />
                </div>
                <div className="text-[11px] font-mono text-tc-amber font-semibold truncate mt-0.5 tabular-nums">
                  Station {activeTCode}
                </div>
              </button>
            </div>

            {/* Live Feedback Banner when Insert / Holder / Station changes */}
            {statusFeedback && (
              <div className="px-3 py-1.5 bg-tc-well-em border-b border-tc-emerald/30 flex items-center justify-between gap-2 text-[11px] font-mono text-tc-emerald-soft">
                <span className="truncate">{statusFeedback}</span>
                {subStep === 'INSERT' && (
                  <button
                    type="button"
                    onClick={() => setSubStep('HOLDER')}
                    className="px-2 py-0.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-sans font-semibold rounded-xs text-[10px] shrink-0 cursor-pointer"
                  >
                    Verify Holder →
                  </button>
                )}
              </div>
            )}

            {/* SUB-STEP 4.1: GRAPHICAL INSERT LIBRARY */}
            {subStep === 'INSERT' && (
              <div className="p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-tc-fg1">
                      Select Insert for {activeRole.label}
                    </div>
                    <p className="text-[11px] text-tc-fg4">
                      Clicking an insert suggests a holder; verify the insert seat and holder compatibility with the manufacturer.
                    </p>
                  </div>
                </div>

                {/* Shape Filter Bar */}
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShapeFilter('RECOMMENDED')}
                    className={`px-2 py-0.5 rounded-xs border text-[10px] font-mono cursor-pointer ${
                      shapeFilter === 'RECOMMENDED'
                        ? 'bg-[#f59e0b]/20 border-tc-amber text-tc-amber font-semibold'
                        : 'bg-tc-s4 border-tc-b2 text-tc-fg4 hover:text-tc-fg1'
                    }`}
                  >
                    Recommended
                  </button>
                  <button
                    type="button"
                    onClick={() => setShapeFilter('ALL')}
                    className={`px-2 py-0.5 rounded-xs border text-[10px] font-mono cursor-pointer ${
                      shapeFilter === 'ALL'
                        ? 'bg-[#38bdf8]/20 border-tc-sky text-tc-sky font-semibold'
                        : 'bg-tc-s4 border-tc-b2 text-tc-fg4 hover:text-tc-fg1'
                    }`}
                  >
                    All ({INSERT_CATALOG.length})
                  </button>
                  {(Object.keys(SHAPE_META) as InsertShapeCode[]).map((sh) => (
                    <button
                      key={sh}
                      type="button"
                      onClick={() => setShapeFilter(sh)}
                      className={`px-1.5 py-0.5 rounded-xs border text-[10px] font-mono cursor-pointer ${
                        shapeFilter === sh
                          ? 'bg-tc-s6 border-tc-amber text-tc-fg1'
                          : 'bg-tc-s4 border-tc-b2 text-tc-fg5 hover:text-tc-fg3'
                      }`}
                    >
                      {SHAPE_META[sh].short}
                    </button>
                  ))}
                </div>

                {/* Graphical Insert Grid */}
                <div className="grid grid-cols-2 gap-2 max-h-[290px] overflow-y-auto pr-1">
                  {filteredInserts.map(({ insert: ins, evalInfo }) => {
                    const isCurrent = selectedTool.insert === ins.code;
                    const dispNr = Number((ins.nr * lenScale).toFixed(units === 'INCH' ? 4 : 2));
                    const dispIc = Number((ins.ic * lenScale).toFixed(units === 'INCH' ? 3 : 1));
                    return (
                      <button
                        key={ins.code}
                        type="button"
                        onClick={() => handleSelectInsert(ins)}
                        className={`p-2 rounded-sm border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-tc-s6 border-tc-amber ring-1 ring-tc-amber/40'
                            : 'bg-tc-s3 border-tc-b1 hover:border-tc-b4 hover:bg-tc-s4h'
                        }`}
                      >
                        <InsertGraphicSvg insert={ins} size={58} />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-mono font-semibold text-tc-fg1 truncate">
                              {ins.code}
                            </span>
                            {evalInfo.bestMatch && (
                              <span className="px-1 py-0.2 bg-[#10b981]/20 border border-tc-emerald/50 rounded-xs text-[9px] font-mono text-tc-emerald-hi shrink-0">
                                Best
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-tc-fg4 truncate">
                            {SHAPE_META[ins.shape].name} · {evalInfo.tag}
                          </div>
                          <div className="flex items-center gap-2 text-[10px] font-mono text-tc-fg5 tabular-nums">
                            {ins.shape === 'DR' ? (
                              <span className="text-tc-sky">
                                Ø{dispIc} {uLen}
                              </span>
                            ) : ins.shape === 'G' ? (
                              <span className="text-tc-sky">
                                W{dispIc} · R{dispNr} {uLen}
                              </span>
                            ) : (
                              <span className="text-tc-sky">
                                R{dispNr} {uLen}
                              </span>
                            )}
                            <span>·</span>
                            <span className="text-tc-amber">{ins.grade}</span>
                            {ins.reliefAngle !== 'N' && (
                              <>
                                <span>·</span>
                                <span>Pos ({ins.reliefAngle})</span>
                              </>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SUB-STEP 4.2: AUTO-MATCHED COMPATIBLE HOLDER & GEOMETRY */}
            {subStep === 'HOLDER' && (
              <div className="p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-tc-fg1">
                      Suggested Holders for{' '}
                      <span className="font-mono text-tc-amber">{selectedTool.insert}</span>
                    </div>
                    <p className="text-[11px] text-tc-fg4">
                      Suggestions and bore-clearance estimates are not verified tooling matches. GENERIC small holders are schematic; verify insert pocket, hand, dimensions and clearance against manufacturer drawings before use.
                    </p>
                  </div>
                </div>

                {/* Graphical Holder Cards */}
                <div className="space-y-2 max-h-[245px] overflow-y-auto pr-1">
                  {compatibleHolders.map((cand) => {
                    const isCurrentHolder =
                      selectedTool.holder === cand.holder &&
                      (selectedTool.hand || 'R') === cand.hand;
                    return (
                      <button
                        key={cand.idKey}
                        type="button"
                        onClick={() => handleSelectHolder(cand)}
                        className={`w-full p-2 rounded-sm border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                          isCurrentHolder
                            ? 'bg-tc-s6 border-tc-amber ring-1 ring-tc-amber/40'
                            : 'bg-tc-s3 border-tc-b1 hover:border-tc-b4'
                        }`}
                      >
                        <HolderMiniPreviewSvg
                          candidate={cand}
                          insert={currentInsertOption}
                        />
                        <div className="flex-1 min-w-0 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-bold text-tc-amber truncate">
                              {cand.holder}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {cand.boreFits !== undefined && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-xs text-[9px] font-mono border ${
                                    cand.boreFits
                                      ? 'bg-[#10b981]/15 border-tc-emerald/40 text-tc-emerald-hi'
                                      : 'bg-amber-500/15 dark:bg-amber-950/60 border-amber-500/50 text-amber-800 dark:text-amber-300'
                                  }`}
                                >
                                  {cand.boreFits ? 'Shank estimate fits' : 'Shank estimate tight'}
                                </span>
                              )}
                              {cand.recommended && (
                                <span className="px-1.5 py-0.5 bg-[#38bdf8]/15 border border-tc-sky/40 rounded-xs text-[9px] font-mono text-tc-sky">
                                  Suggested
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-xs text-tc-fg2 font-medium truncate">
                            {cand.name}
                          </div>
                          <div className="text-[10.5px] text-tc-fg4 truncate">
                            {cand.reason}
                          </div>
                          <div className="text-[10px] font-mono text-tc-fg5 tabular-nums">
                            Hand: {cand.hand === 'L' ? 'Left (LH)' : cand.hand === 'N' ? 'Neutral' : 'Right (RH)'} · κr {cand.kr}° · Shank {Number((cand.shank * lenScale).toFixed(units === 'INCH' ? 3 : 0))}{uLen} · Tip T{cand.tip}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Fine-Tune Geometry Row */}
                <div className="pt-2 border-t border-tc-b1 grid grid-cols-3 gap-2">
                  {selectedTool.category === 'DRILL' ? (
                    <>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Drill Ø ({uLen})
                        </label>
                        <NumericInput
                          value={selectedTool.ic}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { ic: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Projection ({uLen})
                        </label>
                        <NumericInput
                          value={selectedTool.drillLength ?? 65}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { drillLength: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Shank Ø ({uLen})
                        </label>
                        <NumericInput
                          value={selectedTool.shank}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { shank: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                    </>
                  ) : selectedTool.category === 'GROOVE' ||
                    selectedTool.category === 'FACE_GROOVE' ? (
                    <>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Width W ({uLen})
                        </label>
                        <NumericInput
                          value={selectedTool.ic}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { ic: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Corner R ({uLen})
                        </label>
                        <NumericInput
                          value={selectedTool.nr}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { nr: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Shank ({uLen})
                        </label>
                        <NumericInput
                          value={selectedTool.shank}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { shank: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Nose R ({uLen})
                        </label>
                        <NumericInput
                          value={selectedTool.nr}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { nr: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          Approach κr (°)
                        </label>
                        <NumericInput
                          value={selectedTool.kr}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { kr: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                          {selectedTool.category === 'ID_BORE'
                            ? `Bar Ø (${uLen})`
                            : `Shank (${uLen})`}
                        </label>
                        <NumericInput
                          value={selectedTool.shank}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateWizardTool(selectedTool.id, { shank: val })
                          }
                          className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* SUB-STEP 4.3: INTERACTIVE TURRET STATION SELECTION */}
            {subStep === 'STATION' && (
              <div className="p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-tc-fg1">
                      Assign Turret Pocket for{' '}
                      <span className="font-mono text-tc-amber">{selectedTool.holder}</span>
                    </div>
                    <p className="text-[11px] text-tc-fg4">
                      Click any pocket on the turret disk or station grid below. Occupied pockets swap cleanly.
                    </p>
                  </div>
                </div>

                {/* Shared Tool Notice (e.g., Front Facing & OD Rough sharing T0101) */}
                {rolesSharingSelectedTool.length > 0 && (
                  <div className="p-2 bg-tc-well-sky border border-tc-sky/40 rounded-xs flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-tc-sky-hi">
                      Currently sharing <strong>{activeTCode}</strong> with{' '}
                      <strong>
                        {rolesSharingSelectedTool.map((r) => r.shortLabel).join(', ')}
                      </strong>
                      .
                    </span>
                    <button
                      type="button"
                      onClick={handleSplitSharedTool}
                      className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-sky/60 text-tc-sky font-mono rounded-xs text-[10px] flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <GitFork className="w-3 h-3" />
                      Split to Separate Pocket
                    </button>
                  </div>
                )}

                {/* Quick 8- / 12-Station Grid Pad (defaults to 8-Station Turret) */}
                <div
                  className={`grid ${
                    turretSize === 8 ? 'grid-cols-8' : 'grid-cols-6'
                  } gap-1.5`}
                >
                  {Array.from({ length: turretSize }, (_, idx) => idx + 1).map((st) => {
                    const isCurrent = selectedTool.station === st;
                    const activeRoleOnSt = roles.filter((r) => {
                      if (!r.active) return false;
                      const rt = wizardTools.find((x) => x.id === r.value);
                      return rt?.station === st;
                    });
                    const hasOtherActive =
                      !isCurrent && activeRoleOnSt.length > 0;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleAssignStation(st)}
                        className={`px-2 py-1.5 rounded-xs border text-left transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-[#f59e0b]/20 border-tc-amber text-tc-amber'
                            : hasOtherActive
                            ? 'bg-tc-well-sky border-tc-sky/40 text-tc-fg2 hover:border-tc-sky'
                            : 'bg-tc-s3 border-tc-b1 text-tc-fg4 hover:border-tc-b4 hover:text-tc-fg1'
                        }`}
                      >
                        <div className="text-[11px] font-mono font-bold tabular-nums">
                          T{String(st).padStart(2, '0')}
                        </div>
                        <div className="text-[9px] font-mono truncate">
                          {isCurrent
                            ? 'Current ★'
                            : hasOtherActive
                            ? activeRoleOnSt[0].shortLabel
                            : 'Open'}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Interactive SVG CNC Turret Disk */}
                <TurretDiskWidget
                  mode="POPOVER"
                  ops={generatedOps}
                  tools={wizardTools}
                  tDigits={tDigits}
                  turretSize={turretSize}
                  onTurretSizeChange={setTurretSize}
                  activeStation={selectedTool.station}
                  onSelectStation={handleAssignStation}
                />

                {/* Custom Station > 12 & Geometry Offset # */}
                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-tc-b1">
                  <div>
                    <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                      Turret Station # (1..24)
                    </label>
                    <NumericInput
                      value={selectedTool.station}
                      onChangeValue={(val) => handleAssignStation(val)}
                      className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-amber tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-mono uppercase text-tc-fg4 mb-0.5">
                      Wear/Geom Offset # (0 = Match Station)
                    </label>
                    <NumericInput
                      value={selectedTool.offsetNumber}
                      onChangeValue={(val) =>
                        updateWizardTool(selectedTool.id, {
                          offsetNumber: Math.max(0, Math.min(99, Math.round(val))),
                        })
                      }
                      className="w-full bg-tc-s4 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Sub-Step Navigation Footer */}
            <div className="px-3 py-2 bg-tc-s2 border-t border-tc-b2 flex items-center justify-between gap-2">
              {subStep === 'INSERT' ? (
                <span className="text-[10.5px] text-tc-fg4 truncate">
                  {activeRole.hint}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setSubStep(subStep === 'STATION' ? 'HOLDER' : 'INSERT')
                  }
                  className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[11px] text-tc-fg2 flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" />
                  {subStep === 'STATION' ? '4.2 Holder' : '4.1 Insert'}
                </button>
              )}

              {subStep === 'INSERT' ? (
                <button
                  type="button"
                  onClick={() => setSubStep('HOLDER')}
                  className="px-3 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  Next: 4.2 Holder ({selectedTool.holder})
                  <ArrowRight className="w-3 h-3" />
                </button>
              ) : subStep === 'HOLDER' ? (
                <button
                  type="button"
                  onClick={() => setSubStep('STATION')}
                  className="px-3 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  Next: 4.3 Turret Station ({activeTCode})
                  <ArrowRight className="w-3 h-3" />
                </button>
              ) : nextRole ? (
                <button
                  type="button"
                  onClick={() => {
                    onSelectRoleKey(nextRole.key);
                    setSubStep('INSERT');
                    setShapeFilter('RECOMMENDED');
                    setStatusFeedback(null);
                  }}
                  className="px-3 py-1 bg-[#38bdf8] hover:bg-[#7dd3fc] text-[#082f49] font-semibold rounded-sm text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  Next Operation: {nextRole.shortLabel}
                  <ArrowRight className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onAdvanceWizardStep?.()}
                  className="px-3 py-1 bg-[#10b981] hover:bg-[#34d399] text-[#052e16] font-semibold rounded-sm text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  Tools Complete — Review &amp; Build
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* COMPACT ALL-OPERATIONS SUMMARY VIEW (with 1-click "Customize ->" into 3-step builder) */
        <div className="space-y-2">
          {visibleRoles.map((role) => {
            const t = wizardTools.find((x) => x.id === role.value) || wizardTools[0];
            const code = t
              ? formatStationTCode(t.station, t.offsetNumber, tDigits)
              : 'T0101';
            const insOpt: InsertCatalogOption =
              INSERT_CATALOG.find((i) => i.code === t?.insert) || {
                code: t?.insert || 'CNMG 120408-PM',
                shape: t?.shape || 'C',
                label: t?.name || '',
                nr: t?.nr || 0.8,
                ic: t?.ic || 12.7,
                grade: t?.grade || 'GC4325',
                reliefAngle: t?.reliefAngle || 'N',
              };
            return (
              <div
                key={role.key}
                className={`bg-tc-s1 border rounded-sm p-2.5 flex items-center justify-between gap-3 ${
                  role.active ? 'border-tc-b2' : 'border-tc-b1 opacity-60'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <InsertGraphicSvg insert={insOpt} size={44} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-tc-fg1">
                        {role.label}
                      </span>
                      <span className="px-1.5 py-0.5 bg-tc-s5 border border-tc-b3 rounded-xs text-[10px] font-mono text-tc-amber font-semibold tabular-nums">
                        {code}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-tc-fg4 truncate mt-0.5">
                      {t?.insert} · <span className="text-tc-sky">{t?.holder}</span> (
                      {t?.hand === 'L' ? 'LH' : t?.hand === 'N' ? 'Neutral' : 'RH'})
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    value={role.value}
                    onChange={(e) => role.onChange(e.target.value)}
                    className="bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-[11px] font-mono text-tc-fg1 max-w-[180px]"
                    title="Quick switch loaded turret tool"
                  >
                    {wizardTools.map((wt) => (
                      <option key={wt.id} value={wt.id}>
                        {formatStationTCode(wt.station, wt.offsetNumber, tDigits)} — {wt.insert}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectRoleKey(role.key);
                      setViewMode('GUIDED');
                      setSubStep('INSERT');
                    }}
                    className="px-2.5 py-1 bg-tc-s6 hover:bg-tc-s7 border border-tc-amber/50 rounded-sm text-[11px] font-medium text-tc-amber flex items-center gap-1 cursor-pointer"
                  >
                    <Wrench className="w-3 h-3" />
                    Customize
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
