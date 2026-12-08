import { CamOperation } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { formatDisplayLen } from '../../../utils/units';
import { useWorkbench } from '../../WorkbenchContext';

/** Peck drilling parameters. */
interface DrillSectionProps {
  op: CamOperation;
}

export function DrillSection({ op }: DrillSectionProps) {
  const { lenScale, postConfig, tools, uLen, units, updateOp } = useWorkbench();
  return (
    <>
      {op.type === 'DRILL' && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-3">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            Axial Drilling &amp; 118° Cone Compensation
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Start Z ({uLen})
              </label>
              <NumericInput
                value={op.startZ ?? 2.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { startZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Target Depth Z ({uLen})
              </label>
              <NumericInput
                value={op.endZ ?? -55.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { endZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Peck Depth Q ({uLen})
              </label>
              <NumericInput
                disabled={op.drillMode === 'PLAIN' || op.drillMode === 'DWELL'}
                value={op.peck ?? 5.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { peck: val })}
                className="w-full bg-tc-s5 border border-tc-b3 disabled:opacity-40 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Drilling Mode
              </label>
              <select
                value={op.drillMode || 'PECK'}
                onChange={(e) =>
                  updateOp(op.id, {
                    drillMode: e.target.value as CamOperation['drillMode'],
                  })
                }
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              >
                <option value="PECK">
                  {postConfig.dialect === 'HAAS_NGC' || postConfig.dialect === 'LINUXCNC'
                    ? 'G83 Deep Peck (Full Retract)'
                    : 'G74 Deep Peck (Full Retract)'}
                </option>
                <option value="CHIP_BREAK">
                  {postConfig.dialect === 'HAAS_NGC' || postConfig.dialect === 'LINUXCNC'
                    ? 'G73 Chip Break (Short Retract)'
                    : 'Chip Break (Short Retract)'}
                </option>
                <option value="PLAIN">G81 Single Plunge</option>
                <option value="DWELL">G82 Plunge + Bottom Dwell</option>
              </select>
            </div>
            {op.drillMode === 'DWELL' && (
              <div className="col-span-2">
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Bottom Dwell Time P (sec)
                </label>
                <NumericInput
                  value={op.dwell ?? 0.5}
                  onChangeValue={(val) => updateOp(op.id, { dwell: val })}
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
            )}
            <div className="col-span-2">
              <label className="block text-[10px] font-mono uppercase text-tc-emerald mb-1">
                Breakthrough / Depth Extension ({uLen})
              </label>
              <NumericInput
                value={op.endExtMm ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { endExtMm: Math.max(0, val) })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-emerald rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>

          <label className="flex items-start gap-2 text-xs text-tc-fg3 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={op.depthToFullDia ?? true}
              onChange={(e) => updateOp(op.id, { depthToFullDia: e.target.checked })}
              className="mt-0.5 accent-[#f59e0b]"
            />
            {(() => {
              const drTool = tools.find((t) => t.id === op.toolId);
              const isUDr =
                drTool?.drillType === 'U_DRILL' ||
                (drTool?.category === 'DRILL' && drTool?.shape === 'W');
              const ptAngle = isUDr
                ? Math.max(110, Math.min(176, drTool?.uDrillPointAngleDeg ?? 140))
                : 118;
              const compMm = ((drTool?.ic || 14) * 0.5) / Math.tan((ptAngle * 0.5 * Math.PI) / 180);
              const drEndExt = Math.max(0, op.endExtMm ?? 0);
              const finalDrillZ =
                (op.endZ ?? -55.0) - ((op.depthToFullDia ?? true) ? compMm : 0) - drEndExt;
              return (
                <span>
                  Depth at full diameter (+
                  {formatDisplayLen(compMm, units)} {uLen} {ptAngle}° {isUDr ? 'U-drill' : 'drill'}{' '}
                  cone) · Final tip plunge: Z{formatDisplayLen(finalDrillZ, units)} {uLen}
                </span>
              );
            })()}
          </label>
        </div>
      )}
    </>
  );
}
