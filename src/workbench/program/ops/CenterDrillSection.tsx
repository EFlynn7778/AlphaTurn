import { CamOperation } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { formatDisplayLen } from '../../../utils/units';
import { useWorkbench } from '../../WorkbenchContext';

/** Center drill / spot parameters. */
interface CenterDrillSectionProps {
  op: CamOperation;
}

export function CenterDrillSection({ op }: CenterDrillSectionProps) {
  const { lenScale, postConfig, tools, uLen, units, updateOp } = useWorkbench();
  if (!(op.type === 'CENTER_DRILL')) return null;

  const cdTool = tools.find((t) => t.id === op.toolId);
  const bodyDia = Math.max(2.0, cdTool?.ic || 8.0);
  const pilotDia = Math.max(
    0.8,
    Math.min(
      bodyDia - 0.4,
      op.pilotDia ?? cdTool?.centerDrillPilotDia ?? Math.min(bodyDia * 0.42, 4.75)
    )
  );
  const csAngleDeg = Math.max(30, Math.min(140, op.angle ?? cdTool?.centerDrillAngleDeg ?? 60));
  const pilotTipLen = (pilotDia * 0.5) / Math.tan((59 * Math.PI) / 180);
  const pilotFluteLen = Math.max(1.2, pilotDia * 1.05);
  const csHalfRad = (csAngleDeg * 0.5 * Math.PI) / 180;
  const isCsMode = op.cycle === 'COUNTERSINK_DIA';
  const targetCsDia = Math.max(
    pilotDia,
    Math.min(bodyDia, op.targetDia ?? Math.min(bodyDia, Math.max(pilotDia + 1.5, bodyDia * 0.75)))
  );
  const csConeLen = ((targetCsDia - pilotDia) * 0.5) / Math.tan(csHalfRad);
  const depthCompOn = op.depthToFullDia ?? true;
  const cdEndExt = Math.max(0, op.endExtMm ?? 0);
  const finalTipZ =
    (isCsMode
      ? -((depthCompOn ? pilotTipLen : 0) + pilotFluteLen + csConeLen)
      : (op.endZ ?? -6.5) - (depthCompOn ? pilotTipLen : 0)) - cdEndExt;

  return (
    <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-3">
      <div className="text-[11px] font-mono uppercase text-tc-amber">
        Center Drilling &amp; Depth Compensation
      </div>
      <div>
        <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
          Depth Compensation Method
        </label>
        <select
          value={op.cycle === 'COUNTERSINK_DIA' ? 'COUNTERSINK_DIA' : 'TARGET_Z'}
          onChange={(e) => updateOp(op.id, { cycle: e.target.value })}
          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
        >
          <option value="TARGET_Z">Pilot Depth Z + 118° Tip Compensation</option>
          <option value="COUNTERSINK_DIA">Target 60° Countersink Ø (Auto Depth)</option>
        </select>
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

        {isCsMode ? (
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Target Countersink Ø ({uLen})
            </label>
            <NumericInput
              value={targetCsDia}
              scale={lenScale}
              onChangeValue={(val) =>
                updateOp(op.id, {
                  targetDia: Math.max(pilotDia, Math.min(bodyDia, val)),
                })
              }
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky"
            />
          </div>
        ) : (
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Target Depth Z ({uLen})
            </label>
            <NumericInput
              value={op.endZ ?? -6.5}
              scale={lenScale}
              onChangeValue={(val) => updateOp(op.id, { endZ: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
        )}

        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            Center Pilot Ø ({uLen})
          </label>
          <NumericInput
            value={pilotDia}
            scale={lenScale}
            onChangeValue={(val) =>
              updateOp(op.id, {
                pilotDia: Math.max(0.8, Math.min(bodyDia - 0.4, val)),
              })
            }
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          />
        </div>

        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            Countersink Angle (°)
          </label>
          <NumericInput
            value={csAngleDeg}
            onChangeValue={(val) =>
              updateOp(op.id, {
                angle: Math.max(30, Math.min(140, val)),
              })
            }
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          />
        </div>

        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            Drilling Mode
          </label>
          <select
            value={op.drillMode || 'DWELL'}
            onChange={(e) =>
              updateOp(op.id, {
                drillMode: e.target.value as CamOperation['drillMode'],
              })
            }
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          >
            <option value="DWELL">G82 Plunge + Dwell</option>
            <option value="PLAIN">G81 Single Plunge</option>
            <option value="PECK">
              {postConfig.dialect === 'HAAS_NGC' || postConfig.dialect === 'LINUXCNC'
                ? 'G83 Peck (Full Retract)'
                : 'G74 Peck (Full Retract)'}
            </option>
            <option value="CHIP_BREAK">
              {postConfig.dialect === 'HAAS_NGC' || postConfig.dialect === 'LINUXCNC'
                ? 'G73 Chip Break'
                : 'Chip Break'}
            </option>
          </select>
        </div>

        {(op.drillMode || 'DWELL') === 'DWELL' ? (
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Bottom Dwell P (sec)
            </label>
            <NumericInput
              value={op.dwell ?? 0.3}
              onChangeValue={(val) => updateOp(op.id, { dwell: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
        ) : (
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Peck Depth Q ({uLen})
            </label>
            <NumericInput
              disabled={op.drillMode === 'PLAIN'}
              value={op.peck ?? 2.5}
              scale={lenScale}
              onChangeValue={(val) => updateOp(op.id, { peck: val })}
              className="w-full bg-tc-s5 border border-tc-b3 disabled:opacity-40 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
        )}

        <div className="col-span-2">
          <label className="block text-[10px] font-mono uppercase text-tc-emerald mb-1">
            Depth / Breakthrough Extension ({uLen})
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
          checked={depthCompOn}
          onChange={(e) => updateOp(op.id, { depthToFullDia: e.target.checked })}
          className="mt-0.5 accent-[#f59e0b]"
        />
        <span>
          Compensate 118° pilot point cone (+
          {formatDisplayLen(pilotTipLen, units)} {uLen}) · Final tip plunge: Z
          {formatDisplayLen(finalTipZ, units)} {uLen}
        </span>
      </label>
    </div>
  );
}
