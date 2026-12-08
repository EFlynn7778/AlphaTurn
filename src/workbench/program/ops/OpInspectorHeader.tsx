import { CircleHelp, RotateCcw } from 'lucide-react';
import { CamOperation, IsoTool } from '../../../types/cam';
import { BLOCK_PLAIN_HELP, BLOCK_TYPE_LABELS } from '../../../app/workspace';
import { useWorkbench } from '../../WorkbenchContext';
import type { ResolvedOpStation } from '../../../utils/toolStation';
import type { WorkMaterial } from '../../../types/cam';

/** Inspector header: block name, help and the live physics strip. */
interface OpInspectorHeaderProps {
  assignedTool: IsoTool;
  canEstFinish: boolean;
  estKw: number;
  hasConflict: boolean;
  hitsG50: boolean;
  isConstRpm: boolean;
  mat: WorkMaterial;
  mrrCm3Min: number;
  op: CamOperation;
  opIdx: number;
  raUm: number;
  resolvedMCode: 'M04' | 'M03';
  rpmPeak: number;
  rpmStart: number;
  stInfo: ResolvedOpStation | null;
  swatch: string;
}

export function OpInspectorHeader({
  assignedTool,
  canEstFinish,
  estKw,
  hasConflict,
  hitsG50,
  isConstRpm,
  mat,
  mrrCm3Min,
  op,
  opIdx,
  raUm,
  resolvedMCode,
  rpmPeak,
  rpmStart,
  stInfo,
  swatch,
}: OpInspectorHeaderProps) {
  const {
    inspectorHelpOpen,
    inspectorSectionTab,
    openHelp,
    setInspectorHelpOpen,
    setInspectorSectionTab,
    stock,
    units,
    updateOp,
  } = useWorkbench();
  return (
    <div className="shrink-0 px-3.5 pt-3 pb-2.5 border-b border-tc-b2 bg-tc-s2 space-y-2">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
            style={{ backgroundColor: swatch }}
          />
          <span className="text-xs font-semibold uppercase tracking-wider text-tc-fg1 truncate">
            #{opIdx + 1} · {BLOCK_TYPE_LABELS[op.type]}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setInspectorHelpOpen((v) => !v)}
            className={`p-1 rounded-sm border cursor-pointer transition-colors ${
              inspectorHelpOpen
                ? 'bg-[#38bdf8]/20 border-tc-sky/50 text-tc-sky'
                : 'bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
            }`}
            title="Toggle plain-English operation help"
            aria-label="Toggle operation help"
          >
            <CircleHelp className="w-3 h-3" />
          </button>
          {op.type !== 'MACHINE_FN' && (
            <button
              type="button"
              onClick={() => {
                const defaultCss = op.type.includes('FINISH')
                  ? mat.defaultCssFinish
                  : mat.defaultCssRough;
                updateOp(op.id, {
                  css: defaultCss,
                  feed: op.type.includes('FINISH') ? 0.12 : 0.26,
                  maxRpm: 3000,
                });
              }}
              className="px-1.5 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-[10px] font-mono text-tc-fg4 hover:text-tc-fg1 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title="Reset cutting speeds/feeds to material default"
            >
              <RotateCcw className="w-2.5 h-2.5" /> Reset
            </button>
          )}
        </div>
      </div>

      {inspectorHelpOpen && (
        <div className="text-[11px] text-tc-fg3 bg-tc-s1 border border-tc-b2 rounded-sm px-2.5 py-1.5 leading-snug space-y-1">
          <p>{BLOCK_PLAIN_HELP[op.type]}</p>
          <button
            type="button"
            onClick={() => openHelp(`block:${op.type}`)}
            className="text-tc-sky hover:text-tc-sky-hi underline cursor-pointer"
          >
            More about {BLOCK_TYPE_LABELS[op.type]} in Help (F1)
          </button>
        </div>
      )}

      <input
        type="text"
        data-block-inspector-name
        value={op.name}
        onChange={(e) => updateOp(op.id, { name: e.target.value })}
        aria-label="Operation name"
        className="w-full bg-tc-s1 border border-tc-b2 focus:border-tc-amber focus:outline-none rounded-sm px-2.5 py-1 text-xs font-medium text-tc-fg1"
      />

      {/* Pinned 4-Cell Live Physics & Tool Strip */}
      {op.type !== 'MACHINE_FN' && stInfo && (
        <div className="grid grid-cols-4 gap-1 text-[10px] font-mono tabular-nums">
          <button
            type="button"
            onClick={() => setInspectorSectionTab('TOOLING')}
            className={`text-left bg-tc-s1 hover:bg-tc-s4h border rounded-xs px-1.5 py-1 cursor-pointer transition-colors ${
              hasConflict ? 'border-red-500/60' : 'border-tc-b1'
            }`}
            title={`Active Tool: ${assignedTool?.name || ''} (${assignedTool?.insert || ''}) — Click to configure Tooling`}
          >
            <div className="text-[9px] text-tc-fg5 flex items-center justify-between">
              <span>TOOL</span>
              {hasConflict && <span className="text-red-600 dark:text-red-400 font-bold">!</span>}
            </div>
            <div
              className={`font-semibold truncate ${
                hasConflict ? 'text-red-700 dark:text-red-300' : 'text-tc-amber'
              }`}
            >
              {stInfo.tCode}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setInspectorSectionTab('FEEDS')}
            className="text-left bg-tc-s1 hover:bg-tc-s4h border border-tc-b1 rounded-xs px-1.5 py-1 cursor-pointer transition-colors"
            title="Spindle RPM range & G50 clamp status — Click to configure Speeds & Feeds"
          >
            <div className="text-[9px] text-tc-fg5 flex items-center justify-between">
              <span>{resolvedMCode}</span>
              {hitsG50 && <span className="text-tc-amber font-bold">G50</span>}
            </div>
            <div className="text-tc-fg1 font-semibold truncate">
              {isConstRpm || rpmStart === rpmPeak ? `${rpmStart}` : `${rpmStart}→${rpmPeak}`}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setInspectorSectionTab('FEEDS')}
            className="text-left bg-tc-s1 hover:bg-tc-s4h border border-tc-b1 rounded-xs px-1.5 py-1 cursor-pointer transition-colors"
            title="Theoretical kinematic surface roughness Ra from feed & insert nose radius"
          >
            <div className="text-[9px] text-tc-fg5">FINISH Ra</div>
            <div className="text-tc-sky font-semibold truncate">
              {canEstFinish
                ? units === 'INCH'
                  ? `${Math.round(raUm * 39.37)}µin`
                  : `${raUm.toFixed(2)}µm`
                : '—'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setInspectorSectionTab('FEEDS')}
            className="text-left bg-tc-s1 hover:bg-tc-s4h border border-tc-b1 rounded-xs px-1.5 py-1 cursor-pointer transition-colors"
            title={`Kienzle Cutting Power: ${estKw.toFixed(2)} kW · MRR: ${
              units === 'INCH'
                ? `${(mrrCm3Min / 16.387).toFixed(2)} in³/min`
                : `${mrrCm3Min.toFixed(1)} cm³/min`
            }`}
          >
            <div className="text-[9px] text-tc-fg5 flex items-center justify-between">
              <span>LOAD</span>
              <span
                className={
                  stock.spindlePowerKw && estKw > stock.spindlePowerKw * 0.9
                    ? 'text-red-600 dark:text-red-400 font-bold'
                    : 'text-tc-emerald'
                }
              >
                {estKw.toFixed(1)}kW
              </span>
            </div>
            <div className="text-tc-emerald font-semibold truncate">
              {units === 'INCH'
                ? `${(mrrCm3Min / 16.387).toFixed(2)}in³`
                : `${mrrCm3Min.toFixed(0)}cm³`}
            </div>
          </button>
        </div>
      )}

      {/* Segmented Sub-Tabs: Geometry | Tooling | Speeds & Feeds | All */}
      {op.type !== 'MACHINE_FN' && (
        <div className="grid grid-cols-4 gap-1 bg-tc-s1 border border-tc-b2 p-0.5 rounded-sm text-[11px] font-mono">
          {(
            [
              ['GEOMETRY', 'Geometry'],
              ['TOOLING', 'Tooling'],
              ['FEEDS', 'Feeds'],
              ['ALL', 'All'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setInspectorSectionTab(key)}
              className={`py-1 px-1.5 rounded-xs text-center cursor-pointer transition-colors whitespace-nowrap ${
                inspectorSectionTab === key
                  ? 'bg-tc-s6 text-tc-amber font-semibold border border-tc-amber/40'
                  : 'text-tc-fg4 hover:text-tc-fg1'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
