import { ArrowLeftRight, Crosshair } from 'lucide-react';
import { deriveOpGeometryFromChain, reverseProfileVertices } from '../../../engine/camEngine';
import { CamOperation } from '../../../types/cam';
import { formatDisplayLen } from '../../../utils/units';
import { useWorkbench } from '../../WorkbenchContext';

/** Automatic vs. selected sketch chain for contour operations. */
interface SketchChainSectionProps {
  op: CamOperation;
}

export function SketchChainSection({ op }: SketchChainSectionProps) {
  const { handleOpenChainPickerForOp, stock, tools, uLen, units, updateOp } = useWorkbench();
  if (!(op.type !== 'MACHINE_FN')) return null;

  const hasSavedChain = Array.isArray(op.customChain) && op.customChain.length >= 2;
  const isChainActive = op.chainMode === 'CHAIN' && hasSavedChain;
  const chainXs = hasSavedChain ? op.customChain!.map((v) => v.x) : [];
  const minChainDia = chainXs.length ? Math.min(...chainXs) : 0;
  const maxChainDia = chainXs.length ? Math.max(...chainXs) : 0;
  const isContourOp =
    op.type === 'OD_ROUGH' ||
    op.type === 'OD_RADIAL_ROUGH' ||
    op.type === 'OD_FINISH' ||
    op.type === 'ID_ROUGH' ||
    op.type === 'ID_FINISH';
  return (
    <div className="bg-tc-s1 border border-tc-b2 rounded-sm p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-tc-amber whitespace-nowrap shrink-0">
          Sketch Chain
        </span>
        <div className="flex items-center gap-0.5 bg-tc-s4 p-0.5 rounded-sm border border-tc-b2">
          <button
            type="button"
            onClick={() => updateOp(op.id, { chainMode: 'AUTO' })}
            className={`px-2 py-0.5 text-[11px] font-medium rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              !isChainActive ? 'bg-tc-s7 text-tc-fg1' : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
            title="Use automatic contour / parametric geometry"
          >
            Automatic
          </button>
          <button
            type="button"
            onClick={() => {
              if (hasSavedChain) {
                const assignedTool = tools.find((t) => t.id === op.toolId);
                const derivedPatch = deriveOpGeometryFromChain(
                  op,
                  op.customChain!,
                  stock,
                  assignedTool
                );
                updateOp(op.id, {
                  ...derivedPatch,
                  chainMode: 'CHAIN',
                });
              } else {
                handleOpenChainPickerForOp(op);
              }
            }}
            className={`px-2 py-0.5 text-[11px] font-medium rounded-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isChainActive
                ? 'bg-[#10b981]/20 text-tc-emerald-soft'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
            title="Machine user-selected sketch elements from Part Drawing"
          >
            Selected Chain
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => handleOpenChainPickerForOp(op)}
          className="flex-1 px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 hover:border-tc-emerald/60 rounded-sm text-xs font-medium text-tc-fg1 flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          title="Open Part Drawing to click and select sketch elements for this operation"
        >
          <Crosshair className="w-3.5 h-3.5 text-tc-emerald" />
          {isChainActive ? 'Select Chain (Edit)' : 'Select Chain'}
        </button>
        {isChainActive && (
          <button
            type="button"
            onClick={() => {
              const flipped = reverseProfileVertices(op.customChain!);
              const nextRev = !op.customChainReversed;
              const assignedTool = tools.find((t) => t.id === op.toolId);
              const derivedPatch = deriveOpGeometryFromChain(op, flipped, stock, assignedTool);
              updateOp(op.id, {
                ...derivedPatch,
                customChain: flipped,
                customChainReversed: nextRev,
              });
            }}
            className={`px-2 py-1.5 rounded-sm border text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
              op.customChainReversed
                ? 'bg-[#38bdf8]/20 border-tc-sky/60 text-tc-sky'
                : 'bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg3'
            }`}
            title="Reverse machining direction of the selected chain"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Reverse
          </button>
        )}
      </div>

      {isChainActive ? (
        <div className="text-[11px] font-mono tabular-nums text-tc-emerald-soft leading-snug">
          {op.customChain!.length - 1} {op.customChain!.length - 1 === 1 ? 'segment' : 'segments'} ·
          Z{formatDisplayLen(op.customChain![0].z, units)} → Z
          {formatDisplayLen(op.customChain![op.customChain!.length - 1].z, units)} {uLen} · Ø
          {formatDisplayLen(minChainDia, units)}–Ø
          {formatDisplayLen(maxChainDia, units)} {uLen}
          {op.customChainReversed ? ' · Reversed' : ''}
        </div>
      ) : (
        <div className="text-[11px] text-tc-fg5 leading-snug">
          {isContourOp
            ? op.type === 'ID_ROUGH' || op.type === 'ID_FINISH'
              ? 'Automatic mode · Machining full ID bore contour'
              : 'Automatic mode · Machining full OD part contour'
            : 'Automatic mode · Click Select Chain to drive geometry from sketch elements'}
        </div>
      )}
    </div>
  );
}
