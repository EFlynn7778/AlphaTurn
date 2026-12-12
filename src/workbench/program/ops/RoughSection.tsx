import { ChevronDown, ChevronRight } from 'lucide-react';
import { CamOperation, RoughStyleKey, ToolpathExtensionMode } from '../../../types/cam';
import { RoughStyleSvgPreview } from '../../../components/CrossSection2D';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** OD / ID roughing parameters. */
interface RoughSectionProps {
  op: CamOperation;
}

export function RoughSection({ op }: RoughSectionProps) {
  const {
    camResult,
    idProfile,
    inspectorAdvancedOpen,
    lenScale,
    odProfile,
    setInspectorAdvancedOpen,
    stock,
    uLen,
    updateOp,
  } = useWorkbench();
  const odLines = op.type === 'OD_ROUGH'
    ? camResult.lines.filter((line) => line.opId === op.id).map((line) => line.text)
    : [];
  const usesG71 = odLines.some((line) => /\bG71\s+P\d+/.test(line));
  const hasOdCuts = op.type === 'OD_ROUGH' &&
    camResult.segments.some((segment) => segment.opId === op.id && segment.type === 'ROUGH');
  const expandedReason = camResult.cycleFallbackReasons?.[op.id];
  return (
    <>
      {(op.type === 'OD_ROUGH' || op.type === 'ID_ROUGH') && (
        <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-3">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            Contour Roughing Strategy
          </div>

          {op.type === 'OD_ROUGH' && (
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Cycle output
              </label>
              <select
                value={op.cycle === 'EXPANDED' ? 'EXPANDED' : 'AUTO'}
                onChange={(e) => updateOp(op.id, { cycle: e.target.value })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
              >
                <option value="AUTO">Automatic (G71 when supported)</option>
                <option value="EXPANDED">Expanded moves</option>
              </select>
              <p className="mt-1 text-[10px] leading-relaxed text-tc-fg4">
                {!op.enabled ? 'Block disabled.' : usesG71 ? 'Posting G71.' :
                  expandedReason ? `Posting expanded moves: ${expandedReason}.` :
                    !hasOdCuts ? 'No roughing cuts: see Findings.' :
                    op.cycle === 'EXPANDED' ? 'Posting expanded moves as selected.' :
                      'Posting expanded moves; the post must support and enable canned cycles.'}
              </p>
            </div>
          )}

          {/* Roughing Style Selector + Live SVG Preview */}
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Roughing Style (Pocket Handling)
            </label>
            <select
              value={op.roughStyle || 'pockets_last'}
              onChange={(e) =>
                updateOp(op.id, {
                  roughStyle: e.target.value as RoughStyleKey,
                })
              }
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1 mb-2"
            >
              <option value="standard">Standard (Step along shoulders on each pass)</option>
              <option value="pockets_last">
                Pockets last (Bridge across pockets, clear cavities last)
              </option>
            </select>
            <RoughStyleSvgPreview styleKey={op.roughStyle || 'pockets_last'} />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Depth of Cut ap ({uLen})
              </label>
              <NumericInput
                value={op.doc ?? 2.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { doc: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            {op.type === 'ID_ROUGH' ? (
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                  Pilot Bore Ø ({uLen})
                </label>
                <NumericInput
                  value={op.pilotDia ?? Math.max(stock.id, 14)}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { pilotDia: val })}
                  className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Retract Escape ({uLen})
                </label>
                <NumericInput
                  value={op.retract ?? 0.8}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { retract: val })}
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>
            )}
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                Radial Stock U ({uLen})
              </label>
              <NumericInput
                value={op.allowX ?? 0.5}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { allowX: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
                Axial Stock W ({uLen})
              </label>
              <NumericInput
                value={op.allowZ ?? 0.15}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { allowZ: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-amber rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
          </div>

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

          {/* Rest Machining (IPW) + Per-Op Machining Region Window */}
          <div className="pt-2 border-t border-tc-b1 space-y-2">
            <label className="flex items-start gap-2 text-xs text-tc-fg3 cursor-pointer">
              <input
                type="checkbox"
                checked={op.restMachining ?? false}
                onChange={(e) => updateOp(op.id, { restMachining: e.target.checked })}
                className="mt-0.5 accent-[#38bdf8]"
              />
              <span>
                <strong className="text-tc-sky font-mono text-[11px]">Rest Machining (IPW)</strong>{' '}
                — Skip air already removed by preceding operations
              </span>
            </label>

            <label className="flex items-center justify-between gap-2 text-xs text-tc-fg3 cursor-pointer pt-1">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={op.regionEnabled ?? false}
                  onChange={(e) => {
                    const on = e.target.checked;
                    const prof =
                      op.chainMode === 'CHAIN' && op.customChain && op.customChain.length >= 2
                        ? op.customChain
                        : op.type === 'ID_ROUGH'
                          ? idProfile
                          : odProfile;
                    const zs = prof.map((p) => p.z);
                    const maxZ = zs.length ? Math.max(...zs) : 0;
                    const minZ = zs.length ? Math.min(...zs) : -stock.stickout;
                    updateOp(op.id, {
                      regionEnabled: on,
                      regionZStart: op.regionZStart ?? maxZ,
                      regionZEnd: op.regionZEnd ?? minZ,
                      regionXMin:
                        op.regionXMin ?? (op.type === 'ID_ROUGH' ? Math.max(stock.id, 10) : 0),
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

          <button
            type="button"
            onClick={() => setInspectorAdvancedOpen((v) => !v)}
            className="w-full pt-1.5 border-t border-tc-b1 flex items-center justify-between text-[10px] font-mono uppercase text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
          >
            <span>Clearances, Semi-Finish &amp; Gouge Protection</span>
            {inspectorAdvancedOpen ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </button>
          {inspectorAdvancedOpen && (
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-2 gap-2.5">
                {op.type === 'ID_ROUGH' && (
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Retract Escape ({uLen})
                    </label>
                    <NumericInput
                      value={op.retract ?? 0.8}
                      scale={lenScale}
                      onChangeValue={(val) => updateOp(op.id, { retract: val })}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                )}
                <div className={op.type === 'ID_ROUGH' ? '' : 'col-span-2'}>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Min Free Relief Angle (°)
                  </label>
                  <NumericInput
                    value={op.minFreeAngleDeg ?? 3.0}
                    onChangeValue={(val) => updateOp(op.id, { minFreeAngleDeg: val })}
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs text-tc-fg3 cursor-pointer pt-1 border-t border-tc-b1">
                <input
                  type="checkbox"
                  checked={op.finishPass !== false}
                  onChange={(e) => updateOp(op.id, { finishPass: e.target.checked })}
                  className="mt-0.5 accent-[#f59e0b]"
                />
                <span>Include semi-finish contour pass along roughing allowance envelope</span>
              </label>

              <label className="flex items-start gap-2 text-xs text-tc-fg3 cursor-pointer pt-1 border-t border-tc-b1">
                <input
                  type="checkbox"
                  checked={op.gougeProtect ?? true}
                  onChange={(e) => updateOp(op.id, { gougeProtect: e.target.checked })}
                  className="mt-0.5 accent-[#10b981]"
                />
                <span>
                  Auto gouge-protect steep relief undercuts (ramp back-flank at tool secondary
                  clearance angle ψ)
                </span>
              </label>
            </div>
          )}
        </div>
      )}
    </>
  );
}
