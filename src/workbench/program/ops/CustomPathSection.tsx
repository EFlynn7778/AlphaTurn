import { Plus, Trash2 } from 'lucide-react';
import { CamOperation } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** Custom move list editor. */
interface CustomPathSectionProps {
  op: CamOperation;
}

export function CustomPathSection({ op }: CustomPathSectionProps) {
  const { lenScale, stock, uLen, updateOp } = useWorkbench();
  return (
    <>
      {op.type === 'CUSTOM_PATH' && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[11px] font-mono uppercase text-tc-amber">
              Custom G-Code Path Moves
            </div>
            <button
              type="button"
              onClick={() => {
                const moves = op.customMoves || [];
                const last = moves[moves.length - 1];
                updateOp(op.id, {
                  customMoves: [
                    ...moves,
                    {
                      id: `cm_${Date.now().toString(36)}`,
                      kind: 'FEED',
                      x: last?.x ?? stock.od,
                      z: (last?.z ?? 0) - 10,
                    },
                  ],
                });
              }}
              className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[10px] font-mono text-tc-emerald flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" /> Add Move
            </button>
          </div>

          <div className="space-y-1.5">
            {(op.customMoves || []).map((mv, mIdx) => (
              <div
                key={mv.id || mIdx}
                className="bg-tc-s4 border border-tc-b2 rounded-sm p-2 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-tc-fg5">#{mIdx + 1}</span>
                  <select
                    value={mv.kind}
                    onChange={(e) => {
                      const next = [...(op.customMoves || [])];
                      next[mIdx] = {
                        ...mv,
                        kind: e.target.value as typeof mv.kind,
                      };
                      updateOp(op.id, { customMoves: next });
                    }}
                    className="flex-1 bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-0.5 text-[11px] font-mono text-tc-fg1"
                  >
                    <option value="RAPID">G00 Rapid</option>
                    <option value="FEED">G01 Linear Feed</option>
                    <option value="CW">G02 Arc CW</option>
                    <option value="CCW">G03 Arc CCW</option>
                    <option value="DWELL">G04 Dwell</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const next = (op.customMoves || []).filter((_, idx) => idx !== mIdx);
                      updateOp(op.id, { customMoves: next });
                    }}
                    className="p-1 text-tc-fg5 hover:text-tc-red cursor-pointer"
                    title="Delete move"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>

                {mv.kind === 'DWELL' ? (
                  <div>
                    <label className="block text-[9px] font-mono uppercase text-tc-fg4">
                      Dwell Time (sec)
                    </label>
                    <NumericInput
                      value={mv.dwellSec ?? 0.5}
                      onChangeValue={(val) => {
                        const next = [...(op.customMoves || [])];
                        next[mIdx] = {
                          ...mv,
                          dwellSec: val,
                        };
                        updateOp(op.id, { customMoves: next });
                      }}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-0.5 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="block text-[9px] font-mono uppercase text-tc-fg4">
                        ØX ({uLen})
                      </label>
                      <NumericInput
                        value={mv.x}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          const next = [...(op.customMoves || [])];
                          next[mIdx] = {
                            ...mv,
                            x: val,
                          };
                          updateOp(op.id, { customMoves: next });
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-0.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-mono uppercase text-tc-fg4">
                        Z ({uLen})
                      </label>
                      <NumericInput
                        value={mv.z}
                        scale={lenScale}
                        onChangeValue={(val) => {
                          const next = [...(op.customMoves || [])];
                          next[mIdx] = {
                            ...mv,
                            z: val,
                          };
                          updateOp(op.id, { customMoves: next });
                        }}
                        className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-0.5 text-xs font-mono text-tc-fg1"
                      />
                    </div>
                    {(mv.kind === 'CW' || mv.kind === 'CCW') && (
                      <div>
                        <label className="block text-[9px] font-mono uppercase text-tc-fg4">
                          Radius R ({uLen})
                        </label>
                        <NumericInput
                          value={mv.r ?? 5.0}
                          scale={lenScale}
                          onChangeValue={(val) => {
                            const next = [...(op.customMoves || [])];
                            next[mIdx] = {
                              ...mv,
                              r: val,
                            };
                            updateOp(op.id, { customMoves: next });
                          }}
                          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-0.5 text-xs font-mono text-tc-fg1"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
