import { CamOperation, IsoTool, SpindleDirectionMode } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { formatDisplayLen, fromDisplayCss, toDisplayCss } from '../../../utils/units';
import { useWorkbench } from '../../WorkbenchContext';
import type { WorkMaterial } from '../../../types/cam';
import { cuttingDataPatch, getCuttingData } from '../../../app/shopSettings';

/** Cutting speed, feed and coolant. */
interface OpFeedsSectionProps {
  assignedTool: IsoTool;
  isConstRpm: boolean;
  mat: WorkMaterial;
  op: CamOperation;
  resolvedDir: 'CW' | 'CCW';
  resolvedMCode: 'M04' | 'M03';
}

export function OpFeedsSection({
  assignedTool,
  isConstRpm,
  mat,
  op,
  resolvedDir,
  resolvedMCode,
}: OpFeedsSectionProps) {
  const {
    inspectorSectionTab,
    lenScale,
    uCss,
    uFeed,
    units,
    updateOp,
    shopSettings,
    setShopSettingsTab,
  } = useWorkbench();
  const recommendation = getCuttingData(
    mat,
    assignedTool?.grade ?? '',
    op.type,
    shopSettings.cuttingData
  );
  return (
    <>
      {op.type !== 'MACHINE_FN' &&
        (inspectorSectionTab === 'FEEDS' || inspectorSectionTab === 'ALL') && (
          <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-mono uppercase text-tc-amber">
                Speeds &amp; Feeds ({mat.name})
              </div>
              {op.type !== 'OD_THREAD' &&
                op.type !== 'ID_THREAD' &&
                op.type !== 'DRILL' &&
                op.type !== 'CENTER_DRILL' &&
                op.type !== 'TAP' && (
                  <select
                    value={op.spindleMode || 'CSS'}
                    onChange={(e) =>
                      updateOp(op.id, {
                        spindleMode: e.target.value as 'CSS' | 'RPM',
                      })
                    }
                    className="bg-tc-s5 border border-tc-b3 rounded-sm px-1.5 py-0.5 text-[10px] font-mono text-tc-fg3"
                  >
                    <option value="CSS">G96 CSS ({uCss})</option>
                    <option value="RPM">G97 Const RPM</option>
                  </select>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-tc-fg4">
              <span>
                {recommendation.source === 'shop' ? 'Shop override' : 'Material starting point'} ·{' '}
                {assignedTool?.grade || 'No grade'}
              </span>
              <button
                type="button"
                className="text-tc-sky hover:underline cursor-pointer"
                onClick={() =>
                  updateOp(op.id, cuttingDataPatch(op, mat, assignedTool, shopSettings.cuttingData))
                }
              >
                Apply library values
              </button>
              <button
                type="button"
                className="text-tc-sky hover:underline cursor-pointer"
                onClick={() => setShopSettingsTab('CUTTING')}
              >
                Edit library
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {isConstRpm ? (
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Spindle RPM (G97)
                  </label>
                  <NumericInput
                    value={op.rpm ?? 1000}
                    onChangeValue={(val) => updateOp(op.id, { rpm: val })}
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    CSS Vc ({uCss})
                  </label>
                  <NumericInput
                    value={toDisplayCss(op.css ?? 200, units)}
                    onChangeValue={(val) => updateOp(op.id, { css: fromDisplayCss(val, units) })}
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Max RPM (G50)
                </label>
                <NumericInput
                  value={op.maxRpm ?? 2800}
                  onChangeValue={(val) => updateOp(op.id, { maxRpm: val })}
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                />
              </div>

              {op.type === 'TAP' ? (
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-emerald mb-1">
                    Sync Feed = Pitch ({uFeed})
                  </label>
                  <div className="w-full bg-tc-well-sky border border-tc-emerald/40 rounded-sm px-2 py-1 text-xs font-mono text-tc-emerald-hi tabular-nums">
                    {formatDisplayLen(op.pitch ?? assignedTool?.tapPitchMm ?? 1.5, units)} (Locked)
                  </div>
                </div>
              ) : (
                op.type !== 'OD_THREAD' &&
                op.type !== 'ID_THREAD' && (
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Feed ({uFeed})
                    </label>
                    <NumericInput
                      value={op.feed ?? 0.22}
                      scale={lenScale}
                      onChangeValue={(val) => updateOp(op.id, { feed: val })}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                )
              )}

              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Spindle Rotation
                </label>
                <select
                  value={op.spindleDir || 'AUTO'}
                  onChange={(e) =>
                    updateOp(op.id, {
                      spindleDir: e.target.value as SpindleDirectionMode,
                    })
                  }
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-emerald-hi"
                >
                  <option value="AUTO">
                    Auto ({resolvedMCode} {resolvedDir})
                  </option>
                  <option value="CW">M03 Forward (CW)</option>
                  <option value="CCW">M04 Reverse (CCW)</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Coolant
                </label>
                <select
                  value={op.coolant || 'FLOOD'}
                  onChange={(e) =>
                    updateOp(op.id, {
                      coolant: e.target.value as 'FLOOD' | 'MIST' | 'OFF',
                    })
                  }
                  className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                >
                  <option value="FLOOD">M08 Flood</option>
                  <option value="MIST">M07 Mist</option>
                  <option value="OFF">M09 Off</option>
                </select>
              </div>
            </div>
          </div>
        )}
    </>
  );
}
