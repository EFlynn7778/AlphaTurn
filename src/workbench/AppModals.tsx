import { Suspense } from 'react';
import alphaTurnLogo from '../assets/AlphaTurn.png';
import { PART_PRESETS } from '../data/presets';
import { CustomJawProfile, IsoTool, ToolHolderGeometryConfig } from '../types/cam';
import { DncTransferModal } from '../components/DncTransferModal';
import { ProjectManagerModal } from '../components/ProjectManagerModal';
import { appStorage } from '../utils/appStorage';
import { ToolCatalogModal } from '../components/ToolCatalogModal';
import { AboutDialog } from '../components/AboutDialog';
import { useWorkbench } from './WorkbenchContext';
import { ShopSettingsModal } from './ShopSettingsModal';
import {
  CadImportModal,
  CustomJawDrawerModal,
  DxfImportReviewModal,
  HelpPanel,
  PartSetupWizardModal,
  START_PAGE_PREF_KEY,
  SetupSheetModal,
  SoftJawBoringModal,
  StartPage,
  ToolholderEditorModal,
} from './appShared';

/** Application dialogs and modal editors. */
export function AppModals() {
  const {
    aboutOpen,
    activeProjectId,
    cadImportFile,
    camResult,
    cycleTimeFactor,
    shopSettings,
    shopSettingsTab,
    centerViewMode,
    confirmDialogElement,
    confirmDiscardChanges,
    currentFile,
    customJawModalOpen,
    customJawMounted,
    customJawProfiles,
    desktopMode,
    dncCanSend,
    dncMachines,
    dncModalOpen,
    dncPorts,
    dncPortsLoading,
    dncTransferActive,
    dncTransferError,
    dncTransferProgress,
    dxfImportDraft,
    handleApplyWizard,
    handleCancelDncTransfer,
    handleChangeDncMachines,
    handleCreateNewProject,
    handleCreateRecoveryBackup,
    handleDeleteSavedProject,
    handleDuplicateSavedProject,
    handleExportSavedProjectFile,
    handleLoadPreset,
    handleLoadSavedProject,
    handleOpenProjectFile,
    handleOpenProjectPath,
    handleRefreshDncPorts,
    handleRestoreRecoveryBackup,
    handleSaveCurrentProject,
    handleSaveProjectFile,
    handleStartDncTransfer,
    helpTopic,
    idProfile,
    jawPickMode,
    kbActions,
    odProfile,
    openHelp,
    ops,
    pickedJawFeature3D,
    postConfig,
    presetKey,
    prevViewBeforeJawPickRef,
    projectModalState,
    pushOpsHistory,
    recentFilePaths,
    recoveryBackupError,
    recoveryBackups,
    refreshRecoveryBackups,
    savedProjects,
    selectedToolId,
    setAboutOpen,
    setBackplotActive,
    setBackplotText,
    setBottomPanelOpen,
    setBottomTab,
    setCadImportFile,
    setCenterViewMode,
    setCustomJawModalOpen,
    setCustomJawProfiles,
    setDncModalOpen,
    setDxfImportDraft,
    setHelpTopic,
    setIdProfile,
    setJawPickMode,
    setOdProfile,
    setProjectModalState,
    setSelectedToolId,
    setSetupSheetOpen,
    setShowStartAtLaunch,
    setSoftJawModalOpen,
    setStartPageOpen,
    setStock,
    setToolCatalogOpen,
    setToolholderEditorToolId,
    setTools,
    setWizardOpen,
    setWorkspaceTab,
    setupSheetMounted,
    setupSheetOpen,
    showNotification,
    showStartAtLaunch,
    softJawModalOpen,
    softJawMounted,
    startPageOpen,
    stock,
    toolCatalogOpen,
    toolholderEditorMounted,
    toolholderEditorToolId,
    tools,
    units,
    upsertCustomJawProfile,
    visibleWarnings,
    wizardMounted,
    wizardOpen,
  } = useWorkbench();
  return (
    <>
      {shopSettingsTab !== null && <ShopSettingsModal />}
      {/* New Project & Saved Projects Manager Modal */}
      <AboutDialog isOpen={aboutOpen} onClose={() => setAboutOpen(false)} />
      {startPageOpen && (
        <Suspense fallback={null}>
          <StartPage
            logoSrc={alphaTurnLogo}
            currentTitle={currentFile?.name ?? (stock.projectTitle || 'Untitled')}
            recentHeading={
              window.alphaTurnDesktop && recentFilePaths.length ? 'Recent files' : 'Recent projects'
            }
            recent={
              window.alphaTurnDesktop && recentFilePaths.length
                ? recentFilePaths.slice(0, 8).map((filePath) => ({
                    key: filePath,
                    title: filePath.split(/[\\/]/).pop() || filePath,
                    detail: filePath,
                    onOpen: () => void handleOpenProjectPath(filePath),
                  }))
                : [...savedProjects]
                    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
                    .slice(0, 8)
                    .map((proj) => ({
                      key: proj.id,
                      title: proj.name,
                      detail: proj.updatedAt
                        ? `Saved ${new Date(proj.updatedAt).toLocaleString()}`
                        : 'Project library',
                      onOpen: () =>
                        void confirmDiscardChanges('opening another project').then((ok) => {
                          if (!ok) return;
                          handleLoadSavedProject(proj);
                          setStartPageOpen(false);
                        }),
                    }))
            }
            samples={Object.entries(PART_PRESETS).map(([key, preset]) => ({
              key,
              name: preset.name,
              description: preset.description,
            }))}
            showAtStartup={showStartAtLaunch}
            onShowAtStartupChange={(value) => {
              setShowStartAtLaunch(value);
              appStorage.setItem(START_PAGE_PREF_KEY, value ? '1' : '0');
            }}
            onClose={() => setStartPageOpen(false)}
            onNewBlank={() => {
              setStartPageOpen(false);
              setProjectModalState({ open: true, tab: 'NEW' });
            }}
            onNewWizard={() => {
              setStartPageOpen(false);
              setWizardOpen(true);
            }}
            onOpenFile={() => {
              setStartPageOpen(false);
              kbActions.open();
            }}
            onOpenLibrary={() => {
              setStartPageOpen(false);
              setProjectModalState({ open: true, tab: 'SAVED' });
            }}
            onOpenSample={(key) =>
              void confirmDiscardChanges('opening a sample part').then((ok) => {
                if (!ok) return;
                handleLoadPreset(key);
                setStartPageOpen(false);
              })
            }
            onOpenHelp={() => {
              setStartPageOpen(false);
              openHelp();
            }}
          />
        </Suspense>
      )}
      {helpTopic !== null && (
        <Suspense fallback={null}>
          <HelpPanel initialTopicId={helpTopic} onClose={() => setHelpTopic(null)} />
        </Suspense>
      )}
      {confirmDialogElement}
      <ProjectManagerModal
        units={units}
        isOpen={projectModalState.open}
        initialTab={projectModalState.tab}
        onClose={() => setProjectModalState((prev) => ({ ...prev, open: false }))}
        savedProjects={savedProjects}
        activeProjectId={activeProjectId}
        activePresetKey={presetKey}
        currentStock={stock}
        currentOpsCount={ops.length}
        onCreateProject={handleCreateNewProject}
        onSaveCurrentProject={handleSaveCurrentProject}
        onLoadSavedProject={handleLoadSavedProject}
        onLoadPreset={handleLoadPreset}
        onDuplicateSavedProject={handleDuplicateSavedProject}
        onDeleteSavedProject={handleDeleteSavedProject}
        onExportSavedProject={handleExportSavedProjectFile}
        onTriggerImportFile={() => {
          void handleOpenProjectFile();
        }}
        onSaveProjectFile={handleSaveProjectFile}
        desktopMode={desktopMode}
        recoveryBackups={recoveryBackups}
        recoveryBackupError={recoveryBackupError}
        onRefreshRecoveryBackups={refreshRecoveryBackups}
        onCreateRecoveryBackup={() => {
          void handleCreateRecoveryBackup();
        }}
        onRestoreRecoveryBackup={(id) => {
          void handleRestoreRecoveryBackup(id);
        }}
        onOpenWizard={() => {
          setProjectModalState((prev) => ({ ...prev, open: false }));
          setWizardOpen(true);
        }}
      />

      <DncTransferModal
        isOpen={dncModalOpen}
        onClose={() => setDncModalOpen(false)}
        machines={dncMachines}
        onChangeMachines={handleChangeDncMachines}
        ports={dncPorts}
        portsLoading={dncPortsLoading}
        onRefreshPorts={() => void handleRefreshDncPorts()}
        desktopAvailable={desktopMode}
        transferProgress={dncTransferProgress}
        transferError={dncTransferError}
        transferActive={dncTransferActive}
        onStartTransfer={(machine, file) => void handleStartDncTransfer(machine, file)}
        onCancelTransfer={() => void handleCancelDncTransfer()}
        programLineCount={camResult.lines.length}
        canSend={dncCanSend}
      />

      {/* Beginner-Friendly Guided Part & Toolpath Wizard */}
      {wizardMounted && (
        <Suspense fallback={null}>
          <PartSetupWizardModal
            isOpen={wizardOpen}
            onClose={() => setWizardOpen(false)}
            currentStock={stock}
            currentUnits={units}
            currentPostConfig={postConfig}
            tools={tools}
            cuttingDataOverrides={shopSettings.cuttingData}
            machineProfiles={shopSettings.machineProfiles}
            customJawProfiles={customJawProfiles}
            onSaveCustomJaw={upsertCustomJawProfile}
            onApplyWizard={handleApplyWizard}
          />
        </Suspense>
      )}

      {/* Interactive 2D Custom Chuck Jaw Profile CAD Editor */}
      {customJawMounted && (
        <Suspense fallback={null}>
          <CustomJawDrawerModal
            isOpen={customJawModalOpen}
            onClose={() => setCustomJawModalOpen(false)}
            stock={stock}
            units={units}
            savedCustomJaws={customJawProfiles}
            onSaveCustomJaw={(profile) => {
              upsertCustomJawProfile(profile);
              if (stock.customJawProfile?.id === profile.id) {
                setStock((prev) => ({
                  ...prev,
                  jawsId: profile.id,
                  jawAnchor: 'custom_profile',
                  customJawProfile: {
                    ...profile,
                    vertices: profile.vertices.map((v) => ({ ...v })),
                  },
                }));
              }
              showNotification(`Saved custom jaw "${profile.name}" to library`);
            }}
            onDeleteCustomJaw={(id) => {
              setCustomJawProfiles((prev) => prev.filter((p) => p.id !== id));
              if (stock.customJawProfile?.id === id || stock.jawsId === id) {
                setStock((prev) => ({
                  ...prev,
                  jawsId: 'jaws_outside_stepped',
                  jawAnchor: 'step_1_shoulder',
                  customJawProfile: undefined,
                }));
              }
              showNotification('Deleted custom jaw profile');
            }}
            onApplyCustomJaw={(profile) => {
              const cloned: CustomJawProfile = {
                ...profile,
                vertices: profile.vertices.map((v) => ({ ...v })),
              };
              upsertCustomJawProfile(cloned);
              setStock((prev) => ({
                ...prev,
                jawsId: cloned.id,
                jawAnchor: 'custom_profile',
                customJawProfile: cloned,
              }));
              showNotification(`Applied custom jaw "${cloned.name}" to chuck setup`);
            }}
          />
        </Suspense>
      )}

      {/* Printable CNC Lathe Setup Sheet & Shop Traveler Modal */}
      {setupSheetMounted && (
        <Suspense fallback={null}>
          <SetupSheetModal
            isOpen={setupSheetOpen}
            onClose={() => setSetupSheetOpen(false)}
            partName={stock.projectTitle || 'Untitled Part'}
            stock={stock}
            odProfile={odProfile}
            idProfile={idProfile}
            tools={tools}
            operations={ops}
            segments={camResult.segments}
            warnings={visibleWarnings}
            postConfig={postConfig}
            totalDurationSec={camResult.stats.timeSec * cycleTimeFactor}
            timeCalibrationFactor={cycleTimeFactor}
          />
        </Suspense>
      )}

      {cadImportFile && (
        <Suspense fallback={null}>
          <CadImportModal
            file={cadImportFile}
            stock={stock}
            units={units}
            onClose={() => setCadImportFile(null)}
            onImport={(nextOdProfile, nextIdProfile) => {
              setOdProfile(nextOdProfile);
              if (nextIdProfile) setIdProfile(nextIdProfile);
              setCadImportFile(null);
              showNotification(
                'Imported approximate CAD section. Verify the contours before machining.'
              );
            }}
          />
        </Suspense>
      )}
      {dxfImportDraft && (
        <Suspense fallback={null}>
          <DxfImportReviewModal
            isOpen
            fileName={dxfImportDraft.fileName}
            parsed={dxfImportDraft.parsed}
            stock={stock}
            units={units}
            onClose={() => setDxfImportDraft(null)}
            onImport={(nextOdProfile, nextIdProfile) => {
              setOdProfile(nextOdProfile);
              if (nextIdProfile) setIdProfile(nextIdProfile);
              showNotification(
                `DXF (${dxfImportDraft.parsed.detectedUnits}): imported OD (${nextOdProfile.length} pts)${
                  nextIdProfile ? ` and ID (${nextIdProfile.length} pts)` : ''
                }`
              );
              setDxfImportDraft(null);
            }}
          />
        </Suspense>
      )}

      {/* Interactive Toolholder Geometry Editor Modal */}
      {toolholderEditorMounted && (
        <Suspense fallback={null}>
          <ToolholderEditorModal
            isOpen={toolholderEditorToolId !== null}
            tool={tools.find((t) => t.id === toolholderEditorToolId) || null}
            units={units}
            onClose={() => setToolholderEditorToolId(null)}
            onSave={(
              toolId: string,
              nextShankMm: number,
              nextHolderGeometry: ToolHolderGeometryConfig | undefined
            ) => {
              setTools((prev) =>
                prev.map((t) =>
                  t.id === toolId
                    ? { ...t, shank: nextShankMm, holderGeometry: nextHolderGeometry }
                    : t
                )
              );
              showNotification(
                nextHolderGeometry
                  ? `Updated toolholder geometry (${nextHolderGeometry.mode === 'CUSTOM_POLYGON' ? 'Custom Polygon' : 'Parametric'})`
                  : 'Restored ISO standard toolholder geometry'
              );
            }}
          />
        </Suspense>
      )}

      {/* ISO Toolholder & Insert Library Catalog Modal */}
      {toolCatalogOpen && (
        <ToolCatalogModal
          units={units}
          turret={postConfig.turret || 'REAR'}
          nextStation={tools.reduce((m, t) => Math.max(m, t.station), 0) + 1}
          onClose={() => setToolCatalogOpen(false)}
          onApplyToActive={(item) => {
            setTools((prev) =>
              prev.map((t) =>
                t.id === selectedToolId
                  ? {
                      ...t,
                      drillType: undefined,
                      tapPitchMm: undefined,
                      drillLength: undefined,
                      centerDrillPilotDia: undefined,
                      centerDrillAngleDeg: undefined,
                      uDrillInsertIc: undefined,
                      uDrillFlangeDia: undefined,
                      uDrillPointAngleDeg: undefined,
                      ...item,
                      holderGeometry: undefined,
                    }
                  : t
              )
            );
            setToolCatalogOpen(false);
          }}
          onAddTool={(item) => {
            const nextStation = tools.reduce((m, t) => Math.max(m, t.station), 0) + 1;
            const added: IsoTool = {
              id: `t_${Date.now().toString().slice(-4)}_${nextStation}`,
              station: nextStation,
              offsetNumber: 0,
              toolbox: 'Standard Slant-Bed Turret',
              ...item,
            };
            setTools((prev) => [...prev, added]);
            setSelectedToolId(added.id);
            setToolCatalogOpen(false);
          }}
        />
      )}

      {/* Soft-Jaw Boring Cycle Generator Modal + 3D Feature Picker */}
      {softJawMounted && (
        <Suspense fallback={null}>
          <SoftJawBoringModal
            isOpen={softJawModalOpen}
            isPicking3D={jawPickMode}
            pickedFeature3D={pickedJawFeature3D}
            stock={stock}
            odProfile={odProfile}
            idProfile={idProfile}
            tools={tools}
            postConfig={postConfig}
            onClose={() => {
              setSoftJawModalOpen(false);
              setJawPickMode(false);
            }}
            onStartPick3D={() => {
              prevViewBeforeJawPickRef.current = centerViewMode;
              setWorkspaceTab('FLOW');
              if (centerViewMode === '2D') {
                setCenterViewMode('3D');
              }
              setJawPickMode(true);
            }}
            onApplyToSetup={(profile, nextGripMode) => {
              pushOpsHistory(ops);
              upsertCustomJawProfile(profile);
              setStock((prev) => ({
                ...prev,
                gripMode: nextGripMode,
                jawsId: profile.id,
                jawAnchor: 'custom_profile',
                borePocketDepthMm: profile.shoulderOffsetFromNoseMm,
                customJawProfile: {
                  ...profile,
                  vertices: profile.vertices.map((v) => ({ ...v })),
                },
              }));
              showNotification(`Applied ${profile.name} to active chuck setup`);
            }}
            onLoadInBackplotter={(ncCode) => {
              setBackplotText(ncCode);
              setBackplotActive(true);
              setBottomPanelOpen(true);
              setBottomTab('BACKPLOT');
              showNotification('Loaded Soft-Jaw Boring Cycle into G-Code Backplotter');
            }}
          />
        </Suspense>
      )}
    </>
  );
}
