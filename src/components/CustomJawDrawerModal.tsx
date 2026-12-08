import React, { useCallback, useEffect, useState } from 'react';
import { Check, Save, Trash2, Wrench, X } from 'lucide-react';
import { CustomJawProfile, StockConfig } from '../types/cam';
import { DEFAULT_CUSTOM_JAW_TEMPLATES } from '../data/latheData';
import { ContourSketchEditor } from './ContourSketchEditor';
import { lenUnitLabel, toDisplayLen } from '../utils/units';

interface CustomJawDrawerModalProps {
  isOpen: boolean;
  onClose: () => void;
  stock: StockConfig;
  units: 'MM' | 'INCH';
  savedCustomJaws: CustomJawProfile[];
  onSaveCustomJaw: (profile: CustomJawProfile) => void;
  onDeleteCustomJaw: (id: string) => void;
  onApplyCustomJaw: (profile: CustomJawProfile) => void;
}

function cloneJaw(j: CustomJawProfile): CustomJawProfile {
  return {
    ...j,
    vertices: j.vertices.map((v) => ({ z: v.z, r: v.r })),
  };
}

function normalizeJawDraft(j: CustomJawProfile): CustomJawProfile {
  if (j.vertices.length === 0) return j;
  const minZ = j.vertices.reduce((m, v) => Math.min(m, v.z), Infinity);
  const shiftZ = Math.abs(minZ) > 0.01 ? -minZ : 0;
  const shifted = j.vertices.map((v) => ({
    z: Number(Math.max(0, v.z + shiftZ).toFixed(3)),
    r: Number(v.r.toFixed(3)),
  }));
  const maxZ = shifted.reduce((m, v) => Math.max(m, v.z), 10);
  const jawLen = Math.max(10, Number(maxZ.toFixed(3)));
  return {
    ...j,
    jawLengthMm: jawLen,
    shoulderOffsetFromNoseMm: Math.max(
      0,
      Math.min(jawLen, Number((j.shoulderOffsetFromNoseMm || 0).toFixed(3)))
    ),
    vertices: shifted,
  };
}

