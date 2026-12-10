import { useMemo, useState } from 'react';
import { computeWorkholdingGeometry } from '../../data/latheData';
import type { StockConfig } from '../../types/cam';
import { buildRearGripStock, findRearGripFeatures, type RearGripFeature } from '../../utils/rearGrip';
import { formatDisplayLen, lenUnitLabel } from '../../utils/units';

interface RearGripDialogProps {
  stock: StockConfig;
  units: 'MM' | 'INCH';
  action: 'create' | 'refresh';
  onConfirm: (feature: RearGripFeature) => void;
  onClose: () => void;
}

export function RearGripDialog({ stock, units, action, onConfirm, onClose }: RearGripDialogProps) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const poly = stock.customStockPoly ?? [];
  const features = useMemo(() => findRearGripFeatures(stock.customStockPoly ?? []), [stock.customStockPoly]);
  const selected = features.find((feature) => feature.id === selectedId);
  const preview = useMemo(() => {
    if (!selected) return null;
    try {
      return { stock: buildRearGripStock(stock, selected), error: null };
    } catch (error) {
      return { stock: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [selected, stock]);
  const jaw = preview?.stock ? computeWorkholdingGeometry(preview.stock).jawPolygon2D : [];
  const points = [...poly, ...jaw];
  const minZ = points.length ? Math.min(...points.map((p) => p.z)) : -1;
  const maxZ = points.length ? Math.max(...points.map((p) => p.z)) : 1;
  const maxR = points.length ? Math.max(1, ...points.map((p) => p.r)) : 1;
  const scale = Math.min(700 / Math.max(1, maxZ - minZ), 112 / maxR);
  const x = (z: number) => 30 + (z - minZ) * scale;
  const y = (r: number) => 138 - r * scale;
  const polygonPoints = (outline: Array<{ z: number; r: number }>, sign: number) =>
    outline.map((point) => `${x(point.z).toFixed(2)},${y(point.r * sign).toFixed(2)}`).join(' ');
  const fmt = (mm: number) => formatDisplayLen(mm, units);
  const unit = lenUnitLabel(units);

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="rear-grip-title"
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-sm border border-tc-b3 bg-tc-s1 shadow-2xl">
        <header className="flex items-center justify-between border-b border-tc-b2 bg-tc-s4 px-4 py-3">
          <div>
            <h2 id="rear-grip-title" className="text-sm font-semibold text-tc-fg1">
              Select rear jaw gripping surface
            </h2>
            <p className="text-[11px] text-tc-fg4">Flipped simulated front-operation stock, in rear-setup coordinates.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close rear grip selection"
            className="p-1 text-tc-fg4 hover:text-tc-fg1">×</button>
        </header>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <p className="text-xs text-tc-fg2">
            Click a highlighted cylindrical outside surface or select it below. The jaw preview grips
            that land and clears the remaining enclosed outside profile. Rear facing needs access at Z0.
          </p>
          <svg viewBox="0 0 760 276" role="img" aria-label="Flipped stock and selectable outside gripping surfaces"
            className="w-full rounded-sm border border-tc-b2 bg-tc-s2">
            <line x1="20" y1="138" x2="740" y2="138" stroke="var(--tc-fg6)" strokeDasharray="4 4" />
            {jaw.length > 2 && [1, -1].map((sign) => (
              <polygon key={sign} points={polygonPoints(jaw, sign)} fill="var(--tc-s6b)" stroke="var(--tc-fg4)" strokeWidth="1" />
            ))}
            {poly.length > 2 && [1, -1].map((sign) => (
              <polygon key={sign} points={polygonPoints(poly, sign)} fill="var(--tc-stock-sw)" stroke="var(--tc-fg3)" strokeWidth="1" />
            ))}
            {features.map((feature) => (
              <g key={feature.id} onClick={() => { setSelectedId(feature.id); setSubmitError(null); }}
                className="cursor-pointer">
                <line x1={x(feature.zStart)} x2={x(feature.zEnd)} y1={y(feature.radius)} y2={y(feature.radius)}
                  stroke={feature.id === selectedId ? 'var(--tc-amber)' : 'var(--tc-sky)'} strokeWidth="3" />
                <line x1={x(feature.zStart)} x2={x(feature.zEnd)} y1={y(feature.radius)} y2={y(feature.radius)}
                  stroke="transparent" strokeWidth="14" />
              </g>
            ))}
            <text x="20" y="270" fill="var(--tc-fg4)" fontSize="10">Chuck side ← Z → Rear face</text>
          </svg>
          <div className="flex flex-wrap gap-2" aria-label="Available rear gripping surfaces">
            {features.map((feature) => (
              <button key={feature.id} type="button" aria-pressed={selectedId === feature.id}
                onClick={() => { setSelectedId(feature.id); setSubmitError(null); }}
                className={`rounded-xs border px-2.5 py-1.5 text-xs font-mono ${selectedId === feature.id
                  ? 'border-tc-amber bg-tc-amber/15 text-tc-amber'
                  : 'border-tc-b3 bg-tc-s4 text-tc-fg2 hover:border-tc-sky'}`}>
                OD Ø{fmt(feature.radius * 2)} {unit} · Z{fmt(feature.zStart)} to {fmt(feature.zEnd)}
              </button>
            ))}
          </div>
          {features.length === 0 && (
            <p role="alert" className="text-xs text-tc-amber">
              No usable cylindrical OD land was found in the simulated stock. Review the front operations;
              tapered and internal grips are not supported here.
            </p>
          )}
          {preview?.stock && (
            <p className="text-xs font-mono text-tc-fg2">
              Grip Ø{fmt(preview.stock.customJawProfile!.gripRadiusOffsetOrAbsMm * 2)} {unit}
              {' · '}Jaw nose Z{fmt(-preview.stock.stickout)} {unit}
              {' · '}Pocket depth {fmt(preview.stock.borePocketDepthMm!)} {unit}
              {' · '}Non-grip clearance 0.25 mm radial
            </p>
          )}
          {(preview?.error || submitError) && (
            <p role="alert" className="text-xs text-red-400">{preview?.error || submitError}</p>
          )}
          <p className="rounded-sm border border-tc-amber/40 bg-tc-amber/10 p-2 text-xs text-tc-fg2">
            Conceptual geometry only: verify actual stock, seating, jaw size, insertion, grip length,
            clamping force, tool clearance and machining safety before use. The simulated profile and
            clearances are approximate; do not rely on this preview to certify the setup.
          </p>
        </div>
        <footer className="flex justify-end gap-2 border-t border-tc-b2 bg-tc-s2 px-4 py-2">
          <button type="button" onClick={onClose}
            className="rounded-xs border border-tc-b3 bg-tc-s5 px-3 py-1.5 text-xs text-tc-fg2 hover:bg-tc-s7">Cancel</button>
          <button type="button" disabled={!selected || !preview?.stock}
            onClick={() => {
              if (!selected) return;
              try {
                onConfirm(selected);
              } catch (error) {
                setSubmitError(error instanceof Error ? error.message : String(error));
              }
            }}
            className="rounded-xs bg-tc-amber px-3 py-1.5 text-xs font-semibold text-[#141517] disabled:opacity-40">
            {action === 'create' ? 'Create rear setup' : 'Refresh rear stock & jaws'}
          </button>
        </footer>
      </section>
    </div>
  );
}
