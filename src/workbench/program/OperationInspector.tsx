import { resolveRequiredSpindleDir } from '../../data/presets';
import { BLOCK_COLORS, WORK_MATERIALS } from '../../data/latheData';
import { resolveOpToolStation } from '../../utils/toolStation';
import { useWorkbench } from '../WorkbenchContext';
import { OpInspectorHeader } from './ops/OpInspectorHeader';
import { OpToolSection } from './ops/OpToolSection';
import { OpFeedsSection } from './ops/OpFeedsSection';
import { SketchChainSection } from './ops/SketchChainSection';
import { FaceSection } from './ops/FaceSection';
import { StraightTurnSection } from './ops/StraightTurnSection';
import { RoughSection } from './ops/RoughSection';
import { RadialRoughSection } from './ops/RadialRoughSection';
import { FinishSection } from './ops/FinishSection';
import { ThreadSection } from './ops/ThreadSection';
import { CenterDrillSection } from './ops/CenterDrillSection';
import { DrillSection } from './ops/DrillSection';
import { TapSection } from './ops/TapSection';
import { OdGrooveSection } from './ops/OdGrooveSection';
import { IdGrooveSection } from './ops/IdGrooveSection';
import { FaceGrooveSection } from './ops/FaceGrooveSection';
import { PartOffSection } from './ops/PartOffSection';
import { CustomPathSection } from './ops/CustomPathSection';
import { MachineFunctionSection } from './ops/MachineFunctionSection';

