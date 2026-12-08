import { ChevronDown, ChevronRight } from 'lucide-react';
import { CamOperation } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** Facing parameters. */
interface FaceSectionProps {
  op: CamOperation;
}

export function FaceSection({ op }: FaceSectionProps) {
  const { inspectorAdvancedOpen, lenScale, setInspectorAdvancedOpen, stock, uLen, updateOp } =
    useWorkbench();
  return (
    <>
      {op.type === 'FACE' && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
          <div className="text-[11px] font-mono uppercase text-tc-amber">Facing Parameters</div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
                Start Z ({uLen})
              </label>
              <NumericInput
                value={op.startZ ?? stock.faceAllow}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { startZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-amber rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
                Target Z ({uLen})
              </label>
              <NumericInput
                value={op.endZ ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { endZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-amber rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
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
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Axial Step DOC ({uLen})
              </label>
              <NumericInput
                value={op.docZ ?? 0.75}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { docZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-tc-b1 space-y-2">
            <div className="text-[10px] font-mono uppercase text-tc-emerald flex items-center justify-between">
              <span>Toolpath Extensions</span>
              <span className="text-[9px] text-tc-fg5 normal-case">
                Radial lead-in &amp; past-center
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Start Ext +R ({uLen})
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
                  End Overtravel ({uLen})
                </label>
                <NumericInput
                  value={op.overtravelMm ?? 1.6}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { overtravelMm: Math.max(0, val) })}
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
            <span>Target Bore Ø &amp; Escape Clearance</span>
            {inspectorAdvancedOpen ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </button>
          {inspectorAdvancedOpen && (
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                  End ØX ({uLen})
                </label>
                <NumericInput
                  value={op.targetDia ?? stock.id}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { targetDia: val })}
                  className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Retract Escape Z ({uLen})
                </label>
                <NumericInput
                  value={op.retract ?? 1.0}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { retract: val })}
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
