import { parseThreadDesignation, threadPresetGroups } from '../../../data/latheData';
import { CamOperation, ThreadInfeedMode } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** OD / ID threading parameters. */
interface ThreadSectionProps {
  op: CamOperation;
}

export function ThreadSection({ op }: ThreadSectionProps) {
  const { lenScale, uLen, updateOp } = useWorkbench();
  return (
    <>
      {(op.type === 'OD_THREAD' || op.type === 'ID_THREAD') && (
        <div className="min-w-0 bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-3 [&_input]:h-7 [&_select]:h-7">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            {op.type === 'ID_THREAD'
              ? 'Internal Thread Designation & G76 Cycle'
              : 'Thread Designation & G76 Cycle'}
          </div>

          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Thread Designation (Type or Select Standard)
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                value={op.threadDesignation || 'M24 x 3.0'}
                onChange={(e) => {
                  const val = e.target.value;
                  const parsed = parseThreadDesignation(val);
                  if (parsed) {
                    updateOp(op.id, {
                      threadDesignation: val,
                      majorDia: parsed.majorDia,
                      pitch: parsed.pitch,
                      firstDepth: parsed.firstCut,
                      angle: parsed.angle,
                      threadTaperDeg: parsed.taperDeg ?? 0,
                      threadStarts: parsed.starts ?? 1,
                    });
                  } else {
                    updateOp(op.id, { threadDesignation: val });
                  }
                }}
                placeholder="e.g. M24 x 3.0, 1/2-14 NPT, Tr 24 x 5"
                className="min-w-0 w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-amber"
              />
              <select
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  const parsed = parseThreadDesignation(val);
                  if (parsed) {
                    updateOp(op.id, {
                      threadDesignation: val,
                      majorDia: parsed.majorDia,
                      pitch: parsed.pitch,
                      firstDepth: parsed.firstCut,
                      angle: parsed.angle,
                      threadTaperDeg: parsed.taperDeg ?? 0,
                      threadStarts: parsed.starts ?? 1,
                    });
                  }
                }}
                className="min-w-0 w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-sky"
              >
                <option value="">Presets...</option>
                {threadPresetGroups().map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.keys.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>
          {/\bLH\b/.test(op.threadDesignation || '') && (
            <p className="text-[10px] font-mono text-tc-amber">
              Left-hand barrel thread. Major diameter and pitch are applied; reverse the spindle from a right-hand thread when cutting.
            </p>
          )}

          <div className="grid grid-cols-2 items-end gap-2.5 [&>div]:min-w-0 [&_input]:min-w-0 [&_select]:min-w-0">
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Major ØX ({uLen})
              </label>
              <NumericInput
                value={op.majorDia ?? 24.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { majorDia: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Pitch F ({uLen})
              </label>
              <NumericInput
                value={op.pitch ?? 3.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { pitch: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Start Z ({uLen})
              </label>
              <NumericInput
                value={op.zStart ?? 3.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { zStart: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                End Z ({uLen})
              </label>
              <NumericInput
                value={op.endZ ?? op.zEnd ?? -25.0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { endZ: val, zEnd: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-emerald mb-1">
                Lead-In Ext +Z ({uLen})
              </label>
              <NumericInput
                value={op.startExtMm ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { startExtMm: Math.max(0, val) })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-emerald rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-emerald mb-1">
                Runout Ext -Z ({uLen})
              </label>
              <NumericInput
                value={op.endExtMm ?? 0}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { endExtMm: Math.max(0, val) })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-emerald rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Roughing Passes
              </label>
              <NumericInput
                value={op.passes ?? 7}
                onChangeValue={(val) => updateOp(op.id, { passes: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Spring Passes
              </label>
              <NumericInput
                value={op.springPasses ?? 2}
                onChangeValue={(val) => updateOp(op.id, { springPasses: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                1st Pass Depth ({uLen})
              </label>
              <NumericInput
                value={op.firstDepth ?? 0.4}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { firstDepth: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Min Pass Depth ({uLen})
              </label>
              <NumericInput
                value={op.minDepth ?? 0.05}
                scale={lenScale}
                onChangeValue={(val) => updateOp(op.id, { minDepth: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Thread Form (°)
              </label>
              <select
                value={op.angle ?? 60}
                onChange={(e) =>
                  updateOp(op.id, {
                    angle: Number(e.target.value) as 60 | 55 | 30,
                  })
                }
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              >
                <option value={60}>60° ISO Metric / UN</option>
                <option value={55}>55° Whitworth / BSP</option>
                <option value={30}>30° Trapezoidal (Tr)</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Infeed Angle (°)
              </label>
              <NumericInput
                value={op.compoundAngleDeg ?? 29.5}
                onChangeValue={(val) => updateOp(op.id, { compoundAngleDeg: val })}
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-sky mb-1">
                Multi-Start (1–6)
              </label>
              <NumericInput
                value={op.threadStarts ?? 1}
                onChangeValue={(val) =>
                  updateOp(op.id, {
                    threadStarts: Math.max(1, Math.min(6, Math.round(val))),
                  })
                }
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-sky rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-amber mb-1">
                Pipe Taper (°/side)
              </label>
              <NumericInput
                value={op.threadTaperDeg ?? 0}
                onChangeValue={(val) => updateOp(op.id, { threadTaperDeg: val })}
                className="w-full bg-tc-s5 border border-tc-b3 border-l-2 border-l-tc-amber rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                Infeed Strategy
              </label>
              <select
                value={op.threadInfeedMode || 'MODIFIED_FLANK'}
                onChange={(e) =>
                  updateOp(op.id, {
                    threadInfeedMode: e.target.value as ThreadInfeedMode,
                  })
                }
                className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
              >
                <option value="MODIFIED_FLANK">
                  Modified Flank (29.5° Single-Edge Chip Control)
                </option>
                <option value="RADIAL">Radial Plunge (0° Straight Plunge)</option>
                <option value="ALTERNATING">
                  Alternating Flank (Staggered Left/Right — Coarse Pitch)
                </option>
              </select>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
