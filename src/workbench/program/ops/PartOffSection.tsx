import { CamOperation } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** Part-off / cutoff parameters. */
interface PartOffSectionProps {
  op: CamOperation;
}

export function PartOffSection({ op }: PartOffSectionProps) {
  const { lenScale, stock, uLen, updateOp } = useWorkbench();
  return (
    <>
      {op.type === 'PART_OFF' && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            Parting / Cutoff Parameters
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Cutoff Axial Z ({uLen})
              </label>
              <NumericInput
                value={op.zCut ?? -78.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { zCut: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Radial Peck ({uLen})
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
                Start ØX ({uLen})
              </label>
              <NumericInput
                value={op.startDia ?? stock.od}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { startDia: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Target ØX ({uLen})
              </label>
              <NumericInput
                value={op.endDia ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { endDia: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Back Chamfer ({uLen})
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
                Bottom Dwell (sec)
              </label>
              <NumericInput
                value={op.dwell ?? 0}
                onChangeValue={(val) => updateOp(op.id, { dwell: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                Slowdown ØX ({uLen})
              </label>
              <NumericInput
                value={op.centerSlowdownDiaMm ?? 6.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { centerSlowdownDiaMm: Math.max(0, val) })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-emerald mb-1">
                Center G97 (RPM)
              </label>
              <NumericInput
                value={op.centerSlowdownRpm ?? 600}
                onChangeValue={(val) =>
                  updateOp(op.id, { centerSlowdownRpm: Math.max(0, Math.round(val)) })
                }
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-emerald rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
