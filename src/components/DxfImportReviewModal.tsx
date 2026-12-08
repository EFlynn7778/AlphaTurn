import React, { useEffect, useMemo, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { ProfileCanvas2D } from './ProfileCanvas2D';
import { ProfileVertex, StockConfig } from '../types/cam';
import { parseDxfToProfileVertices } from '../utils/dxfIo';
import { formatDisplayLen, lenUnitLabel, type UnitSystem } from '../utils/units';

type ParsedDxf = ReturnType<typeof parseDxfToProfileVertices>;

interface DxfImportReviewModalProps {
  isOpen: boolean;
  fileName: string;
  parsed: ParsedDxf;
  stock: StockConfig;
  units?: UnitSystem;
  onClose: () => void;
  onImport: (odProfile: ProfileVertex[], idProfile?: ProfileVertex[]) => void;
}

const scaleProfile = (profile: ProfileVertex[], scale: number): ProfileVertex[] =>
  profile.map((vertex) => ({
    ...vertex,
    x: vertex.x * scale,
    z: vertex.z * scale,
    arcR: vertex.arcR * scale,
    cr: vertex.cr * scale,
  }));

const getProfileBounds = (vertices: ProfileVertex[]) =>
  vertices.reduce(
    (bounds, vertex) => ({
      minZ: Math.min(bounds.minZ, vertex.z),
      maxZ: Math.max(bounds.maxZ, vertex.z),
      minDiameter: Math.min(bounds.minDiameter, Math.abs(vertex.x)),
      maxDiameter: Math.max(bounds.maxDiameter, Math.abs(vertex.x)),
    }),
    {
      minZ: Infinity,
      maxZ: -Infinity,
      minDiameter: Infinity,
      maxDiameter: -Infinity,
    }
  );

export const DxfImportReviewModal: React.FC<DxfImportReviewModalProps> = ({
  isOpen,
  fileName,
  parsed,
  stock,
  units = 'MM',
  onClose,
  onImport,
}) => {
  const defaultOdIndex = useMemo(() => {
    const odIndex = parsed.chains.findIndex((chain) => chain.side === 'OD');
    return odIndex >= 0 ? odIndex : parsed.chains.length > 0 ? 0 : null;
  }, [parsed.chains]);
  const defaultIdIndex = useMemo(() => {
    const idIndex = parsed.chains.findIndex(
      (chain, index) => chain.side === 'ID' && index !== defaultOdIndex
    );
    return idIndex >= 0 ? idIndex : null;
  }, [defaultOdIndex, parsed.chains]);

  const [odIndex, setOdIndex] = useState<number | null>(defaultOdIndex);
  const [idIndex, setIdIndex] = useState<number | null>(defaultIdIndex);
  const [scaleDraft, setScaleDraft] = useState('1');

  useEffect(() => {
    if (!isOpen) return;
    setOdIndex(defaultOdIndex);
    setIdIndex(defaultIdIndex);
    setScaleDraft('1');
  }, [defaultIdIndex, defaultOdIndex, isOpen]);

  const scale = Number(scaleDraft);
  const scaleIsValid = Number.isFinite(scale) && scale > 0;
  const odChain = odIndex === null ? undefined : parsed.chains[odIndex];
  const idChain = idIndex === null ? undefined : parsed.chains[idIndex];
  const odProfile = useMemo(
    () => (odChain && scaleIsValid ? scaleProfile(odChain.vertices, scale) : []),
    [odChain, scale, scaleIsValid]
  );
  const idProfile = useMemo(
    () => (idChain && scaleIsValid ? scaleProfile(idChain.vertices, scale) : []),
    [idChain, scale, scaleIsValid]
  );

  const previewStock = useMemo(() => {
    const vertices = [...odProfile, ...idProfile];
    if (vertices.length === 0) return stock;
    const bounds = getProfileBounds(vertices);
    return {
      ...stock,
      od: Math.max(stock.od, bounds.maxDiameter + 20),
      faceAllow: Math.max(stock.faceAllow, bounds.maxZ + 10),
      stickout: Math.max(stock.stickout, Math.max(0, -bounds.minZ) + 20),
    };
  }, [idProfile, odProfile, stock]);

  const chainLabel = (index: number) => {
    const chain = parsed.chains[index];
    const bounds = getProfileBounds(chain.vertices);
    const f = (mm: number) => formatDisplayLen(mm, units);
    return `${chain.side} · ${chain.layer || '0'} · ${chain.entityCount} entities · Ø${f(bounds.minDiameter)}–${f(
      bounds.maxDiameter
    )} · Z${f(bounds.minZ)}–${f(bounds.maxZ)} ${lenUnitLabel(units)}`;
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-black/55 dark:bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[92vh] bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-tc-b2 bg-tc-s2 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-tc-fg1">
              Review DXF Import
            </h2>
            <p className="text-xs text-tc-fg4 mt-1">
              Confirm detected units, profile chains, and scale before updating contours.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xs text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5"
            aria-label="Close DXF import review"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="p-2.5 bg-tc-s2 border border-tc-b2 rounded-xs min-w-0">
              <div className="text-tc-fg5 uppercase text-[10px]">File</div>
              <div className="text-tc-fg2 truncate mt-1" title={fileName}>
                {fileName}
              </div>
            </div>
            <div className="p-2.5 bg-tc-s2 border border-tc-b2 rounded-xs">
              <div className="text-tc-fg5 uppercase text-[10px]">Detected units</div>
              <div className="text-tc-fg2 mt-1">{parsed.detectedUnits}</div>
            </div>
            <div className="p-2.5 bg-tc-s2 border border-tc-b2 rounded-xs">
              <div className="text-tc-fg5 uppercase text-[10px]">Geometry</div>
              <div className="text-tc-fg2 mt-1">
                {parsed.entityCount} entities · {parsed.chains.length} chains
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(300px,1fr)] gap-4">
            <div className="space-y-3">
              <label className="block text-xs text-tc-fg3">
                OD contour
                <select
                  value={odIndex ?? ''}
                  onChange={(event) => {
                    const nextIndex = Number(event.target.value);
                    setOdIndex(nextIndex);
                    if (nextIndex !== null && nextIndex === idIndex) setIdIndex(null);
                  }}
                  className="mt-1 w-full px-2.5 py-2 bg-tc-s1 border border-tc-b2 rounded-xs text-tc-fg1"
                >
                  {parsed.chains.map((chain, index) => (
                    <option key={index} value={index} disabled={index === idIndex}>
                      {index + 1}. {chainLabel(index)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs text-tc-fg3">
                ID contour
                <select
                  value={idIndex ?? ''}
                  onChange={(event) => {
                    const nextIndex = event.target.value === '' ? null : Number(event.target.value);
                    setIdIndex(nextIndex);
                    if (nextIndex !== null && nextIndex === odIndex) setOdIndex(null);
                  }}
                  className="mt-1 w-full px-2.5 py-2 bg-tc-s1 border border-tc-b2 rounded-xs text-tc-fg1"
                >
                  <option value="">Keep existing ID contour</option>
                  {parsed.chains.map((chain, index) => (
                    <option key={index} value={index} disabled={index === odIndex}>
                      {index + 1}. {chainLabel(index)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs text-tc-fg3">
                Scale factor
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={scaleDraft}
                  onChange={(event) => setScaleDraft(event.target.value)}
                  className="mt-1 w-full px-2.5 py-2 bg-tc-s1 border border-tc-b2 rounded-xs text-tc-fg1 font-mono"
                  aria-invalid={!scaleIsValid}
                />
              </label>
              {!scaleIsValid && (
                <p className="text-xs text-red-500">Enter a finite scale greater than zero.</p>
              )}
              <p className="text-[11px] leading-relaxed text-tc-fg5">
                DXF coordinates are converted to millimeters using the file&apos;s INSUNITS value.
                Use the scale factor to correct drawings with missing or incorrect unit metadata.
                After import, run Sketch Diagnostics to find gaps or degenerate geometry.
              </p>
            </div>

            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wide text-tc-fg5 mb-1">
                Scaled profile preview
              </div>
              <ProfileCanvas2D
                stock={previewStock}
                odProfile={odProfile}
                idProfile={idProfile}
                segments={[]}
                showToolpaths={false}
                units={units}
              />
              <div className="mt-1 text-[10px] text-tc-fg5">
                Preview includes the current chuck and stock envelope for context.
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-tc-b2 bg-tc-s2 flex items-center justify-between gap-3">
          <span className="text-[11px] text-tc-fg5">
            Existing contours remain unchanged until you import.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs border border-tc-b2 rounded-xs text-tc-fg3 hover:bg-tc-s5"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!scaleIsValid || !odProfile.length}
              onClick={() => onImport(odProfile, idIndex === null ? undefined : idProfile)}
              className="px-3 py-1.5 text-xs bg-tc-amber text-black rounded-xs font-semibold hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" /> Import selected contours
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
