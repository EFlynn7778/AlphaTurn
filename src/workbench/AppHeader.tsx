import alphaTurnLogo from '../assets/AlphaTurn.png';
import {
  CircleHelp,
  Contrast,
  Download,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FolderOpen,
  Home,
  Info,
  Keyboard,
  Layers,
  Moon,
  Save,
  Settings2,
  Sparkles,
  Sun,
  Wand2,
  Wrench,
} from 'lucide-react';
import { ShortcutsPopover } from '../components/ShortcutsPopover';
import { useWorkbench } from './WorkbenchContext';

/** Top application bar: project actions, workspace tabs and global tools. */
export function AppHeader() {
  const {
    currentFile,
    desktopMode,
    handleDownloadNc,
    handlePrimarySave,
    handleToggleUnits,
    isProjectDirty,
    kbActions,
    postConfig,
    savedProjects,
    setAboutOpen,
    setChainPickOpId,
    setProjectModalState,
    setSetupSheetOpen,
    setShopSettingsTab,
    setShortcutsOpen,
    setStartPageOpen,
    setTheme,
    setWizardOpen,
    setWorkspaceTab,
    shortcutsOpen,
    theme,
    units,
    workspaceTab,
  } = useWorkbench();
  return (
    <header className="h-11 w-max min-w-full shrink-0 bg-tc-s4 border-b border-tc-b2 px-3.5 flex items-center justify-between gap-4">
      {/* Zone 1: Brand Wordmark + New / Wizard / Save / Projects */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 shrink-0 mr-2">
          <img src={alphaTurnLogo} alt="AlphaTurn" className="h-9 w-auto object-contain" />
        </div>

        <button
          type="button"
          onClick={() => setProjectModalState({ open: true, tab: 'NEW' })}
          className="px-2 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          title="Create New Lathe CAM Project"
        >
          <FilePlus2 className="w-3.5 h-3.5" />
          New
        </button>

        <button
          type="button"
          onClick={() => setWizardOpen(true)}
          className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-amber/45 hover:border-tc-amber rounded-sm text-xs text-tc-amber flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          title="Open Guided Part & Toolpath Builder Wizard"
        >
          <Wand2 className="w-3.5 h-3.5" />
          Wizard
        </button>

        <button
          type="button"
          onClick={() => void handlePrimarySave()}
          className={`px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border rounded-sm text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
            isProjectDirty
              ? 'border-tc-amber/70 text-tc-fg1'
              : 'border-tc-b3 text-tc-fg3 hover:text-tc-amber'
          }`}
          title={
            desktopMode
              ? currentFile
                ? `Save to ${currentFile.path} (Ctrl+S)`
                : 'Save Project File… (Ctrl+S)'
              : 'Save Current Project to Browser Library (Ctrl+S)'
          }
        >
          <Save className="w-3.5 h-3.5 text-tc-amber" />
          Save
        </button>

        <button
          type="button"
          onClick={() => setProjectModalState({ open: true, tab: 'SAVED' })}
          className="px-2 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg4 hover:text-tc-fg1 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          title="Open Saved Projects Manager & File Import/Export"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          Projects ({savedProjects.length})
        </button>
      </div>

      {/* Zone 2: 4 Single-Line Workspace Mode Links */}
      <nav className="flex items-center gap-1 shrink-0" aria-label="Main CAM Workspaces">
        <button
          type="button"
          onClick={() => {
            setChainPickOpId(null);
            setWorkspaceTab('FLOW');
          }}
          aria-current={workspaceTab === 'FLOW' ? 'page' : undefined}
          className={`px-2.5 py-1.5 rounded-sm text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            workspaceTab === 'FLOW'
              ? 'bg-tc-s6 text-tc-fg1 border-b-2 border-b-tc-amber'
              : 'text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5'
          }`}
        >
          <Layers className="w-3.5 h-3.5 text-tc-amber" />
          Program
        </button>
        <button
          type="button"
          onClick={() => setWorkspaceTab('CONTOURS')}
          aria-current={workspaceTab === 'CONTOURS' ? 'page' : undefined}
          className={`px-2.5 py-1.5 rounded-sm text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            workspaceTab === 'CONTOURS'
              ? 'bg-tc-s6 text-tc-fg1 border-b-2 border-b-tc-amber'
              : 'text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-tc-sky" />
          Part Drawing
        </button>
        <button
          type="button"
          onClick={() => {
            setChainPickOpId(null);
            setWorkspaceTab('TOOLS');
          }}
          aria-current={workspaceTab === 'TOOLS' ? 'page' : undefined}
          className={`px-2.5 py-1.5 rounded-sm text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            workspaceTab === 'TOOLS'
              ? 'bg-tc-s6 text-tc-fg1 border-b-2 border-b-tc-amber'
              : 'text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5'
          }`}
        >
          <Wrench className="w-3.5 h-3.5 text-tc-emerald" />
          Tool Library
        </button>
        <button
          type="button"
          onClick={() => {
            setChainPickOpId(null);
            setWorkspaceTab('POST');
          }}
          aria-current={workspaceTab === 'POST' ? 'page' : undefined}
          className={`px-2.5 py-1.5 rounded-sm text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            workspaceTab === 'POST'
              ? 'bg-tc-s6 text-tc-fg1 border-b-2 border-b-tc-amber'
              : 'text-tc-fg4 hover:text-tc-fg1 hover:bg-tc-s5'
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5 text-tc-purple" />
          Postprocessors
        </button>
      </nav>

      {/* Zone 3: Units + Setup Sheet + Keyboard Shortcuts + Primary Export CTA */}
      <div className="flex items-center gap-2 shrink-0 relative">
        <div
          className="flex items-center bg-tc-s1 border border-tc-b2 rounded-sm p-0.5 text-[10px] font-mono shrink-0"
          title="Switch active display & NC output units (MM G21 / INCH G20)"
        >
          <button
            type="button"
            onClick={() => handleToggleUnits('MM')}
            aria-pressed={units === 'MM'}
            className={`px-1.5 py-0.5 rounded-xs cursor-pointer transition-colors ${
              units === 'MM'
                ? 'bg-[#f59e0b] text-[#141517] font-bold'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
          >
            MM
          </button>
          <button
            type="button"
            onClick={() => handleToggleUnits('INCH')}
            aria-pressed={units === 'INCH'}
            className={`px-1.5 py-0.5 rounded-xs cursor-pointer transition-colors ${
              units === 'INCH'
                ? 'bg-[#38bdf8] text-[#141517] font-bold'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
          >
            INCH
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSetupSheetOpen(true)}
          className="px-2.5 py-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-xs text-tc-fg2 hover:text-tc-amber flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Open Printable CNC Lathe Setup Sheet & Shop Traveler"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-tc-amber" />
          Setup Sheet
        </button>

        <button
          type="button"
          onClick={() => setShopSettingsTab('CUTTING')}
          className="p-1.5 rounded-sm border bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg3 hover:text-tc-amber cursor-pointer shrink-0"
          title="Shop settings: feeds, speeds and cycle-time calibration"
          aria-label="Shop settings"
        >
          <Settings2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() =>
            setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'contrast' : 'dark')
          }
          className="p-1.5 rounded-sm border bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg3 hover:text-tc-amber transition-colors cursor-pointer shrink-0"
          title={
            theme === 'dark'
              ? 'Theme: Dark — switch to Soft Light-Gray'
              : theme === 'light'
                ? 'Theme: Light — switch to High Contrast'
                : 'Theme: High Contrast — switch to Dark'
          }
          aria-label={`Theme: ${theme === 'contrast' ? 'high contrast' : theme}. Click to change.`}
        >
          {theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : theme === 'light' ? (
            <Contrast className="w-3.5 h-3.5" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setShortcutsOpen((v) => !v);
          }}
          className={`p-1.5 rounded-sm border transition-colors cursor-pointer shrink-0 ${
            shortcutsOpen
              ? 'bg-[#f59e0b]/20 border-tc-amber/60 text-tc-amber'
              : 'bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg4 hover:text-tc-fg1'
          }`}
          title="Keyboard & Mouse Shortcuts (?)"
          aria-label="Keyboard and mouse shortcuts"
        >
          <Keyboard className="w-3.5 h-3.5" />
        </button>

        {shortcutsOpen && <ShortcutsPopover onClose={() => setShortcutsOpen(false)} />}

        <button
          type="button"
          onClick={() => kbActions.contextHelp()}
          className="p-1.5 rounded-sm border bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg4 hover:text-tc-fg1 transition-colors cursor-pointer shrink-0"
          title="Help (F1)"
          aria-label="Help"
        >
          <CircleHelp className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setStartPageOpen(true)}
          className="p-1.5 rounded-sm border bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg4 hover:text-tc-fg1 transition-colors cursor-pointer shrink-0"
          title="Start Page"
          aria-label="Start page"
        >
          <Home className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setAboutOpen(true)}
          className="p-1.5 rounded-sm border bg-tc-s5 hover:bg-tc-s7 border-tc-b3 text-tc-fg4 hover:text-tc-fg1 transition-colors cursor-pointer shrink-0"
          title="About AlphaTurn"
          aria-label="About AlphaTurn"
        >
          <Info className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={handleDownloadNc}
          className="px-3 py-1 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-sm text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Export {postConfig.progNum || 'O1001'}
          {postConfig.fileExtension || '.nc'}
        </button>
      </div>
    </header>
  );
}
