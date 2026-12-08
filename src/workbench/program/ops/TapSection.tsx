import { CamOperation, IsoTool } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { formatDisplayLen } from '../../../utils/units';
import { useWorkbench } from '../../WorkbenchContext';

/** Rigid tapping parameters and tap presets. */
interface TapSectionProps {
  op: CamOperation;
}

export function TapSection({ op }: TapSectionProps) {
  const {
    inspectorSectionTab,
    lenScale,
    ops,
    pushOpsHistory,
    setOps,
    setTools,
    showNotification,
    tools,
    uLen,
    units,
    updateOp,
  } = useWorkbench();
  if (!(op.type === 'TAP' && (inspectorSectionTab === 'GEOMETRY' || inspectorSectionTab === 'ALL')))
    return null;

  const tapTool = tools.find((t) => t.id === op.toolId);
  const tapDia = op.majorDia ?? tapTool?.ic ?? 10.0;
  const tapPitch = op.pitch ?? tapTool?.tapPitchMm ?? 1.5;
  const idealPilotDia = Math.max(1.5, tapDia - tapPitch);
  const minClearDrillZ = (op.endZ ?? -20.0) - tapPitch * 3.0;
  const tapPresets: Array<{ label: string; dia: number; pitch: number }> = [
    { label: 'M6 × 1.0', dia: 6.0, pitch: 1.0 },
    { label: 'M8 × 1.25', dia: 8.0, pitch: 1.25 },
    { label: 'M10 × 1.5', dia: 10.0, pitch: 1.5 },
    { label: 'M12 × 1.75', dia: 12.0, pitch: 1.75 },
    { label: '1/4-20 UNC', dia: 6.35, pitch: 1.27 },
    { label: '3/8-16 UNC', dia: 9.525, pitch: 1.5875 },
    { label: '1/2-13 UNC', dia: 12.7, pitch: 1.9538 },
  ];
  return (
    <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-mono uppercase text-tc-emerald">
          Rigid Tapping Cycle (M29 / G84 / G33.1)
        </span>
        <span className="text-[10px] font-mono text-tc-fg4">
          Pilot Ø{formatDisplayLen(idealPilotDia, units)} {uLen} (75%)
        </span>
      </div>

      {/* Standard Metric & Imperial Tap Presets */}
      <div className="flex flex-wrap gap-1">
        {tapPresets.map((tp) => {
          const active = Math.abs(tapDia - tp.dia) < 0.05 && Math.abs(tapPitch - tp.pitch) < 0.03;
          return (
            <button
              key={tp.label}
              type="button"
              onClick={() => {
                updateOp(op.id, {
                  majorDia: tp.dia,
                  pitch: tp.pitch,
                  feed: tp.pitch,
                  threadDesignation: tp.label,
                });
                if (tapTool) {
                  setTools((prev) =>
                    prev.map((t) =>
                      t.id === tapTool.id
                        ? {
                            ...t,
                            ic: tp.dia,
                            tapPitchMm: tp.pitch,
                            drillType: 'TAP',
                          }
                        : t
                    )
                  );
                }
              }}
              className={`px-1.5 py-0.5 rounded-xs border text-[10px] font-mono cursor-pointer ${
                active
                  ? 'bg-[#10b981]/20 border-tc-emerald/70 text-tc-emerald-hi'
                  : 'bg-tc-s4h border-tc-b2 text-tc-fg3 hover:border-tc-b4'
              }`}
            >
              {tp.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            Tap Major Ø ({uLen})
          </label>
          <NumericInput
            value={tapDia}
            scale={lenScale}
            onChangeValue={(val) => {
              const safeDia = Math.max(2, val);
              updateOp(op.id, { majorDia: safeDia });
              if (tapTool) {
                setTools((prev) =>
                  prev.map((t) =>
                    t.id === tapTool.id ? { ...t, ic: safeDia, drillType: 'TAP' } : t
                  )
                );
              }
            }}
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          />
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-emerald mb-1">
            Thread Pitch ({uLen})
          </label>
          <NumericInput
            value={tapPitch}
            scale={lenScale}
            onChangeValue={(val) => {
              const safeP = Math.max(0.2, val);
              updateOp(op.id, { pitch: safeP, feed: safeP });
              if (tapTool) {
                setTools((prev) =>
                  prev.map((t) =>
                    t.id === tapTool.id ? { ...t, tapPitchMm: safeP, drillType: 'TAP' } : t
                  )
                );
              }
            }}
            className="w-full bg-tc-s5 border border-tc-emerald/50 rounded-sm px-2 py-1 text-xs font-mono text-tc-emerald-hi"
          />
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            R-Plane Start Z ({uLen})
          </label>
          <NumericInput
            value={op.startZ ?? 3.0}
            scale={lenScale}
            onChangeValue={(val) => updateOp(op.id, { startZ: val })}
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          />
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
            Tap Depth Z ({uLen})
          </label>
          <NumericInput
            value={op.endZ ?? -20.0}
            scale={lenScale}
            onChangeValue={(val) => updateOp(op.id, { endZ: val })}
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          />
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            Thread Hand
          </label>
          <select
            value={op.tapHand || 'RH'}
            onChange={(e) => updateOp(op.id, { tapHand: e.target.value as 'RH' | 'LH' })}
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          >
            <option value="RH">Right-Hand (G84 / M03)</option>
            <option value="LH">Left-Hand (G74 / G184 / M04)</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            Bottom Dwell P (sec)
          </label>
          <NumericInput
            value={op.dwell ?? 0.2}
            onChangeValue={(val) => updateOp(op.id, { dwell: Math.max(0, val) })}
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 border-t border-tc-b1">
        <label className="flex items-center gap-2 text-xs text-tc-fg3 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(op.peckingTap)}
            onChange={(e) => updateOp(op.id, { peckingTap: e.target.checked })}
            className="accent-[#10b981]"
          />
          <span>Rigid Peck Tapping (Q)</span>
        </label>
        {op.peckingTap && (
          <div className="w-24">
            <NumericInput
              value={op.peck ?? tapPitch * 4}
              scale={lenScale}
              onChangeValue={(val) => updateOp(op.id, { peck: Math.max(tapPitch, val) })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
        )}
      </div>

      {/* 1-Click Pilot Drill Helper */}
      <div className="p-2 rounded-xs bg-tc-s3 border border-tc-b2 flex items-center justify-between gap-2 text-[10.5px] font-mono">
        <div className="text-tc-fg4">
          Req. Pilot:{' '}
          <span className="text-tc-fg1 font-semibold">
            Ø{formatDisplayLen(idealPilotDia, units)}
            {uLen}
          </span>{' '}
          to{' '}
          <span className="text-amber-800 dark:text-amber-300">
            Z{formatDisplayLen(minClearDrillZ, units)}
            {uLen}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            pushOpsHistory(ops);
            let pilotTool = tools.find(
              (t) =>
                t.category === 'DRILL' &&
                t.drillType !== 'TAP' &&
                !t.centerDrillPilotDia &&
                Math.abs(t.ic - idealPilotDia) < 0.25
            );
            if (!pilotTool) {
              const nextStation = tools.reduce((m, t) => Math.max(m, t.station), 0) + 1;
              const createdTool: IsoTool = {
                id: `t_pilot_${Date.now().toString().slice(-4)}`,
                station: nextStation,
                offsetNumber: 0,
                toolbox: 'Standard Slant-Bed Turret',
                category: 'DRILL',
                holder: 'ER32 Collet Chuck',
                insert: `CARBIDE DRILL Ø${idealPilotDia.toFixed(2)}`,
                name: `Tap Drill Ø${formatDisplayLen(idealPilotDia, units)}${uLen}`,
                shape: 'DR',
                kr: 90,
                nr: 0,
                ic: Number(idealPilotDia.toFixed(2)),
                shank: 16,
                tip: 7,
                grade: 'GC1125',
                hand: 'N',
                reliefAngle: 'P',
                drillLength: Math.max(55, Math.abs(minClearDrillZ) + 15),
                drillType: 'TWIST',
              };
              setTools((prev) => [...prev, createdTool]);
              pilotTool = createdTool;
            }
            const drillOp: CamOperation = {
              id: `op_pilot_${Date.now().toString().slice(-5)}`,
              enabled: true,
              type: 'DRILL',
              name: `Pilot Drill Ø${formatDisplayLen(idealPilotDia, units)}${uLen}`,
              toolId: pilotTool.id,
              spindleMode: 'RPM',
              rpm: 1500,
              feed: 0.14,
              startZ: 2.0,
              endZ: Number(minClearDrillZ.toFixed(2)),
              peck: Math.max(3, Number((idealPilotDia * 0.7).toFixed(1))),
              drillMode: 'PECK',
              depthToFullDia: true,
            };
            setOps((prev) => {
              const idxHere = prev.findIndex((x) => x.id === op.id);
              if (idxHere === -1) return [...prev, drillOp];
              const copy = [...prev];
              copy.splice(idxHere, 0, drillOp);
              return copy;
            });
            showNotification(
              `Inserted Ø${formatDisplayLen(idealPilotDia, units)}${uLen} pilot drill before ${op.name}`
            );
          }}
          className="px-2 py-1 rounded-xs bg-tc-s6 hover:bg-tc-s7 border border-tc-b3 text-tc-sky font-semibold shrink-0 cursor-pointer"
        >
          + Pilot Drill Above
        </button>
      </div>
    </div>
  );
}
