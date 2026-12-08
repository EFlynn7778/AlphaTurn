import React, { useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FilePlus2,
  FolderOpen,
  History,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { WORK_MATERIALS } from '../data/latheData';
import { PART_PRESETS } from '../data/presets';
import { SavedProject, StockConfig } from '../types/cam';
import { RecoveryBackupSummary } from '../types/desktop';
import { NumericInput } from './NumericInput';
import { cssUnitLabel, formatDisplayLen, lenUnitLabel, toDisplayCss, type UnitSystem } from '../utils/units';

export type NewProjectTemplate = 'BLANK' | 'OD_SHAFT' | 'BORED_SLEEVE' | 'CLONE_CURRENT';

interface ProjectManagerModalProps {
  isOpen: boolean;
  initialTab: 'NEW' | 'SAVED' | 'BUILTIN' | 'BACKUPS';
  onClose: () => void;
  savedProjects: SavedProject[];
  activeProjectId: string | null;
  activePresetKey?: string;
  currentStock: StockConfig;
  currentOpsCount: number;
  onCreateProject: (params: {
    projectTitle: string;
    progNum: string;
    template: NewProjectTemplate;
    materialId: string;
    od: number;
    id: number;
    length: number;
    stickout: number;
    faceAllow: number;
  }) => void;
  onSaveCurrentProject: (asNewName?: string) => void;
  onLoadSavedProject: (proj: SavedProject) => void;
  onLoadPreset: (presetKey: string) => void;
  onDuplicateSavedProject: (proj: SavedProject) => void;
  onDeleteSavedProject: (id: string) => void;
  onExportSavedProject: (proj: SavedProject) => void;
  onTriggerImportFile: () => void;
  onSaveProjectFile: () => void;
  desktopMode: boolean;
  recoveryBackups: RecoveryBackupSummary[];
  recoveryBackupError: string | null;
  onRefreshRecoveryBackups: () => void;
  onCreateRecoveryBackup: () => void;
  onRestoreRecoveryBackup: (id: string) => void;
  onOpenWizard?: () => void;
  units?: UnitSystem;
}

export const ProjectManagerModal: React.FC<ProjectManagerModalProps> = ({
  isOpen,
  initialTab,
  onClose,
  savedProjects,
  activeProjectId,
  activePresetKey,
  currentStock,
  currentOpsCount,
  onCreateProject,
  onSaveCurrentProject,
  onLoadSavedProject,
  onLoadPreset,
  onDuplicateSavedProject,
  onDeleteSavedProject,
  onExportSavedProject,
  onTriggerImportFile,
  onSaveProjectFile,
  desktopMode,
  recoveryBackups,
  recoveryBackupError,
  onRefreshRecoveryBackups,
  onCreateRecoveryBackup,
  onRestoreRecoveryBackup,
  onOpenWizard,
  units = 'MM',
}) => {
  const lenScale = units === 'INCH' ? 1 / 25.4 : 1;
  const uLen = lenUnitLabel(units);
  const [tab, setTab] = useState<'NEW' | 'SAVED' | 'BUILTIN' | 'BACKUPS'>(initialTab);
  const builtInPresets = Object.entries(PART_PRESETS);
  const [projectTitle, setProjectTitle] = useState<string>('New Turned Part Op10');
  const [progNum, setProgNum] = useState<string>('O1010');
  const [template, setTemplate] = useState<NewProjectTemplate>('BLANK');
  const [materialId, setMaterialId] = useState<string>(currentStock.materialId || 'steel_4140');
  const [od, setOd] = useState<number>(60);
  const [id, setId] = useState<number>(0);
  const [length, setLength] = useState<number>(110);
  const [stickout, setStickout] = useState<number>(80);
  const [faceAllow, setFaceAllow] = useState<number>(1.5);
  const [saveAsName, setSaveAsName] = useState<string>('');

  React.useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setSaveAsName(`${currentStock.projectTitle} (Copy)`);
    }
  }, [isOpen, initialTab, currentStock.projectTitle]);

  React.useEffect(() => {
    if (isOpen && tab === 'BACKUPS') onRefreshRecoveryBackups();
  }, [isOpen, tab, onRefreshRecoveryBackups]);

  if (!isOpen) return null;

  const handleSubmitNew = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = projectTitle.trim() || 'Untitled Lathe Project';
    const cleanProg = progNum.trim() || 'O1001';
    const validOd = Math.max(8, Number(od) || 60);
    const validId = Math.max(0, Math.min(validOd - 4, Number(id) || 0));
    const validLength = Math.max(20, Number(length) || 100);
    const validStickout = Math.max(10, Math.min(validLength - 5, Number(stickout) || 75));
    const validFace = Math.max(0, Number(faceAllow) || 1.0);

    onCreateProject({
      projectTitle: cleanTitle,
      progNum: cleanProg,
      template,
      materialId,
      od: validOd,
      id: validId,
      length: validLength,
      stickout: validStickout,
      faceAllow: validFace,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 select-none">
      <div
        className={`w-full ${desktopMode ? 'max-w-4xl' : 'max-w-2xl'} bg-tc-s4 border border-tc-b3 rounded-sm shadow-2xl flex flex-col max-h-[88vh] overflow-hidden`}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-tc-s2 border-b border-tc-b2 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono uppercase tracking-wider text-tc-amber font-semibold">
              Project Workspace Manager
            </span>
            <div className="flex items-center bg-tc-s5 p-0.5 rounded-sm border border-tc-b2">
              <button
                type="button"
                onClick={() => setTab('NEW')}
                className={`px-3 py-1 rounded-xs text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                  tab === 'NEW'
                    ? 'bg-[#f59e0b] text-[#141517] font-semibold'
                    : 'text-tc-fg4 hover:text-tc-fg1'
                }`}
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                New Project
              </button>
              <button
                type="button"
                onClick={() => setTab('SAVED')}
                className={`px-3 py-1 rounded-xs text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                  tab === 'SAVED'
                    ? 'bg-[#f59e0b] text-[#141517] font-semibold'
                    : 'text-tc-fg4 hover:text-tc-fg1'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Saved Projects ({savedProjects.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('BUILTIN')}
                className={`px-3 py-1 rounded-xs text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                  tab === 'BUILTIN'
                    ? 'bg-[#f59e0b] text-[#141517] font-semibold'
                    : 'text-tc-fg4 hover:text-tc-fg1'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                Example Projects
              </button>
              {desktopMode && (
                <button
                  type="button"
                  onClick={() => setTab('BACKUPS')}
                  className={`px-3 py-1 rounded-xs text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                    tab === 'BACKUPS'
                      ? 'bg-[#f59e0b] text-[#141517] font-semibold'
                      : 'text-tc-fg4 hover:text-tc-fg1'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  Backups ({recoveryBackups.length})
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1 text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s6 rounded-sm cursor-pointer"
            aria-label="Close Project Manager"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        {tab === 'NEW' ? (
          <form onSubmit={handleSubmitNew} className="p-5 overflow-y-auto space-y-5">
            {onOpenWizard && (
              <div className="bg-tc-s2 border border-tc-amber/45 rounded-sm p-3.5 flex items-center justify-between gap-4">
                <div className="flex items-start gap-2.5">
                  <Wand2 className="w-4 h-4 text-tc-amber shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-tc-fg1">
                      First time programming a lathe part? Try the Guided Part Wizard
                    </div>
                    <p className="text-[11px] text-tc-fg4 mt-0.5">
                      Step-by-step builder with live cross-section drawing, automatic OD/ID contours, threading, grooves, and cutoff.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenWizard}
                  className="px-3 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs shrink-0 flex items-center gap-1.5 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  Guided Wizard
                </button>
              </div>
            )}

            {/* Project Name & Program Number */}
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Project Name / Part Drawing Title
                </label>
                <input
                  type="text"
                  required
                  value={projectTitle}
                  onChange={(e) => setProjectTitle(e.target.value)}
                  placeholder="e.g. Drive Spindle Shaft Op10"
                  className="w-full bg-tc-s5 border border-tc-b3 focus:border-tc-amber focus:outline-none rounded-sm px-3 py-1.5 text-xs font-mono text-tc-fg1"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                  Fanuc Program Number
                </label>
                <input
                  type="text"
                  required
                  value={progNum}
                  onChange={(e) => setProgNum(e.target.value.toUpperCase())}
                  placeholder="O1010"
                  className="w-full bg-tc-s5 border border-tc-b3 focus:border-tc-amber focus:outline-none rounded-sm px-3 py-1.5 text-xs font-mono text-tc-amber"
                />
              </div>
            </div>

            {/* Starting Template Selection */}
            <div>
              <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1.5">
                Starting Project Template
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  {
                    id: 'BLANK' as NewProjectTemplate,
                    title: 'Blank Bar Stock (Clean Slate)',
                    desc: 'Clean cylinder contour with a single Facing block. Ideal for sketching custom 2D contours from scratch.',
                  },
                  {
                    id: 'OD_SHAFT' as NewProjectTemplate,
                    title: 'Standard OD Turned Shaft',
                    desc: 'Pre-configured with Facing, G71 OD Roughing, and G70 OD Finishing blocks.',
                  },
                  {
                    id: 'BORED_SLEEVE' as NewProjectTemplate,
                    title: 'Cored / Bored Bushing Sleeve',
                    desc: 'Includes Facing, OD Roughing, Axial Drilling, and Internal ID Boring operations.',
                  },
                  {
                    id: 'CLONE_CURRENT' as NewProjectTemplate,
                    title: 'Clone Current Workspace',
                    desc: `Duplicates "${currentStock.projectTitle}" (${currentOpsCount} blocks) as a new independent saved project.`,
                  },
                ].map((item) => {
                  const active = template === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTemplate(item.id);
                        if (item.id === 'BORED_SLEEVE' && id === 0) {
                          setOd(75);
                          setId(24);
                        } else if (item.id === 'BLANK' || item.id === 'OD_SHAFT') {
                          setId(0);
                        }
                      }}
                      className={`text-left p-3 rounded-sm border transition-colors cursor-pointer ${
                        active
                          ? 'bg-tc-s6b border-tc-amber'
                          : 'bg-tc-s2 border-tc-b2 hover:border-tc-b4'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-tc-fg1">{item.title}</span>
                        {active && <Check className="w-3.5 h-3.5 text-tc-amber" />}
                      </div>
                      <p className="text-[11px] text-tc-fg4 mt-1 leading-relaxed">{item.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Workpiece Material & Raw Bar Stock Dimensions */}
            {template !== 'CLONE_CURRENT' && (
              <div className="bg-tc-s2 border border-tc-b2 rounded-sm p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-tc-fg2 font-semibold">
                    Initial Bar Stock & Workpiece Material
                  </span>
                  <span className="text-[11px] font-mono text-tc-fg4">
                    Ø{formatDisplayLen(od, units)} × {formatDisplayLen(length, units)} {uLen} (Stickout {formatDisplayLen(stickout, units)} {uLen})
                  </span>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                    Workpiece Alloy / Material Group
                  </label>
                  <select
                    value={materialId}
                    onChange={(e) => setMaterialId(e.target.value)}
                    className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2.5 py-1.5 text-xs font-mono text-tc-fg1"
                  >
                    {WORK_MATERIALS.map((m) => (
                      <option key={m.id} value={m.id}>
                        [ISO {m.isoGroup}] {m.name} — Vc {toDisplayCss(m.defaultCssRough, units)} {cssUnitLabel(units)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-5 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Bar OD ({uLen})
                    </label>
                    <NumericInput
                      value={od}
                      scale={lenScale}
                      onChangeValue={setOd}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Bore ID ({uLen})
                    </label>
                    <NumericInput
                      value={id}
                      scale={lenScale}
                      onChangeValue={setId}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Length ({uLen})
                    </label>
                    <NumericInput
                      value={length}
                      scale={lenScale}
                      onChangeValue={setLength}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Stickout ({uLen})
                    </label>
                    <NumericInput
                      value={stickout}
                      scale={lenScale}
                      onChangeValue={setStickout}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-tc-fg4 mb-1">
                      Face +Z ({uLen})
                    </label>
                    <NumericInput
                      value={faceAllow}
                      scale={lenScale}
                      onChangeValue={setFaceAllow}
                      className="w-full bg-tc-s5 border border-tc-b3 rounded-sm px-2 py-1 text-xs font-mono text-tc-fg1"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Modal Footer */}
            <div className="pt-2 border-t border-tc-b2 flex items-center justify-between">
              <span className="text-[11px] text-tc-fg4">
                New projects are automatically saved to your local Project Library.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Create & Open Project
                </button>
              </div>
            </div>
          </form>
        ) : tab === 'SAVED' ? (
          /* SAVED PROJECTS TAB */
          <div className="p-5 overflow-y-auto space-y-4">
            {/* Quick Save Current Workspace Card */}
            <div className="bg-tc-s2 border border-tc-b2 rounded-sm p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-tc-fg1">
                    Current Open Workspace: <span className="text-tc-amber">{currentStock.projectTitle}</span>
                  </div>
                  <div className="text-[11px] font-mono text-tc-fg4 mt-0.5">
                    Stock Ø{formatDisplayLen(currentStock.od, units)} × {formatDisplayLen(currentStock.length, units)}{uLen} · {currentOpsCount} Machining Blocks
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSaveCurrentProject()}
                    className="px-3 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {activeProjectId ? 'Save Changes' : 'Save to Library'}
                  </button>
                  <button
                    type="button"
                    onClick={onSaveProjectFile}
                    className="px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {desktopMode ? 'Save Project File…' : 'Export Project File'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTriggerImportFile();
                      onClose();
                    }}
                    className="px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {desktopMode ? 'Open Project File…' : 'Import project / CAD file'}
                  </button>
                </div>
              </div>

              {/* Save As New Project Copy Row */}
              <div className="pt-2.5 border-t border-tc-b1 flex items-center gap-2">
                <input
                  type="text"
                  value={saveAsName}
                  onChange={(e) => setSaveAsName(e.target.value)}
                  placeholder="Save copy as new project title..."
                  className="flex-1 bg-tc-s5 border border-tc-b3 rounded-sm px-2.5 py-1 text-xs font-mono text-tc-fg1"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (saveAsName.trim()) {
                      onSaveCurrentProject(saveAsName.trim());
                    }
                  }}
                  className="px-3 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Copy className="w-3.5 h-3.5 text-tc-sky" />
                  Save As New Copy
                </button>
              </div>
            </div>

            {/* Saved Projects List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                  Project Library ({savedProjects.length})
                </span>
                <button
                  type="button"
                  onClick={() => setTab('NEW')}
                  className="text-xs text-tc-amber hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <FilePlus2 className="w-3.5 h-3.5" /> + Create New Project
                </button>
              </div>

              {savedProjects.length === 0 ? (
                <div className="bg-tc-s2 border border-dashed border-tc-b2 rounded-sm p-8 text-center space-y-2.5">
                  <p className="text-xs text-tc-fg2 font-medium">
                    No saved projects in your library yet.
                  </p>
                  <p className="text-[11px] text-tc-fg4">
                    Click &ldquo;Save to Library&rdquo; above to save your current workspace, create a new project from scratch, or load a built-in workshop example.
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setTab('BUILTIN')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-amber cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      Browse Built-In Projects ({builtInPresets.length})
                    </button>
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-tc-b1 border border-tc-b2 rounded-sm bg-tc-s2 max-h-72 overflow-y-auto">
                  {savedProjects.map((proj) => {
                    const isCurrent = proj.id === activeProjectId;
                    const dateLabel = new Date(proj.updatedAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    return (
                      <div
                        key={proj.id}
                        className={`p-3 flex items-center justify-between gap-3 transition-colors ${
                          isCurrent ? 'bg-tc-s5 border-l-2 border-l-tc-amber' : 'hover:bg-tc-s4h'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-tc-fg1 truncate">
                              {proj.name}
                            </span>
                            {isCurrent && (
                              <span className="tc-status-label tc-status-info px-1.5 py-0.5 text-[9px] uppercase">
                                Active
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-tc-fg4">
                              {proj.postConfig?.progNum || 'O1001'}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-tc-fg4 mt-0.5">
                            Ø{formatDisplayLen(proj.stock.od, units)} × {formatDisplayLen(proj.stock.length, units)}{uLen} · {proj.ops.length} Blocks · Updated {dateLabel}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onLoadSavedProject(proj);
                              onClose();
                            }}
                            className="px-2.5 py-1 bg-tc-s6b hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg1 cursor-pointer"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => onDuplicateSavedProject(proj)}
                            className="p-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
                            title="Duplicate Project"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onExportSavedProject(proj)}
                            className="p-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-fg4 hover:text-tc-fg1 cursor-pointer"
                            title="Save Project File As…"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSavedProject(proj.id)}
                            className="p-1.5 bg-tc-s5 hover:bg-tc-well-red border border-tc-b3 rounded-sm text-tc-fg4 hover:text-tc-red cursor-pointer"
                            title="Delete Saved Project"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : tab === 'BUILTIN' ? (
          /* BUILT-IN PROJECTS TAB */
          <div className="p-5 overflow-y-auto space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-tc-fg4">
                Built-In Workshop Sample Projects ({builtInPresets.length})
              </span>
              <span className="text-[11px] text-tc-fg4">
                Select a sample part to inspect or use as a starting point
              </span>
            </div>

            <div className="divide-y divide-tc-b1 border border-tc-b2 rounded-sm bg-tc-s2">
              {builtInPresets.map(([key, preset]) => {
                const isCurrent = !activeProjectId && activePresetKey === key;
                const mat = WORK_MATERIALS.find((m) => m.id === preset.stock.materialId);
                return (
                  <div
                    key={key}
                    className={`p-3.5 flex items-center justify-between gap-4 transition-colors ${
                      isCurrent ? 'bg-tc-s5 border-l-2 border-l-tc-amber' : 'hover:bg-tc-s4h'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-tc-fg1 truncate">
                          {preset.name}
                        </span>
                        {isCurrent && (
                          <span className="tc-status-label tc-status-info px-1.5 py-0.5 text-[9px] uppercase shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-tc-fg4 leading-relaxed">
                        {preset.description}
                      </p>
                      <div className="text-[11px] font-mono text-tc-fg5 flex flex-wrap items-center gap-2">
                        <span>
                          Ø{formatDisplayLen(preset.stock.od, units)}
                          {preset.stock.id > 0 ? ` / ID Ø${formatDisplayLen(preset.stock.id, units)}` : ''} × {formatDisplayLen(preset.stock.length, units)}{uLen}
                        </span>
                        <span>·</span>
                        <span>{mat ? mat.name : preset.stock.materialId}</span>
                        <span>·</span>
                        <span>{preset.ops.length} Machining Blocks</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onLoadPreset(key);
                        onClose();
                      }}
                      className="px-3 py-1.5 bg-tc-s6b hover:bg-tc-s7 border border-tc-b3 hover:border-tc-amber rounded-sm text-xs text-tc-fg1 cursor-pointer shrink-0 transition-colors"
                    >
                      Open
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="p-5 overflow-y-auto space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-tc-fg1">Recovery Backups</h3>
                <p className="text-xs text-tc-fg4 mt-1">
                  AlphaTurn snapshots changed projects at most once per minute and keeps the
                  latest 20. Backups stay on this computer.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onRefreshRecoveryBackups}
                  className="px-2.5 py-1.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={onCreateRecoveryBackup}
                  className="px-3 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Back Up Now
                </button>
              </div>
            </div>

            {recoveryBackupError && (
              <div className="px-3 py-2 bg-tc-well-red border border-tc-red/40 rounded-sm text-xs text-tc-red">
                {recoveryBackupError}
              </div>
            )}

            {recoveryBackups.length === 0 ? (
              <div className="bg-tc-s2 border border-dashed border-tc-b2 rounded-sm p-8 text-center space-y-2">
                <p className="text-xs text-tc-fg2 font-medium">No recovery backups yet.</p>
                <p className="text-[11px] text-tc-fg4">
                  A snapshot is created at startup and when changes are detected. You can also
                  create one now.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-tc-b1 border border-tc-b2 rounded-sm bg-tc-s2 max-h-80 overflow-y-auto">
                {recoveryBackups.map((backup) => (
                  <div
                    key={backup.id}
                    className="p-3 flex items-center justify-between gap-3 hover:bg-tc-s4h"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-tc-fg1 truncate">
                        {backup.projectName}
                      </div>
                      <div className="text-[11px] font-mono text-tc-fg4 mt-0.5">
                        {new Date(backup.createdAt).toLocaleString()} ·{' '}
                        {(backup.sizeBytes / 1024).toFixed(0)} KB
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestoreRecoveryBackup(backup.id)}
                      className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg1 flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
