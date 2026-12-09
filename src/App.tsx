import { Suspense } from 'react';
import { DEFAULT_POST } from './data/presets';
import { ContourSketchEditor, PostEditorView, WorkspaceLoading } from './workbench/appShared';
import { useAppController } from './workbench/useAppController';
import { WorkbenchContext } from './workbench/WorkbenchContext';
import { AppHeader } from './workbench/AppHeader';
import { ToolLibraryWorkspace } from './workbench/tools/ToolLibraryWorkspace';
import { ProgramFlowPanel } from './workbench/program/ProgramFlowPanel';
import { FlowContextMenu } from './workbench/program/FlowContextMenu';
import { ProgramViewport } from './workbench/program/ProgramViewport';
import { InspectorPanel } from './workbench/program/InspectorPanel';
import { AppModals } from './workbench/AppModals';

export default function App() {
  const workbench = useAppController();
  const {
    activeChainPickTarget,
    camResult,
    copyBanner,
    displayedResidualPoly,
    displayedSegments,
    fileInputRef,
    flowContextMenu,
    handleApplyChainPick,
    handleDownloadNc,
    handleExportDxfFile,
    handleImportFile,
    handleSketchChangedForChains,
    historyOpen,
    idProfile,
    odContourName,
    odProfile,
    postConfig,
    postEditorInitialSection,
    setChainPickOpId,
    setCustomScriptTrusted,
    setFlowContextMenu,
    setHistoryOpen,
    setSketchIdProfile,
    setOdContourName,
    setSketchOdProfile,
    setPostConfig,
    setPostEditorInitialSection,
    setShortcutsOpen,
    setSketchTargetSide,
    setToolContextMenu,
    setUserPosts,
    setWorkspaceTab,
    shortcutsOpen,
    sketchTargetSide,
    sketchModel,
    setSketchModel,
    sketchSessionKey,
    stock,
    toolContextMenu,
    units,
    userPosts,
    workspaceTab,
  } = workbench;

  return (
    <WorkbenchContext.Provider value={workbench}>
      (
      <div
        onClick={() => {
          if (flowContextMenu) setFlowContextMenu(null);
          if (historyOpen) setHistoryOpen(false);
          if (toolContextMenu) setToolContextMenu(null);
          if (shortcutsOpen) setShortcutsOpen(false);
        }}
        className="h-screen w-screen overflow-x-auto overflow-y-hidden bg-tc-s1 text-tc-fg1 flex flex-col select-none"
      >
        {/* Hidden File Input for DXF / JSON Import */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".atp,.json,.dxf,.step,.stp,.iges,.igs"
          onChange={handleImportFile}
          className="hidden"
        />

        {/* TOP APPLICATION BAR — Strict 3-Zone Contract */}
        <AppHeader />

        {/* WORKSPACE BODY */}
        {workspaceTab === 'POST' ? (
          <Suspense fallback={<WorkspaceLoading />}>
            <PostEditorView
              postConfig={postConfig}
              setPostConfig={(next) => {
                setPostConfig(next);
                setCustomScriptTrusted(true);
                setPostEditorInitialSection(null);
              }}
              defaultPostHook={DEFAULT_POST.script}
              userPosts={userPosts}
              setUserPosts={setUserPosts}
              compiledLines={camResult.lines}
              hookError={camResult.hookError}
              onDownloadNc={handleDownloadNc}
              initialSection={postEditorInitialSection}
            />
          </Suspense>
        ) : workspaceTab === 'TOOLS' ? (
          /* TOOLBOXES, ISO 1832/5608 TOOL LIBRARY & WORKHOLDING MANAGER */
          <ToolLibraryWorkspace />
        ) : workspaceTab === 'CONTOURS' ? (
          /* 2D CAD SKETCH EDITOR (Unified OD + ID Contours, Constraints, Mark ID Features & Dimensions) */
          <Suspense fallback={<WorkspaceLoading />}>
            <ContourSketchEditor
              key={sketchSessionKey}
              sketchModel={sketchModel}
              onSketchModelChange={setSketchModel}
              contourSide={sketchTargetSide}
              onContourSideChange={setSketchTargetSide}
              contourName={odContourName}
              onContourNameChange={setOdContourName}
              odProfile={odProfile}
              idProfile={idProfile}
              stock={stock}
              units={units}
              onUpdateOdProfile={setSketchOdProfile}
              onUpdateIdProfile={setSketchIdProfile}
              onOpenImportDxf={() => fileInputRef.current?.click()}
              onExportDxf={handleExportDxfFile}
              onReturnToFlow={() => {
                setChainPickOpId(null);
                setWorkspaceTab('FLOW');
              }}
              camSegments={displayedSegments}
              residualPoly={displayedResidualPoly}
              chainPickTarget={activeChainPickTarget}
              onApplyChainPick={handleApplyChainPick}
              onCancelChainPick={() => {
                setChainPickOpId(null);
                setWorkspaceTab('FLOW');
              }}
              onSketchChangedForChains={handleSketchChangedForChains}
            />
          </Suspense>
        ) : (
          /* MAIN 3-COLUMN CONVERSATIONAL WORKBENCH (PROGRAM FLOW | 3D & 2D VIEWPORT | CONTEXT FORM) */
          <div className="flex-1 min-w-[1100px] flex overflow-hidden relative">
            {/* LEFT COLUMN: PROGRAM FLOW LIST (Resizable & Collapsible) */}
            <ProgramFlowPanel />

            {/* Right-Click Context Menu for Program Flow Operations */}
            <FlowContextMenu />

            {/* CENTER COLUMN: 3D LATHE SIMULATOR + 2D PROFILE + BOTTOM INSPECTOR */}
            <ProgramViewport />

            {/* RIGHT COLUMN: CONTEXT-SENSITIVE INSPECTOR FORM (Resizable & Collapsible) */}
            <InspectorPanel />
          </div>
        )}

        {/* Floating Notification Banner */}
        {copyBanner && (
          <div
            role="status"
            aria-live="polite"
            className="tc-toast fixed bottom-5 right-5 z-50 bg-tc-s5 border border-tc-amber text-tc-fg1 px-3.5 py-2 rounded-sm shadow-xl flex items-center gap-2 text-xs font-mono pointer-events-none"
          >
            <span className="w-2 h-2 rounded-full bg-[#f59e0b]" />
            {copyBanner}
          </div>
        )}

        <AppModals />
      </div>
      )
    </WorkbenchContext.Provider>
  );
}
