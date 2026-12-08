import { CamOperation, LeadMoveType, ToolpathExtensionMode } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** OD / ID finishing parameters. */
interface FinishSectionProps {
  op: CamOperation;
}

export function FinishSection({ op }: FinishSectionProps) {
  const { idProfile, lenScale, odProfile, stock, uLen, updateOp } = useWorkbench();
  return (
    <>
      {(op.type === 'OD_FINISH' || op.type === 'ID_FINISH') && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            Contour Finishing & Tool Nose Comp
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Compensation Mode
            </label>
            <select
              value={op.tnrCompMode || 'COMPUTER'}
              onChange={(e) =>
                updateOp(op.id, {
                  tnrCompMode: e.target.value as 'COMPUTER' | 'CONTROL',
                })
              }
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
            >
              <option value="COMPUTER">CAM Compensated (Pre-offset path · G40)</option>
              <option value="CONTROL">Controller TNRC (Nominal path · G41/G42)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Cutter Compensation (G41/G42)
            </label>
            <select
              value={op.tnrComp || (op.type === 'ID_FINISH' ? 'G41' : 'G42')}
              onChange={(e) =>
                updateOp(op.id, {
                  tnrComp: e.target.value as 'NONE' | 'G41' | 'G42',
                })
              }
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
            >
              <option value="G42">G42 — Right (Standard OD Towards Chuck)</option>
              <option value="G41">G41 — Left (Standard ID Boring)</option>
              <option value="NONE">G40 — Cancelled / Centerline</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Finish Allow U ({uLen})
              </label>
              <NumericInput
                value={op.allowX ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { allowX: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Finish Allow W ({uLen})
              </label>
              <NumericInput
                value={op.allowZ ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { allowZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Spring Passes
              </label>
              <NumericInput
                value={op.springPasses ?? 0}
                onChangeValue={(val) => updateOp(op.id, { springPasses: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Min Relief Angle (°)
              </label>
              <NumericInput
                value={op.minFreeAngleDeg ?? 3.0}
                onChangeValue={(val) => updateOp(op.id, { minFreeAngleDeg: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>

          <label className="flex items-start gap-2 text-xs text-tc-fg3 cursor-pointer pt-2 border-t border-tc-b1">
            <input
              type="checkbox"
              checked={op.cornerSlowdown !== false}
              onChange={(e) => updateOp(op.id, { cornerSlowdown: e.target.checked })}
              className="mt-0.5 accent-[#f59e0b]"
            />
            <span>
              Corner &amp; concave fillet feed slowdown (equalizes surface chip thickness &amp;
              pre-corner ramp)
            </span>
          </label>

          <div className="pt-2 border-t border-tc-b1 space-y-2">
            <div className="text-[10px] font-mono uppercase text-tc-emerald flex items-center justify-between">
              <span>Toolpath Extensions</span>
              <span className="text-[9px] text-tc-fg5 normal-case">Extend beyond contour</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Start Ext ({uLen})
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
                  End Ext ({uLen})
                </label>
                <NumericInput
                  value={op.endExtMm ?? 0}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { endExtMm: Math.max(0, val) })}
                  className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-emerald rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Extension Direction
              </label>
              <select
                value={op.extMode || 'TANGENTIAL'}
                onChange={(e) =>
                  updateOp(op.id, {
                    extMode: e.target.value as ToolpathExtensionMode,
                  })
                }
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              >
                <option value="TANGENTIAL">Tangential (Follow Entry / Exit Segment Angle)</option>
                <option value="AXIAL">Axial Z (Straight Along Spindle Z — Past Cutoff)</option>
              </select>
            </div>
          </div>

          {/* Configurable Lead-In / Lead-Out + Machining Region Window */}
          <div className="pt-2 border-t border-tc-b1 space-y-2">
            <div className="text-[10px] font-mono uppercase text-tc-sky flex items-center justify-between">
              <span>Lead-In / Lead-Out Approach</span>
              <span className="text-[9px] text-tc-fg5 normal-case">Smooth entry/exit</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-0.5">
                  Lead-In
                </label>
                <select
                  value={op.leadInType || 'NONE'}
                  onChange={(e) =>
                    updateOp(op.id, {
                      leadInType: e.target.value as LeadMoveType,
                    })
                  }
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-1 text-xs font-mono text-tc-fg1"
                >
                  <option value="NONE">Direct</option>
                  <option value="LINEAR_45">45° Line</option>
                  <option value="TANGENT_ARC">Tan Arc</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-0.5">
                  Lead-Out
                </label>
                <select
                  value={op.leadOutType || 'NONE'}
                  onChange={(e) =>
                    updateOp(op.id, {
                      leadOutType: e.target.value as LeadMoveType,
                    })
                  }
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
                  value={op.leadLengthMm ?? 1.5}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { leadLengthMm: Math.max(0.1, val) })}
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
            </div>

            <label className="flex items-center justify-between gap-2 text-xs text-tc-fg3 cursor-pointer pt-1">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={op.regionEnabled ?? false}
                  onChange={(e) => {
                    const on = e.target.checked;
                    const prof = op.type === 'ID_FINISH' ? idProfile : odProfile;
                    const zs = prof.map((p) => p.z);
                    const maxZ = zs.length ? Math.max(...zs) : 0;
                    const minZ = zs.length ? Math.min(...zs) : -stock.stickout;
                    updateOp(op.id, {
                      regionEnabled: on,
                      regionZStart: op.regionZStart ?? maxZ,
                      regionZEnd: op.regionZEnd ?? minZ,
                      regionXMin: op.regionXMin ?? 0,
                      regionXMax: op.regionXMax ?? stock.od + 2,
                    });
                  }}
                  className="accent-[#a855f7]"
                />
                <span className="text-[11px] font-mono uppercase text-tc-purple">
                  Machining Region Window (Z / ØX)
                </span>
              </span>
              <span className="text-[9px] font-mono text-tc-fg5">2D Drag</span>
            </label>

            {op.regionEnabled && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-amber mb-0.5">
                    Region Z Start ({uLen})
                  </label>
                  <NumericInput
                    value={op.regionZStart ?? 0}
                    scale={lenScale}
                    onChangeValue={(val) => updateOp(op.id, { regionZStart: val })}
                    className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-purple rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-amber mb-0.5">
                    Region Z End ({uLen})
                  </label>
                  <NumericInput
                    value={op.regionZEnd ?? -stock.stickout}
                    scale={lenScale}
                    onChangeValue={(val) => updateOp(op.id, { regionZEnd: val })}
                    className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-purple rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-sky mb-0.5">
                    Min ØX ({uLen})
                  </label>
                  <NumericInput
                    value={op.regionXMin ?? 0}
                    scale={lenScale}
                    onChangeValue={(val) => updateOp(op.id, { regionXMin: Math.max(0, val) })}
                    className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-sky mb-0.5">
                    Max ØX ({uLen})
                  </label>
                  <NumericInput
                    value={op.regionXMax ?? stock.od + 2}
                    scale={lenScale}
                    onChangeValue={(val) => updateOp(op.id, { regionXMax: Math.max(0, val) })}
                    className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
              </div>
            )}
          </div>

          <label className="flex items-start gap-2 text-xs text-tc-fg3 cursor-pointer pt-1 border-t border-tc-b1">
            <input
              type="checkbox"
              checked={op.gougeProtect ?? true}
              onChange={(e) => updateOp(op.id, { gougeProtect: e.target.checked })}
              className="mt-0.5 accent-[#10b981]"
            />
            <span>Auto gouge-protect steep relief undercuts (prevent back-flank rubbing)</span>
          </label>
        </div>
      )}
    </>
  );
}
