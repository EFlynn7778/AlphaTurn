import { Disc } from 'lucide-react';
import { CamOperation, IsoTool } from '../../../types/cam';
import { ToolIsoDiagram } from '../../../components/ToolIsoDiagram';
import { TurretDiskWidget } from '../../../components/TurretDiskWidget';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';
import type { ResolvedOpStation } from '../../../utils/toolStation';

/** Tool selection and manual turret station assignment. */
interface OpToolSectionProps {
  assignedTool: IsoTool;
  effectiveOffsetInput: number;
  op: CamOperation;
  stInfo: ResolvedOpStation | null;
}

export function OpToolSection({
  assignedTool,
  effectiveOffsetInput,
  op,
  stInfo,
}: OpToolSectionProps) {
  const {
    handleAutoResolveTurretConflicts,
    inspectorSectionTab,
    inspectorTurretOpen,
    lenScale,
    ops,
    postConfig,
    setFlowSelection,
    setInspectorTurretOpen,
    setToolholderEditorToolId,
    setTools,
    tools,
    turretOccupancy,
    uLen,
    units,
    updateOp,
  } = useWorkbench();
  return (
    <>
      {op.type !== 'MACHINE_FN' &&
        stInfo &&
        (inspectorSectionTab === 'TOOLING' || inspectorSectionTab === 'ALL') && (
          <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[10px] font-mono uppercase text-tc-fg4">
                  Toolbox Cutting Tool
                </label>
                {assignedTool && (
                  <button
                    type="button"
                    onClick={() => setToolholderEditorToolId(assignedTool.id)}
                    className="text-[10px] font-mono text-tc-sky hover:underline cursor-pointer"
                    title="Edit custom toolholder shank or polygon clearance geometry"
                  >
                    Edit Holder...
                  </button>
                )}
              </div>
              <select
                value={op.toolId}
                onChange={(e) => updateOp(op.id, { toolId: e.target.value })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-amber"
              >
                {tools.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.holder} · {t.insert})
                  </option>
                ))}
              </select>
            </div>

            {inspectorSectionTab === 'TOOLING' && assignedTool && (
              <div className="pt-1">
                <ToolIsoDiagram
                  tool={assignedTool}
                  units={units}
                  turret={postConfig.turret || 'REAR'}
                />
              </div>
            )}

            <div className="pt-2 border-t border-tc-b1 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase text-tc-fg4">
                  Turret Station &amp; Offset
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setInspectorTurretOpen((v) => !v)}
                    className={`px-1.5 py-0.5 border rounded-xs text-[10px] font-mono flex items-center gap-1 cursor-pointer ${
                      turretOccupancy.conflictByOpId[op.id]
                        ? 'bg-red-500/15 dark:bg-red-950/60 border-red-500/60 text-red-800 dark:text-red-200'
                        : inspectorTurretOpen
                          ? 'bg-[#f59e0b]/20 border-tc-amber/60 text-tc-amber'
                          : 'bg-tc-s5 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
                    }`}
                    title="Open Interactive CNC Turret Disk & Station Conflict Map"
                  >
                    <Disc className="w-2.5 h-2.5" />
                    Turret Map
                  </button>
                  {stInfo.isManual && (
                    <button
                      type="button"
                      onClick={() =>
                        updateOp(op.id, {
                          toolStation: undefined,
                          toolOffset: undefined,
                        })
                      }
                      className="text-[10px] font-mono text-tc-sky hover:underline cursor-pointer"
                      title="Revert to selected tool's default station in Toolbox"
                    >
                      Reset (T{String(assignedTool?.station ?? 1).padStart(2, '0')})
                    </button>
                  )}
                  <span
                    className={`px-1.5 py-0.5 bg-tc-s5 border rounded-xs text-[11px] font-mono font-semibold tabular-nums ${
                      turretOccupancy.conflictByOpId[op.id]
                        ? 'border-red-500 text-red-700 dark:text-red-300'
                        : 'border-tc-b3 text-tc-amber'
                    }`}
                    title="NC tool call emitted for this operation"
                  >
                    {stInfo.tCode}
                  </span>
                </div>
              </div>

              {turretOccupancy.conflictByOpId[op.id] && (
                <div className="p-2 bg-red-500/12 dark:bg-red-950/45 border border-red-500/50 rounded-xs flex items-center justify-between gap-2 text-[10.5px] font-mono text-red-800 dark:text-red-200">
                  <span>
                    Station T{String(stInfo.station).padStart(2, '0')} shared by multiple tools!
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoResolveTurretConflicts}
                    className="px-1.5 py-0.5 bg-[#f59e0b] text-[#141517] font-semibold rounded-xs text-[10px] shrink-0 cursor-pointer"
                  >
                    Fix
                  </button>
                </div>
              )}

              {inspectorTurretOpen && (
                <TurretDiskWidget
                  mode="POPOVER"
                  ops={ops}
                  tools={tools}
                  tDigits={postConfig.tDigits}
                  activeStation={stInfo.station}
                  onSelectStation={(station) => updateOp(op.id, { toolStation: station })}
                  onSelectOpId={(targetOpId) =>
                    setFlowSelection({ kind: 'BLOCK', opId: targetOpId })
                  }
                  onAutoResolveConflicts={handleAutoResolveTurretConflicts}
                />
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Turret Station (1..24)
                  </label>
                  <NumericInput
                    value={stInfo.station}
                    onChangeValue={(val) =>
                      updateOp(op.id, {
                        toolStation: Math.max(1, Math.min(24, Math.round(val))),
                      })
                    }
                    className="w-full bg-tc-s5 border border-tc-b3 focus:border-tc-amber focus:outline-none rounded-sm px-2 py-1 text-xs font-mono text-tc-amber tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Offset # (0 = Match)
                  </label>
                  <NumericInput
                    value={effectiveOffsetInput}
                    onChangeValue={(val) =>
                      updateOp(op.id, {
                        toolOffset: Math.max(0, Math.min(99, Math.round(val))),
                      })
                    }
                    className="w-full bg-tc-s5 border border-tc-b3 focus:border-tc-amber focus:outline-none rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1 tabular-nums"
                  />
                </div>
              </div>
            </div>

            {(op.type === 'DRILL' || op.type === 'CENTER_DRILL' || op.type === 'TAP') &&
              (() => {
                const drillTool = tools.find((t) => t.id === op.toolId);
                if (!drillTool) return null;
                const fallbackLen =
                  op.type === 'CENTER_DRILL'
                    ? 50
                    : op.type === 'TAP'
                      ? Math.round(Math.max(48, (drillTool.ic || 10) * 5.5))
                      : Math.round(Math.max(58, (drillTool.ic || 14) * 4.2));
                return (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                        {op.type === 'CENTER_DRILL'
                          ? `Body Ø (${uLen})`
                          : op.type === 'TAP'
                            ? `Tap Major Ø (${uLen})`
                            : `Drill Diameter Ø (${uLen})`}
                      </label>
                      <NumericInput
                        value={drillTool.ic}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          setTools((prev) =>
                            prev.map((t) => (t.id === drillTool.id ? { ...t, ic: val } : t))
                          );
                          if (op.type === 'TAP') {
                            updateOp(op.id, { majorDia: val });
                          }
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
                        {op.type === 'TAP' ? `Tap Length (${uLen})` : `Drill Length (${uLen})`}
                      </label>
                      <NumericInput
                        value={drillTool.drillLength ?? fallbackLen}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          setTools((prev) =>
                            prev.map((t) =>
                              t.id === drillTool.id ? { ...t, drillLength: val } : t
                            )
                          );
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-amber rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                  </div>
                );
              })()}
          </div>
        )}
    </>
  );
}