export const CustomJawDrawerModal: React.FC<CustomJawDrawerModalProps> = ({
  isOpen,
  onClose,
  stock,
  units,
  savedCustomJaws,
  onSaveCustomJaw,
  onDeleteCustomJaw,
  onApplyCustomJaw,
}) => {
  const uLen = lenUnitLabel(units);
  const decimals = units === 'INCH' ? 3 : 1;

  const makeInitialDraft = useCallback((): CustomJawProfile => {
    if (stock.customJawProfile && stock.customJawProfile.vertices.length >= 3) {
      return cloneJaw(stock.customJawProfile);
    }
    const base = DEFAULT_CUSTOM_JAW_TEMPLATES[0];
    return {
      ...cloneJaw(base),
      id: `custom_jaw_${Date.now().toString(36)}`,
      name: 'Custom Jaw Profile',
    };
  }, [stock.customJawProfile]);

  const [draft, setDraft] = useState<CustomJawProfile>(() => makeInitialDraft());
  const [isJawValid, setIsJawValid] = useState<boolean>(true);
  const [jawProblem, setJawProblem] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!isOpen) return;
    setDraft(makeInitialDraft());
    setIsJawValid(true);
    setJawProblem(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleJawValidityChange = useCallback((valid: boolean, problem?: string) => {
    setIsJawValid(valid);
    setJawProblem(problem);
  }, []);

  const handleLoadTemplate = (templateId: string) => {
    const tpl = DEFAULT_CUSTOM_JAW_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    setDraft({
      ...cloneJaw(tpl),
      id: `custom_jaw_${Date.now().toString(36)}`,
    });
  };

  const handleLoadSaved = (savedId: string) => {
    const found = savedCustomJaws.find((j) => j.id === savedId);
    if (!found) return;
    setDraft(cloneJaw(found));
  };

  const handleSaveToLibrary = () => {
    if (!isJawValid) return;
    const cleaned = normalizeJawDraft({
      ...draft,
      id:
        draft.id && !draft.id.startsWith('tpl_')
          ? draft.id
          : `custom_jaw_${Date.now().toString(36)}`,
      name: draft.name.trim() || 'Custom Jaw Profile',
    });
    setDraft(cleaned);
    onSaveCustomJaw(cleaned);
  };

  const handleApplyAndClose = () => {
    if (!isJawValid) return;
    const cleaned = normalizeJawDraft({
      ...draft,
      id:
        draft.id && !draft.id.startsWith('tpl_')
          ? draft.id
          : `custom_jaw_${Date.now().toString(36)}`,
      name: draft.name.trim() || 'Custom Jaw Profile',
    });
    onApplyCustomJaw(cleaned);
    onClose();
  };

  if (!isOpen) return null;

  const isSavedInLibrary = savedCustomJaws.some((j) => j.id === draft.id);

  return (
    <div className="fixed inset-0 z-[60] bg-black/45 dark:bg-black/75 flex items-center justify-center p-4">
      <div className="w-[96vw] max-w-[1600px] h-[92vh] bg-tc-s1 border border-tc-b3 rounded-sm shadow-2xl flex flex-col overflow-hidden">
        {/* Jaw-Specific Modal Header Wrapping the Unified CAD Sketcher */}
        <div className="px-4 py-2.5 bg-tc-s2 border-b border-tc-b2 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Wrench className="w-4 h-4 text-tc-amber shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-tc-fg1 flex items-center gap-2">
                <span>Custom Chuck Jaw Profile</span>
                <span className="text-tc-fg6">/</span>
                <span className="text-tc-sky">CAD Jaw Sketcher</span>
              </div>
              <div className="text-[11px] font-mono text-tc-fg4 truncate tabular-nums">
                Stock Ø{toDisplayLen(stock.od, units).toFixed(decimals)} × Stick-out{' '}
                {toDisplayLen(stock.stickout, units).toFixed(decimals)} {uLen} · Draw a closed jaw loop with Line, Rect, Arc, Fillet &amp; Constraints
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            {/* Jaw Starter Templates */}
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) handleLoadTemplate(e.target.value);
              }}
              className="bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg3 focus:border-tc-amber focus:outline-none cursor-pointer"
              title="Load a starter chuck jaw geometry into the CAD sketcher"
            >
              <option value="">Load Jaw Template...</option>
              {DEFAULT_CUSTOM_JAW_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </select>

            {/* Saved Custom Jaws Library Selector */}
            {savedCustomJaws.length > 0 && (
              <div className="flex items-center gap-1">
                <select
                  value={isSavedInLibrary ? draft.id : ''}
                  onChange={(e) => {
                    if (e.target.value) handleLoadSaved(e.target.value);
                  }}
                  className="bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-amber focus:border-tc-amber focus:outline-none max-w-[190px] cursor-pointer"
                  title="Switch to a previously saved custom jaw profile"
                >
                  <option value="">Saved Jaws ({savedCustomJaws.length})...</option>
                  {savedCustomJaws.map((sj) => (
                    <option key={sj.id} value={sj.id}>
                      {sj.name}
                    </option>
                  ))}
                </select>
                {isSavedInLibrary && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteCustomJaw(draft.id);
                      const fallback = DEFAULT_CUSTOM_JAW_TEMPLATES[0];
                      setDraft({
                        ...cloneJaw(fallback),
                        id: `custom_jaw_${Date.now().toString(36)}`,
                      });
                    }}
                    className="p-1.5 bg-tc-s5 hover:bg-red-500/15 dark:bg-red-950/60 border border-tc-b3 hover:border-red-500/50 rounded-sm text-tc-fg4 hover:text-red-800 dark:hover:text-red-300 cursor-pointer"
                    title="Delete this saved custom jaw from library"
                    aria-label="Delete Saved Custom Jaw"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={!isJawValid}
              onClick={handleSaveToLibrary}
              className="px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 disabled:opacity-40 border border-tc-b3 rounded-sm text-xs font-mono text-tc-sky flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              title={jawProblem || 'Save custom jaw profile to reusable library'}
            >
              <Save className="w-3.5 h-3.5" />
              Save to Library
            </button>

            <button
              type="button"
              disabled={!isJawValid}
              onClick={handleApplyAndClose}
              className="px-3.5 py-1.5 bg-[#10b981] hover:bg-[#34d399] disabled:opacity-40 text-[#052e16] font-semibold rounded-sm text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              title={jawProblem || 'Apply custom jaw profile to active chuck setup'}
            >
              <Check className="w-3.5 h-3.5" />
              Apply to Chuck Setup
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5 rounded-sm cursor-pointer"
              aria-label="Close Custom Jaw Sketcher"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Exact Same CAD Sketcher Used by Contours & Sketch — Configured Specifically for Jaws */}
        <ContourSketchEditor
          editorMode="JAW"
          contourName={draft.name}
          onContourNameChange={(name) => setDraft((prev) => ({ ...prev, name }))}
          odProfile={[]}
          idProfile={[]}
          stock={stock}
          units={units}
          onUpdateOdProfile={() => {}}
          onUpdateIdProfile={() => {}}
          jawProfile={draft}
          onUpdateJawProfile={setDraft}
          onJawValidityChange={handleJawValidityChange}
        />
      </div>
    </div>
  );
};
