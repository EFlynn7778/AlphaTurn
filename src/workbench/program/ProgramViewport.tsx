import {
  Box,
  Layers,
  Maximize2,
  Minimize2,
  PanelLeftOpen,
  PanelRightOpen,
  ShieldAlert,
} from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { LatheViewport3D } from '../../components/LatheViewport3D';
import { CrossSection2D } from '../../components/CrossSection2D';
import { BottomGcodeDock } from '../../components/BottomGcodeDock';
import { SimulationTransportBar } from '../../components/SimulationTransportBar';
import { useWorkbench } from '../WorkbenchContext';
import { backplotLimitations } from '../../engine/gcodeBackplotter';

const GcodeEditor = lazy(() =>
  import('../../components/GcodeEditor').then((module) => ({ default: module.GcodeEditor }))
);

/** Center column: 3D / 2D viewports, simulation transport and G-code dock. */
export function ProgramViewport() {
  const {
    activeGcodeIdx,
    activeLineLabel,
    activeMCodes,
    activeResizeTarget,
    activeSetup,
    activeToolFor2D,
    approvedTurretConflicts,
    approvedWarnings,
    backplotActive,
    backplotResult,
    backplotText,
    bottomDockHeight,
    bottomPanelOpen,
    bottomTab,
    camResult,
    effectiveResult,
    centerViewMode,
    copyBanner,
    customScriptTrusted,
    displayedResidualPoly,
    displayedResidualPolys,
    displayedMachinedPolys,
    displayedSegments,
    dncMachines,
    dropSlug,
    hideSlug,
    flowSelection,
    followSimGcode,
    getTurretConflictSignature,
    getWarningSignature,
    handleApproveAllVisibleFindings,
    handleApplyEditedNc,
    handleApproveWarningKey,
    handleAutoResolveTurretConflicts,
    handleCancelJawPick3D,
    handleCopyNc,
    handleJumpToGcodeLine,
    handleJumpToOpGcode,
    handleLoadCamIntoBackplot,
    handleLoadBackplotNc,
    handlePickJawFeature3D,
    handleQuickMachineFeature,
    handleRefreshDncPorts,
    handleResetBottomHeight,
    handleResetSim,
    handleRestoreAllApprovedFindings,
    handleScrubSim,
    handleSelectOpBlock,
    handleStartResizeBottom,
    handleStepSegment,
    handleToggleBackplotActive,
    handleToggleDroStrip,
    handleToggleDropSlug,
    handleToggleHideSlug,
    handleToggleFollowSimGcode,
    handleTogglePlay,
    handleToggleShowApprovedFindings,
    handleToggleUseCanned,
    handleUnapproveWarningKey,
    history,
    idProfile,
    jawPickMode,
    leftCollapsed,
    odProfile,
    onlyUpToSelected,
    ops,
    postConfig,
    preMaxStateRef,
    rightCollapsed,
    selectedBlockOpId,
    selectedOpFor2D,
    setBackplotText,
    setBottomPanelOpen,
    setBottomTab,
    setCenterViewMode,
    setCustomScriptTrusted,
    setDncModalOpen,
    setIdProfile,
    setLeftCollapsed,
    setOdProfile,
    setPostConfig,
    setPostEditorInitialSection,
    setRightCollapsed,
    setShowDroStrip,
    setSimSpeed,
    setStock,
    setWorkspaceTab,
    showApprovedFindings,
    showDroStrip,
    simPlaying,
    simProgress,
    simSpeed,
    stock,
    tools,
    totalApprovedCount,
    totalDuration,
    totalUnapprovedCount,
    units,
    updateOp,
    visibleTurretConflicts,
    visibleWarnings,
  } = useWorkbench();
  const [editDraft, setEditDraft] = useState<string | null>(null);
  const limitations = editDraft === null ? [] : backplotLimitations(editDraft, stock.workOffset);
  const activeLimitations = backplotActive ? backplotLimitations(backplotText, stock.workOffset) : [];
  return (
    <main className="flex-1 min-w-0 flex flex-col overflow-hidden bg-tc-s2 relative">
      {/* Viewport Mode Switcher Bar + Sidebar Collapse & Maximize Controls */}
      <div className="h-9 shrink-0 bg-tc-s4 border-b border-tc-b2 px-2.5 flex items-center justify-between text-xs gap-2">
        <div className="flex items-center gap-1.5">
          {leftCollapsed && (
            <button
              type="button"
              onClick={() => setLeftCollapsed(false)}
              className="p-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-amber cursor-pointer"
              title="Expand Program Flow Sidebar"
            >
              <PanelLeftOpen className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCenterViewMode('3D')}
            aria-pressed={centerViewMode === '3D'}
            className={`px-2.5 py-1 rounded-sm text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              centerViewMode === '3D'
                ? 'bg-[#f59e0b]/20 text-tc-amber border border-tc-amber/40'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            3D Lathe Simulator
          </button>
          <button
            type="button"
            onClick={() => setCenterViewMode('2D')}
            aria-pressed={centerViewMode === '2D'}
            className={`px-2.5 py-1 rounded-sm text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              centerViewMode === '2D'
                ? 'bg-[#f59e0b]/20 text-tc-amber border border-tc-amber/40'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            2D Cross-Section
          </button>
          <button
            type="button"
            onClick={() => setCenterViewMode('SPLIT')}
            aria-pressed={centerViewMode === 'SPLIT'}
            className={`px-2.5 py-1 rounded-sm text-xs font-medium cursor-pointer ${
              centerViewMode === 'SPLIT'
                ? 'bg-[#10b981]/20 text-tc-emerald border border-tc-emerald/40'
                : 'text-tc-fg4 hover:text-tc-fg1'
            }`}
          >
            Split 3D + 2D
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-tc-fg4">
          {activeSetup === 2 && (
            <span className="px-1.5 py-0.5 bg-[#38bdf8]/15 border border-tc-sky/50 rounded-xs text-[10px] font-semibold text-tc-sky tabular-nums">
              OP 20 · SOFT JAWS
            </span>
          )}
          {backplotActive && (
            <button
              type="button"
              onClick={() => handleToggleBackplotActive(false)}
              className="px-2 py-0.5 bg-[#10b981]/20 hover:bg-[#10b981]/30 border border-tc-emerald/60 rounded-xs text-[10px] font-semibold text-tc-emerald-hi cursor-pointer"
              title="Currently simulating the NC buffer — click to return to generated CAM"
            >
              NC BACKPLOT ACTIVE · Return to CAM ×
            </button>
          )}
          {backplotActive && (
            <span className="text-tc-amber" title={activeLimitations.join('\n')}>
              Approximate simulation{activeLimitations.length ? ` · ${activeLimitations.length} unsupported line(s)` : ''}
            </span>
          )}
          {onlyUpToSelected && flowSelection.kind === 'BLOCK' && !backplotActive && (
            <span className="text-tc-sky whitespace-nowrap tabular-nums">
              Inspecting up to Block #{ops.findIndex((o) => o.id === flowSelection.opId) + 1}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              const isMax = leftCollapsed && rightCollapsed && !bottomPanelOpen;
              if (isMax) {
                const prev = preMaxStateRef.current;
                setLeftCollapsed(prev ? prev.left : false);
                setRightCollapsed(prev ? prev.right : false);
                setBottomPanelOpen(prev ? prev.bottom : true);
                setShowDroStrip(prev ? prev.dro : true);
                preMaxStateRef.current = null;
              } else {
                preMaxStateRef.current = {
                  left: leftCollapsed,
                  right: rightCollapsed,
                  bottom: bottomPanelOpen,
                  dro: showDroStrip,
                };
                setLeftCollapsed(true);
                setRightCollapsed(true);
                setBottomPanelOpen(false);
                setShowDroStrip(false);
              }
            }}
            className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-fg3 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            title="Toggle Full-Width Maximized Viewport"
          >
            {leftCollapsed && rightCollapsed && !bottomPanelOpen ? (
              <>
                <Minimize2 className="w-3 h-3 text-tc-amber" /> Restore Docks
              </>
            ) : (
              <>
                <Maximize2 className="w-3 h-3 text-tc-sky" /> Max View
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setBottomPanelOpen((v) => !v)}
            className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-fg3 cursor-pointer whitespace-nowrap"
            title={
              bottomPanelOpen
                ? 'Minimize G-Code Dock to 28px status bar'
                : 'Expand G-Code & Findings Dock'
            }
          >
            {bottomPanelOpen ? 'Minimize Dock' : 'Expand Dock'}
          </button>
          {rightCollapsed && (
            <button
              type="button"
              onClick={() => setRightCollapsed(false)}
              className="p-1 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 rounded-sm text-tc-amber cursor-pointer"
              title="Expand Inspector Sidebar"
            >
              <PanelRightOpen className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Active 3D / 2D / Split Viewport */}
      <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden relative">
        {(centerViewMode === '3D' || centerViewMode === 'SPLIT') && (
          <div
            className={
              centerViewMode === 'SPLIT'
                ? 'w-1/2 min-w-0 h-full border-r border-tc-b2 flex'
                : 'w-full min-w-0 h-full flex'
            }
          >
            <LatheViewport3D
              stock={stock}
              odProfile={odProfile}
              idProfile={idProfile}
              residualPoly={displayedResidualPoly}
              residualPolys={displayedResidualPolys}
              machinedPolys={displayedMachinedPolys}
              segments={displayedSegments}
              tools={tools}
              warnings={visibleWarnings}
              turret={postConfig.turret || 'REAR'}
              units={units}
              dropSlug={dropSlug}
              onToggleDropSlug={handleToggleDropSlug}
              hideSlug={hideSlug}
              onToggleHideSlug={handleToggleHideSlug}
              activeLineLabel={activeLineLabel}
              activeMCodes={activeMCodes}
              simPlaying={simPlaying}
              simProgress={simProgress}
              totalDuration={totalDuration}
              simSpeed={simSpeed}
              onTogglePlay={handleTogglePlay}
              onResetSim={handleResetSim}
              onStepSegment={handleStepSegment}
              onScrub={handleScrubSim}
              onSpeedChange={setSimSpeed}
              jawPickMode={jawPickMode}
              onPickJawFeature={handlePickJawFeature3D}
              onCancelJawPickMode={handleCancelJawPick3D}
            />
          </div>
        )}

        {(centerViewMode === '2D' || centerViewMode === 'SPLIT') && (
          <div
            className={
              centerViewMode === 'SPLIT'
                ? 'w-1/2 min-w-0 h-full flex'
                : 'w-full min-w-0 h-full flex'
            }
          >
            <CrossSection2D
              odProfile={odProfile}
              idProfile={idProfile}
              stock={stock}
              segments={displayedSegments}
              tools={tools}
              ops={ops}
              residualPoly={displayedResidualPoly}
              residualPolys={displayedResidualPolys}
              machinedPolys={displayedMachinedPolys}
              warnings={visibleWarnings}
              activeTool={activeToolFor2D}
              turret={postConfig.turret || 'REAR'}
              simPlaying={simPlaying}
              simProgress={simProgress}
              totalDuration={totalDuration}
              simSpeed={simSpeed}
              onTogglePlay={handleTogglePlay}
              onResetSim={handleResetSim}
              onStepSegment={handleStepSegment}
              onScrub={handleScrubSim}
              onSpeedChange={setSimSpeed}
              showTransportBar={false}
              compactMode={centerViewMode === 'SPLIT'}
              enableMeasureShortcut={centerViewMode === '2D'}
              selectedOpId={selectedBlockOpId}
              onlyUpToSelected={onlyUpToSelected}
              selectedSelectionKind={flowSelection.kind}
              selectedOp={selectedOpFor2D}
              onSelectOp={handleSelectOpBlock}
              onBeginInteractiveEdit={() => history.markBoundary()}
              onUpdateOp={updateOp}
              onUpdateStock={(patch) => setStock((prev) => ({ ...prev, ...patch }))}
              onUpdateOdProfile={setOdProfile}
              onUpdateIdProfile={setIdProfile}
              onQuickMachineFeature={handleQuickMachineFeature}
              units={units}
              dropSlug={dropSlug}
              onToggleDropSlug={handleToggleDropSlug}
              hideSlug={hideSlug}
              onToggleHideSlug={handleToggleHideSlug}
            />
          </div>
        )}
      </div>

      {/* Unified Simulation Transport, Kienzle Load Timeline & Fanuc DRO Bar */}
      <SimulationTransportBar
        segments={displayedSegments}
        approvedWarnings={approvedWarnings}
        visibleWarnings={visibleWarnings}
        tools={tools}
        turret={postConfig.turret || 'REAR'}
        units={units}
        activeLineLabel={activeLineLabel}
        simPlaying={simPlaying}
        simProgress={simProgress}
        totalDuration={totalDuration}
        simSpeed={simSpeed}
        onTogglePlay={handleTogglePlay}
        onResetSim={handleResetSim}
        onStepSegment={handleStepSegment}
        onScrub={handleScrubSim}
        onSpeedChange={setSimSpeed}
        showDroStrip={showDroStrip}
        onToggleDroStrip={handleToggleDroStrip}
      />

      {/* Untrusted Imported JS Post Hook Gate */}
      {!customScriptTrusted && (postConfig.script || '').trim() && (
        <div className="px-3 py-1.5 bg-amber-500/15 dark:bg-amber-950/60 border-t border-amber-500/50 flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 min-w-0">
            <ShieldAlert className="w-4 h-4 text-tc-amber shrink-0" />
            <span className="truncate">
              Imported project contains a custom JavaScript postprocessor hook (currently bypassed
              for safety).
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setCustomScriptTrusted(true)}
              className="px-2.5 py-0.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#141517] font-semibold rounded-xs text-[11px] cursor-pointer"
            >
              Approve &amp; Run Hook
            </button>
            <button
              type="button"
              onClick={() => {
                setPostConfig((prev) => ({
                  ...prev,
                  script: 'function onBlock(line, ctx) { return line; }',
                }));
                setCustomScriptTrusted(true);
              }}
              className="px-2 py-0.5 bg-tc-s5 hover:bg-tc-s7 border border-tc-b3 text-tc-fg3 rounded-xs text-[11px] cursor-pointer"
            >
              Clear Hook
            </button>
          </div>
        </div>
      )}

      {/* Bottom Split Panel: Memoized G-Code | Verification Findings | External NC Backplotter (28px slim bar when collapsed) */}
      <BottomGcodeDock
        collapsed={!bottomPanelOpen}
        onToggleCollapsed={() => setBottomPanelOpen((v) => !v)}
        bottomDockHeight={bottomDockHeight}
        isResizingBottom={activeResizeTarget === 'BOTTOM'}
        onStartResizeBottom={handleStartResizeBottom}
        onResetBottomHeight={handleResetBottomHeight}
        bottomTab={bottomTab}
        onSelectTab={setBottomTab}
        lines={effectiveResult.lines}
        controllerDialect={postConfig.dialect}
        activeGcodeIdx={activeGcodeIdx}
        selectedOpId={backplotActive ? null : selectedBlockOpId || null}
        followSimGcode={followSimGcode}
        onToggleFollowSimGcode={handleToggleFollowSimGcode}
        onJumpToOpGcode={handleJumpToOpGcode}
        onJumpToGcodeLine={handleJumpToGcodeLine}
        useCanned={postConfig.useCanned}
        onToggleUseCanned={handleToggleUseCanned}
        onCopyNc={handleCopyNc}
        onEditNc={() => setEditDraft(effectiveResult.lines.map((line) => line.text).join('\n'))}
        onOpenDnc={() => {
          setDncModalOpen(true);
          void handleRefreshDncPorts();
        }}
        dncMachineCount={dncMachines.length}
        copyBanner={copyBanner}
        hookError={backplotActive ? null : camResult.hookError}
        onOpenPostHookEditor={() => {
          setPostEditorInitialSection('__js_hook__');
          setWorkspaceTab('POST');
        }}
        visibleWarnings={visibleWarnings}
        approvedWarnings={approvedWarnings}
        visibleTurretConflicts={visibleTurretConflicts}
        approvedTurretConflicts={approvedTurretConflicts}
        totalUnapprovedCount={totalUnapprovedCount}
        totalApprovedCount={totalApprovedCount}
        showApprovedFindings={showApprovedFindings}
        onToggleShowApprovedFindings={handleToggleShowApprovedFindings}
        onApproveAllVisibleFindings={handleApproveAllVisibleFindings}
        onRestoreAllApprovedFindings={handleRestoreAllApprovedFindings}
        onAutoResolveTurretConflicts={handleAutoResolveTurretConflicts}
        onApproveWarningKey={handleApproveWarningKey}
        onUnapproveWarningKey={handleUnapproveWarningKey}
        onSelectOpBlock={handleSelectOpBlock}
        getWarningSignature={getWarningSignature}
        getTurretConflictSignature={getTurretConflictSignature}
        backplotActive={backplotActive}
        backplotText={backplotText}
        backplotLines={backplotResult?.lines || []}
        backplotSegmentCount={backplotResult?.segments.length || 0}
        backplotWarningCount={backplotResult?.warnings.length || 0}
        onChangeBackplotText={setBackplotText}
        onImportBackplotText={(text) => void handleLoadBackplotNc(text, 'Loaded NC file into Backplot')}
        onToggleBackplotActive={handleToggleBackplotActive}
        onLoadCamIntoBackplot={handleLoadCamIntoBackplot}
      />
      {editDraft !== null && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="edit-gcode-title" className="flex h-[90vh] w-full max-w-7xl flex-col rounded-sm border border-tc-b3 bg-tc-s1 shadow-2xl">
            <h2 id="edit-gcode-title" className="border-b border-tc-b2 px-4 py-3 text-sm font-semibold text-tc-fg1">Edit G-code</h2>
            <div className="border-b border-tc-b2 px-4 py-2 text-xs text-tc-amber">
              Backplot is approximate, not a controller emulator. Cycles, offsets, compensation and macros may differ. Verify the program independently before machining.
              Edits are session-only; download or copy the NC to keep them. They do not update CAM operations or project files.
              {limitations.length > 0 && (
                <div role="alert" className="mt-1">
                  Unsupported or approximated features must be removed or rewritten before applying: {limitations.join('; ')}
                </div>
              )}
            </div>
            <Suspense fallback={<div className="flex-1 p-4 text-xs text-tc-fg3">Loading NC editor...</div>}>
              <GcodeEditor value={editDraft} dialect={postConfig.dialect} onChange={setEditDraft} />
            </Suspense>
            <div className="flex justify-end gap-2 border-t border-tc-b2 px-4 py-3">
              <button type="button" onClick={() => setEditDraft(null)} className="rounded-xs border border-tc-b3 bg-tc-s5 px-3 py-1 text-xs text-tc-fg1">Cancel</button>
              <button type="button" disabled={!editDraft.trim() || limitations.length > 0} onClick={() => void handleApplyEditedNc(editDraft).then((applied) => { if (applied) setEditDraft(null); })} className="rounded-xs border border-tc-amber/60 bg-tc-amber/20 px-3 py-1 text-xs text-tc-amber disabled:opacity-40">Apply and Simulate</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
