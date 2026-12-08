import { CamOperation, LeadMoveType } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** OD grooving parameters. */
interface OdGrooveSectionProps {
  op: CamOperation;
}

export function OdGrooveSection({ op }: OdGrooveSectionProps) {
  const { lenScale, uFeed, uLen, updateOp } = useWorkbench();
  return (
    <>
      {op.type === 'OD_GROOVE' && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            OD Grooving Parameters (G75)
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Groove Right Z ({uLen})
              </label>
              <NumericInput
                value={op.zStart ?? -24.5}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { zStart: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Groove Width ({uLen})
              </label>
              <NumericInput
                value={op.width ?? 4.5}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { width: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Start ØX ({uLen})
              </label>
              <NumericInput
                value={op.startDia ?? 24.5}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { startDia: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Floor ØX ({uLen})
              </label>
              <NumericInput
                value={op.targetDia ?? 19.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { targetDia: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Radial Peck Q ({uLen})
              </label>
              <NumericInput
                value={op.peck ?? 2.5}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { peck: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Stepover (% Width)
              </label>
              <NumericInput
                value={op.stepPct ?? 75}
                onChangeValue={(val) => updateOp(op.id, { stepPct: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Top Chamfer ({uLen})
              </label>
              <NumericInput
                value={op.cornerBreakMm ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { cornerBreakMm: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Floor Dwell (sec)
              </label>
              <NumericInput
                value={op.dwell ?? 0.2}
                onChangeValue={(val) => updateOp(op.id, { dwell: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>
          <div className="pt-2 border-t border-tc-b1 space-y-2">
            <label className="flex items-center gap-2 text-xs text-tc-fg3 cursor-pointer">
              <input
                type="checkbox"
                checked={op.finishPass !== false}
                onChange={(e) => updateOp(op.id, { finishPass: e.target.checked })}
                className="accent-[#f59e0b]"
              />
              <span>Wall &amp; Floor Finishing Pass (when groove &gt; blade width)</span>
            </label>
            {op.finishPass !== false && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Finish Allow ({uLen})
                  </label>
                  <NumericInput
                    value={op.grooveFinishAllowMm ?? 0.1}
                    scale={lenScale}
                    onChangeValue={(val) =>
                      updateOp(op.id, { grooveFinishAllowMm: Math.max(0.02, val) })
                    }
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Finish Feed ({uFeed})
                  </label>
                  <NumericInput
                    value={op.finishFeed ?? Number(((op.feed || 0.08) * 1.15).toFixed(3))}
                    scale={lenScale}
                    onChangeValue={(val) => updateOp(op.id, { finishFeed: Math.max(0.01, val) })}
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
              </div>
            )}
          </div>
          <div className="pt-2 border-t border-tc-b1 grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-sky mb-0.5">
                Rim Lead-In
              </label>
              <select
                value={op.leadInType || 'NONE'}
                onChange={(e) => updateOp(op.id, { leadInType: e.target.value as LeadMoveType })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-1 text-xs font-mono text-tc-fg1"
              >
                <option value="NONE">Direct</option>
                <option value="LINEAR_45">45° Line</option>
                <option value="TANGENT_ARC">Tan Arc</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-sky mb-0.5">
                Rim Lead-Out
              </label>
              <select
                value={op.leadOutType || 'NONE'}
                onChange={(e) => updateOp(op.id, { leadOutType: e.target.value as LeadMoveType })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-1 text-xs font-mono text-tc-fg1"
              >
                <option value="NONE">Direct</option>
                <option value="LINEAR_45">45° Line</option>
                <option value="TANGENT_ARC">Tan Arc</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-0.5">
                Size ({uLen})
              </label>
              <NumericInput
                value={op.leadLengthMm ?? 1.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { leadLengthMm: Math.max(0.1, val) })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
