import { ChevronDown, ChevronRight } from 'lucide-react';
import { CamOperation } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** Straight turning parameters. */
interface StraightTurnSectionProps {
  op: CamOperation;
}

export function StraightTurnSection({ op }: StraightTurnSectionProps) {
  const { inspectorAdvancedOpen, lenScale, setInspectorAdvancedOpen, stock, uLen, updateOp } =
    useWorkbench();
  return (
    <>
      {op.type === 'STRAIGHT_TURN' && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            Straight / Taper Turning
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                Start ØX ({uLen})
              </label>
              <NumericInput
                value={op.startDia ?? stock.od}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { startDia: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                Target ØX ({uLen})
              </label>
              <NumericInput
                value={op.targetDia ?? stock.od - 10}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { targetDia: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
                Start Z ({uLen})
              </label>
              <NumericInput
                value={op.startZ ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { startZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-amber rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
                End Z ({uLen})
              </label>
              <NumericInput
                value={op.endZ ?? -40}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { endZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-amber rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Radial DOC ap ({uLen})
              </label>
              <NumericInput
                value={op.doc ?? 2.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { doc: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Taper Angle (°)
              </label>
              <NumericInput
                value={op.taperDeg ?? 0}
                onChangeValue={(val) => updateOp(op.id, { taperDeg: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-tc-b1 space-y-2">
            <div className="text-[10px] font-mono uppercase text-tc-emerald flex items-center justify-between">
              <span>Toolpath Extensions</span>
              <span className="text-[9px] text-tc-fg5 normal-case">Beyond Start / End Z</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Start Ext +Z ({uLen})
                </label>
                <NumericInput
                  value={op.startExtMm ?? 0}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { startExtMm: Math.max(0, val) })}
                  className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-emerald rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  End Ext -Z ({uLen})
                </label>
                <NumericInput
                  value={op.endExtMm ?? 0}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { endExtMm: Math.max(0, val) })}
                  className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-emerald rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setInspectorAdvancedOpen((v) => !v)}
            className="w-full pt-1.5 border-t border-tc-b1 flex items-center justify-between text-[10px] font-mono uppercase text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
          >
            <span>Clearances &amp; Escape</span>
            {inspectorAdvancedOpen ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </button>
          {inspectorAdvancedOpen && (
            <div className="pt-1">
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Retract Escape ({uLen})
              </label>
              <NumericInput
                value={op.retract ?? 1.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { retract: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}
