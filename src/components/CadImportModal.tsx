import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { ProfileVertex, StockConfig } from '../types/cam';
import { cadBounds, readCadFile, sectionCadMesh } from '../utils/cadImport';
import type { CadAxis, CadMesh } from '../utils/cadImport';
import { ProfileCanvas2D } from './ProfileCanvas2D';
import { formatDisplayLen, lenUnitLabel, type UnitSystem } from '../utils/units';

interface CadImportModalProps {
  file: File;
  stock: StockConfig;
  units?: UnitSystem;
  onClose: () => void;
  onImport: (od: ProfileVertex[], id?: ProfileVertex[]) => void;
}

export const CadImportModal: React.FC<CadImportModalProps> = ({ file, stock, units = 'MM', onClose, onImport }) => {
  const lenScale = units === 'INCH' ? 1 / 25.4 : 1;
  const uLen = lenUnitLabel(units);
  const [meshes, setMeshes] = useState<CadMesh[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [licenses, setLicenses] = useState<{ importer: string; cascade: string } | null>(null);
  const [licenseError, setLicenseError] = useState('');
  const [body, setBody] = useState(0);
  const [axis, setAxis] = useState<CadAxis>('Z');
  const [radialCenter, setRadialCenter] = useState('0');
  const [planeCenter, setPlaneCenter] = useState('0');
  const [side, setSide] = useState<1 | -1>(1);
  const [reverse, setReverse] = useState(false);
  const [idMode, setIdMode] = useState<'detected' | 'keep' | 'clear'>('detected');
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    readCadFile(file).then(
      (result) => { if (active) setMeshes(result); },
      (error) => { if (active) setLoadError(error instanceof Error ? error.message : String(error)); }
    );
    return () => { active = false; };
  }, [file]);

  useEffect(() => {
    let active = true;
    Promise.all([
      import('occt-import-js/dist/license.occt-import-js.txt?url'),
      import('occt-import-js/dist/license.occt.txt?url'),
    ]).then(
      ([importer, cascade]) => { if (active) setLicenses({ importer: importer.default, cascade: cascade.default }); },
      (error) => { if (active) setLicenseError(error instanceof Error ? error.message : String(error)); }
    );
    return () => { active = false; };
  }, []);

  const mesh = meshes?.[body];
  const axisIndex = { X: 0, Y: 1, Z: 2 }[axis];
  const radialName = ['X', 'Y', 'Z'][(axisIndex + 1) % 3];
  const normalName = ['X', 'Y', 'Z'][(axisIndex + 2) % 3];
  useEffect(() => {
    if (!mesh) return;
    try {
      setLoadError('');
      const bounds = cadBounds(mesh);
      setRadialCenter(String(Number((((bounds.min[(axisIndex + 1) % 3] + bounds.max[(axisIndex + 1) % 3]) / 2) * lenScale).toFixed(9))));
      setPlaneCenter(String(Number((((bounds.min[(axisIndex + 2) % 3] + bounds.max[(axisIndex + 2) % 3]) / 2) * lenScale).toFixed(9))));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
    setConfirmed(false);
  }, [mesh, axisIndex, lenScale]);

  const result = useMemo(() => {
    if (!mesh) return null;
    try {
      if (!radialCenter.trim() || !planeCenter.trim()) throw new Error('Enter both center coordinates.');
      return { section: sectionCadMesh(mesh, axis, Number(radialCenter) / lenScale, Number(planeCenter) / lenScale, side, reverse), error: '' };
    } catch (error) {
      return { section: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [mesh, axis, radialCenter, planeCenter, side, reverse, lenScale]);

  const section = result?.section;
  const hasBore = Boolean(section && section.id.length > 1);
  const effectiveIdMode = idMode === 'detected' && !hasBore ? 'keep' : idMode;
  const previewStock = useMemo(() => {
    if (!section) return stock;
    const points = [...section.od, ...section.id];
    return {
      ...stock,
      od: Math.max(stock.od, ...points.map((p) => p.x + 20)),
      stickout: Math.max(stock.stickout, ...points.map((p) => -p.z + 20)),
    };
  }, [section, stock]);

  const fieldClass = 'mt-1 w-full px-2.5 py-2 bg-tc-s1 border border-tc-b2 rounded-xs text-tc-fg1';
  return (
    <div className="fixed inset-0 z-[80] bg-black/70 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="cad-import-title" className="w-full max-w-5xl max-h-[92vh] bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-tc-b2 bg-tc-s2 flex items-center justify-between">
          <div>
            <h2 id="cad-import-title" className="text-sm font-semibold uppercase text-tc-fg1">Import STEP / IGES section</h2>
            <p className="text-xs text-tc-fg4 mt-1">{file.name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close CAD import" className="p-1.5 text-tc-fg4 hover:text-tc-fg1"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 overflow-y-auto space-y-4 text-xs text-tc-fg3">
          {!meshes && !loadError && <p>Loading CAD geometry. Large models may take a moment...</p>}
          {loadError && <p role="alert" className="text-red-500">Could not load CAD file: {loadError}</p>}
          {meshes && (
            <>
              <p className="text-tc-amber">This is a single section of a triangulated model, not an exact CAD curve. The importer does not verify that the body is solid, concentric or rotationally symmetric; off-axis features and other sections are not represented. Verify dimensions, units, axis and contours independently before machining.</p>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-3">
                  <label className="block">Body
                    <select className={fieldClass} value={body} onChange={(e) => setBody(Number(e.target.value))}>
                      {meshes.map((item, index) => <option key={index} value={index}>{index + 1}. {item.name || 'Unnamed body'}</option>)}
                    </select>
                  </label>
                  <label className="block">Turning axis in the CAD model
                    <select className={fieldClass} value={axis} onChange={(e) => setAxis(e.target.value as CadAxis)}>
                      <option value="X">X</option><option value="Y">Y</option><option value="Z">Z</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">{radialName} axis center ({uLen})
                      <input className={fieldClass} type="number" step="any" value={radialCenter} onChange={(e) => { setRadialCenter(e.target.value); setConfirmed(false); }} />
                    </label>
                    <label className="block">{normalName} section plane ({uLen})
                      <input className={fieldClass} type="number" step="any" value={planeCenter} onChange={(e) => { setPlaneCenter(e.target.value); setConfirmed(false); }} />
                    </label>
                  </div>
                  <p className="text-tc-fg5">Center coordinates default to the body bounding-box midpoint; adjust them to the actual spindle axis. The section plane passes through that axis.</p>
                  <label className="block">Radial half of section
                    <select className={fieldClass} value={side} onChange={(e) => { setSide(Number(e.target.value) === 1 ? 1 : -1); setConfirmed(false); }}>
                      <option value={1}>Positive {radialName}</option><option value={-1}>Negative {radialName}</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={reverse} onChange={(e) => { setReverse(e.target.checked); setConfirmed(false); }} /> Reverse axial direction / choose opposite front face</label>
                  <p className="text-tc-fg5">CAD model coordinates are read as millimeters{units === 'INCH' ? ' and shown here in inches' : ''}, with the selected frontmost end at Z0 and the rest at negative Z. Curves are faceted with a requested {formatDisplayLen(0.01, units)} {uLen} meshing deflection; this is not an accuracy guarantee.</p>
                  {section && <label className="block">ID contour
                    <select className={fieldClass} value={effectiveIdMode} onChange={(e) => { setIdMode(e.target.value as 'detected' | 'keep' | 'clear'); setConfirmed(false); }}>
                      {hasBore && <option value="detected">Import extracted bore</option>}
                      <option value="keep">Keep existing ID contour</option>
                      <option value="clear">Clear existing ID contour</option>
                    </select>
                    {!hasBore && <span className="block mt-1 text-tc-fg5">No bore contour found in this section.</span>}
                  </label>}
                </div>
                <div>
                  <div className="uppercase text-tc-fg5 mb-1">Extracted section preview (existing contours not shown)</div>
                  {result?.error && <p role="alert" className="text-red-500">{result.error}</p>}
                  {section && <>
                    <ProfileCanvas2D stock={previewStock} odProfile={section.od} idProfile={effectiveIdMode === 'detected' ? section.id : []} segments={[]} showToolpaths={false} units={units} />
                    <p className="mt-2">OD: {section.od.length} points · maximum diameter {formatDisplayLen(Math.max(...section.od.map((p) => p.x)), units)} {uLen} · length {formatDisplayLen(-section.od[section.od.length - 1]                    .z, units)} {uLen}</p>
                  </>}
                </div>
              </div>
              <label className="flex items-start gap-2 text-tc-amber">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>I have reviewed the selected section and understand that it is an approximation, not proof of machining safety.</span>
              </label>
            </>
          )}
          <p className="text-tc-fg5">
            CAD import uses <a className="underline" href="https://github.com/kovacsv/occt-import-js" target="_blank" rel="noreferrer">occt-import-js</a> and Open Cascade.
            {licenses && <> Licenses: <a className="underline" href={licenses.importer} target="_blank" rel="noreferrer">occt-import-js</a>, <a className="underline" href={licenses.cascade} target="_blank" rel="noreferrer">Open Cascade</a>.</>}
            {licenseError && <> License files could not be loaded: {licenseError}</>}
          </p>
        </div>
        <div className="px-4 py-3 border-t border-tc-b2 bg-tc-s2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 border border-tc-b2 text-tc-fg3">Cancel</button>
          <button type="button" disabled={!section || !confirmed} onClick={() => section && onImport(section.od, effectiveIdMode === 'detected' ? section.id : effectiveIdMode === 'clear' ? [] : undefined)} className="px-3 py-1.5 bg-tc-amber text-black font-semibold disabled:opacity-40">Import contours</button>
        </div>
      </div>
    </div>
  );
};
