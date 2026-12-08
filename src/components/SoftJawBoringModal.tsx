import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  Download,
  Play,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { resolveProfile } from '../engine/camEngine';
import { CustomJawProfile, IsoTool, PostConfig, ProfileVertex, StockConfig } from '../types/cam';
import { fromDisplayLen, lenUnitLabel, toDisplayLen } from '../utils/units';
import { PickedJawFeature3D } from './LatheViewport3D';
import { useTheme } from '../context/ThemeContext';

interface SoftJawBoringModalProps {
  isOpen: boolean;
  isPicking3D: boolean;
  pickedFeature3D: PickedJawFeature3D | null;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  tools: IsoTool[];
  postConfig: PostConfig;
  onClose: () => void;
  onStartPick3D: () => void;
  onApplyToSetup: (profile: CustomJawProfile, gripMode: 'OUTSIDE' | 'INSIDE', targetDiaMm: number) => void;
  onLoadInBackplotter: (ncCode: string) => void;
}

type JawMaterialKind = 'AL_6061' | 'STEEL_1018';

export const SoftJawBoringModal: React.FC<SoftJawBoringModalProps> = ({
  isOpen,
  isPicking3D,
  pickedFeature3D,
  stock,
  odProfile,
  idProfile,
  tools,
  postConfig,
  onClose,
  onStartPick3D,
  onApplyToSetup,
  onLoadInBackplotter,
}) => {
  const { isLight } = useTheme();
  const units = postConfig.units;
  const uLbl = lenUnitLabel(units);
  const dec = units === 'INCH' ? 4 : 3;

  const [gripMode, setGripMode] = useState<'OUTSIDE' | 'INSIDE'>(stock.gripMode || 'OUTSIDE');
  const [jawMat, setJawMat] = useState<JawMaterialKind>('AL_6061');
  const [targetDiaMm, setTargetDiaMm] = useState<number>(() => Math.max(8, stock.od));
  const [preloadOffsetMm, setPreloadOffsetMm] = useState<number>(0.0);
  const [blankDiaMm, setBlankDiaMm] = useState<number>(() =>
    Math.max(10, Math.round((stock.od - 8) * 10) / 10)
  );
  const [pocketDepthMm, setPocketDepthMm] = useState<number>(14.0);
  const [jawLengthMm, setJawLengthMm] = useState<number>(38.0);
  const [skimFaceZ0, setSkimFaceZ0] = useState<boolean>(true);
  const [undercutEnabled, setUndercutEnabled] = useState<boolean>(true);
  const [undercutDepthMm, setUndercutDepthMm] = useState<number>(0.6);
  const [chamferMm, setChamferMm] = useState<number>(1.0);
  const [docMm, setDocMm] = useState<number>(1.2);
  const [finishAllowMm, setFinishAllowMm] = useState<number>(0.25);
  const [roughFeedMmRev, setRoughFeedMmRev] = useState<number>(0.2);
  const [finishFeedMmRev, setFinishFeedMmRev] = useState<number>(0.08);
  const [cssMMin, setCssMMin] = useState<number>(220);
  const [maxRpmClamp, setMaxRpmClamp] = useState<number>(1400);
  const [selectedFeatureLabel, setSelectedFeatureLabel] = useState<string>('Raw Stock OD');
  const [copied, setCopied] = useState(false);
  const [appliedBanner, setAppliedBanner] = useState(false);

  // Extract candidate cylindrical OD & ID steps from part geometry for instant 1-click selection
  const detectedFeatures = useMemo<PickedJawFeature3D[]>(() => {
    const list: PickedJawFeature3D[] = [
      {
        gripMode: 'OUTSIDE',
        diaMm: stock.od,
        zStartMm: 0,
        zEndMm: -Math.min(25, stock.stickout * 0.5),
        depthMm: Math.max(8, Math.min(20, Math.round(stock.stickout * 0.22))),
        label: `Raw Bar OD Ø${toDisplayLen(stock.od, units).toFixed(dec)} ${uLbl}`,
      },
    ];
    if (stock.id > 2) {
      list.push({
        gripMode: 'INSIDE',
        diaMm: stock.id,
        zStartMm: 0,
        zEndMm: -14,
        depthMm: 14,
        label: `Raw Tube ID Ø${toDisplayLen(stock.id, units).toFixed(dec)} ${uLbl}`,
      });
    }

    const addPolySteps = (poly: Array<{ z: number; r: number }>, mode: 'OUTSIDE' | 'INSIDE') => {
      for (let i = 1; i < poly.length; i++) {
        const p1 = poly[i - 1];
        const p2 = poly[i];
        const dz = Math.abs(p1.z - p2.z);
        const dr = Math.abs(p1.r - p2.r);
        if (dz >= 2.5 && dr <= dz * 0.12) {
          const dia = Math.round((p1.r + p2.r) * 1000) / 1000;
          if (dia >= 3.0) {
            const zHi = Math.max(p1.z, p2.z);
            const zLo = Math.min(p1.z, p2.z);
            const depth = Math.max(4, Math.min(30, Math.round(dz * 10) / 10));
            const dup = list.some(
              (f) => f.gripMode === mode && Math.abs(f.diaMm - dia) < 0.05 && Math.abs(f.zStartMm - zHi) < 1
            );
            if (!dup) {
              list.push({
                gripMode: mode,
                diaMm: dia,
                zStartMm: zHi,
                zEndMm: zLo,
                depthMm: depth,
                label: `${mode === 'INSIDE' ? 'ID Bore' : 'OD Step'} Ø${toDisplayLen(dia, units).toFixed(dec)} (Z${toDisplayLen(zHi, units).toFixed(1)}..${toDisplayLen(zLo, units).toFixed(1)})`,
              });
            }
          }
        }
      }
    };

    addPolySteps(resolveProfile(odProfile).poly, 'OUTSIDE');
    addPolySteps(resolveProfile(idProfile).poly, 'INSIDE');
    return list;
  }, [stock.od, stock.id, stock.stickout, odProfile, idProfile, units, dec, uLbl]);

  const candidateTools = useMemo(() => {
    if (gripMode === 'OUTSIDE') {
      const idBars = tools.filter((t) => t.category === 'ID_BORE');
      return idBars.length > 0 ? idBars : tools;
    }
    const odTools = tools.filter((t) => t.category === 'OD_TURN');
    return odTools.length > 0 ? odTools : tools;
  }, [tools, gripMode]);

  const [toolId, setToolId] = useState<string>(() => candidateTools[0]?.id || tools[0]?.id || 't1');

  useEffect(() => {
    if (!candidateTools.some((t) => t.id === toolId) && candidateTools[0]) {
      setToolId(candidateTools[0].id);
    }
  }, [candidateTools, toolId]);

  const applyPickedFeature = (f: PickedJawFeature3D) => {
    setGripMode(f.gripMode);
    setTargetDiaMm(f.diaMm);
    setPocketDepthMm(f.depthMm);
    setJawLengthMm((prev) => Math.max(prev, Math.round((f.depthMm + 16) * 2) / 2));
    if (f.gripMode === 'OUTSIDE') {
      // Blank jaw pre-bore smaller than finished pocket
      const suggestedBlank = Math.max(6, Math.round((f.diaMm - Math.min(8, f.diaMm * 0.25)) * 10) / 10);
      setBlankDiaMm(suggestedBlank);
      // Auto-pick best fitting boring bar from library
      const fittingBars = tools
        .filter((t) => t.category === 'ID_BORE' && t.shank * 1.18 <= suggestedBlank)
        .sort((a, b) => b.shank - a.shank);
      if (fittingBars[0]) {
        setToolId(fittingBars[0].id);
      }
    } else {
      // ID expansion step: blank boss larger than target ID bore
      setBlankDiaMm(Math.round((f.diaMm + 8) * 10) / 10);
      const odTurn = tools.find((t) => t.category === 'OD_TURN');
      if (odTurn) setToolId(odTurn.id);
    }
    setSelectedFeatureLabel(f.label);
  };

  // Sync incoming 3D viewport pick
  useEffect(() => {
    if (pickedFeature3D) {
      applyPickedFeature(pickedFeature3D);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedFeature3D]);

  const handleMaterialChange = (mat: JawMaterialKind) => {
    setJawMat(mat);
    if (mat === 'AL_6061') {
      setCssMMin(240);
      setMaxRpmClamp(1500);
      setRoughFeedMmRev(0.22);
      setFinishFeedMmRev(0.08);
    } else {
      setCssMMin(145);
      setMaxRpmClamp(1100);
      setRoughFeedMmRev(0.16);
      setFinishFeedMmRev(0.07);
    }
  };

  const activeTool = useMemo(
    () => tools.find((t) => t.id === toolId) || candidateTools[0] || tools[0],
    [tools, candidateTools, toolId]
  );

  const finalCutDiaMm = Math.max(3, targetDiaMm + preloadOffsetMm);

  // Compute warnings (boring bar clearance, radial stock direction, high RPM centrifugal warning)
  const safetyIssues = useMemo(() => {
    const errs: string[] = [];
    const warns: string[] = [];
    if (gripMode === 'OUTSIDE') {
      if (blankDiaMm >= finalCutDiaMm - 0.15) {
        errs.push(
          `Blank Jaw Bore Ø${toDisplayLen(blankDiaMm, units).toFixed(dec)} must be smaller than Final Pocket Ø${toDisplayLen(finalCutDiaMm, units).toFixed(dec)} ${uLbl}.`
        );
      }
      if (activeTool) {
        const minEntryBore = activeTool.shank * 1.18 + 0.5;
        if (blankDiaMm < minEntryBore) {
          errs.push(
            `Boring bar ${activeTool.holder} (Ø${toDisplayLen(activeTool.shank, units).toFixed(dec)} ${uLbl} shank) requires min Ø${toDisplayLen(minEntryBore, units).toFixed(dec)} ${uLbl} pre-bore clearance, but Blank Jaw Bore is Ø${toDisplayLen(blankDiaMm, units).toFixed(dec)} ${uLbl}.`
          );
        }
      }
    } else {
      if (blankDiaMm <= finalCutDiaMm + 0.15) {
        errs.push(
          `Blank Pie-Jaw OD Ø${toDisplayLen(blankDiaMm, units).toFixed(dec)} must be larger than Final Expansion Boss Ø${toDisplayLen(finalCutDiaMm, units).toFixed(dec)} ${uLbl}.`
        );
      }
    }
    if (pocketDepthMm >= jawLengthMm - 4) {
      errs.push('Pocket Seat Depth exceeds Jaw Total Length — risk of striking master chuck face!');
    }
    if (maxRpmClamp > 1800) {
      warns.push(
        `Max RPM (${maxRpmClamp}) is high for heavy soft jaws + boring ring — keep G50 S1500 or lower unless rated.`
      );
    }
    return { errs, warns };
  }, [gripMode, blankDiaMm, finalCutDiaMm, activeTool, pocketDepthMm, jawLengthMm, maxRpmClamp, units, dec, uLbl]);

  // Synthesize Roughing + Finishing Toolpath & Authentic Controller G-Code
  const generated = useMemo(() => {
    const isInch = units === 'INCH';
    const isRad = postConfig.xMode === 'RAD';
    const uScale = isInch ? 1 / 25.4 : 1;
    const xFactor = (isRad ? 0.5 : 1.0) * uScale;
    const fmtC = (mm: number) => (mm * uScale).toFixed(isInch ? 4 : 3);
    const fmtX = (diaMm: number) => (diaMm * xFactor).toFixed(isInch ? 4 : 3);
    const isGenericPlain = postConfig.dialect === 'GENERIC_PLAIN';
    const isLinuxCnc = postConfig.dialect === 'LINUXCNC';
    const fixedJawRpm = Math.min(
      maxRpmClamp,
      Math.max(150, Math.round((cssMMin * 1000) / (Math.PI * Math.max(15, finalCutDiaMm))))
    );
    const fmtF = (mmRev: number) =>
      isGenericPlain
        ? (mmRev * fixedJawRpm * uScale).toFixed(isInch ? 2 : 1)
        : (mmRev * uScale).toFixed(isInch ? 4 : 3);

    const stRaw = activeTool?.station ?? 1;
    const stNum = String(stRaw).padStart(String(postConfig.tDigits) === '5' ? 3 : 2, '0');
    const offNum = String(
      activeTool?.offsetNumber && activeTool.offsetNumber > 0 ? activeTool.offsetNumber : stRaw
    ).padStart(2, '0');
    const tCode = `T${stNum}${offNum}`;

    const rTarget = finalCutDiaMm * 0.5;
    const rBlank =
      gripMode === 'OUTSIDE'
        ? Math.min(rTarget - 0.5, blankDiaMm * 0.5)
        : Math.max(rTarget + 0.5, blankDiaMm * 0.5);
    const zDepth = -Math.max(2, pocketDepthMm);
    const zClear = 2.5;
    const nr = activeTool?.nr ?? 0.4;
    const effUndercut = undercutEnabled ? Math.max(nr + 0.25, undercutDepthMm) : 0;
    const effChamfer = Math.max(0, Math.min(pocketDepthMm * 0.35, chamferMm));

    const svgPasses: Array<{ kind: 'ROUGH' | 'FINISH' | 'RAPID'; pts: Array<{ z: number; r: number }> }> = [];
    const lines: string[] = [];

    if (!isLinuxCnc && !isGenericPlain) {
      lines.push('%');
      lines.push(
        `O${(postConfig.progNum || '9010').replace(/\D/g, '') || '9010'} (SOFT-JAW BORING CYCLE - ${gripMode === 'OUTSIDE' ? 'OD POCKET' : 'ID EXPANSION BOSS'})`
      );
    } else {
      lines.push(
        `(SOFT-JAW BORING CYCLE - ${gripMode === 'OUTSIDE' ? 'OD POCKET' : 'ID EXPANSION BOSS'})`
      );
    }
    lines.push(
      `(TARGET FEATURE: ${selectedFeatureLabel.toUpperCase().replace(/[()]/g, '')} -> CUT DIA ${fmtC(finalCutDiaMm)} ${uLbl.toUpperCase()})`
    );
    lines.push(
      `(SETUP: CLAMP BORING RING / SPIDER AT OPERATING HYDRAULIC PRESSURE BEFORE RUNNING)`
    );
    lines.push(`(SET WORK OFFSET ${stock.workOffset || 'G54'} Z0 ON FRONT NOSE OF SOFT JAWS)`);
    if (isLinuxCnc) {
      lines.push(`${isInch ? 'G20' : 'G21'} G18 ${isRad ? 'G8' : 'G7'} G40 G90 G95`);
      lines.push(`G53 G00 X${fmtX(Math.max(finalCutDiaMm + 50, 120))} Z${fmtC(120)}`);
      lines.push(`T${stRaw} M6 G43`);
    } else if (isGenericPlain) {
      lines.push(`${isInch ? 'G20' : 'G21'} G18 G40 G90 G94`);
      lines.push(`G00 X${fmtX(Math.max(finalCutDiaMm + 50, 120))} Z${fmtC(80)}`);
      lines.push(`${tCode}`);
    } else {
      lines.push(`${isInch ? 'G20' : 'G21'} G18 G40 G80 G99`);
      lines.push(`G28 U0. W0.`);
      lines.push(`${tCode} (${(activeTool?.name || 'BORING TOOL').toUpperCase().replace(/[()]/g, '')})`);
    }
    lines.push(`${stock.workOffset || 'G54'}`);

    const cssVal = Math.round(isInch ? cssMMin * 3.28084 : cssMMin);
    if (isLinuxCnc) {
      lines.push(
        postConfig.useCss ? `G96 D${maxRpmClamp} S${cssVal} M03` : `G97 S${fixedJawRpm} M03`
      );
    } else if (isGenericPlain || !postConfig.useCss) {
      lines.push(`G97 S${fixedJawRpm} M03`);
    } else {
      lines.push(`G50 S${maxRpmClamp}`);
      lines.push(`G96 S${cssVal} M03`);
    }
    if (postConfig.useCoolant) lines.push('M08');

    // Optional Z0 jaw front face skim
    if (skimFaceZ0) {
      const rFaceTop =
        gripMode === 'OUTSIDE' ? rTarget + Math.max(8, effChamfer + 5) : rBlank + 2;
      const rFaceBot =
        gripMode === 'OUTSIDE' ? Math.max(1, rBlank - 1) : Math.max(1, rTarget - 4);
      lines.push(`(1. SKIM SOFT-JAW FRONT FACE WITNESS Z0)`);
      lines.push(`G00 X${fmtX(rFaceTop * 2)} Z${fmtC(1.5)}`);
      lines.push(`G00 Z${fmtC(0)}`);
      lines.push(`G01 X${fmtX(rFaceBot * 2)} F${fmtF(roughFeedMmRev * 0.85)}`);
      lines.push(`G00 Z${fmtC(zClear)}`);
      svgPasses.push({
        kind: 'ROUGH',
        pts: [
          { z: 0, r: rFaceTop },
          { z: 0, r: rFaceBot },
        ],
      });
    }

    // Multi-pass Roughing
    const finishAllowR = Math.max(0.05, finishAllowMm);
    const roughStopR =
      gripMode === 'OUTSIDE' ? rTarget - finishAllowR : rTarget + finishAllowR;
    const totalRadialStock = Math.abs(roughStopR - rBlank);
    const numRough = Math.max(1, Math.min(40, Math.ceil(totalRadialStock / Math.max(0.2, docMm))));

    lines.push(`(2. ROUGH ${gripMode === 'OUTSIDE' ? 'BORE POCKET' : 'TURN BOSS'} - ${numRough} PASSES)`);
    for (let p = 1; p <= numRough; p++) {
      const frac = p / numRough;
      const rPass = rBlank + (roughStopR - rBlank) * frac;
      const rRetract =
        gripMode === 'OUTSIDE'
          ? Math.max(1, rPass - 0.6)
          : rPass + 0.6;
      const zStopRough = zDepth + finishAllowR * 0.5;
      lines.push(`G00 X${fmtX(rPass * 2)} Z${fmtC(zClear)}`);
      lines.push(`G01 Z${fmtC(zStopRough)} F${fmtF(roughFeedMmRev)}`);
      lines.push(`G01 X${fmtX(rRetract * 2)} Z${fmtC(zStopRough + 0.5)} F${fmtF(roughFeedMmRev)}`);
      lines.push(`G00 Z${fmtC(zClear)}`);
      svgPasses.push({
        kind: 'ROUGH',
        pts: [
          { z: zClear, r: rPass },
          { z: zStopRough, r: rPass },
          { z: zStopRough + 0.5, r: rRetract },
        ],
      });
    }

    // Precision Finishing Pass with Nose Chamfer + Back-Corner Seat Relief Undercut
    lines.push(
      `(3. FINISH PROFILE + ${effChamfer > 0 ? 'ENTRANCE CHAMFER + ' : ''}${effUndercut > 0 ? 'CORNER RELIEF UNDERCUT' : 'SEAT SHOULDER'})`
    );
    const finPts: Array<{ z: number; r: number }> = [];
    if (gripMode === 'OUTSIDE') {
      const rChamferStart = rTarget + effChamfer;
      lines.push(`G00 X${fmtX(rChamferStart * 2)} Z${fmtC(zClear)}`);
      lines.push(`G01 Z${fmtC(0)} F${fmtF(finishFeedMmRev)}`);
      finPts.push({ z: zClear, r: rChamferStart }, { z: 0, r: rChamferStart });
      if (effChamfer > 0.02) {
        lines.push(`G01 X${fmtX(rTarget * 2)} Z${fmtC(-effChamfer)} F${fmtF(finishFeedMmRev)}`);
        finPts.push({ z: -effChamfer, r: rTarget });
      } else {
        lines.push(`G01 X${fmtX(rTarget * 2)} F${fmtF(finishFeedMmRev)}`);
        finPts.push({ z: 0, r: rTarget });
      }
      if (effUndercut > 0.02) {
        const zUcStart = Math.min(-effChamfer - 0.5, zDepth + effUndercut * 1.8);
        lines.push(`G01 Z${fmtC(zUcStart)} F${fmtF(finishFeedMmRev)}`);
        lines.push(
          `G01 X${fmtX((rTarget + effUndercut) * 2)} Z${fmtC(zDepth)} F${fmtF(finishFeedMmRev * 0.75)}`
        );
        lines.push(`G01 X${fmtX(Math.max(2, (rBlank - 0.5) * 2))} F${fmtF(finishFeedMmRev)}`);
        finPts.push(
          { z: zUcStart, r: rTarget },
          { z: zDepth, r: rTarget + effUndercut },
          { z: zDepth, r: Math.max(1, rBlank - 0.5) }
        );
      } else {
        lines.push(`G01 Z${fmtC(zDepth)} F${fmtF(finishFeedMmRev)}`);
        lines.push(`G01 X${fmtX(Math.max(2, (rBlank - 0.5) * 2))} F${fmtF(finishFeedMmRev)}`);
        finPts.push({ z: zDepth, r: rTarget }, { z: zDepth, r: Math.max(1, rBlank - 0.5) });
      }
      lines.push(`G00 Z${fmtC(zClear + 5)}`);
    } else {
      // ID Expansion Pie-Jaw Boss Finish
      const rChamferStart = Math.max(1, rTarget - effChamfer);
      lines.push(`G00 X${fmtX(rChamferStart * 2)} Z${fmtC(zClear)}`);
      lines.push(`G01 Z${fmtC(0)} F${fmtF(finishFeedMmRev)}`);
      finPts.push({ z: zClear, r: rChamferStart }, { z: 0, r: rChamferStart });
      if (effChamfer > 0.02) {
        lines.push(`G01 X${fmtX(rTarget * 2)} Z${fmtC(-effChamfer)} F${fmtF(finishFeedMmRev)}`);
        finPts.push({ z: -effChamfer, r: rTarget });
      } else {
        lines.push(`G01 X${fmtX(rTarget * 2)} F${fmtF(finishFeedMmRev)}`);
        finPts.push({ z: 0, r: rTarget });
      }
      if (effUndercut > 0.02) {
        const zUcStart = Math.min(-effChamfer - 0.5, zDepth + effUndercut * 1.8);
        lines.push(`G01 Z${fmtC(zUcStart)} F${fmtF(finishFeedMmRev)}`);
        lines.push(
          `G01 X${fmtX(Math.max(2, (rTarget - effUndercut) * 2))} Z${fmtC(zDepth)} F${fmtF(finishFeedMmRev * 0.75)}`
        );
        lines.push(`G01 X${fmtX((rBlank + 1.5) * 2)} F${fmtF(finishFeedMmRev)}`);
        finPts.push(
          { z: zUcStart, r: rTarget },
          { z: zDepth, r: Math.max(1, rTarget - effUndercut) },
          { z: zDepth, r: rBlank + 1.5 }
        );
      } else {
        lines.push(`G01 Z${fmtC(zDepth)} F${fmtF(finishFeedMmRev)}`);
        lines.push(`G01 X${fmtX((rBlank + 1.5) * 2)} F${fmtF(finishFeedMmRev)}`);
        finPts.push({ z: zDepth, r: rTarget }, { z: zDepth, r: rBlank + 1.5 });
      }
      lines.push(`G00 Z${fmtC(zClear + 5)}`);
    }
    svgPasses.push({ kind: 'FINISH', pts: finPts });

    if (postConfig.useCoolant) lines.push('M09');
    lines.push('M05');
    if (isLinuxCnc) {
      lines.push(`G53 G00 X${fmtX(Math.max(finalCutDiaMm + 50, 120))} Z${fmtC(120)}`);
    } else if (isGenericPlain) {
      lines.push(`G00 X${fmtX(Math.max(finalCutDiaMm + 50, 120))} Z${fmtC(80)}`);
    } else {
      lines.push('G28 U0. W0.');
    }
    lines.push('M30');
    if (!isLinuxCnc && !isGenericPlain) lines.push('%');

    // Construct CustomJawProfile in latheData coordinates (z = 0 at chuckFace, z = jawLengthMm at nose)
    const jawLen = Math.max(pocketDepthMm + 8, jawLengthMm);
    const zSeatLocal = jawLen - pocketDepthMm;
    let customJawVertices: Array<{ z: number; r: number }>;
    if (gripMode === 'OUTSIDE') {
      const innerR = Math.max(3, Math.min(rTarget - 4, rBlank));
      const outerR = Math.max(rTarget + 20, 44);
      customJawVertices = [
        { z: 0, r: innerR },
        { z: zSeatLocal, r: innerR },
        ...(effUndercut > 0.02
          ? [
              { z: zSeatLocal, r: rTarget + effUndercut },
              { z: Math.min(jawLen - effChamfer - 0.3, zSeatLocal + effUndercut * 1.8), r: rTarget },
            ]
          : [{ z: zSeatLocal, r: rTarget }]),
        ...(effChamfer > 0.02
          ? [
              { z: jawLen - effChamfer, r: rTarget },
              { z: jawLen, r: rTarget + effChamfer },
            ]
          : [{ z: jawLen, r: rTarget }]),
        { z: jawLen, r: outerR },
        { z: 0, r: outerR },
      ];
    } else {
      const innerHoleR = Math.max(3, rTarget * 0.45);
      const flangeTopR = Math.max(rTarget + 12, rBlank);
      customJawVertices = [
        { z: 0, r: innerHoleR },
        { z: jawLen, r: innerHoleR },
        ...(effChamfer > 0.02
          ? [
              { z: jawLen, r: Math.max(innerHoleR + 1, rTarget - effChamfer) },
              { z: jawLen - effChamfer, r: rTarget },
            ]
          : [{ z: jawLen, r: rTarget }]),
        ...(effUndercut > 0.02
          ? [
              { z: Math.min(jawLen - effChamfer - 0.3, zSeatLocal + effUndercut * 1.8), r: rTarget },
              { z: zSeatLocal, r: Math.max(innerHoleR + 1, rTarget - effUndercut) },
            ]
          : [{ z: zSeatLocal, r: rTarget }]),
        { z: zSeatLocal, r: flangeTopR },
        { z: 0, r: flangeTopR },
      ];
    }

    const customJawProfile: CustomJawProfile = {
      id: 'jaws_custom',
      name: `Bored Soft Jaw Ø${(finalCutDiaMm * uScale).toFixed(isInch ? 4 : 2)} × ${(pocketDepthMm * uScale).toFixed(isInch ? 4 : 1)}${isInch ? 'in' : 'mm'}`,
      radialMode: 'ABSOLUTE_RADIUS',
      gripRadiusOffsetOrAbsMm: rTarget,
      jawLengthMm: jawLen,
      jawWidthMm: 22,
      shoulderOffsetFromNoseMm: pocketDepthMm,
      vertices: customJawVertices,
    };

    return {
      ncCode: lines.join('\n'),
      svgPasses,
      customJawProfile,
      jawVerticesLocalZ0Nose: customJawVertices.map((v) => ({
        z: v.z - jawLen, // shifted so Z=0 is soft-jaw front nose!
        r: v.r,
      })),
      rTarget,
      rBlank,
      zDepth,
      jawLen,
    };
  }, [
    units,
    postConfig.xMode,
    postConfig.progNum,
    postConfig.dialect,
    postConfig.useCoolant,
    activeTool,
    finalCutDiaMm,
    gripMode,
    blankDiaMm,
    pocketDepthMm,
    undercutEnabled,
    undercutDepthMm,
    chamferMm,
    selectedFeatureLabel,
    uLbl,
    stock.workOffset,
    cssMMin,
    maxRpmClamp,
    skimFaceZ0,
    roughFeedMmRev,
    finishAllowMm,
    docMm,
    finishFeedMmRev,
    jawLengthMm,
  ]);

  if (!isOpen || isPicking3D) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(generated.ncCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([generated.ncCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `O9010_SOFT_JAW_${gripMode}_${finalCutDiaMm.toFixed(2).replace('.', '_')}MM.${postConfig.fileExtension || 'nc'}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplySetup = () => {
    onApplyToSetup(generated.customJawProfile, gripMode, finalCutDiaMm);
    setAppliedBanner(true);
    setTimeout(() => setAppliedBanner(false), 2400);
  };

  // SVG Cross-Section Coordinate Mapping (Z=0 at jaw nose, chuck face at -jawLen, part extending +Z right)
  const svgW = 540;
  const svgH = 215;
  const zMinView = -generated.jawLen - 16;
  const zMaxView = Math.max(18, pocketDepthMm * 0.9);
  const rMaxView = Math.max(generated.rTarget + 24, generated.rBlank + 14, 48);
  const scaleZ = (svgW - 56) / Math.max(20, zMaxView - zMinView);
  const scaleR = (svgH - 42) / Math.max(15, rMaxView);
  const sc = Math.min(scaleZ, scaleR);
  const ox = 28 - zMinView * sc;
  const oy = svgH - 22;
  const toSx = (z: number) => ox + z * sc;
  const toSy = (r: number) => oy - r * sc;

  const jawPolyPoints = generated.jawVerticesLocalZ0Nose
    .map((p) => `${toSx(p.z).toFixed(1)},${toSy(p.r).toFixed(1)}`)
    .join(' ');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/75 p-4 font-sans">
      <div className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-sm bg-tc-s2 border border-tc-b2 shadow-2xl overflow-hidden text-tc-fg2">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-tc-s4 border-b border-tc-b2">
          <div className="flex items-center gap-2.5">
            <Wrench className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-tc-fg1">
                Soft-Jaw Boring Cycle Generator
              </h2>
              <p className="text-[11px] text-tc-fg4">
                Precision G-code generator for boring 3-jaw chuck soft jaws or pie-jaws with 3D workpiece feature snapping
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onStartPick3D}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xs bg-amber-500 hover:bg-amber-400 text-[#111215] font-semibold text-xs transition-colors cursor-pointer"
              title="Temporarily switch to the 3D viewport and click any OD cylinder or ID bore feature on the part"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Select Feature on 3D Model
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xs text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s6b cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Body */}
        <div className="flex-1 min-h-0 grid grid-cols-12 divide-x divide-tc-b2 overflow-hidden">
          {/* Left Column: Parametric Jaw & Tool Controls (5 cols) */}
          <div className="col-span-5 p-4 space-y-3.5 text-xs overflow-y-auto">
            {/* Quick Detected Part Features */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-tc-fg4">
                  Detected Model Features
                </span>
                <span className="text-[10px] font-mono text-amber-800 dark:text-amber-300 truncate max-w-[200px]">
                  {selectedFeatureLabel}
                </span>
              </div>
              <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto pr-1">
                {detectedFeatures.map((feat, idx) => {
                  const isActive =
                    feat.gripMode === gripMode && Math.abs(feat.diaMm - targetDiaMm) < 0.02;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => applyPickedFeature(feat)}
                      className={`px-2 py-1 rounded-xs border text-[10.5px] font-mono cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-amber-500/20 border-amber-500/70 text-amber-900 dark:text-amber-200'
                          : 'bg-tc-s4h border-tc-b2 text-tc-fg3 hover:border-tc-b4'
                      }`}
                    >
                      {feat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clamping Mode & Jaw Material */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">Clamping Mode</label>
                <div className="grid grid-cols-2 bg-tc-s0 p-0.5 rounded-xs border border-tc-b2">
                  <button
                    type="button"
                    onClick={() => setGripMode('OUTSIDE')}
                    className={`py-1 text-[11px] font-medium rounded-xs cursor-pointer ${
                      gripMode === 'OUTSIDE'
                        ? 'bg-tc-s6b text-amber-800 dark:text-amber-300'
                        : 'text-tc-fg4 hover:text-tc-fg1'
                    }`}
                  >
                    OD Pocket
                  </button>
                  <button
                    type="button"
                    onClick={() => setGripMode('INSIDE')}
                    className={`py-1 text-[11px] font-medium rounded-xs cursor-pointer ${
                      gripMode === 'INSIDE'
                        ? 'bg-tc-s6b text-tc-sky'
                        : 'text-tc-fg4 hover:text-tc-fg1'
                    }`}
                  >
                    ID Step
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">Soft-Jaw Material</label>
                <div className="grid grid-cols-2 bg-tc-s0 p-0.5 rounded-xs border border-tc-b2">
                  <button
                    type="button"
                    onClick={() => handleMaterialChange('AL_6061')}
                    className={`py-1 text-[11px] font-medium rounded-xs cursor-pointer ${
                      jawMat === 'AL_6061'
                        ? 'bg-tc-s6b text-tc-fg1'
                        : 'text-tc-fg4 hover:text-tc-fg1'
                    }`}
                  >
                    6061 Alum
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMaterialChange('STEEL_1018')}
                    className={`py-1 text-[11px] font-medium rounded-xs cursor-pointer ${
                      jawMat === 'STEEL_1018'
                        ? 'bg-tc-s6b text-tc-fg1'
                        : 'text-tc-fg4 hover:text-tc-fg1'
                    }`}
                  >
                    1018 Steel
                  </button>
                </div>
              </div>
            </div>

            {/* Pocket Geometry Inputs */}
            <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-tc-b1">
              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">
                  Target Part Grip Ø ({uLbl})
                </label>
                <input
                  type="number"
                  step={units === 'INCH' ? 0.005 : 0.1}
                  value={Number(toDisplayLen(targetDiaMm, units).toFixed(dec))}
                  onChange={(e) =>
                    setTargetDiaMm(Math.max(2, fromDisplayLen(Number(e.target.value) || 0, units)))
                  }
                  className="w-full px-2 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-xs text-tc-fg1"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">
                  Size Offset / Preload ({uLbl})
                </label>
                <input
                  type="number"
                  step={units === 'INCH' ? 0.0005 : 0.01}
                  value={Number(toDisplayLen(preloadOffsetMm, units).toFixed(dec))}
                  onChange={(e) =>
                    setPreloadOffsetMm(fromDisplayLen(Number(e.target.value) || 0, units))
                  }
                  className="w-full px-2 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-xs text-tc-fg1"
                />
              </div>

              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">
                  {gripMode === 'OUTSIDE' ? 'Pre-Bored Blank Ø' : 'Blank Jaw Boss Ø'} ({uLbl})
                </label>
                <input
                  type="number"
                  step={units === 'INCH' ? 0.01 : 0.5}
                  value={Number(toDisplayLen(blankDiaMm, units).toFixed(dec))}
                  onChange={(e) =>
                    setBlankDiaMm(Math.max(2, fromDisplayLen(Number(e.target.value) || 0, units)))
                  }
                  className="w-full px-2 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-xs text-tc-fg1"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">
                  Seat Pocket Depth Z ({uLbl})
                </label>
                <input
                  type="number"
                  step={units === 'INCH' ? 0.01 : 0.5}
                  value={Number(toDisplayLen(pocketDepthMm, units).toFixed(dec))}
                  onChange={(e) =>
                    setPocketDepthMm(Math.max(2, fromDisplayLen(Number(e.target.value) || 0, units)))
                  }
                  className="w-full px-2 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-xs text-tc-fg1"
                />
              </div>

              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">
                  Entrance Chamfer ({uLbl})
                </label>
                <input
                  type="number"
                  step={units === 'INCH' ? 0.005 : 0.25}
                  value={Number(toDisplayLen(chamferMm, units).toFixed(dec))}
                  onChange={(e) =>
                    setChamferMm(Math.max(0, fromDisplayLen(Number(e.target.value) || 0, units)))
                  }
                  className="w-full px-2 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-xs text-tc-fg1"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">
                  Jaw Total Length ({uLbl})
                </label>
                <input
                  type="number"
                  step={units === 'INCH' ? 0.05 : 1}
                  value={Number(toDisplayLen(jawLengthMm, units).toFixed(dec))}
                  onChange={(e) =>
                    setJawLengthMm(Math.max(12, fromDisplayLen(Number(e.target.value) || 0, units)))
                  }
                  className="w-full px-2 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-xs text-tc-fg1"
                />
              </div>
            </div>

            {/* Relief Undercut & Face Z0 Skim Toggles */}
            <div className="space-y-2 pt-1 border-t border-tc-b1">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[11px] text-tc-fg3">
                  Skim Jaw Front Face at Z0 (Witness Plane)
                </span>
                <input
                  type="checkbox"
                  checked={skimFaceZ0}
                  onChange={(e) => setSkimFaceZ0(e.target.checked)}
                  className="accent-amber-500"
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={undercutEnabled}
                    onChange={(e) => setUndercutEnabled(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span className="text-[11px] text-tc-fg3">
                    Back-Corner Seat Relief Undercut
                  </span>
                </label>
                {undercutEnabled && (
                  <input
                    type="number"
                    step={units === 'INCH' ? 0.005 : 0.1}
                    value={Number(toDisplayLen(undercutDepthMm, units).toFixed(dec))}
                    onChange={(e) =>
                      setUndercutDepthMm(
                        Math.max(0.15, fromDisplayLen(Number(e.target.value) || 0, units))
                      )
                    }
                    className="w-20 px-1.5 py-0.5 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-[11px] text-right text-tc-fg1"
                  />
                )}
              </div>
            </div>

            {/* Tool & Cutting Parameters */}
            <div className="space-y-2.5 pt-1 border-t border-tc-b1">
              <div>
                <label className="block text-[10.5px] text-tc-fg4 mb-1">
                  Turret Cutting Tool
                </label>
                <select
                  value={activeTool?.id || ''}
                  onChange={(e) => setToolId(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-[11px] text-tc-fg1"
                >
                  {candidateTools.map((t) => (
                    <option key={t.id} value={t.id}>
                      T{String(t.station).padStart(2, '0')} · {t.name} ({t.holder})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="block text-[10px] text-tc-fg4 mb-0.5">DOC ({uLbl})</label>
                  <input
                    type="number"
                    step={units === 'INCH' ? 0.005 : 0.2}
                    value={Number(toDisplayLen(docMm, units).toFixed(dec))}
                    onChange={(e) =>
                      setDocMm(Math.max(0.2, fromDisplayLen(Number(e.target.value) || 0, units)))
                    }
                    className="w-full px-1.5 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-[11px] text-tc-fg1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-tc-fg4 mb-0.5">Feed/Rev</label>
                  <input
                    type="number"
                    step={units === 'INCH' ? 0.001 : 0.02}
                    value={Number(toDisplayLen(roughFeedMmRev, units).toFixed(dec))}
                    onChange={(e) =>
                      setRoughFeedMmRev(
                        Math.max(0.02, fromDisplayLen(Number(e.target.value) || 0, units))
                      )
                    }
                    className="w-full px-1.5 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-[11px] text-tc-fg1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-tc-fg4 mb-0.5">
                    CSS ({units === 'INCH' ? 'SFM' : 'm/m'})
                  </label>
                  <input
                    type="number"
                    step={10}
                    value={Math.round(units === 'INCH' ? cssMMin * 3.28084 : cssMMin)}
                    onChange={(e) => {
                      const v = Math.max(20, Number(e.target.value) || 100);
                      setCssMMin(units === 'INCH' ? v / 3.28084 : v);
                    }}
                    className="w-full px-1.5 py-1 rounded-xs bg-tc-s0 border border-tc-b2 font-mono text-[11px] text-tc-fg1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-amber-800 dark:text-amber-300 mb-0.5">G50 Max S</label>
                  <input
                    type="number"
                    step={50}
                    value={maxRpmClamp}
                    onChange={(e) => setMaxRpmClamp(Math.max(200, Number(e.target.value) || 1200))}
                    className="w-full px-1.5 py-1 rounded-xs bg-tc-s0 border border-amber-500/40 font-mono text-[11px] text-amber-900 dark:text-amber-200"
                  />
                </div>
              </div>
            </div>

            {/* Validation Alerts */}
            {(safetyIssues.errs.length > 0 || safetyIssues.warns.length > 0) && (
              <div className="space-y-1.5">
                {safetyIssues.errs.map((err, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 p-2 rounded-xs bg-red-500/10 dark:bg-red-950/40 border border-red-500/50 text-[11px] text-red-800 dark:text-red-200"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <span>{err}</span>
                  </div>
                ))}
                {safetyIssues.warns.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 p-2 rounded-xs bg-amber-500/10 dark:bg-amber-950/35 border border-amber-500/40 text-[11px] text-amber-900 dark:text-amber-200"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Live 2D Jaw + Toolpath SVG & Generated NC Program (7 cols) */}
          <div className="col-span-7 p-4 flex flex-col gap-3 overflow-y-auto">
            {/* 2D Cross-Section Preview */}
            <div className="rounded-xs bg-tc-s0 border border-tc-b2 p-2.5">
              <div className="flex items-center justify-between text-[10.5px] font-mono text-tc-fg4 mb-1.5">
                <span>
                  2D JAW POCKET &amp; TOOLPATH PREVIEW (Z0 = JAW FRONT NOSE · FINAL Ø
                  {toDisplayLen(finalCutDiaMm, units).toFixed(dec)} {uLbl})
                </span>
                <span className="text-tc-sky">
                  {generated.svgPasses.filter((p) => p.kind === 'ROUGH').length} Rough + 1 Finish
                </span>
              </div>
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-48 block">
                {/* Spindle Centerline */}
                <line
                  x1={12}
                  y1={oy}
                  x2={svgW - 12}
                  y2={oy}
                  stroke={isLight ? '#646e80' : '#52525b'}
                  strokeWidth={1}
                  strokeDasharray="8 4 2 4"
                />
                <text x={svgW - 58} y={oy - 4} fill={isLight ? '#555e70' : '#71717a'} fontSize={9} fontFamily="monospace">
                  ℄ SPINDLE X0
                </text>

                {/* Chuck Body Face Left of Jaws */}
                <rect
                  x={toSx(-generated.jawLen - 14)}
                  y={toSy(rMaxView - 4)}
                  width={14 * sc}
                  height={(rMaxView - 8) * sc}
                  fill={isLight ? '#b2bac8' : '#23262d'}
                  stroke={isLight ? '#646e80' : '#3f434e'}
                  strokeWidth={1}
                />

                {/* Raw Unmachined Soft-Jaw Blank Ghost */}
                {gripMode === 'OUTSIDE' && (
                  <rect
                    x={toSx(-pocketDepthMm)}
                    y={toSy(generated.rTarget)}
                    width={pocketDepthMm * sc}
                    height={Math.max(0, (generated.rTarget - generated.rBlank) * sc)}
                    fill="#f59e0b"
                    fillOpacity={isLight ? 0.16 : 0.12}
                    stroke={isLight ? '#d97706' : '#f59e0b'}
                    strokeOpacity={isLight ? 0.5 : 0.35}
                    strokeDasharray="3 2"
                  />
                )}

                {/* Finished Soft-Jaw Cross-Section Polygon */}
                <polygon
                  points={jawPolyPoints}
                  fill={isLight ? '#8f99ab' : '#3a3f4b'}
                  stroke={isLight ? '#495160' : '#9ca3af'}
                  strokeWidth={1.3}
                />

                {/* Ghosted Clamped Workpiece Seated Against Pocket Shoulder */}
                <rect
                  x={toSx(-pocketDepthMm)}
                  y={
                    gripMode === 'OUTSIDE'
                      ? toSy(generated.rTarget)
                      : toSy(generated.rTarget + 10)
                  }
                  width={(pocketDepthMm + 16) * sc}
                  height={
                    gripMode === 'OUTSIDE'
                      ? generated.rTarget * sc
                      : 10 * sc
                  }
                  fill={isLight ? '#0284c7' : '#38bdf8'}
                  fillOpacity={isLight ? 0.14 : 0.11}
                  stroke={isLight ? '#0369a1' : '#38bdf8'}
                  strokeOpacity={isLight ? 0.55 : 0.45}
                  strokeDasharray="4 3"
                />

                {/* Toolpath Passes */}
                {generated.svgPasses.map((pass, idx) => (
                  <polyline
                    key={idx}
                    fill="none"
                    stroke={
                      pass.kind === 'FINISH'
                        ? isLight
                          ? '#15803d'
                          : '#22c55e'
                        : isLight
                        ? '#d97706'
                        : '#f59e0b'
                    }
                    strokeWidth={pass.kind === 'FINISH' ? 1.8 : 1.0}
                    strokeOpacity={pass.kind === 'FINISH' ? 0.95 : 0.65}
                    points={pass.pts
                      .map((pt) => `${toSx(pt.z).toFixed(1)},${toSy(pt.r).toFixed(1)}`)
                      .join(' ')}
                  />
                ))}

                {/* Z0 Witness Marker */}
                <line
                  x1={toSx(0)}
                  y1={14}
                  x2={toSx(0)}
                  y2={oy + 8}
                  stroke={isLight ? '#d97706' : '#f59e0b'}
                  strokeWidth={0.9}
                  strokeDasharray="2 2"
                />
                <text x={toSx(0) + 3} y={22} fill={isLight ? '#b45309' : '#fbbf24'} fontSize={9} fontFamily="monospace">
                  Z0 JAW NOSE
                </text>
              </svg>
            </div>

            {/* Generated G-Code Listing */}
            <div className="flex-1 min-h-[190px] flex flex-col rounded-xs bg-tc-s0 border border-tc-b2 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1.5 bg-tc-s3 border-b border-tc-b2 text-[10.5px] font-mono text-tc-fg4">
                <span>GENERATED NC PROGRAM ({postConfig.dialect})</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-xs bg-tc-s6 hover:bg-tc-s7 text-tc-fg2 cursor-pointer"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-xs bg-tc-s6 hover:bg-tc-s7 text-tc-fg2 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Download .{postConfig.fileExtension || 'nc'}
                  </button>
                </div>
              </div>
              <pre className="flex-1 p-3 overflow-auto font-mono text-[11px] leading-relaxed text-tc-fg3 select-text">
                {generated.ncCode}
              </pre>
            </div>

            {/* Action Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {appliedBanner ? (
                <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                  <CheckCircle2 className="w-4 h-4" />
                  Bored soft-jaw profile applied to active 2D &amp; 3D chuck setup!
                </div>
              ) : (
                <span className="text-[11px] text-tc-fg4">
                  Apply bored geometry to workholding setup or simulate in G-code backplotter
                </span>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safetyIssues.errs.length > 0}
                  onClick={() => {
                    onLoadInBackplotter(generated.ncCode);
                    onClose();
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xs bg-tc-s5 hover:bg-tc-s7 disabled:opacity-40 border border-tc-b3 text-xs font-medium text-tc-fg2 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-tc-sky" />
                  Simulate in Backplotter
                </button>
                <button
                  type="button"
                  disabled={safetyIssues.errs.length > 0}
                  onClick={handleApplySetup}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xs bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Apply Bored Jaws to Setup
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
