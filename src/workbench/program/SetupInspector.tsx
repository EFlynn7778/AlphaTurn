import { Disc, Wrench } from 'lucide-react';
import { formatStockSummary } from '../../data/presets';
import { DEFAULT_WORKHOLDING_LIBRARY, WORK_MATERIALS } from '../../data/latheData';
import { StockConfig } from '../../types/cam';
import { NumericInput } from '../../components/NumericInput';
import { formatDisplayLen } from '../../utils/units';
import { useWorkbench } from '../WorkbenchContext';

/** Setup inspector: project, material, stock, workholding and machine limits. */
export function SetupInspector() {
  const {
    customJawProfiles,
    lenScale,
    setCustomJawModalOpen,
    setSoftJawModalOpen,
    setStock,
    stock,
    uLen,
    units,
  } = useWorkbench();
  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4">
      <div className="border-b border-tc-b2 pb-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-tc-amber">
          Setup — Part, Workholding &amp; Machine
        </h2>
        <p className="text-[11px] text-tc-fg4 mt-0.5">
          Configure stock dimensions, workpiece material, and chuck jaw anchor.
        </p>
      </div>

      {/* Plain-English Lathe Coordinate Quick Reference */}
      <div className="bg-tc-s1 border border-tc-b2 rounded-sm px-3 py-2 text-[11px] text-tc-fg4 space-y-0.5">
        <div className="font-medium text-tc-fg2">Lathe Coordinate Rule of Thumb</div>
        <div>
          <span className="font-mono text-tc-sky">X = Full Diameter</span> (not radius) ·{' '}
          <span className="font-mono text-tc-amber">Z = 0</span> is the finished front face ·{' '}
          <span className="font-mono text-tc-fg1">-Z</span> moves toward the chuck.
        </div>
      </div>

      {/* Project & Material */}
      <div className="space-y-2.5">
        <div>
          <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
            Project Title
          </label>
          <input
            type="text"
            value={stock.projectTitle}
            onChange={(e) => setStock({ ...stock, projectTitle: e.target.value })}
            className="w-full bg-tc-s1 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs text-tc-fg1"
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ['partNumber', 'Part No.', 'Drawing / part number'],
              ['revision', 'Rev', 'Drawing revision'],
              ['programmer', 'Programmer', 'Programmer name or initials'],
            ] as const
          ).map(([field, label, hint]) => (
            <div key={field}>
              <label
                htmlFor={`setup-${field}`}
                className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1"
              >
                {label}
              </label>
              <input
                id={`setup-${field}`}
                type="text"
                value={stock[field] ?? ''}
                placeholder="—"
                title={`${hint}. Printed in the program header and on the setup sheet.`}
                onChange={(e) => setStock({ ...stock, [field]: e.target.value })}
                className="w-full bg-tc-s1 border border-tc-b2 rounded-sm px-2 py-1.5 text-xs text-tc-fg1"
              />
            </div>
          ))}
        </div>

        <div>
          <label className="block text-[11px] font-mono uppercase text-tc-fg4 mb-1">
            Workpiece Material
          </label>
          <select
            value={stock.materialId}
            onChange={(e) => {
              const mat = WORK_MATERIALS.find((m) => m.id === e.target.value);
              setStock({
                ...stock,
                materialId: e.target.value,
                matFactor: mat ? mat.matFactor : 1.0,
              });
            }}
            className="w-full bg-tc-s1 border border-tc-b2 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
          >
            {WORK_MATERIALS.map((m) => (
              <option key={m.id} value={m.id}>
                [ISO {m.isoGroup}] {m.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Raw Part Dimensions & Stock Summary */}
      <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-3">
        <div className="text-[11px] font-mono uppercase text-tc-amber">Raw Part Stock Envelope</div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Outer Diameter Ø ({uLen})
            </label>
            <NumericInput
              value={stock.od}
              scale={lenScale}
              onChangeValue={(val) => setStock({ ...stock, od: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Inner Bore Ø ({uLen})
            </label>
            <NumericInput
              value={stock.id}
              scale={lenScale}
              onChangeValue={(val) => setStock({ ...stock, id: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Total Length ({uLen})
            </label>
            <NumericInput
              disabled={stock.stockRunsThrough}
              value={stock.length}
              scale={lenScale}
              onChangeValue={(val) => setStock({ ...stock, length: val })}
              className="w-full bg-tc-s5 border border-tc-b3 disabled:opacity-40 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Free Stick-out ({uLen})
            </label>
            <NumericInput
              value={stock.stickout}
              scale={lenScale}
              onChangeValue={(val) => setStock({ ...stock, stickout: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Front Face Allow ({uLen})
            </label>
            <NumericInput
              value={stock.faceAllow}
              scale={lenScale}
              onChangeValue={(val) => setStock({ ...stock, faceAllow: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="flex items-center gap-1.5 text-xs text-tc-fg3 cursor-pointer">
              <input
                type="checkbox"
                checked={stock.stockRunsThrough}
                onChange={(e) => setStock({ ...stock, stockRunsThrough: e.target.checked })}
                className="accent-[#f59e0b]"
              />
              Through spindle
            </label>
          </div>
        </div>

        <div className="text-[11px] font-mono text-tc-amber bg-tc-s5 px-2.5 py-1.5 rounded-sm border border-tc-b3">
          {units === 'INCH'
            ? `Bar Ø${formatDisplayLen(stock.od, units)}" × ${formatDisplayLen(
                stock.length,
                units
              )}" (${formatDisplayLen(stock.stickout, units)}" stick-out)`
            : formatStockSummary(stock)}
        </div>
      </div>

      {/* Workholding & Jaw Anchor */}
      <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-mono uppercase text-tc-amber">
            Workholding Chuck, Stepped Jaws &amp; Tailstock
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSoftJawModalOpen(true)}
              className="px-2 py-0.5 bg-tc-well-em hover:bg-tc-well-em-hi border border-tc-emerald/60 hover:border-tc-emerald-hi rounded-sm text-[10px] font-mono text-tc-emerald-soft flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
              title="Generate Soft-Jaw Boring Cycle & Pick 3D Part Feature"
            >
              <Disc className="w-3 h-3" />
              Bore Soft Jaws...
            </button>
            <button
              type="button"
              onClick={() => setCustomJawModalOpen(true)}
              className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 hover:border-tc-amber/60 rounded-sm text-[10px] font-mono text-tc-amber flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
              title="Open 2D Custom Chuck Jaw Profile CAD Editor"
            >
              <Wrench className="w-3 h-3" />
              {stock.customJawProfile ? 'Edit Custom Jaw...' : 'Draw Custom Jaw...'}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
            Chuck Body
          </label>
          <select
            value={stock.chuckId}
            onChange={(e) => setStock({ ...stock, chuckId: e.target.value })}
            className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
          >
            {DEFAULT_WORKHOLDING_LIBRARY.filter((w) => w.kind === 'chuck').map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {(() => {
          const availableCustomJaws = [...customJawProfiles];
          if (
            stock.customJawProfile &&
            !availableCustomJaws.some((j) => j.id === stock.customJawProfile?.id)
          ) {
            availableCustomJaws.unshift(stock.customJawProfile);
          }
          const isCustomActive = Boolean(
            stock.customJawProfile &&
            (stock.jawsId === 'jaws_custom' ||
              stock.jawsId === stock.customJawProfile.id ||
              stock.jawAnchor === 'custom_profile')
          );

          return (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Jaws Set
                  </label>
                  <select
                    value={
                      isCustomActive && stock.customJawProfile
                        ? stock.customJawProfile.id
                        : stock.jawsId
                    }
                    onChange={(e) => {
                      const nextJawsId = e.target.value;
                      if (nextJawsId === '__draw_new_custom__') {
                        setCustomJawModalOpen(true);
                        return;
                      }
                      const customMatch = availableCustomJaws.find((j) => j.id === nextJawsId);
                      if (customMatch) {
                        setStock({
                          ...stock,
                          jawsId: customMatch.id,
                          jawAnchor: 'custom_profile',
                          customJawProfile: {
                            ...customMatch,
                            vertices: customMatch.vertices.map((v) => ({ ...v })),
                          },
                        });
                        return;
                      }
                      setStock({
                        ...stock,
                        jawsId: nextJawsId,
                        customJawProfile: undefined,
                        jawAnchor:
                          nextJawsId === 'jaws_soft_bored' || nextJawsId === 'jaws_kitagawa_sb08b1'
                            ? 'bore_pocket'
                            : nextJawsId === 'jaws_kitagawa_hb08a1'
                              ? 'nose_grip'
                              : stock.jawAnchor === 'bore_pocket' ||
                                  stock.jawAnchor === 'custom_profile'
                                ? 'step_1_shoulder'
                                : stock.jawAnchor,
                        borePocketDepthMm: stock.borePocketDepthMm ?? 16,
                      });
                    }}
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  >
                    <optgroup label="Standard Chuck Jaws">
                      {DEFAULT_WORKHOLDING_LIBRARY.filter((w) => w.kind === 'jaws').map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Custom Drawn Jaws">
                      {availableCustomJaws.map((cj) => (
                        <option key={cj.id} value={cj.id}>
                          Custom: {cj.name}
                        </option>
                      ))}
                      <option value="__draw_new_custom__">+ Draw New Custom Jaw Profile...</option>
                    </optgroup>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Jaw Grip Anchor
                  </label>
                  <select
                    value={isCustomActive ? 'custom_profile' : stock.jawAnchor}
                    onChange={(e) => {
                      const nextAnchor = e.target.value;
                      if (nextAnchor === 'custom_profile') {
                        const target = stock.customJawProfile || availableCustomJaws[0];
                        if (target) {
                          setStock({
                            ...stock,
                            jawsId: target.id,
                            jawAnchor: 'custom_profile',
                            customJawProfile: {
                              ...target,
                              vertices: target.vertices.map((v) => ({ ...v })),
                            },
                          });
                        } else {
                          setCustomJawModalOpen(true);
                        }
                        return;
                      }
                      setStock({
                        ...stock,
                        jawAnchor: nextAnchor,
                        customJawProfile:
                          nextAnchor === 'bore_pocket' ||
                          stock.jawsId === 'jaws_outside_stepped' ||
                          stock.jawsId === 'jaws_soft_bored'
                            ? undefined
                            : stock.customJawProfile,
                        jawsId:
                          nextAnchor === 'bore_pocket'
                            ? stock.jawsId === 'jaws_kitagawa_sb08b1' ||
                              stock.jawsId === 'jaws_kitagawa_hb08a1'
                              ? 'jaws_kitagawa_sb08b1'
                              : 'jaws_soft_bored'
                            : stock.jawsId === 'jaws_kitagawa_sb08b1'
                              ? 'jaws_kitagawa_hb08a1'
                              : stock.jawsId === 'jaws_soft_bored' || isCustomActive
                                ? 'jaws_outside_stepped'
                                : stock.jawsId,
                        borePocketDepthMm: stock.borePocketDepthMm ?? 16,
                      });
                    }}
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                  >
                    <option value="step_1_shoulder">
                      {stock.jawsId === 'jaws_kitagawa_hb08a1'
                        ? `HB08A1 Outer Step (-${formatDisplayLen(12, units)}${uLen})`
                        : `Step 1 Shoulder (Outer · -${formatDisplayLen(14, units)}${uLen})`}
                    </option>
                    <option value="step_2_shoulder">
                      {stock.jawsId === 'jaws_kitagawa_hb08a1'
                        ? `HB08A1 Middle Step (-${formatDisplayLen(24, units)}${uLen})`
                        : `Step 2 Shoulder (Mid · -${formatDisplayLen(25, units)}${uLen})`}
                    </option>
                    <option value="nose_grip">
                      {stock.jawsId === 'jaws_kitagawa_hb08a1'
                        ? `HB08A1 Inner Land (-${formatDisplayLen(51, units)}${uLen})`
                        : `Jaw Nose Grip (Tip · -${formatDisplayLen(6, units)}${uLen})`}
                    </option>
                    <option value="bore_pocket">
                      Bored Pocket (Soft Jaw · -
                      {formatDisplayLen(stock.borePocketDepthMm ?? 16, units)}
                      {uLen})
                    </option>
                    {isCustomActive && stock.customJawProfile && (
                      <option value="custom_profile">
                        Custom Profile Stop (-
                        {formatDisplayLen(stock.customJawProfile.shoulderOffsetFromNoseMm, units)}
                        {uLen})
                      </option>
                    )}
                  </select>
                </div>
              </div>

              {isCustomActive && stock.customJawProfile && (
                <div className="pt-1.5 border-t border-tc-b1 flex items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="min-w-0 text-tc-fg3 truncate tabular-nums">
                    <span className="text-tc-amber">{stock.customJawProfile.name}</span>
                    <span className="text-tc-fg5 mx-1.5">·</span>
                    <span className="text-tc-fg4">
                      {stock.customJawProfile.radialMode === 'RELATIVE_TO_GRIP'
                        ? 'Track OD'
                        : 'Fixed R'}{' '}
                      · L{formatDisplayLen(stock.customJawProfile.jawLengthMm, units)}
                      {uLen} · Stop -
                      {formatDisplayLen(stock.customJawProfile.shoulderOffsetFromNoseMm, units)}
                      {uLen}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomJawModalOpen(true)}
                    className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[10px] text-tc-sky shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    Edit Profile...
                  </button>
                </div>
              )}
            </>
          );
        })()}

        {(stock.jawsId === 'jaws_soft_bored' ||
          stock.jawsId === 'jaws_kitagawa_sb08b1' ||
          stock.jawAnchor === 'bore_pocket') && (
          <div className="pt-1 border-t border-tc-b1">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] font-mono uppercase text-tc-amber">
                Bored Pocket Depth ({uLen})
              </label>
              <span className="text-[10px] font-mono text-tc-fg4">
                Shoulder Z-
                {formatDisplayLen(stock.stickout + (stock.borePocketDepthMm ?? 16), units)}
                {uLen}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={2}
                max={50}
                step={0.5}
                value={stock.borePocketDepthMm ?? 16}
                onChange={(e) =>
                  setStock({
                    ...stock,
                    borePocketDepthMm: Math.max(2, Math.min(80, Number(e.target.value))),
                  })
                }
                className="flex-1 h-1.5 accent-[#f59e0b] cursor-pointer"
              />
              <NumericInput
                value={stock.borePocketDepthMm ?? 16}
                scale={lenScale}
                onChangeValue={(val) =>
                  setStock({
                    ...stock,
                    borePocketDepthMm: val,
                  })
                }
                className="w-20 bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-amber text-right"
              />
            </div>
          </div>
        )}

        {/* Tailstock Live Center & L:D Slenderness Check */}
        {(() => {
          const ld = stock.stickout / Math.max(1, stock.od);
          const badgeClass = stock.useTailstock
            ? 'tc-status-info'
            : ld > 6
              ? 'tc-status-danger'
              : ld > 3.5
                ? 'tc-status-warning'
                : 'bg-tc-s5 border-tc-b3 text-tc-fg4';
          return (
            <div className="pt-1.5 border-t border-tc-b1 flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-tc-fg3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!stock.useTailstock}
                  onChange={(e) => setStock({ ...stock, useTailstock: e.target.checked })}
                  className="accent-[#38bdf8]"
                />
                Tailstock Live Center Supported
              </label>
              <span
                className={`px-1.5 py-0.5 border rounded-xs text-[10px] font-mono shrink-0 ${badgeClass}`}
                title="Stickout-to-Diameter slenderness ratio (L:D > 3.5 should use tailstock)"
              >
                L:D = {ld.toFixed(1)}:1
              </span>
            </div>
          );
        })()}
      </div>

      {/* Machine Limits & Safe Coordinates */}
      <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2.5">
        <div className="text-[11px] font-mono uppercase text-tc-amber">
          Machine Limits &amp; Safe Retract
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Work Offset
            </label>
            <select
              value={stock.workOffset}
              onChange={(e) =>
                setStock({
                  ...stock,
                  workOffset: e.target.value as StockConfig['workOffset'],
                })
              }
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            >
              {(['G54', 'G55', 'G56', 'G57', 'G58', 'G59'] as const).map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Jaw Clearance
            </label>
            <NumericInput
              value={stock.clearanceMm}
              scale={lenScale}
              onChangeValue={(val) => setStock({ ...stock, clearanceMm: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
              Safe Retract Z
            </label>
            <NumericInput
              value={stock.safeZMm}
              scale={lenScale}
              onChangeValue={(val) => setStock({ ...stock, safeZMm: val })}
              className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
