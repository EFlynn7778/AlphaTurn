import { CamOperation, IsoTool } from '../../../types/cam';
import { NumericInput } from '../../../components/NumericInput';
import { useWorkbench } from '../../WorkbenchContext';

/** X-direction (G72) roughing parameters. */
interface RadialRoughSectionProps {
  assignedTool: IsoTool;
  op: CamOperation;
}

export function RadialRoughSection({ assignedTool, op }: RadialRoughSectionProps) {
  const { camResult, lenScale, odProfile, stock, uLen, updateOp } = useWorkbench();
  if (!(op.type === 'OD_RADIAL_ROUGH')) return null;

  const isGrooveTool = assignedTool?.category === 'GROOVE';
  const regionMode = op.radialRegionMode === 'CONTOUR' ? 'CONTOUR' : 'AUTO';
  const cycleCount = camResult.lines.filter(
    (line) => line.opId === op.id && /\bG72\s+P\d+/.test(line.text)
  ).length;
  const hasCuts = camResult.segments.some((seg) => seg.opId === op.id && seg.type !== 'RAPID');
  const inputClass =
    'w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1';
  const labelClass = 'block text-[10px] font-mono uppercase text-tc-fg4 mb-1';
  return (
    <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-mono uppercase text-tc-amber">X-Direction OD Roughing</div>
        <span
          className={`px-1.5 py-0.5 rounded-xs border text-[10px] font-mono whitespace-nowrap ${
            cycleCount > 0
              ? 'border-tc-emerald/60 text-tc-emerald-soft'
              : hasCuts
                ? 'border-tc-sky/60 text-tc-sky'
                : 'border-tc-b3 text-tc-fg4'
          }`}
          title="What this block currently posts"
        >
          {!op.enabled
            ? 'Block disabled'
            : cycleCount > 0
              ? `Posting ${cycleCount} G72 cycle${cycleCount === 1 ? '' : 's'}`
              : hasCuts
                ? 'Posting expanded X plunges'
                : 'No cuts: see Findings'}
        </span>
      </div>
      <p className="text-[10px] leading-relaxed text-tc-fg4">
        Cuts toward the centerline in X and steps along Z, starting at the deep end of each region.
        Choose a grooving tool to plunge, or an OD turning tool to rough in the facing direction.
      </p>
      <div>
        <label className={labelClass}>Cut Region</label>
        <select
          value={regionMode}
          onChange={(e) =>
            updateOp(op.id, {
              radialRegionMode: e.target.value as 'AUTO' | 'CONTOUR',
            })
          }
          className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
        >
          <option value="AUTO">Automatic: only where the turning tool cannot reach</option>
          <option value="CONTOUR">Whole contour, selected chain or Z range</option>
        </select>
      </div>
      {regionMode === 'CONTOUR' && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs text-tc-fg3 cursor-pointer">
            <input
              type="checkbox"
              checked={op.regionEnabled ?? false}
              onChange={(e) => {
                const source =
                  op.chainMode === 'CHAIN' && op.customChain && op.customChain.length >= 2
                    ? op.customChain
                    : odProfile;
                const zs = source.map((p) => p.z);
                updateOp(op.id, {
                  regionEnabled: e.target.checked,
                  regionZStart: op.regionZStart ?? (zs.length ? Math.max(...zs) : 0),
                  regionZEnd: op.regionZEnd ?? (zs.length ? Math.min(...zs) : -stock.stickout),
                });
              }}
              className="accent-[#a855f7]"
            />
            <span>Limit to a Z range</span>
          </label>
          {op.regionEnabled && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className={labelClass}>Z Start ({uLen})</label>
                <NumericInput
                  value={op.regionZStart ?? 0}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { regionZStart: val })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Z End ({uLen})</label>
                <NumericInput
                  value={op.regionZEnd ?? -stock.stickout}
                  scale={lenScale}
                  onChangeValue={(val) => updateOp(op.id, { regionZEnd: val })}
                  className={inputClass}
                />
              </div>
            </div>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className={labelClass}>Z Step / Pass · G72 W ({uLen})</label>
          <NumericInput
            value={
              op.radialAxialStepMm ??
              (isGrooveTool ? Math.max(0.2, (assignedTool?.ic ?? 3) * 0.75) : 1)
            }
            scale={lenScale}
            onChangeValue={(val) => updateOp(op.id, { radialAxialStepMm: Math.max(0.2, val) })}
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`radial-direction-${op.id}`}>
            Z Traverse Direction
          </label>
          <select
            id={`radial-direction-${op.id}`}
            value={op.radialZDirection ?? 'AUTO'}
            onChange={(e) =>
              updateOp(op.id, {
                radialZDirection: e.target.value as CamOperation['radialZDirection'],
              })
            }
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
          >
            <option value="AUTO">Automatic (existing behavior)</option>
            <option value="NEGATIVE">Negative Z (toward chuck)</option>
            <option value="POSITIVE">Positive Z (toward tailstock)</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Cycle</label>
          <select
            value={op.cycle || 'AUTO'}
            onChange={(e) => updateOp(op.id, { cycle: e.target.value })}
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1.5 text-xs font-mono text-tc-fg1"
          >
            <option value="AUTO">G72 when eligible</option>
            <option value="G72">G72, report if not possible</option>
            <option value="EXPANDED">Expanded X plunges</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>OD Allowance · Dia ({uLen})</label>
          <NumericInput
            value={op.allowX ?? 0.4}
            scale={lenScale}
            onChangeValue={(val) => updateOp(op.id, { allowX: Math.max(0, val) })}
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>Wall Allowance · Z ({uLen})</label>
          <NumericInput
            value={op.allowZ ?? 0.1}
            scale={lenScale}
            onChangeValue={(val) => updateOp(op.id, { allowZ: Math.max(0, val) })}
            className={inputClass}
          />
        </div>
        {isGrooveTool && (
          <div>
            <label className={labelClass}>Peck Depth · 0 = Off ({uLen})</label>
            <NumericInput
              value={op.radialStepMm ?? 0}
              scale={lenScale}
              onChangeValue={(val) => updateOp(op.id, { radialStepMm: Math.max(0, val) })}
              className={inputClass}
            />
          </div>
        )}
        <div>
          <label className={labelClass}>Clearance ({uLen})</label>
          <NumericInput
            value={op.retract ?? 0.8}
            scale={lenScale}
            onChangeValue={(val) => updateOp(op.id, { retract: Math.max(0.2, val) })}
            className={inputClass}
          />
        </div>
      </div>
      <p className="text-[10px] leading-relaxed text-tc-fg5">
        G72 needs a FANUC 0T or 0i post with canned cycles on and a region whose contour only rises
        in the stepping direction; other regions post as expanded plunges. Z Traverse Direction
        overrides automatic stepping without bypassing cycle or tool-clearance checks. G72 plunges
        each pass in one feed and finishes with a pass along the contour, so a peck depth (grooving
        tools) switches the automatic setting to expanded plunges. Stock already removed by earlier
        blocks is skipped. Plunges deeper than the holder's blade reach beside taller stock are
        skipped and reported; set the reach with <span className="text-tc-sky">Edit Holder</span>.
      </p>
    </div>
  );
}
