import { PenTool, Trash2, Wrench } from 'lucide-react';
import {
  describeRearTurretToolSetup,
  INSERT_CATALOG,
  INSERT_POINT_ANGLES,
  parseIsoDesignation,
} from '../../data/presets';
import { InsertShapeCode, IsoTool, ToolCategory, ToolMountingOrientation } from '../../types/cam';
import { ToolIsoDiagram } from '../../components/ToolIsoDiagram';
import { NumericInput } from '../../components/NumericInput';
import { formatDisplayLen } from '../../utils/units';
import { useWorkbench } from '../WorkbenchContext';

/** Editor for the selected tool, with turret map and conflicts. */
export function ToolDetailPanel() {
  const {
    lenScale,
    postConfig,
    selectedToolId,
    setSelectedToolId,
    setToolCatalogOpen,
    setToolholderEditorToolId,
    setTools,
    tools,
    uLen,
    units,
  } = useWorkbench();

  const activeTool = tools.find((t) => t.id === selectedToolId) || tools[0];
  if (!activeTool) return null;
  const updateActiveTool = (patch: Partial<IsoTool>) => {
    setTools((prev) => prev.map((t) => (t.id === activeTool.id ? { ...t, ...patch } : t)));
  };
  const matchingInserts = INSERT_CATALOG.filter((ins) => ins.shape === activeTool.shape);
  const otherInserts = INSERT_CATALOG.filter((ins) => ins.shape !== activeTool.shape);

  return (
    <>
      <div className="flex items-center justify-between border-b border-tc-b2 pb-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-tc-fg1">
            {activeTool.name} (Default T{String(activeTool.station).padStart(2, '0')})
          </h2>
          <p className="text-xs text-tc-fg4 mt-0.5">
            Enter any ISO 5608/6261 Holder and ISO 1832 Insert code, or browse the RH / LH / Neutral
            catalog to configure holder hand, insert shape, and nose vector.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setToolholderEditorToolId(activeTool.id)}
            className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-amber/50 rounded-sm text-xs text-tc-amber flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <PenTool className="w-3.5 h-3.5" /> Edit Tool & Insert Geometry
          </button>
          <button
            type="button"
            onClick={() => setToolCatalogOpen(true)}
            className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-sky flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Wrench className="w-3.5 h-3.5" /> Browse Holders
          </button>
          {tools.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const next = tools.filter((t) => t.id !== activeTool.id);
                setTools(next);
                setSelectedToolId(next[0].id);
              }}
              className="px-2.5 py-1 bg-red-500/15 dark:bg-red-950/60 hover:bg-red-500/20 dark:bg-red-900/70 border border-red-500/40 rounded-sm text-xs text-red-800 dark:text-red-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Tool
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-6 space-y-3">
          <ToolIsoDiagram tool={activeTool} units={units} turret={postConfig.turret || 'REAR'} large />
          <div className="bg-tc-s4 border border-tc-b2 rounded-sm p-3 text-xs text-tc-fg4 space-y-1 font-mono">
            <div>Included Point Angle εr: {INSERT_POINT_ANGLES[activeTool.shape] || 80}°</div>
            <div>
              Entering Angle κr: {activeTool.kr}° · Hand:{' '}
              {activeTool.hand === 'L'
                ? 'Left-Hand (LH)'
                : activeTool.hand === 'N'
                  ? 'Straight / Neutral (N)'
                  : 'Right-Hand (RH)'}
            </div>
            <div className="text-tc-emerald-hi">
              Turret Setup ({postConfig.turret === 'FRONT' ? 'Front -X' : 'Slant-Bed Rear +X'}):{' '}
              {describeRearTurretToolSetup(activeTool, postConfig.turret || 'REAR').detailLabel}
            </div>
            <div>Imaginary Tool Nose Vector: Fanuc Direction T{activeTool.tip} (G41/G42)</div>
            <div className="pt-1 border-t border-tc-b1 flex items-center justify-between text-tc-fg3">
              <span>
                Holder Envelope:{' '}
                {activeTool.holderGeometry?.mode === 'CUSTOM_POLYGON'
                  ? `Custom Polygon (${activeTool.holderGeometry.customPolygon?.length ?? 0} pts · ${formatDisplayLen(activeTool.holderGeometry.holderThicknessMm ?? activeTool.shank, units)}${uLen} deep)`
                  : activeTool.holderGeometry
                    ? `Parametric (${formatDisplayLen(activeTool.holderGeometry.shankSizeMm ?? activeTool.shank, units)}×${formatDisplayLen(activeTool.holderGeometry.shankLengthMm ?? 72, units)}×${formatDisplayLen(activeTool.holderGeometry.holderThicknessMm ?? activeTool.shank, units)}${uLen})`
                    : 'Approximate Default Envelope'}
                {activeTool.holderGeometry &&
                  (Math.abs(activeTool.holderGeometry.insertOffsetZMm ?? 0) >= 0.01 ||
                  Math.abs(activeTool.holderGeometry.insertOffsetRMm ?? 0) >= 0.01 ||
                  activeTool.holderGeometry.extraInsertOffsets?.some(
                    (o) => Math.abs(o.z) >= 0.01 || Math.abs(o.r) >= 0.01
                  )
                    ? ' · Insert Offset'
                    : '')}
                {activeTool.holderGeometry &&
                  (Math.abs(activeTool.holderGeometry.tipOffsetZMm ?? 0) >= 0.01 ||
                  Math.abs(activeTool.holderGeometry.tipOffsetRMm ?? 0) >= 0.01
                    ? ` · Tip (${formatDisplayLen(activeTool.holderGeometry.tipOffsetZMm ?? 0, units)}, ${formatDisplayLen(activeTool.holderGeometry.tipOffsetRMm ?? 0, units)})`
                    : '')}
              </span>
              <button
                type="button"
                onClick={() => setToolholderEditorToolId(activeTool.id)}
                className="text-[11px] text-tc-sky hover:underline cursor-pointer"
              >
                Edit Shape
              </button>
            </div>
          </div>
        </div>

        <div className="col-span-6 grid grid-cols-2 gap-3 content-start">
          <div className="col-span-2">
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Tool Description
            </label>
            <input
              type="text"
              value={activeTool.name}
              onChange={(e) => updateActiveTool({ name: e.target.value })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs text-tc-fg1"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Default Turret Station (1..24)
            </label>
            <NumericInput
              value={activeTool.station}
              onChangeValue={(val) => updateActiveTool({ station: val })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Default Offset # (0 = Station)
            </label>
            <NumericInput
              value={activeTool.offsetNumber}
              onChangeValue={(val) => updateActiveTool({ offsetNumber: val })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              ISO Holder Code
            </label>
            <input
              type="text"
              value={activeTool.holder}
              onChange={(e) => {
                const nextHolder = e.target.value;
                const parsed = parseIsoDesignation(nextHolder, activeTool.insert);
                updateActiveTool({ holder: nextHolder, ...parsed });
              }}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-sky"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              ISO 1832 Insert Code
            </label>
            <input
              type="text"
              value={activeTool.insert}
              onChange={(e) => {
                const nextInsert = e.target.value;
                const parsed = parseIsoDesignation(activeTool.holder, nextInsert);
                if (activeTool.category === 'DRILL') {
                  const parsedIc = parsed.ic;
                  const { ic: _ignoreIc, ...restParsed } = parsed;
                  updateActiveTool({
                    insert: nextInsert,
                    ...restParsed,
                    ...(restParsed.shape === 'W'
                      ? {
                          drillType: 'U_DRILL',
                          ...(parsedIc ? { uDrillInsertIc: parsedIc } : {}),
                        }
                      : {}),
                  });
                } else {
                  updateActiveTool({ insert: nextInsert, ...parsed });
                }
              }}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-amber"
            />
          </div>

          <div className="col-span-2">
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Insert Catalog Quick-Select (ISO 1832)
            </label>
            <select
              value={
                INSERT_CATALOG.some((ins) => ins.code === activeTool.insert)
                  ? activeTool.insert
                  : ''
              }
              onChange={(e) => {
                const chosen = INSERT_CATALOG.find((ins) => ins.code === e.target.value);
                if (!chosen) return;
                if (activeTool.category === 'DRILL') {
                  updateActiveTool({
                    insert: chosen.code,
                    shape: chosen.shape,
                    nr: chosen.nr,
                    grade: chosen.grade,
                    reliefAngle: chosen.reliefAngle,
                    ...(chosen.shape === 'W'
                      ? {
                          drillType: 'U_DRILL',
                          uDrillInsertIc: chosen.ic,
                          uDrillPointAngleDeg: activeTool.uDrillPointAngleDeg ?? 140,
                        }
                      : {}),
                  });
                } else {
                  updateActiveTool({
                    insert: chosen.code,
                    shape: chosen.shape,
                    nr: chosen.nr,
                    ic: chosen.ic,
                    grade: chosen.grade,
                    reliefAngle: chosen.reliefAngle,
                  });
                }
              }}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-amber"
            >
              <option value="">-- Custom Insert ({activeTool.insert}) --</option>
              {matchingInserts.length > 0 && (
                <optgroup label={`Matching Shape (${activeTool.shape})`}>
                  {matchingInserts.map((ins) => (
                    <option key={ins.code} value={ins.code}>
                      {ins.label}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="All Other ISO Inserts">
                {otherInserts.map((ins) => (
                  <option key={ins.code} value={ins.code}>
                    [{ins.shape}] {ins.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Tool Category
            </label>
            <select
              value={activeTool.category}
              onChange={(e) => {
                const nextCat = e.target.value as ToolCategory;
                updateActiveTool({
                  category: nextCat,
                  ...(nextCat === 'DRILL'
                    ? {
                        shape: 'DR',
                        tip: 7,
                        hand: 'N',
                        drillLength:
                          activeTool.drillLength ??
                          Math.round(Math.max(58, (activeTool.ic || 14) * 4.2)),
                      }
                    : {}),
                });
              }}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            >
              <option value="OD_TURN">OD_TURN (External)</option>
              <option value="ID_BORE">ID_BORE (Internal)</option>
              <option value="GROOVE">GROOVE / PARTING</option>
              <option value="FACE_GROOVE">FACE_GROOVE (Axial)</option>
              <option value="THREAD">THREADING</option>
              <option value="DRILL">DRILL (Axial)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Holder Hand (R / L / N)
            </label>
            <select
              value={activeTool.hand || (activeTool.category === 'DRILL' ? 'N' : 'R')}
              onChange={(e) => {
                const nextHand = e.target.value as 'R' | 'L' | 'N';
                const isId = activeTool.category === 'ID_BORE';
                const isFaceGrv = activeTool.category === 'FACE_GROOVE';
                const isThread = activeTool.category === 'THREAD';
                const autoTip =
                  activeTool.category === 'DRILL'
                    ? 7
                    : isFaceGrv
                      ? 3
                      : isId
                        ? nextHand === 'N'
                          ? 6
                          : activeTool.shape === 'G'
                            ? 6
                            : 2
                        : activeTool.category === 'GROOVE'
                          ? 8
                          : isThread
                            ? 3
                            : nextHand === 'L'
                              ? 4
                              : nextHand === 'N'
                                ? 8
                                : 3;
                updateActiveTool({
                  hand: nextHand,
                  tip: autoTip,
                  mounting: 'AUTO',
                });
              }}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-sky"
            >
              <option value="R">R — Right-Hand (Rear Inverted · M03 CW)</option>
              <option value="L">L — Left-Hand (OD Back-Turn M03 / ID Face-Up M04)</option>
              <option value="N">N — Straight / Neutral (Symmetric · M03 CW)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Insert Shape Code
            </label>
            <select
              value={activeTool.shape}
              onChange={(e) => updateActiveTool({ shape: e.target.value as InsertShapeCode })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            >
              <option value="C">C — 80° Rhombic</option>
              <option value="D">D — 55° Rhombic</option>
              <option value="V">V — 35° Rhombic</option>
              <option value="W">W — 80° Trigon</option>
              <option value="T">T — 60° Triangle</option>
              <option value="S">S — 90° Square</option>
              <option value="R">R — Round Button</option>
              <option value="G">G — Grooving / Cutoff Blade</option>
              <option value="TH">TH — 60°/55° Threading</option>
              <option value="DR">DR — 118° Point Drill</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Carbide Grade
            </label>
            <select
              value={activeTool.grade || 'GC4325'}
              onChange={(e) => updateActiveTool({ grade: e.target.value })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            >
              <option value="GC4325">GC4325 — CVD Steel Rough/Med (Gold)</option>
              <option value="GC1125">GC1125 — PVD Fine/Stainless (Gold)</option>
              <option value="H13A">H13A — Uncoated Aluminum/Ti (Silver)</option>
              <option value="CBN7015">CBN7015 — Hardened Steel CBN (Cyan)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Nose Radius R ({uLen})
            </label>
            <NumericInput
              value={activeTool.nr}
              scale={lenScale}
              onChangeValue={(val) => updateActiveTool({ nr: val })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Entering Angle κr (°)
            </label>
            <NumericInput
              value={activeTool.kr}
              onChangeValue={(val) => updateActiveTool({ kr: val })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              {activeTool.category === 'DRILL' || activeTool.shape === 'DR'
                ? `Drill Diameter Ø (${uLen})`
                : `IC / Groove Width (${uLen})`}
            </label>
            <NumericInput
              value={activeTool.ic}
              scale={lenScale}
              onChangeValue={(val) => updateActiveTool({ ic: val })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              {activeTool.category === 'ID_BORE'
                ? `Boring Bar Ø (${uLen})`
                : `Shank Size (${uLen})`}
            </label>
            <NumericInput
              value={activeTool.shank}
              scale={lenScale}
              onChangeValue={(val) =>
                updateActiveTool({
                  shank: val,
                  ...(activeTool.holderGeometry
                    ? {
                        holderGeometry: {
                          ...activeTool.holderGeometry,
                          shankSizeMm: val,
                        },
                      }
                    : {}),
                })
              }
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            />
          </div>

          {(activeTool.category === 'DRILL' || activeTool.shape === 'DR') &&
            (() => {
              const isUDrill =
                activeTool.drillType === 'U_DRILL' ||
                (activeTool.category === 'DRILL' && activeTool.shape === 'W');
              const isTap = !isUDrill && activeTool.drillType === 'TAP';
              const isCenter =
                !isUDrill &&
                !isTap &&
                (activeTool.drillType === 'CENTER' ||
                  (activeTool.centerDrillPilotDia !== undefined &&
                    activeTool.centerDrillPilotDia > 0));
              const drillSubtype: 'TWIST' | 'CENTER' | 'U_DRILL' | 'TAP' = isUDrill
                ? 'U_DRILL'
                : isTap
                  ? 'TAP'
                  : isCenter
                    ? 'CENTER'
                    : 'TWIST';
              return (
                <>
                  <div>
                    <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
                      Axial Tool Type / Style
                    </label>
                    <select
                      value={drillSubtype}
                      onChange={(e) => {
                        const next = e.target.value as 'TWIST' | 'CENTER' | 'U_DRILL' | 'TAP';
                        if (next === 'U_DRILL') {
                          updateActiveTool({
                            drillType: 'U_DRILL',
                            shape: 'W',
                            tapPitchMm: undefined,
                            centerDrillPilotDia: undefined,
                            centerDrillAngleDeg: undefined,
                            uDrillInsertIc: activeTool.uDrillInsertIc ?? 7.94,
                            uDrillFlangeDia:
                              activeTool.uDrillFlangeDia ??
                              Math.max((activeTool.ic || 25) + 7, activeTool.shank + 7, 34),
                            uDrillPointAngleDeg: activeTool.uDrillPointAngleDeg ?? 140,
                          });
                        } else if (next === 'TAP') {
                          updateActiveTool({
                            drillType: 'TAP',
                            shape: 'DR',
                            tapPitchMm: activeTool.tapPitchMm ?? 1.5,
                            centerDrillPilotDia: undefined,
                            centerDrillAngleDeg: undefined,
                            uDrillInsertIc: undefined,
                            uDrillFlangeDia: undefined,
                            uDrillPointAngleDeg: undefined,
                          });
                        } else if (next === 'CENTER') {
                          updateActiveTool({
                            drillType: 'CENTER',
                            shape: 'DR',
                            tapPitchMm: undefined,
                            centerDrillPilotDia:
                              activeTool.centerDrillPilotDia ??
                              Math.min(4.0, Math.max(1.5, (activeTool.ic || 8) * 0.4)),
                            centerDrillAngleDeg: activeTool.centerDrillAngleDeg ?? 60,
                            uDrillInsertIc: undefined,
                            uDrillFlangeDia: undefined,
                            uDrillPointAngleDeg: undefined,
                          });
                        } else {
                          updateActiveTool({
                            drillType: 'TWIST',
                            shape: 'DR',
                            tapPitchMm: undefined,
                            centerDrillPilotDia: undefined,
                            centerDrillAngleDeg: undefined,
                            uDrillInsertIc: undefined,
                            uDrillFlangeDia: undefined,
                            uDrillPointAngleDeg: undefined,
                          });
                        }
                      }}
                      className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-sky"
                    >
                      <option value="TWIST">Twist Drill (118° Point)</option>
                      <option value="U_DRILL">Indexable U-Drill (W-Type Inserts)</option>
                      <option value="CENTER">Combined Center Drill (60°)</option>
                      <option value="TAP">Rigid Tap (60° V-Thread)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
                      {isUDrill
                        ? `Usable Flute Length LU (${uLen})`
                        : isTap
                          ? `Tap Projection Length (${uLen})`
                          : `Drill Length (${uLen})`}
                    </label>
                    <NumericInput
                      value={
                        activeTool.drillLength ??
                        Math.round(
                          isUDrill
                            ? Math.max(40, (activeTool.ic || 25) * 3)
                            : isTap
                              ? Math.max(48, (activeTool.ic || 10) * 5.5)
                              : Math.max(58, (activeTool.ic || 14) * 4.2)
                        )
                      }
                      scale={lenScale}
                      onChangeValue={(val) => updateActiveTool({ drillLength: val })}
                      className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                  {isTap ? (
                    <div>
                      <label className="block text-[11px] font-mono uppercase text-tc-emerald mb-1">
                        Tap Thread Pitch ({uLen})
                      </label>
                      <NumericInput
                        value={activeTool.tapPitchMm ?? 1.5}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          updateActiveTool({ tapPitchMm: Math.max(0.2, val) })
                        }
                        className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-emerald"
                      />
                    </div>
                  ) : isUDrill ? (
                    <>
                      <div>
                        <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
                          W-Insert IC ({uLen})
                        </label>
                        <NumericInput
                          value={activeTool.uDrillInsertIc ?? 7.94}
                          scale={lenScale}
                          onChangeValue={(val) =>
                            updateActiveTool({ uDrillInsertIc: Math.max(3, val) })
                          }
                          className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-amber"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
                          Flange Ø DSFMS ({uLen})
                        </label>
                        <NumericInput
                          value={
                            activeTool.uDrillFlangeDia ??
                            Math.max((activeTool.ic || 25) + 7, activeTool.shank + 7, 34)
                          }
                          scale={lenScale}
                          onChangeValue={(val) => updateActiveTool({ uDrillFlangeDia: val })}
                          className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
                          Staggered Point Angle (°)
                        </label>
                        <NumericInput
                          value={activeTool.uDrillPointAngleDeg ?? 140}
                          onChangeValue={(val) =>
                            updateActiveTool({
                              uDrillPointAngleDeg: Math.max(120, Math.min(176, val)),
                            })
                          }
                          className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                        />
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
                        Center Pilot Ø ({uLen}, 0=Twist)
                      </label>
                      <NumericInput
                        value={activeTool.centerDrillPilotDia ?? 0}
                        scale={lenScale}
                        onChangeValue={(val) =>
                          updateActiveTool({
                            drillType: val > 0 ? 'CENTER' : 'TWIST',
                            centerDrillPilotDia: val > 0 ? val : undefined,
                            centerDrillAngleDeg:
                              val > 0 ? (activeTool.centerDrillAngleDeg ?? 60) : undefined,
                          })
                        }
                        className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                  )}
                </>
              );
            })()}

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Turret Pocket Mounting
            </label>
            <select
              value={activeTool.mounting || 'AUTO'}
              disabled={activeTool.category === 'DRILL' || activeTool.shape === 'DR'}
              onChange={(e) =>
                updateActiveTool({
                  mounting: e.target.value as ToolMountingOrientation,
                })
              }
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-emerald-hi disabled:opacity-50"
            >
              <option value="AUTO">
                Auto (
                {
                  describeRearTurretToolSetup(
                    { ...activeTool, mounting: 'AUTO' },
                    postConfig.turret || 'REAR'
                  ).shortBadge
                }
                )
              </option>
              <option value="INVERTED">
                Inverted (Face-Down · {postConfig.turret === 'FRONT' ? 'M04 CCW' : 'M03 CW'})
              </option>
              <option value="FACE_UP">
                Face-Up (Pocket Front · {postConfig.turret === 'FRONT' ? 'M03 CW' : 'M04 CCW'})
              </option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
              Fanuc Rear-Turret Tip (T1..T9)
            </label>
            <select
              value={activeTool.tip}
              onChange={(e) => updateActiveTool({ tip: Number(e.target.value) })}
              className="w-full bg-tc-s4 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
            >
              <option value={1}>T1 — ID Back-Bore (+Z, +X)</option>
              <option value={2}>T2 — ID Forward Bore (-Z, +X)</option>
              <option value={3}>T3 — OD Forward Turn (-Z, -X)</option>
              <option value={4}>T4 — OD Back-Turn (+Z, -X)</option>
              <option value={5}>T5 — Axial Tailstock (+Z)</option>
              <option value={6}>T6 — ID Radial Groove/Thread (+X)</option>
              <option value={7}>T7 — Axial Drill (-Z)</option>
              <option value={8}>T8 — OD Radial Groove/Neutral (-X)</option>
              <option value={9}>T9 — Nose Center (0, 0)</option>
            </select>
          </div>
        </div>
      </div>
    </>
  );
}