/** Block inspector for the selected operation. */
export function OperationInspector() {
  const {
    flowSelection,
    inspectorSectionTab,
    odProfile,
    ops,
    postConfig,
    stock,
    tools,
    turretOccupancy,
  } = useWorkbench();

  if (flowSelection.kind !== 'BLOCK') return null;
  const opIdx = ops.findIndex((o) => o.id === flowSelection.opId);
  const op = ops[opIdx];
  if (!op) return null;
  const swatch = BLOCK_COLORS[opIdx % BLOCK_COLORS.length];
  const mat = WORK_MATERIALS.find((m) => m.id === stock.materialId) || WORK_MATERIALS[0];
  const assignedTool = tools.find((t) => t.id === op.toolId) || tools[0];
  const stInfo =
    op.type === 'MACHINE_FN' ? null : resolveOpToolStation(op, assignedTool, postConfig.tDigits);
  const effectiveOffsetInput =
    op.toolOffset !== undefined
      ? op.toolOffset
      : op.toolStation !== undefined
        ? 0
        : (assignedTool?.offsetNumber ?? 0);

  const isConstRpm =
    op.type === 'OD_THREAD' ||
    op.type === 'ID_THREAD' ||
    op.type === 'DRILL' ||
    op.type === 'CENTER_DRILL' ||
    op.type === 'TAP' ||
    op.spindleMode === 'RPM';
  const g50Cap = Math.min(op.maxRpm ?? 2800, stock.maxSpindleRpm || 4000);
  const odMinProfile =
    odProfile.length > 0
      ? Math.max(2, Math.min(...odProfile.map((p) => Math.max(1, p.x))))
      : stock.od * 0.5;
  const dMax =
    op.type === 'DRILL' || op.type === 'CENTER_DRILL' || op.type === 'TAP'
      ? Math.max(2, op.majorDia || assignedTool?.ic || 12)
      : (op.startDia ?? op.majorDia ?? stock.od);
  const dMin =
    op.type === 'DRILL' || op.type === 'CENTER_DRILL' || op.type === 'TAP'
      ? Math.max(2, op.majorDia || assignedTool?.ic || 12)
      : op.type === 'FACE' || op.type === 'PART_OFF'
        ? Math.max(0.5, op.targetDia ?? op.endDia ?? stock.id)
        : op.type === 'OD_ROUGH' || op.type === 'OD_RADIAL_ROUGH' || op.type === 'OD_FINISH'
          ? odMinProfile
          : Math.max(2, op.targetDia ?? op.majorDia ?? stock.od * 0.6);

  const vcMpm = op.css ?? 200;
  const rawRpmAtMaxD = isConstRpm
    ? (op.rpm ?? 1000)
    : (1000 * vcMpm) / (Math.PI * Math.max(1, dMax));
  const rawRpmAtMinD = isConstRpm
    ? (op.rpm ?? 1000)
    : (1000 * vcMpm) / (Math.PI * Math.max(1, dMin));
  const rpmStart = Math.round(Math.min(g50Cap, rawRpmAtMaxD));
  const rpmPeak = Math.round(Math.min(g50Cap, rawRpmAtMinD));
  const hitsG50 = !isConstRpm && rawRpmAtMinD > g50Cap + 5;

  const feedMmRev =
    op.type === 'OD_THREAD' || op.type === 'ID_THREAD' || op.type === 'TAP'
      ? (op.pitch ?? assignedTool?.tapPitchMm ?? 1.5)
      : (op.feed ?? 0.22);
  const nrMm = assignedTool?.nr || 0.8;
  const canEstFinish =
    op.type !== 'DRILL' &&
    op.type !== 'CENTER_DRILL' &&
    op.type !== 'TAP' &&
    op.type !== 'OD_THREAD' &&
    op.type !== 'ID_THREAD' &&
    nrMm > 0.05;
  const rzUm = canEstFinish ? (feedMmRev * feedMmRev * 1000) / (8 * nrMm) : 0;
  const raUm = rzUm * 0.256;

  const effApMm =
    op.type === 'FACE'
      ? (op.docZ ?? 0.75)
      : op.type === 'OD_RADIAL_ROUGH'
        ? (op.radialAxialStepMm ?? (assignedTool?.ic || 3.0) * 0.75)
        : op.type === 'OD_FINISH' || op.type === 'ID_FINISH'
          ? 0.35
          : op.type === 'OD_GROOVE' || op.type === 'ID_GROOVE' || op.type === 'PART_OFF'
            ? assignedTool?.ic || 3.0
            : (op.doc ?? 2.0);
  const effVcMpm = isConstRpm ? (Math.PI * dMax * (op.rpm ?? 1000)) / 1000 : vcMpm;
  const mrrCm3Min = effApMm * feedMmRev * effVcMpm;
  const estKw = (mrrCm3Min * (mat.kc1_1 || 1800)) / 60000;
  const resolvedDir =
    op.spindleDir && op.spindleDir !== 'AUTO'
      ? op.spindleDir
      : assignedTool
        ? resolveRequiredSpindleDir(assignedTool, postConfig.turret || 'REAR')
        : 'CW';
  const resolvedMCode = resolvedDir === 'CCW' ? 'M04' : 'M03';
  const hasConflict = Boolean(turretOccupancy.conflictByOpId[op.id]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Pinned Sticky Block Header + Zero-Scroll Telemetry + Sub-Tab Switcher */}
      <OpInspectorHeader
        assignedTool={assignedTool}
        canEstFinish={canEstFinish}
        estKw={estKw}
        hasConflict={hasConflict}
        hitsG50={hitsG50}
        isConstRpm={isConstRpm}
        mat={mat}
        mrrCm3Min={mrrCm3Min}
        op={op}
        opIdx={opIdx}
        raUm={raUm}
        resolvedMCode={resolvedMCode}
        rpmPeak={rpmPeak}
        rpmStart={rpmStart}
        stInfo={stInfo}
        swatch={swatch}
      />

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {/* Tool Selection & Manual Turret Station Assignment */}
        <OpToolSection
          assignedTool={assignedTool}
          effectiveOffsetInput={effectiveOffsetInput}
          op={op}
          stInfo={stInfo}
        />

        {/* Cutting Speed, Feedrate & Coolant */}
        <OpFeedsSection
          assignedTool={assignedTool}
          isConstRpm={isConstRpm}
          mat={mat}
          op={op}
          resolvedDir={resolvedDir}
          resolvedMCode={resolvedMCode}
        />

        {/* OPERATION-SPECIFIC PARAMETERS (With X/Z Color Coding & Progressive Disclosure) */}
        {(op.type === 'MACHINE_FN' ||
          inspectorSectionTab === 'GEOMETRY' ||
          inspectorSectionTab === 'ALL') && (
          <>
            <SketchChainSection op={op} />

            <FaceSection op={op} />

            <StraightTurnSection op={op} />

            <RoughSection op={op} />

            <RadialRoughSection assignedTool={assignedTool} op={op} />

            <FinishSection op={op} />

            <ThreadSection op={op} />

            <CenterDrillSection op={op} />

            <DrillSection op={op} />

            <TapSection op={op} />

            <OdGrooveSection op={op} />

            <IdGrooveSection op={op} />

            <FaceGrooveSection op={op} />

            <PartOffSection op={op} />

            <CustomPathSection op={op} />

            <MachineFunctionSection op={op} />
          </>
        )}
      </div>
    </div>
  );
}
