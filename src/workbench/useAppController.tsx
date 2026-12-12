import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_POST, DEFAULT_TOOLS, PART_PRESETS } from '../data/presets';
import { WORK_MATERIALS } from '../data/latheData';
import {
  buildDexelCheckpointSession,
  buildFlippedOp20StockAndProfile,
  compileCamProgram,
  deriveOpGeometryFromChain,
  evaluateDexelSession,
  findInaccessibleOdRegions,
  resolveProfile,
} from '../engine/camEngine';
import { backplotLimitations, backplotNcProgram } from '../engine/gcodeBackplotter';
import {
  CamOperation,
  CamWarning,
  CustomJawProfile,
  DncMachineProfile,
  IsoTool,
  OperationType,
  PostConfig,
  ProfileVertex,
  SavedProject,
  SecondarySetupData,
  StockConfig,
} from '../types/cam';
import { DncSerialPortInfo, DncTransferProgress, RecoveryBackupSummary } from '../types/desktop';
import { ActiveMCodeState, PickedJawFeature3D } from '../components/LatheViewport3D';
import { CanvasFeatureSelection } from '../components/CrossSection2D';
import { BottomDockTab } from '../components/BottomGcodeDock';
import type { ChainPickTarget, SketchModel } from '../components/ContourSketchEditor';
import { NewProjectTemplate } from '../components/ProjectManagerModal';
import { dncProgramLineCount, parseDncMachineProfiles, type DncProgramFile } from '../utils/dnc';
import { appStorage } from '../utils/appStorage';
import { flipProfile, flippedRearDatum, flipSketchModel } from '../utils/flipProfile';
import { buildRearGripStock, type RearGripFeature, type RearGripPreparation } from '../utils/rearGrip';
import {
  frontDrawingSignature,
  setupDrawingSignature,
  type RearDrawingUpdatePreview,
} from '../utils/rearSetup';
import { cloneSketchModel } from '../app/sketchPersistence';
import {
  defaultProjectFileName,
  isProjectFileName,
  parseProjectFile,
  projectFileBaseName,
  serializeProjectFile,
} from '../app/projectFile';
import { useConfirmDialog } from '../components/ConfirmDialog';
import type { DesktopMenuCommand, DesktopOpenProjectResult } from '../types/desktop';
import type { WizardBuildPayload } from '../components/PartSetupWizardModal';
import { computeTurretOccupancy } from '../components/TurretDiskWidget';
import { exportProfilesToDxf, parseDxfToProfileVertices } from '../utils/dxfIo';
import { cssUnitLabel, feedUnitLabel, formatDisplayLen, lenUnitLabel } from '../utils/units';
import { useTheme } from '../context/ThemeContext';
import {
  BLOCK_TYPE_LABELS,
  FlowSelection,
  isTrustedShippedScript,
  MainWorkspaceTab,
} from '../app/workspace';
import { useDocumentHistory } from '../app/useDocumentHistory';
import { describeProjectChange, type ProjectHistoryDoc } from '../app/projectHistory';
import {
  CurrentProjectFile,
  loadWorkingDraft,
  WORKING_DRAFT_STORAGE_KEY,
  WorkingDraftSnapshot,
} from '../app/workingDraft';
import { START_PAGE_PREF_KEY, useMountOnFirstOpen } from './appShared';
import { useUiState, useUiStore } from '../app/store/uiStore';
import { useShopSettings } from '../app/useShopSettings';
import {
  applyCuttingData,
  calibrationFactor,
  calibrationPostKey,
  cuttingDataPatch,
} from '../app/shopSettings';

/**
 * All workbench state, derived data and handlers. App renders the shell and shares this
 * object with the workspace components through WorkbenchContext.
 */
export function useAppController() {
  const { theme, setTheme, toggleTheme } = useTheme();
  const { shopSettings, shopSettingsError, saveShopSettings } = useShopSettings();
  const [shopSettingsTab, setShopSettingsTab] = useUiState('shopSettingsTab');
  const [initialDraft] = useState<WorkingDraftSnapshot | null>(() => {
    const draft = loadWorkingDraft();
    // Seed the UI store once, before any useUiState subscriber reads it.
    useUiStore.setState({
      workspaceTab: draft?.workspaceTab ?? 'FLOW',
      centerViewMode: draft?.centerViewMode ?? '3D',
      sketchTargetSide: draft?.sketchTargetSide ?? 'OD',
      startPageOpen: appStorage.getItem(START_PAGE_PREF_KEY) !== '0',
    });
    return draft;
  });
  const [workspaceTab, setWorkspaceTab] = useUiState('workspaceTab');
  const [presetKey, setPresetKey] = useState<string>(
    () => initialDraft?.presetKey ?? 'stepped_shaft'
  );

  // Core CAM State
  const [sketchModel, setSketchModel] = useState<SketchModel | undefined>(
    () => cloneSketchModel(initialDraft?.sketchModel)
  );
  const [sketchSessionKey, setSketchSessionKey] = useState(0);
  const [stock, setStock] = useState<StockConfig>(() =>
    initialDraft ? { ...initialDraft.stock } : { ...PART_PRESETS.stepped_shaft.stock }
  );
  const [odProfile, setOdProfile] = useState<ProfileVertex[]>(() =>
    (initialDraft ? initialDraft.odProfile : PART_PRESETS.stepped_shaft.odProfile).map((v) => ({
      ...v,
    }))
  );
  const [idProfile, setIdProfile] = useState<ProfileVertex[]>(() =>
    (initialDraft ? initialDraft.idProfile : PART_PRESETS.stepped_shaft.idProfile).map((v) => ({
      ...v,
    }))
  );
  // Non-sketch imports/inspectors replace geometry; only editor callbacks retain its model.
  const replaceOdProfile = useCallback((next: React.SetStateAction<ProfileVertex[]>) => {
    setOdProfile(next);
    setSketchModel(undefined);
    setSketchSessionKey((revision) => revision + 1);
  }, []);
  const replaceIdProfile = useCallback((next: React.SetStateAction<ProfileVertex[]>) => {
    setIdProfile(next);
    setSketchModel(undefined);
    setSketchSessionKey((revision) => revision + 1);
  }, []);
  const [odContourName, setOdContourName] = useState<string>(
    () => initialDraft?.odContourName ?? 'Outside'
  );
  const [idContourName, setIdContourName] = useState<string>(
    () => initialDraft?.idContourName ?? 'Inside Bore'
  );
  const [ops, setOps] = useState<CamOperation[]>(() =>
    (initialDraft ? initialDraft.ops : PART_PRESETS.stepped_shaft.ops).map((o) => ({
      ...o,
      customMoves: o.customMoves ? o.customMoves.map((m) => ({ ...m })) : undefined,
      customChain: o.customChain ? o.customChain.map((v) => ({ ...v })) : undefined,
      customChainPieceIds: o.customChainPieceIds ? [...o.customChainPieceIds] : undefined,
    }))
  );
  const [chainPickOpId, setChainPickOpId] = useState<string | null>(null);
  const [tools, setTools] = useState<IsoTool[]>(() => {
    try {
      const saved = appStorage.getItem('turncam_tools_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          let migrated: IsoTool[] = parsed;
          const boreMigKey = 'turncam_bore_bar_v2_migrated';
          if (!appStorage.getItem(boreMigKey)) {
            appStorage.setItem(boreMigKey, '1');
            const defT7 = DEFAULT_TOOLS.find((d) => d.id === 't7');
            const defT8 = DEFAULT_TOOLS.find((d) => d.id === 't8');
            migrated = migrated.map((t: IsoTool) => {
              if (t.id === 't7' && t.holder === 'S16Q-SCLCR 09' && t.shank === 16 && defT7) {
                return { ...defT7, station: t.station, offsetNumber: t.offsetNumber };
              }
              if (t.id === 't8' && t.holder === 'S12M-SDUCR 07' && t.shank === 12 && defT8) {
                return { ...defT8, station: t.station, offsetNumber: t.offsetNumber };
              }
              return t;
            });
          }
          const seedKey = 'turncam_udrill_seeded_v1';
          if (!appStorage.getItem(seedKey)) {
            appStorage.setItem(seedKey, '1');
            const hasUDrill = migrated.some(
              (t: IsoTool) =>
                t.id === 't14' ||
                t.drillType === 'U_DRILL' ||
                (t.category === 'DRILL' && t.shape === 'W')
            );
            const uDrillDef = DEFAULT_TOOLS.find((d) => d.id === 't14');
            if (!hasUDrill && uDrillDef) {
              const maxStation = migrated.reduce(
                (m: number, t: IsoTool) => Math.max(m, t.station || 0),
                0
              );
              const stationTaken = migrated.some((t: IsoTool) => t.station === uDrillDef.station);
              migrated = [
                ...migrated,
                {
                  ...uDrillDef,
                  station: stationTaken ? maxStation + 1 : uDrillDef.station,
                },
              ];
            }
          }
          const tapSeedKey = 'turncam_tap_seeded_v1';
          if (!appStorage.getItem(tapSeedKey)) {
            appStorage.setItem(tapSeedKey, '1');
            const hasTap = migrated.some((t: IsoTool) => t.id === 't15' || t.drillType === 'TAP');
            const tapDef = DEFAULT_TOOLS.find((d) => d.id === 't15');
            if (!hasTap && tapDef) {
              const maxStation = migrated.reduce(
                (m: number, t: IsoTool) => Math.max(m, t.station || 0),
                0
              );
              const stationTaken = migrated.some((t: IsoTool) => t.station === tapDef.station);
              migrated = [
                ...migrated,
                {
                  ...tapDef,
                  station: stationTaken ? maxStation + 1 : tapDef.station,
                },
              ];
            }
          }
          return migrated;
        }
      }
    } catch {
      // Fallback
    }
    return DEFAULT_TOOLS.map((t) => ({ ...t }));
  });
  const [postConfig, setPostConfig] = useState<PostConfig>(() => {
    try {
      const raw = appStorage.getItem('alphaturn_active_post_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.dialect) {
          return { ...DEFAULT_POST, ...parsed };
        }
      }
    } catch {
      // Fallback
    }
    return { ...DEFAULT_POST };
  });
  const [userPosts, setUserPosts] = useState<Record<string, PostConfig>>(() => {
    try {
      const raw = appStorage.getItem('alphaturn_user_posts_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch {
      // Fallback
    }
    return {};
  });
  const [postEditorInitialSection, setPostEditorInitialSection] = useUiState(
    'postEditorInitialSection'
  );

  // Program Flow List Selection & Inspection State
  const [flowSelection, setFlowSelection] = useState<FlowSelection>(
    () =>
      initialDraft?.flowSelection ?? {
        kind: 'BLOCK',
        opId: PART_PRESETS.stepped_shaft.ops[1]?.id || 'op1',
      }
  );
  const [onlyUpToSelected, setOnlyUpToSelected] = useUiState('onlyUpToSelected');
  const [addBlockMenuOpen, setAddBlockMenuOpen] = useUiState('addBlockMenuOpen');

  // Center Viewport Mode ('3D' | '2D' | 'SPLIT') & Resizable / Collapsible Docks
  const [centerViewMode, setCenterViewMode] = useUiState('centerViewMode');
  const [bottomPanelOpen, setBottomPanelOpen] = useUiState('bottomPanelOpen');
  const [bottomTab, setBottomTab] = useUiState('bottomTab');
  const [leftPanelWidth, setLeftPanelWidth] = useUiState('leftPanelWidth');
  const [rightPanelWidth, setRightPanelWidth] = useUiState('rightPanelWidth');
  const [toolsLeftWidth, setToolsLeftWidth] = useUiState('toolsLeftWidth');
  const [bottomDockHeight, setBottomDockHeight] = useUiState('bottomDockHeight');
  const [leftCollapsed, setLeftCollapsed] = useUiState('leftCollapsed');
  const [rightCollapsed, setRightCollapsed] = useUiState('rightCollapsed');
  const [sketchTargetSide, setSketchTargetSide] = useUiState('sketchTargetSide');

  // Multi-Setup (Op 10 -> Op 20 Flip Part in Soft Jaws) & External NC Backplotter State
  const [activeSetup, setActiveSetup] = useState<1 | 2>(() => initialDraft?.activeSetup ?? 1);
  const [op1Snapshot, setOp1Snapshot] = useState<SecondarySetupData | null>(
    () => initialDraft?.op1Snapshot ?? null
  );
  const [op2Setup, setOp2Setup] = useState<SecondarySetupData | null>(
    () => initialDraft?.op2Setup ?? null
  );
  const [backplotActive, setBackplotActive] = useState<boolean>(false);
  const [backplotText, setBackplotText] = useState<string>('');

  // Drag-and-Drop & Context Menu for Program Flow
  const [dragOpIdx, setDragOpIdx] = useUiState('dragOpIdx');
  const [dropTarget, setDropTarget] = useUiState('dropTarget');
  const [flowContextMenu, setFlowContextMenu] = useUiState('flowContextMenu');
  const [toolContextMenu, setToolContextMenu] = useUiState('toolContextMenu');

  // Turret Map, Approved Findings & Inspector Progressive Disclosure State
  const [turretMapOpenInTools, setTurretMapOpenInTools] = useUiState('turretMapOpenInTools');
  const [inspectorTurretOpen, setInspectorTurretOpen] = useUiState('inspectorTurretOpen');
  const [inspectorAdvancedOpen, setInspectorAdvancedOpen] = useUiState('inspectorAdvancedOpen');
  const [inspectorSectionTab, setInspectorSectionTab] = useUiState('inspectorSectionTab');
  const [inspectorHelpOpen, setInspectorHelpOpen] = useUiState('inspectorHelpOpen');
  const [showDroStrip, setShowDroStrip] = useUiState('showDroStrip');
  const [shortcutsOpen, setShortcutsOpen] = useUiState('shortcutsOpen');
  /** Open help topic id, or null when the Help panel is closed. */
  const [helpTopic, setHelpTopic] = useUiState('helpTopic');
  const openHelp = (topicId = 'getting-started') => {
    setShortcutsOpen(false);
    setHelpTopic(topicId);
  };
  const [aboutOpen, setAboutOpen] = useUiState('aboutOpen');
  const [showStartAtLaunch, setShowStartAtLaunch] = useState<boolean>(
    () => appStorage.getItem(START_PAGE_PREF_KEY) !== '0'
  );
  const [startPageOpen, setStartPageOpen] = useUiState('startPageOpen');
  const [recentFilePaths, setRecentFilePaths] = useState<string[]>([]);
  const [currentFile, setCurrentFile] = useState<CurrentProjectFile | null>(() =>
    window.alphaTurnDesktop ? (initialDraft?.currentFile ?? null) : null
  );
  const { confirm: confirmDialog, dialog: confirmDialogElement } = useConfirmDialog();
  const [cleanProjectSig, setCleanProjectSig] = useState<string | null>(
    () => initialDraft?.cleanProjectSig ?? null
  );
  const preMaxStateRef = useRef<{
    left: boolean;
    right: boolean;
    bottom: boolean;
    dro: boolean;
  } | null>(null);
  const [followSimGcode, setFollowSimGcode] = useUiState('followSimGcode');
  const [approvedWarningKeys, setApprovedWarningKeys] = useState<string[]>(() => {
    try {
      const raw = appStorage.getItem('turncam_approved_warnings_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
      }
    } catch {
      // Ignore storage read errors
    }
    return [];
  });
  const [showApprovedFindings, setShowApprovedFindings] = useUiState('showApprovedFindings');
  const resizeDragRef = useRef<{
    target: 'LEFT' | 'RIGHT' | 'BOTTOM' | 'TOOLS_LEFT';
    startCoord: number;
    startSize: number;
  } | null>(null);
  const [activeResizeTarget, setActiveResizeTarget] = useUiState('activeResizeTarget');

  const startSplitterDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    target: 'LEFT' | 'RIGHT' | 'BOTTOM' | 'TOOLS_LEFT',
    startCoord: number,
    startSize: number
  ) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    resizeDragRef.current = { target, startCoord, startSize };
    setActiveResizeTarget(target);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = target === 'BOTTOM' ? 'row-resize' : 'col-resize';
  };

  useEffect(() => {
    const applyDrag = (clientX: number, clientY: number) => {
      const drag = resizeDragRef.current;
      if (!drag) return;
      if (drag.target === 'LEFT') {
        const next = Math.max(
          210,
          Math.min(560, Math.round(drag.startSize + (clientX - drag.startCoord)))
        );
        setLeftPanelWidth(next);
      } else if (drag.target === 'TOOLS_LEFT') {
        const next = Math.max(
          300,
          Math.min(580, Math.round(drag.startSize + (clientX - drag.startCoord)))
        );
        setToolsLeftWidth(next);
      } else if (drag.target === 'RIGHT') {
        const next = Math.max(
          260,
          Math.min(640, Math.round(drag.startSize + (drag.startCoord - clientX)))
        );
        setRightPanelWidth(next);
      } else if (drag.target === 'BOTTOM') {
        const maxBottom = Math.max(160, window.innerHeight - 200);
        const next = Math.max(
          96,
          Math.min(maxBottom, Math.round(drag.startSize + (drag.startCoord - clientY)))
        );
        setBottomDockHeight(next);
      }
    };

    const stopDrag = () => {
      if (!resizeDragRef.current) return;
      resizeDragRef.current = null;
      setActiveResizeTarget(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!resizeDragRef.current) return;
      applyDrag(e.clientX, e.clientY);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!resizeDragRef.current) return;
      applyDrag(e.clientX, e.clientY);
    };

    const supportsPointer = typeof window !== 'undefined' && 'PointerEvent' in window;
    if (supportsPointer) {
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', stopDrag);
      window.addEventListener('pointercancel', stopDrag);
    } else {
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', stopDrag);
    }
    window.addEventListener('blur', stopDrag);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('blur', stopDrag);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

  // Tool Library Selection & Catalog Browser
  const [selectedToolId, setSelectedToolId] = useState<string>('t1');
  const [toolCatalogOpen, setToolCatalogOpen] = useUiState('toolCatalogOpen');
  const [toolholderEditorToolId, setToolholderEditorToolId] = useUiState('toolholderEditorToolId');

  // Simulation Playback State
  const [simPlaying, setSimPlaying] = useState<boolean>(false);
  const [simProgress, setSimProgress] = useState<number>(0);
  const [simSpeed, setSimSpeed] = useState<number>(1.0);
  const [manualGcodeOverride, setManualGcodeOverride] = useState<{
    lineIdx: number;
    simProgress: number;
  } | null>(null);
  const [copyBanner, setCopyBanner] = useUiState('copyBanner');

  // Saved Projects Library & Project Manager Modal State
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() => {
    try {
      const raw = appStorage.getItem('turncam_saved_projects_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Fallback
    }
    return [];
  });
  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    () => initialDraft?.activeProjectId ?? null
  );
  const [projectModalState, setProjectModalState] = useState<{
    open: boolean;
    tab: 'NEW' | 'SAVED' | 'BUILTIN' | 'BACKUPS';
  }>({ open: false, tab: 'NEW' });
  const [desktopMode] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean(window.alphaTurnDesktop)
  );
  const [recoveryBackups, setRecoveryBackups] = useState<RecoveryBackupSummary[]>([]);
  const [recoveryBackupError, setRecoveryBackupError] = useState<string | null>(null);
  const [dncMachines, setDncMachines] = useState<DncMachineProfile[]>(
    () => initialDraft?.dncMachines ?? []
  );
  const [dncModalOpen, setDncModalOpen] = useUiState('dncModalOpen');
  const [dncPorts, setDncPorts] = useState<DncSerialPortInfo[]>([]);
  const [dncPortsLoading, setDncPortsLoading] = useState(false);
  const [dncTransferProgress, setDncTransferProgress] = useState<DncTransferProgress | null>(null);
  const [dncTransferError, setDncTransferError] = useState<string | null>(null);
  const [dncTransferActive, setDncTransferActive] = useState(false);
  const [setupSheetOpen, setSetupSheetOpen] = useUiState('setupSheetOpen');
  const [wizardOpen, setWizardOpen] = useUiState('wizardOpen');
  const [customJawProfiles, setCustomJawProfiles] = useState<CustomJawProfile[]>(() => {
    try {
      const raw = appStorage.getItem('turncam_custom_jaws_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Fallback
    }
    return [];
  });
  const [customJawModalOpen, setCustomJawModalOpen] = useUiState('customJawModalOpen');
  const [softJawModalOpen, setSoftJawModalOpen] = useUiState('softJawModalOpen');
  const [jawPickMode, setJawPickMode] = useState<boolean>(false);
  const [pickedJawFeature3D, setPickedJawFeature3D] = useState<PickedJawFeature3D | null>(null);
  const prevViewBeforeJawPickRef = useRef<'3D' | '2D' | 'SPLIT'>('3D');
  const [customScriptTrusted, setCustomScriptTrusted] = useState<boolean>(
    () => initialDraft?.customScriptTrusted ?? true
  );
  const [dropSlug, setDropSlug] = useState<boolean>(false);
  const [hideSlug, setHideSlug] = useState<boolean>(false);

  const upsertCustomJawProfile = (profile: CustomJawProfile) => {
    if (!profile || !Array.isArray(profile.vertices) || profile.vertices.length < 3) return;
    const cloned: CustomJawProfile = {
      ...profile,
      vertices: profile.vertices.map((v) => ({ z: v.z, r: v.r })),
    };
    setCustomJawProfiles((prev) => {
      const exists = prev.some((p) => p.id === cloned.id);
      return exists ? prev.map((p) => (p.id === cloned.id ? cloned : p)) : [cloned, ...prev];
    });
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cadImportFile, setCadImportFile] = useState<File | null>(null);
  const [dxfImportDraft, setDxfImportDraft] = useState<{
    fileName: string;
    parsed: ReturnType<typeof parseDxfToProfileVertices>;
  } | null>(null);

  const units = postConfig.units || 'MM';
  const lenScale = units === 'INCH' ? 1 / 25.4 : 1;
  const uLen = lenUnitLabel(units);
  const uFeed = feedUnitLabel(units);
  const uCss = cssUnitLabel(units);

  const handleToggleUnits = (nextUnits: 'MM' | 'INCH') => {
    setPostConfig((prev) => {
      const targetCode = nextUnits === 'INCH' ? 'G20' : 'G21';
      const oldCode = nextUnits === 'INCH' ? /\bG21\b/g : /\bG20\b/g;
      const nextHeader = (prev.header || '').replace(oldCode, targetCode);
      return { ...prev, units: nextUnits, header: nextHeader };
    });
  };

  useEffect(() => {
    try {
      appStorage.setItem('turncam_tools_v2', JSON.stringify(tools));
    } catch {
      // Ignore quota errors
    }
  }, [tools]);

  useEffect(() => {
    try {
      appStorage.setItem('turncam_saved_projects_v1', JSON.stringify(savedProjects));
    } catch {
      // Ignore quota errors
    }
  }, [savedProjects]);

  useEffect(() => {
    try {
      appStorage.setItem('turncam_custom_jaws_v1', JSON.stringify(customJawProfiles));
    } catch {
      // Ignore quota errors
    }
  }, [customJawProfiles]);

  useEffect(() => {
    try {
      appStorage.setItem('alphaturn_active_post_v1', JSON.stringify(postConfig));
    } catch {
      // Ignore quota errors
    }
  }, [postConfig]);

  useEffect(() => {
    try {
      appStorage.setItem('alphaturn_user_posts_v1', JSON.stringify(userPosts));
    } catch {
      // Ignore quota errors
    }
  }, [userPosts]);

  // Debounced working-session draft auto-save + immediate flush on reload/hide
  const latestWorkingDraftRef = useRef<WorkingDraftSnapshot | null>(null);
  latestWorkingDraftRef.current = {
    version: 1,
    presetKey,
    activeProjectId,
    workspaceTab,
    centerViewMode,
    sketchTargetSide,
    flowSelection,
    stock,
    sketchModel,
    odProfile,
    idProfile,
    odContourName,
    idContourName,
    ops,
    activeSetup,
    op1Snapshot,
    op2Setup,
    dncMachines,
    cleanProjectSig,
    customScriptTrusted,
    currentFile,
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        if (latestWorkingDraftRef.current) {
          appStorage.setItem(
            WORKING_DRAFT_STORAGE_KEY,
            JSON.stringify(latestWorkingDraftRef.current)
          );
        }
      } catch {
        // Ignore quota errors
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    presetKey,
    activeProjectId,
    workspaceTab,
    centerViewMode,
    sketchTargetSide,
    flowSelection,
    stock,
    sketchModel,
    odProfile,
    idProfile,
    odContourName,
    idContourName,
    ops,
    activeSetup,
    op1Snapshot,
    op2Setup,
    dncMachines,
    cleanProjectSig,
    customScriptTrusted,
    currentFile,
  ]);

  useEffect(() => {
    const flushWorkingDraft = () => {
      try {
        if (latestWorkingDraftRef.current) {
          appStorage.setItem(
            WORKING_DRAFT_STORAGE_KEY,
            JSON.stringify(latestWorkingDraftRef.current)
          );
        }
      } catch {
        // Ignore quota errors
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushWorkingDraft();
      }
    };
    window.addEventListener('pagehide', flushWorkingDraft);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushWorkingDraft);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // Compile CAM Program
  const camResult = useMemo(
    () =>
      compileCamProgram(stock, odProfile, idProfile, ops, tools, postConfig, {
        skipCustomScript: !customScriptTrusted,
        programInfo: { appVersion: __APP_VERSION__ },
      }),
    [stock, odProfile, idProfile, ops, tools, postConfig, customScriptTrusted]
  );

  // External G-Code Backplotter (parses raw Fanuc/Haas/LinuxCNC .nc text when entered)
  const backplotResult = useMemo(() => {
    if (!backplotText.trim() && !backplotActive) return null;
    return backplotNcProgram(backplotText, stock, tools, postConfig);
  }, [backplotText, backplotActive, stock, tools, postConfig]);

  const effectiveResult = backplotActive && backplotResult ? backplotResult : camResult;

  // Filter segments & residual stock when "Only up to selected block" is checked (unless Backplot NC is active)
  const selectedBlockOpId =
    flowSelection.kind === 'BLOCK' ? flowSelection.opId : ops[ops.length - 1]?.id || null;

  const displayedSegments = useMemo(() => {
    if (backplotActive && backplotResult) {
      return backplotResult.segments;
    }
    if (!onlyUpToSelected || flowSelection.kind !== 'BLOCK') {
      return camResult.segments;
    }
    const targetIdx = ops.findIndex((o) => o.id === flowSelection.opId);
    if (targetIdx === -1) return camResult.segments;
    const allowedIds = new Set(ops.slice(0, targetIdx + 1).map((o) => o.id));
    return camResult.segments.filter((s) => allowedIds.has(s.opId));
  }, [backplotActive, backplotResult, camResult.segments, onlyUpToSelected, flowSelection, ops]);

  const totalDuration = useMemo(
    () =>
      displayedSegments.reduce(
        (acc, s) => acc + (Number.isFinite(s.duration) ? Math.max(0, s.duration) : 0),
        0
      ),
    [displayedSegments]
  );
  const cycleCalibration = shopSettings.calibrations.find(
    (row) => row.postKey === calibrationPostKey(postConfig)
  );
  const cycleTimeFactor = calibrationFactor(cycleCalibration);
  const estimatedDuration = totalDuration * cycleTimeFactor;

  const simProgressRef = useRef<number>(simProgress);
  simProgressRef.current = simProgress;

  // Precomputed Checkpointed Dexel Session (snapshots every 24 segments for O(1) 60 FPS scrubbing)
  const dexelSession = useMemo(() => {
    if (displayedSegments.length === 0) return null;
    return buildDexelCheckpointSession(
      stock,
      displayedSegments,
      tools,
      postConfig.turret || 'REAR'
    );
  }, [stock, displayedSegments, tools, postConfig.turret]);

  const displayedWorkpieceState = useMemo(() => {
    if (!dexelSession) return undefined;
    return evaluateDexelSession(dexelSession, simProgress);
  }, [dexelSession, simProgress]);

  const displayedResidualPoly = displayedWorkpieceState?.primaryPoly;
  const displayedMachinedPolys = displayedWorkpieceState?.polygons;
  const displayedResidualPolys = useMemo(() => {
    if (!displayedWorkpieceState) return undefined;
    return stock.setupNumber === 2 && hideSlug
      ? displayedWorkpieceState.polygons
      : [...displayedWorkpieceState.polygons, ...(displayedWorkpieceState.detachedPolygons ?? [])];
  }, [displayedWorkpieceState, stock.setupNumber, hideSlug]);

  const lastAutoSeekRef = useRef<{
    flowKey: string;
    segmentsRef: typeof displayedSegments;
    totalDuration: number;
  } | null>(null);
  const skipNextAutoSeekRef = useRef<boolean>(false);

  // Keep simulation at the beginning of the program on startup / fresh project load;
  // synchronize to the selected operation block when inspecting or editing parameters afterward.
  useEffect(() => {
    const flowKey =
      flowSelection.kind === 'BLOCK' ? `BLOCK:${flowSelection.opId}` : flowSelection.kind;
    const prev = lastAutoSeekRef.current;
    if (
      prev &&
      prev.flowKey === flowKey &&
      prev.segmentsRef === displayedSegments &&
      Object.is(prev.totalDuration, totalDuration)
    ) {
      return;
    }
    const isFirstMount = prev === null;
    lastAutoSeekRef.current = {
      flowKey,
      segmentsRef: displayedSegments,
      totalDuration,
    };

    if (isFirstMount || skipNextAutoSeekRef.current) {
      skipNextAutoSeekRef.current = false;
      setSimPlaying((p) => (p ? false : p));
      simProgressRef.current = 0;
      setSimProgress((p) => (Object.is(p, 0) ? p : 0));
      return;
    }

    setSimPlaying((p) => (p ? false : p));
    if (flowSelection.kind === 'BLOCK') {
      let targetIdx = -1;
      for (let i = 0; i < displayedSegments.length; i++) {
        if (
          displayedSegments[i].opId === flowSelection.opId &&
          displayedSegments[i].type !== 'RAPID'
        ) {
          targetIdx = i;
        }
      }
      if (targetIdx === -1) {
        for (let i = 0; i < displayedSegments.length; i++) {
          if (displayedSegments[i].opId === flowSelection.opId) {
            targetIdx = i;
          }
        }
      }
      if (targetIdx !== -1) {
        let acc = 0;
        for (let i = 0; i <= targetIdx; i++) {
          const d = displayedSegments[i].duration;
          if (Number.isFinite(d) && d > 0) acc += d;
        }
        simProgressRef.current = acc;
        setSimProgress((p) => (Object.is(p, acc) ? p : acc));
        return;
      }
    }
    simProgressRef.current = totalDuration;
    setSimProgress((p) => (Object.is(p, totalDuration) ? p : totalDuration));
  }, [displayedSegments, totalDuration, flowSelection]);

  // Simulation animation loop (pure state updates — never call setState inside another setState updater)
  useEffect(() => {
    if (!simPlaying) return;
    if (totalDuration <= 0) {
      setSimPlaying(false);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.max(0, (now - last) / 1000);
      last = now;
      const next = simProgressRef.current + dt * simSpeed * 2.5;
      if (next >= totalDuration) {
        simProgressRef.current = totalDuration;
        setSimProgress(totalDuration);
        setSimPlaying(false);
        return;
      }
      simProgressRef.current = next;
      setSimProgress(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [simPlaying, simSpeed, totalDuration]);

  const showNotification = (msg: string) => {
    setCopyBanner(msg);
    setTimeout(() => setCopyBanner(null), 2600);
  };
  useEffect(() => {
    if (shopSettingsError) setCopyBanner(shopSettingsError);
  }, [shopSettingsError, setCopyBanner]);

  const cloneOpsList = (list: CamOperation[]): CamOperation[] =>
    list.map((o) => ({
      ...o,
      customMoves: o.customMoves ? o.customMoves.map((m) => ({ ...m })) : undefined,
      customChain: o.customChain ? o.customChain.map((v) => ({ ...v })) : undefined,
      customChainPieceIds: o.customChainPieceIds ? [...o.customChainPieceIds] : undefined,
    }));

  const [historyOpen, setHistoryOpen] = useUiState('historyOpen');
  const historyDoc = useMemo<ProjectHistoryDoc>(
    () => ({ stock, odProfile, idProfile, sketchModel, ops, tools }),
    [stock, odProfile, idProfile, sketchModel, ops, tools]
  );
  const history = useDocumentHistory(historyDoc, {
    describe: describeProjectChange,
    // Sketch edits on the Contours tab have their own fine-grained undo; group them here.
    mergeAll: workspaceTab === 'CONTOURS',
    apply: (doc) => {
      setStock(doc.stock);
      setOdProfile(doc.odProfile);
      setIdProfile(doc.idProfile);
      setSketchModel(doc.sketchModel);
      setOps(doc.ops);
      setTools(doc.tools);
      syncSelectionAfterOpsReplace(doc.ops);
    },
  });
  const resetHistory = () => {
    history.reset();
    setSketchSessionKey((revision) => revision + 1);
  };
  const markHistoryBoundary = history.markBoundary;
  useEffect(() => {
    markHistoryBoundary();
  }, [workspaceTab, markHistoryBoundary]);

  /** Starts a new undo step for the next change (the change itself is recorded automatically). */
  const pushOpsHistory = (_snapshot?: CamOperation[]) => markHistoryBoundary();

  const syncSelectionAfterOpsReplace = (nextList: CamOperation[]) => {
    setFlowSelection((prevSel) => {
      if (prevSel.kind === 'BLOCK' && !nextList.some((o) => o.id === prevSel.opId)) {
        return nextList.length > 0 ? { kind: 'BLOCK', opId: nextList[0].id } : { kind: 'SETUP' };
      }
      return prevSel;
    });
  };

  const undoRedoRef = useRef({
    canUndo: false,
    canRedo: false,
    sketchActive: false,
    undo: () => {},
    redo: () => {},
  });
  undoRedoRef.current = {
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    sketchActive: workspaceTab === 'CONTOURS',
    undo: history.undo,
    redo: history.redo,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      // The sketch editor handles its own Ctrl+Z / Ctrl+Y.
      if (undoRedoRef.current.sketchActive) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active?.isContentEditable) {
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        if (undoRedoRef.current.canUndo) {
          e.preventDefault();
          undoRedoRef.current.undo();
        }
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        if (undoRedoRef.current.canRedo) {
          e.preventDefault();
          undoRedoRef.current.redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const cloneSecondarySetup = (setup: SecondarySetupData): SecondarySetupData => ({
    sourceDrawingSignature: setup.sourceDrawingSignature,
    sketchModel: cloneSketchModel(setup.sketchModel),
    stock: {
      ...setup.stock,
      customStockPoly: setup.stock.customStockPoly
        ? setup.stock.customStockPoly.map((p) => ({ ...p }))
        : undefined,
    },
    odProfile: setup.odProfile.map((v) => ({ ...v })),
    idProfile: setup.idProfile.map((v) => ({ ...v })),
    odContourName: setup.odContourName,
    idContourName: setup.idContourName,
    ops: cloneOpsList(setup.ops),
    postConfig: { ...setup.postConfig },
  });

  const captureActiveSetupSnapshot = (): SecondarySetupData => ({
    sketchModel: cloneSketchModel(sketchModel),
    stock: {
      ...stock,
      customStockPoly: stock.customStockPoly
        ? stock.customStockPoly.map((p) => ({ ...p }))
        : undefined,
    },
    odProfile: odProfile.map((v) => ({ ...v })),
    idProfile: idProfile.map((v) => ({ ...v })),
    odContourName,
    idContourName,
    ops: cloneOpsList(ops),
    postConfig: { ...postConfig },
  });

  const handleSwitchSetup = (targetSetup: 1 | 2) => {
    if (targetSetup === activeSetup) return;
    if (targetSetup === 2) {
      if (!op2Setup) return;
      const snap10 = captureActiveSetupSnapshot();
      setOp1Snapshot(snap10);
      const next20 = cloneSecondarySetup(op2Setup);
      setStock(next20.stock);
      if (next20.stock.customJawProfile) {
        upsertCustomJawProfile(next20.stock.customJawProfile);
      }
      setOdProfile(next20.odProfile);
      setIdProfile(next20.idProfile);
      setSketchModel(next20.sketchModel);
      setOdContourName(next20.odContourName || 'Op 20 Outside');
      setIdContourName(next20.idContourName || 'Op 20 Bore');
      setOps(next20.ops);
      setPostConfig(next20.postConfig);
      resetHistory();
      setBackplotActive(false);
      setActiveSetup(2);
      skipNextAutoSeekRef.current = true;
      setSimProgress(0);
      setFlowSelection(
        next20.ops.length > 0 ? { kind: 'BLOCK', opId: next20.ops[0].id } : { kind: 'SETUP' }
      );
    } else {
      if (!op1Snapshot) return;
      const snap20 = captureActiveSetupSnapshot();
      setOp2Setup({ ...snap20, sourceDrawingSignature: op2Setup?.sourceDrawingSignature });
      const next10 = cloneSecondarySetup(op1Snapshot);
      setStock(next10.stock);
      if (next10.stock.customJawProfile) {
        upsertCustomJawProfile(next10.stock.customJawProfile);
      }
      setOdProfile(next10.odProfile);
      setIdProfile(next10.idProfile);
      setSketchModel(next10.sketchModel);
      setOdContourName(next10.odContourName || 'Outside');
      setIdContourName(next10.idContourName || 'Inside Bore');
      setOps(next10.ops);
      setPostConfig(next10.postConfig);
      resetHistory();
      setBackplotActive(false);
      setActiveSetup(1);
      skipNextAutoSeekRef.current = true;
      setSimProgress(0);
      setFlowSelection(
        next10.ops.length > 0 ? { kind: 'BLOCK', opId: next10.ops[0].id } : { kind: 'SETUP' }
      );
    }
  };

  const primarySetupForRear = (): SecondarySetupData | null =>
    activeSetup === 1 ? captureActiveSetupSnapshot() : op1Snapshot;

  const buildRearFlipData = (sourceSetup: SecondarySetupData) => {
    const op10Compiled =
      activeSetup === 1
        ? camResult
        : compileCamProgram(
            sourceSetup.stock,
            sourceSetup.odProfile,
            sourceSetup.idProfile,
            sourceSetup.ops,
            tools,
            sourceSetup.postConfig,
            { skipCustomScript: !customScriptTrusted, programInfo: { appVersion: __APP_VERSION__ } }
          );
    const op10Dexel = buildDexelCheckpointSession(
      sourceSetup.stock,
      op10Compiled.segments,
      tools,
      sourceSetup.postConfig.turret || 'REAR'
    );
    const finalPolygons = [
      ...op10Dexel.finalResult.polygons,
      ...(op10Dexel.finalResult.detachedPolygons ?? []),
    ];
    const flipped = buildFlippedOp20StockAndProfile(sourceSetup.stock, finalPolygons);
    const rearDatum = flippedRearDatum(
      sourceSetup.stock,
      finalPolygons,
      flipped.stock.faceAllow
    );
    return { flipped, rearDatum, sourceDrawingSignature: setupDrawingSignature(sourceSetup) };
  };

  const prepareRearGripSelection = (): RearGripPreparation | null => {
    const sourceSetup = primarySetupForRear();
    if (!sourceSetup) {
      showNotification('Switch to the front setup before selecting a rear grip.');
      return null;
    }
    const { flipped, rearDatum, sourceDrawingSignature } = buildRearFlipData(sourceSetup);
    return { sourceSetup, stock: flipped.stock, rearDatum, sourceDrawingSignature };
  };

  const handleCreateRearSetup = (prepared: RearGripPreparation, feature: RearGripFeature) => {
    if (op2Setup) throw new Error('A rear setup already exists. Close this dialog and refresh it instead.');
    if (JSON.stringify(primarySetupForRear()) !== JSON.stringify(prepared.sourceSetup)) {
      throw new Error('The front setup changed. Close this dialog and select the grip again.');
    }
    const { sourceSetup, rearDatum, sourceDrawingSignature } = prepared;
    const rearStock = buildRearGripStock(prepared.stock, feature);
    if (rearStock.customJawProfile) upsertCustomJawProfile(rearStock.customJawProfile);
    setOp1Snapshot(sourceSetup);
    const mat = WORK_MATERIALS.find((m) => m.id === rearStock.materialId) || WORK_MATERIALS[0];
    const newOd20 = flipProfile(sourceSetup.odProfile, rearDatum);
    const newId20 = flipProfile(sourceSetup.idProfile, rearDatum);
    const roughTool = tools.find((t) => t.category === 'OD_TURN') || tools[0];

    // Only face the rear end automatically; OD/ID rear cuts are added by the user.
    const newOps20: CamOperation[] = [
      {
        id: 'op20_face_1',
        enabled: true,
        type: 'FACE',
        name: 'Op 20 Face Back Stock to Z0',
        toolId: roughTool?.id || 't1',
        spindleMode: 'CSS',
        maxRpm: 2600,
        coolant: 'FLOOD',
        docZ: 0.75,
        startZ: rearStock.faceAllow,
        endZ: 0,
        startDia: rearStock.od,
        targetDia: rearStock.id || 0,
        overtravelMm: 1.6,
      },
    ];

    const baseProgNum = sourceSetup.postConfig.progNum || 'O1001';
    const nextProgNum = /^O\d+$/i.test(baseProgNum)
      ? `O${Number(baseProgNum.slice(1)) + 10}`
      : `${baseProgNum}_OP20`;
    const newPost20: PostConfig = {
      ...sourceSetup.postConfig,
      progNum: nextProgNum,
    };

    const createdOp20: SecondarySetupData = {
      sourceDrawingSignature,
      sketchModel: sourceSetup.sketchModel
        ? flipSketchModel(sourceSetup.sketchModel, rearDatum) : undefined,
      stock: rearStock,
      odProfile: newOd20,
      idProfile: newId20,
      odContourName: 'Op 20 Rear Outside',
      idContourName: 'Op 20 Rear Bore',
      ops: applyCuttingData(newOps20, mat, tools, shopSettings.cuttingData),
      postConfig: newPost20,
    };

    setOp2Setup(createdOp20);
    setStock(createdOp20.stock);
    setOdProfile(createdOp20.odProfile);
    setIdProfile(createdOp20.idProfile);
    setSketchModel(createdOp20.sketchModel);
    setOdContourName(createdOp20.odContourName || 'Op 20 Rear Outside');
    setIdContourName(createdOp20.idContourName || 'Op 20 Rear Bore');
    setOps(createdOp20.ops);
    setPostConfig(createdOp20.postConfig);
    resetHistory();
    setBackplotActive(false);
    setActiveSetup(2);
    skipNextAutoSeekRef.current = true;
    setSimProgress(0);
    setFlowSelection({ kind: 'BLOCK', opId: newOps20[0].id });
    showNotification(
      `Created rear setup from the current front drawing (${rearStock.workOffset})`
    );
  };

  const handleRefreshRearStockAndJaws = (prepared: RearGripPreparation, feature: RearGripFeature) => {
    if (!op2Setup) throw new Error('The rear setup no longer exists. Close this dialog and try again.');
    if (JSON.stringify(primarySetupForRear()) !== JSON.stringify(prepared.sourceSetup)) {
      throw new Error('The front setup changed. Close this dialog and select the grip again.');
    }
    const rearStock = buildRearGripStock(prepared.stock, feature);
    if (rearStock.customJawProfile) upsertCustomJawProfile(rearStock.customJawProfile);
    const updatedOp20 = {
      ...cloneSecondarySetup(op2Setup),
      stock: {
        ...rearStock,
        projectTitle: op2Setup.stock.projectTitle || prepared.sourceSetup.stock.projectTitle,
      },
    };
    setOp2Setup(updatedOp20);
    if (activeSetup === 2) {
      setStock(updatedOp20.stock);
      skipNextAutoSeekRef.current = true;
      setSimProgress(0);
    }
    showNotification('Refreshed rear blank and jaws only; the rear drawing and operations were kept.');
  };

  const prepareRearDrawingUpdate = (): RearDrawingUpdatePreview | null => {
    if (!op2Setup) return null;
    const sourceSetup = primarySetupForRear();
    if (!sourceSetup) return null;
    const { rearDatum, sourceDrawingSignature } = buildRearFlipData(sourceSetup);
    return {
      sourceDrawingSignature,
      odProfile: flipProfile(sourceSetup.odProfile, rearDatum),
      idProfile: flipProfile(sourceSetup.idProfile, rearDatum),
      sketchModel: sourceSetup.sketchModel
        ? flipSketchModel(sourceSetup.sketchModel, rearDatum)
        : undefined,
    };
  };

  const applyRearDrawingUpdate = (preview: RearDrawingUpdatePreview) => {
    if (!op2Setup) return;
    const updatedOp20: SecondarySetupData = {
      ...cloneSecondarySetup(op2Setup),
      sourceDrawingSignature: preview.sourceDrawingSignature,
      odProfile: preview.odProfile.map((vertex) => ({ ...vertex })),
      idProfile: preview.idProfile.map((vertex) => ({ ...vertex })),
      sketchModel: cloneSketchModel(preview.sketchModel),
    };
    setOp2Setup(updatedOp20);
    if (activeSetup === 2) {
      setOdProfile(updatedOp20.odProfile);
      setIdProfile(updatedOp20.idProfile);
      setSketchModel(updatedOp20.sketchModel);
      setSketchSessionKey((revision) => revision + 1);
      resetHistory();
    }
    showNotification(
      'Updated the rear drawing from the front setup. Rear operations and chains were kept; review their geometry before posting.'
    );
  };

  const rearDrawingSource =
    activeSetup === 1
      ? { odProfile, idProfile, sketchModel }
      : op1Snapshot;
  const rearDrawingStatus: 'current' | 'changed' | 'unknown' | 'none' = !op2Setup
    ? 'none'
    : !rearDrawingSource || !op2Setup.sourceDrawingSignature
      ? 'unknown'
      : op2Setup.sourceDrawingSignature ===
          frontDrawingSignature(
            rearDrawingSource.odProfile,
            rearDrawingSource.idProfile,
            rearDrawingSource.sketchModel
          )
        ? 'current'
        : 'changed';

  const handleLoadPreset = (key: string) => {
    const p = PART_PRESETS[key];
    if (!p) return;
    setActiveProjectId(null);
    setPresetKey(key);
    setActiveSetup(1);
    setOp1Snapshot(null);
    setOp2Setup(null);
    setDncMachines([]);
    setBackplotActive(false);
    setStock({ ...p.stock });
    setOdProfile(p.odProfile.map((v) => ({ ...v })));
    setIdProfile(p.idProfile.map((v) => ({ ...v })));
    setSketchModel(undefined);
    setOdContourName('Outside');
    setIdContourName('Inside Bore');
    setOps(p.ops.map((o) => ({ ...o })));
    resetHistory();
    setApprovedWarningKeys([]);
    setShowApprovedFindings(false);
    setCustomScriptTrusted(true);
    skipNextAutoSeekRef.current = true;
    setSimProgress(0);
    setFlowSelection({ kind: 'BLOCK', opId: p.ops[0]?.id || 'op1' });
    setCleanProjectSig(null);
    setCurrentFile(null);
    showNotification(`Opened built-in project "${p.name}"`);
  };

  const handleLoadSavedProject = (proj: SavedProject) => {
    setActiveProjectId(proj.id);
    setActiveSetup(1);
    setOp1Snapshot(null);
    setOp2Setup(proj.op2Setup ? cloneSecondarySetup(proj.op2Setup) : null);
    setDncMachines(parseDncMachineProfiles(proj.dncMachines));
    if (proj.op2Setup?.stock?.customJawProfile) {
      upsertCustomJawProfile(proj.op2Setup.stock.customJawProfile);
    }
    setBackplotActive(false);
    setStock({ ...proj.stock });
    if (proj.stock?.customJawProfile) {
      upsertCustomJawProfile(proj.stock.customJawProfile);
    }
    setOdProfile(proj.odProfile.map((v) => ({ ...v })));
    setIdProfile(proj.idProfile.map((v) => ({ ...v })));
    setSketchModel(cloneSketchModel(proj.sketchModel));
    setOdContourName(proj.odContourName || 'Outside');
    setIdContourName(proj.idContourName || 'Inside Bore');
    setOps(cloneOpsList(proj.ops));
    resetHistory();
    setApprovedWarningKeys(
      Array.isArray(proj.approvedWarningKeys) ? [...proj.approvedWarningKeys] : []
    );
    setShowApprovedFindings(false);
    if (Array.isArray(proj.tools) && proj.tools.length > 0) {
      const nextTools = proj.tools.map((t) => ({ ...t }));
      setTools(nextTools);
      if (!nextTools.some((t) => t.id === selectedToolId)) {
        setSelectedToolId(nextTools[0].id);
      }
    }
    if (proj.postConfig) {
      setPostConfig({ ...proj.postConfig });
      setCustomScriptTrusted(isTrustedShippedScript(proj.postConfig.script || ''));
    } else {
      setCustomScriptTrusted(true);
    }
    skipNextAutoSeekRef.current = true;
    setSimProgress(0);
    setFlowSelection({
      kind: proj.ops.length > 0 ? 'BLOCK' : 'SETUP',
      opId: proj.ops[0]?.id || 'op1',
    } as FlowSelection);
    setCleanProjectSig(null);
    setCurrentFile(null);
    showNotification(`Opened project "${proj.name}"`);
  };

  const handleSaveCurrentProject = (asNewName?: string) => {
    const nowIso = new Date().toISOString();
    const baseOp10 = activeSetup === 2 && op1Snapshot ? op1Snapshot : captureActiveSetupSnapshot();
    const currentOp20 =
      activeSetup === 2
        ? {
            ...captureActiveSetupSnapshot(),
            sourceDrawingSignature: op2Setup?.sourceDrawingSignature,
          }
        : op2Setup
          ? cloneSecondarySetup(op2Setup)
          : undefined;

    const targetName = (
      asNewName ||
      baseOp10.stock.projectTitle ||
      stock.projectTitle ||
      'Untitled Project'
    ).trim();
    const updatedPrimaryStock: StockConfig = { ...baseOp10.stock, projectTitle: targetName };
    if (activeSetup === 1) {
      setStock(updatedPrimaryStock);
    } else if (op1Snapshot) {
      setOp1Snapshot({ ...op1Snapshot, stock: updatedPrimaryStock });
    }
    if (activeSetup === 2 && currentOp20) {
      setOp2Setup(currentOp20);
    }

    const toolsSnapshot = tools.map((t) => ({ ...t }));

    if (!asNewName && activeProjectId && savedProjects.some((p) => p.id === activeProjectId)) {
      setSavedProjects((prev) =>
        prev.map((p) =>
          p.id === activeProjectId
            ? {
                ...p,
                name: targetName,
                updatedAt: nowIso,
                stock: updatedPrimaryStock,
                odProfile: baseOp10.odProfile.map((v) => ({ ...v })),
                idProfile: baseOp10.idProfile.map((v) => ({ ...v })),
                sketchModel: cloneSketchModel(baseOp10.sketchModel),
                odContourName: baseOp10.odContourName,
                idContourName: baseOp10.idContourName,
                ops: cloneOpsList(baseOp10.ops),
                tools: toolsSnapshot,
                postConfig: { ...baseOp10.postConfig },
                approvedWarningKeys: [...approvedWarningKeys],
                op2Setup: currentOp20,
                dncMachines: dncMachines.map((machine) => ({ ...machine })),
              }
            : p
        )
      );
      setCleanProjectSig(null);
      showNotification(`Saved changes to "${targetName}"`);
    } else {
      const newId = `proj_${Date.now().toString(36)}`;
      const newProj: SavedProject = {
        id: newId,
        name: targetName,
        updatedAt: nowIso,
        stock: updatedPrimaryStock,
        odProfile: baseOp10.odProfile.map((v) => ({ ...v })),
        idProfile: baseOp10.idProfile.map((v) => ({ ...v })),
        sketchModel: cloneSketchModel(baseOp10.sketchModel),
        odContourName: baseOp10.odContourName,
        idContourName: baseOp10.idContourName,
        ops: cloneOpsList(baseOp10.ops),
        tools: toolsSnapshot,
        postConfig: { ...baseOp10.postConfig },
        approvedWarningKeys: [...approvedWarningKeys],
        op2Setup: currentOp20,
        dncMachines: dncMachines.map((machine) => ({ ...machine })),
      };
      setSavedProjects((prev) => [newProj, ...prev]);
      setActiveProjectId(newId);
      setCleanProjectSig(null);
      showNotification(`Saved project "${targetName}" to library`);
    }
  };

  const handleCreateNewProject = (params: {
    projectTitle: string;
    progNum: string;
    template: NewProjectTemplate;
    materialId: string;
    od: number;
    id: number;
    length: number;
    stickout: number;
    faceAllow: number;
  }) => {
    const nowIso = new Date().toISOString();
    const newId = `proj_${Date.now().toString(36)}`;
    const mat = WORK_MATERIALS.find((m) => m.id === params.materialId) || WORK_MATERIALS[0];

    let newStock: StockConfig;
    let newOd: ProfileVertex[];
    let newIdProfile: ProfileVertex[];
    let newOps: CamOperation[];
    const newDncMachines =
      params.template === 'CLONE_CURRENT' ? dncMachines.map((machine) => ({ ...machine })) : [];
    const newPost: PostConfig = {
      ...postConfig,
      progNum: params.progNum,
    };

    if (params.template === 'CLONE_CURRENT') {
      newStock = { ...stock, projectTitle: params.projectTitle };
      newOd = odProfile.map((v) => ({ ...v }));
      newIdProfile = idProfile.map((v) => ({ ...v }));
      newOps = ops.map((o) => ({ ...o }));
    } else {
      newStock = {
        ...PART_PRESETS.stepped_shaft.stock,
        projectTitle: params.projectTitle,
        materialId: mat.id,
        matFactor: mat.matFactor,
        od: params.od,
        id: params.id,
        length: params.length,
        stickout: params.stickout,
        faceAllow: params.faceAllow,
        safeRadiusMm: Math.round(params.od * 0.5 + 15),
        changeRadiusMm: Math.round(params.od * 0.5 + 45),
      };

      const turnLength = Math.max(15, Math.round(params.stickout - 15));
      const stepDia1 = Math.max(12, Math.round(params.od * 0.65));
      const stepDia2 = Math.max(16, Math.round(params.od * 0.88));

      if (params.template === 'BLANK') {
        newOd = [
          { type: 'LINE', x: stepDia2, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.0 },
          { type: 'LINE', x: stepDia2, z: -turnLength, arcR: 0, corner: 'NONE', cr: 0 },
          { type: 'LINE', x: params.od, z: -turnLength, arcR: 0, corner: 'NONE', cr: 0 },
        ];
        newIdProfile = [];
        newOps = [
          {
            id: 'op_face_1',
            enabled: true,
            type: 'FACE',
            name: 'Face Front Stock Z0',
            toolId: tools[0]?.id || 't1',
            spindleMode: 'CSS',
            maxRpm: 2800,
            coolant: 'FLOOD',
            docZ: 1.0,
            startZ: params.faceAllow,
            endZ: 0,
            startDia: params.od,
            targetDia: params.id,
            overtravelMm: 1.6,
          },
        ];
      } else if (params.template === 'OD_SHAFT') {
        const midZ = -Math.round(turnLength * 0.45);
        newOd = [
          { type: 'LINE', x: stepDia1, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.5 },
          { type: 'LINE', x: stepDia1, z: midZ, arcR: 0, corner: 'RADIUS', cr: 2.0 },
          { type: 'LINE', x: stepDia2, z: midZ, arcR: 0, corner: 'CHAMFER', cr: 1.0 },
          { type: 'LINE', x: stepDia2, z: -turnLength, arcR: 0, corner: 'NONE', cr: 0 },
          { type: 'LINE', x: params.od, z: -turnLength, arcR: 0, corner: 'NONE', cr: 0 },
        ];
        newIdProfile = [];
        newOps = [
          {
            id: 'op_face_1',
            enabled: true,
            type: 'FACE',
            name: 'Face Front Stock Z0',
            toolId: tools[0]?.id || 't1',
            spindleMode: 'CSS',
            maxRpm: 2800,
            coolant: 'FLOOD',
            docZ: 1.0,
            startZ: params.faceAllow,
            endZ: 0,
            startDia: params.od,
            targetDia: 0,
            overtravelMm: 1.6,
          },
          {
            id: 'op_rough_1',
            enabled: true,
            type: 'OD_ROUGH',
            name: 'OD Roughing G71',
            toolId: tools[0]?.id || 't1',
            side: 'OUTSIDE',
            spindleMode: 'CSS',
            maxRpm: 2600,
            coolant: 'FLOOD',
            doc: 2.0,
            allowX: 0.4,
            allowZ: 0.15,
            retract: 1.0,
            roughStyle: 'standard',
          },
          {
            id: 'op_fin_1',
            enabled: true,
            type: 'OD_FINISH',
            name: 'OD Finishing G70',
            toolId: tools[1]?.id || tools[0]?.id || 't2',
            side: 'OUTSIDE',
            spindleMode: 'CSS',
            maxRpm: 3200,
            coolant: 'FLOOD',
            tnrComp: 'G42',
          },
        ];
      } else {
        // BORED_SLEEVE
        const boreFinishDia = Math.max(20, params.id > 0 ? params.id + 8 : 30);
        newOd = [
          { type: 'LINE', x: stepDia2, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.5 },
          { type: 'LINE', x: stepDia2, z: -turnLength, arcR: 0, corner: 'NONE', cr: 0 },
          { type: 'LINE', x: params.od, z: -turnLength, arcR: 0, corner: 'NONE', cr: 0 },
        ];
        newIdProfile = [
          { type: 'LINE', x: boreFinishDia + 4, z: 0, arcR: 0, corner: 'CHAMFER', cr: 1.0 },
          {
            type: 'LINE',
            x: boreFinishDia,
            z: -Math.round(turnLength * 0.7),
            arcR: 0,
            corner: 'NONE',
            cr: 0,
          },
        ];
        const boreTool = tools.find((t) => t.category === 'ID_BORE') || tools[0];
        newOps = [
          {
            id: 'op_face_1',
            enabled: true,
            type: 'FACE',
            name: 'Face Front Stock Z0',
            toolId: tools[0]?.id || 't1',
            spindleMode: 'CSS',
            maxRpm: 2800,
            coolant: 'FLOOD',
            docZ: 1.0,
            startZ: params.faceAllow,
            endZ: 0,
            startDia: params.od,
            targetDia: params.id,
            overtravelMm: 1.6,
          },
          {
            id: 'op_rough_1',
            enabled: true,
            type: 'OD_ROUGH',
            name: 'OD Roughing G71',
            toolId: tools[0]?.id || 't1',
            side: 'OUTSIDE',
            spindleMode: 'CSS',
            maxRpm: 2600,
            coolant: 'FLOOD',
            doc: 2.0,
            allowX: 0.4,
            allowZ: 0.15,
            retract: 1.0,
            roughStyle: 'standard',
          },
          {
            id: 'op_id_rough_1',
            enabled: true,
            type: 'ID_ROUGH',
            name: 'ID Bore Roughing',
            toolId: boreTool?.id || 't5',
            side: 'INSIDE',
            spindleMode: 'CSS',
            maxRpm: 2200,
            coolant: 'FLOOD',
            doc: 1.2,
            allowX: 0.2,
            allowZ: 0.1,
            pilotDia: Math.max(16, params.id || 20),
          },
        ];
      }
    }

    newOps = applyCuttingData(newOps, mat, tools, shopSettings.cuttingData);
    const newProj: SavedProject = {
      id: newId,
      name: params.projectTitle,
      updatedAt: nowIso,
      stock: newStock,
      odProfile: newOd,
      idProfile: newIdProfile,
      odContourName: 'Outside',
      idContourName: 'Inside Bore',
      ops: newOps,
      tools: tools.map((t) => ({ ...t })),
      postConfig: newPost,
      dncMachines: newDncMachines,
    };

    setSavedProjects((prev) => [newProj, ...prev]);
    setActiveProjectId(newId);
    setActiveSetup(1);
    setOp1Snapshot(null);
    setOp2Setup(null);
    setDncMachines(newDncMachines);
    setBackplotActive(false);
    setStock(newStock);
    setOdProfile(newOd);
    setIdProfile(newIdProfile);
    setSketchModel(undefined);
    setOdContourName('Outside');
    setIdContourName('Inside Bore');
    setOps(newOps);
    resetHistory();
    setApprovedWarningKeys([]);
    setShowApprovedFindings(false);
    setPostConfig(newPost);
    skipNextAutoSeekRef.current = true;
    setSimProgress(0);
    setFlowSelection({ kind: 'SETUP' });
    setCleanProjectSig(null);
    setCurrentFile(null);
    showNotification(`Created & saved project "${params.projectTitle}"`);
  };

  const handleApplyWizard = (payload: WizardBuildPayload) => {
    const nextDncMachines = payload.dncMachine ? [structuredClone(payload.dncMachine)] : [];
    const nextTools =
      payload.tools && payload.tools.length > 0
        ? payload.tools.map((t) => ({ ...t }))
        : tools.map((t) => ({ ...t }));
    setTools(nextTools);
    if (!nextTools.some((t) => t.id === selectedToolId)) {
      setSelectedToolId(nextTools[0]?.id || 't1');
    }
    setActiveSetup(1);
    setOp1Snapshot(null);
    setOp2Setup(null);
    setDncMachines(nextDncMachines);
    setBackplotActive(false);
    setStock(payload.stock);
    if (payload.stock?.customJawProfile) {
      upsertCustomJawProfile(payload.stock.customJawProfile);
    }
    setOdProfile(payload.odProfile);
    setIdProfile(payload.idProfile);
    setSketchModel(undefined);
    setOdContourName('Outside');
    setIdContourName('Inside Bore');
    setOps(payload.ops);
    resetHistory();
    setApprovedWarningKeys([]);
    setShowApprovedFindings(false);
    setPostConfig(payload.postConfig);
    setCustomScriptTrusted(true);
    skipNextAutoSeekRef.current = true;
    setSimProgress(0);
    setWorkspaceTab('FLOW');
    setCurrentFile(null);
    setFlowSelection(
      payload.ops[0] ? { kind: 'BLOCK', opId: payload.ops[0].id } : { kind: 'SETUP' }
    );

    if (payload.saveToLibrary) {
      const newId = `proj_${Date.now().toString(36)}`;
      const newProj: SavedProject = {
        id: newId,
        name: payload.stock.projectTitle,
        updatedAt: new Date().toISOString(),
        stock: { ...payload.stock },
        odProfile: payload.odProfile.map((v) => ({ ...v })),
        idProfile: payload.idProfile.map((v) => ({ ...v })),
        odContourName: 'Outside',
        idContourName: 'Inside Bore',
        ops: cloneOpsList(payload.ops),
        tools: nextTools.map((t) => ({ ...t })),
        postConfig: { ...payload.postConfig },
        dncMachines: nextDncMachines.map((machine) => ({ ...machine })),
      };
      setSavedProjects((prev) => [newProj, ...prev]);
      setActiveProjectId(newId);
      setCleanProjectSig(null);
    } else {
      setActiveProjectId(null);
    }
    showNotification(`Built "${payload.stock.projectTitle}" with ${payload.ops.length} operations`);
  };

  const handleDuplicateSavedProject = (proj: SavedProject) => {
    const copyId = `proj_${Date.now().toString(36)}`;
    const copyName = `${proj.name} (Copy)`;
    const copyProj: SavedProject = {
      ...proj,
      id: copyId,
      name: copyName,
      updatedAt: new Date().toISOString(),
      stock: { ...proj.stock, projectTitle: copyName },
      odProfile: proj.odProfile.map((v) => ({ ...v })),
      idProfile: proj.idProfile.map((v) => ({ ...v })),
      sketchModel: cloneSketchModel(proj.sketchModel),
      ops: cloneOpsList(proj.ops),
      tools: (proj.tools && proj.tools.length > 0 ? proj.tools : tools).map((t) => ({ ...t })),
      postConfig: { ...proj.postConfig },
      op2Setup: proj.op2Setup ? cloneSecondarySetup(proj.op2Setup) : undefined,
      dncMachines: parseDncMachineProfiles(proj.dncMachines).map((machine) => ({ ...machine })),
    };
    setSavedProjects((prev) => [copyProj, ...prev]);
    showNotification(`Duplicated "${copyName}"`);
  };

  const handleDeleteSavedProject = (id: string) => {
    setSavedProjects((prev) => prev.filter((p) => p.id !== id));
    if (activeProjectId === id) {
      setActiveProjectId(null);
    }
    showNotification('Removed project from library');
  };

  const handleExportSavedProjectFile = (proj: SavedProject) => {
    const payload = serializeProjectFile({
      stock: proj.stock,
      odProfile: proj.odProfile,
      idProfile: proj.idProfile,
      sketchModel: cloneSketchModel(proj.sketchModel),
      odContourName: proj.odContourName,
      idContourName: proj.idContourName,
      ops: proj.ops,
      tools: proj.tools && proj.tools.length > 0 ? proj.tools : tools,
      postConfig: proj.postConfig,
      approvedWarningKeys: proj.approvedWarningKeys ?? [],
      op2Setup: proj.op2Setup,
      dncMachines: proj.dncMachines ?? [],
    });
    void exportProjectFileCopy(payload, defaultProjectFileName(proj.name));
  };

  const handleTogglePlay = useCallback(() => {
    setSimPlaying((playing) => {
      if (!playing && simProgressRef.current >= totalDuration - 0.001) {
        simProgressRef.current = 0;
        setSimProgress(0);
      }
      return !playing;
    });
  }, [totalDuration]);

  const handleResetSim = useCallback(() => {
    setSimPlaying(false);
    simProgressRef.current = 0;
    setSimProgress(0);
  }, []);

  const handleScrubSim = useCallback((p: number) => {
    setSimPlaying(false);
    simProgressRef.current = p;
    setSimProgress(p);
  }, []);

  const handleToggleDropSlug = useCallback(() => {
    setDropSlug((v) => !v);
  }, []);
  const handleToggleHideSlug = useCallback(() => {
    setHideSlug((v) => !v);
  }, []);

  const handleToggleDroStrip = useCallback(() => {
    setShowDroStrip((v) => !v);
  }, []);

  const handlePickJawFeature3D = useCallback((feat: PickedJawFeature3D) => {
    setPickedJawFeature3D(feat);
    setJawPickMode(false);
    setCenterViewMode(prevViewBeforeJawPickRef.current);
    setSoftJawModalOpen(true);
  }, []);

  const handleCancelJawPick3D = useCallback(() => {
    setJawPickMode(false);
    setCenterViewMode(prevViewBeforeJawPickRef.current);
    setSoftJawModalOpen(true);
  }, []);

  const handleStepSegment = useCallback(
    (dir: 1 | -1) => {
      setSimPlaying(false);
      if (displayedSegments.length === 0) return;
      const curProg = simProgressRef.current;
      let curSegIdx = displayedSegments.length - 1;
      if (totalDuration > 0) {
        let runAcc = 0;
        for (let i = 0; i < displayedSegments.length; i++) {
          if (
            curProg <= runAcc + displayedSegments[i].duration + 1e-7 ||
            i === displayedSegments.length - 1
          ) {
            curSegIdx = i;
            break;
          }
          runAcc += displayedSegments[i].duration;
        }
      }
      const nextIdx = Math.max(0, Math.min(displayedSegments.length - 1, curSegIdx + dir));
      let acc = 0;
      for (let i = 0; i <= nextIdx; i++) acc += displayedSegments[i].duration;
      setManualGcodeOverride(null);
      simProgressRef.current = acc;
      setSimProgress(acc);
    },
    [displayedSegments, totalDuration]
  );

  const handleJumpToGcodeLine = useCallback(
    (lineIdx: number) => {
      const line = effectiveResult.lines[lineIdx];
      if (!line) return;
      if (line.segIdx !== null && displayedSegments[line.segIdx]) {
        setSimPlaying(false);
        let acc = 0;
        for (let i = 0; i <= line.segIdx; i++) {
          if (displayedSegments[i]) acc += displayedSegments[i].duration;
        }
        setManualGcodeOverride({ lineIdx, simProgress: acc });
        setSimProgress(acc);
      } else {
        setManualGcodeOverride({ lineIdx, simProgress });
      }
    },
    [effectiveResult.lines, displayedSegments, simProgress]
  );

  const handleAddBlock = (type: OperationType) => {
    const newId = `op_${Date.now().toString().slice(-4)}`;
    const mat = WORK_MATERIALS.find((m) => m.id === stock.materialId) || WORK_MATERIALS[0];
    const defaultTool =
      type === 'ID_THREAD'
        ? tools.find((t) => t.category === 'ID_BORE' && t.shape === 'TH')?.id ||
          tools.find((t) => t.category === 'ID_BORE')?.id ||
          't10'
        : type === 'ID_GROOVE'
          ? tools.find((t) => t.category === 'ID_BORE' && t.shape === 'G')?.id ||
            tools.find((t) => t.category === 'ID_BORE')?.id ||
            't11'
          : type === 'FACE_GROOVE'
            ? tools.find((t) => t.category === 'FACE_GROOVE')?.id ||
              tools.find((t) => t.category === 'GROOVE')?.id ||
              't12'
            : type === 'ID_ROUGH' || type === 'ID_FINISH'
              ? tools.find((t) => t.category === 'ID_BORE' && t.shape !== 'TH' && t.shape !== 'G')
                  ?.id ||
                tools.find((t) => t.category === 'ID_BORE')?.id ||
                't7'
              : type === 'OD_RADIAL_ROUGH'
                ? tools.find(
                    (t) => t.category === 'GROOVE' && !t.name.toLowerCase().includes('part')
                  )?.id ||
                  tools.find((t) => t.category === 'GROOVE')?.id ||
                  't4'
                : type === 'OD_GROOVE'
                  ? tools.find((t) => t.category === 'GROOVE')?.id || 't4'
                  : type === 'PART_OFF'
                    ? tools.find(
                        (t) =>
                          t.id === 't9' ||
                          (t.category === 'GROOVE' && t.name.toLowerCase().includes('part'))
                      )?.id ||
                      tools.find((t) => t.category === 'GROOVE')?.id ||
                      't9'
                    : type === 'OD_THREAD'
                      ? tools.find((t) => t.category === 'THREAD')?.id || 't5'
                      : type === 'CENTER_DRILL'
                        ? tools.find(
                            (t) =>
                              t.category === 'DRILL' &&
                              (t.centerDrillPilotDia !== undefined ||
                                t.name.toLowerCase().includes('center') ||
                                t.insert.toLowerCase().includes('center'))
                          )?.id ||
                          tools.find((t) => t.category === 'DRILL')?.id ||
                          't13'
                        : type === 'DRILL'
                          ? tools.find(
                              (t) =>
                                t.category === 'DRILL' &&
                                !t.centerDrillPilotDia &&
                                t.drillType !== 'TAP'
                            )?.id ||
                            tools.find((t) => t.category === 'DRILL')?.id ||
                            't6'
                          : type === 'TAP'
                            ? tools.find((t) => t.drillType === 'TAP')?.id ||
                              tools.find((t) => t.category === 'DRILL')?.id ||
                              't15'
                            : type === 'OD_FINISH'
                              ? tools.find((t) => t.category === 'OD_TURN' && t.shape === 'V')
                                  ?.id ||
                                tools.find((t) => t.category === 'OD_TURN')?.id ||
                                't2'
                              : tools.find((t) => t.category === 'OD_TURN')?.id ||
                                tools[0]?.id ||
                                't1';

    const selectedToolForNewOp = tools.find((t) => t.id === defaultTool);
    const defaultTapPitch = selectedToolForNewOp?.tapPitchMm ?? 1.5;
    const defaultTapDia = selectedToolForNewOp?.ic ?? 10.0;
    const newOp: CamOperation = {
      id: newId,
      enabled: true,
      type,
      name: BLOCK_TYPE_LABELS[type],
      toolId: defaultTool,
      spindleMode: type === 'TAP' ? 'RPM' : undefined,
      ...cuttingDataPatch(
        { type, pitch: defaultTapPitch },
        mat,
        selectedToolForNewOp,
        shopSettings.cuttingData
      ),
      maxRpm: 3000,
      doc: 2.0,
      docZ: 1.0,
      allowX: 0.4,
      allowZ: 0.1,
      retract: 0.8,
      roughStyle: 'pockets_last',
      radialStepMm: type === 'OD_RADIAL_ROUGH' ? 0 : undefined,
      radialAxialStepMm:
        type === 'OD_RADIAL_ROUGH'
          ? Math.max(0.2, (selectedToolForNewOp?.ic ?? 3) * 0.75)
          : undefined,
      // Start on the regions the turning tool cannot reach when the part has any; otherwise the whole contour.
      radialRegionMode:
        type === 'OD_RADIAL_ROUGH'
          ? findInaccessibleOdRegions(
              resolveProfile(odProfile),
              tools.find(
                (t) =>
                  t.id ===
                  (
                    ops.find((o) => o.enabled && o.type === 'OD_FINISH') ??
                    ops.find((o) => o.enabled && o.type === 'OD_ROUGH')
                  )?.toolId
              ),
              postConfig.turret || 'REAR'
            ).length > 0
            ? 'AUTO'
            : 'CONTOUR'
          : undefined,
      cycle: type === 'OD_RADIAL_ROUGH' ? 'AUTO' : type === 'CENTER_DRILL' ? 'TARGET_Z' : undefined,
      minFreeAngleDeg: 3.0,
      startZ: type === 'CENTER_DRILL' ? 2.0 : type === 'TAP' ? 3.0 : 0,
      endZ:
        type === 'CENTER_DRILL'
          ? -6.5
          : type === 'TAP'
            ? -20.0
            : type === 'FACE_GROOVE'
              ? -6.0
              : -35,
      startDia:
        type === 'FACE_GROOVE'
          ? Math.max(24, stock.od * 0.75)
          : type === 'ID_GROOVE'
            ? Math.max(22, stock.id + 4)
            : stock.od,
      targetDia:
        type === 'CENTER_DRILL'
          ? 6.0
          : type === 'FACE_GROOVE'
            ? Math.max(14, stock.od * 0.45)
            : type === 'ID_GROOVE'
              ? Math.max(28, stock.id + 10)
              : Math.max(16, stock.od - 12),
      pilotDia:
        type === 'CENTER_DRILL'
          ? (selectedToolForNewOp?.centerDrillPilotDia ?? 3.15)
          : Math.max(18, stock.id || 22),
      zStart: type === 'ID_THREAD' ? 3.0 : type === 'ID_GROOVE' ? -18 : -20,
      width: type === 'ID_GROOVE' ? 4.0 : 4.0,
      peck: type === 'CENTER_DRILL' ? 2.5 : type === 'TAP' ? Math.max(4, defaultTapPitch * 4) : 2.0,
      stepPct: 75,
      dwell: type === 'CENTER_DRILL' ? 0.3 : type === 'TAP' ? 0.2 : 0.25,
      threadDesignation: type === 'TAP' ? `M${defaultTapDia} x ${defaultTapPitch}` : 'M24 x 3.0',
      majorDia: type === 'TAP' ? defaultTapDia : 24.0,
      pitch: type === 'TAP' ? defaultTapPitch : 3.0,
      tapHand: 'RH',
      peckingTap: false,
      passes: 7,
      springPasses: 2,
      firstDepth: 0.4,
      angle: type === 'CENTER_DRILL' ? (selectedToolForNewOp?.centerDrillAngleDeg ?? 60) : 60,
      drillMode: type === 'CENTER_DRILL' ? 'DWELL' : 'PECK',
      depthToFullDia: true,
      zCut: -60,
      endDia: 0,
      customMoves: [
        { id: 'cm1', kind: 'RAPID', x: stock.od + 4, z: 2 },
        { id: 'cm2', kind: 'FEED', x: stock.od - 4, z: -20 },
      ],
      machineFn: 'OPTIONAL_STOP',
      operatorNote: 'VERIFY DIAMETER WITH MICROMETER',
    };

    pushOpsHistory(ops);
    setOps((prev) => {
      if (type !== 'OD_RADIAL_ROUGH') return [...prev, newOp];
      // X-direction roughing belongs between OD roughing and OD finishing.
      const lastRough = prev.map((o) => o.type).lastIndexOf('OD_ROUGH');
      const firstFinish = prev.findIndex((o) => o.type === 'OD_FINISH');
      const at = lastRough >= 0 ? lastRough + 1 : firstFinish >= 0 ? firstFinish : prev.length;
      return [...prev.slice(0, at), newOp, ...prev.slice(at)];
    });
    setFlowSelection({ kind: 'BLOCK', opId: newId });
    setAddBlockMenuOpen(false);
    return newId;
  };

  // Click-to-Machine handler from 2D Cross-Section Feature Bar
  const handleQuickMachineFeature = (type: OperationType, feat: CanvasFeatureSelection) => {
    const mat = WORK_MATERIALS.find((m) => m.id === stock.materialId) || WORK_MATERIALS[0];
    const newId = `op_${Date.now().toString().slice(-5)}`;
    const pickToolId = (): string => {
      if (type === 'TAP') {
        const bestTap =
          tools.find((t) => t.drillType === 'TAP' && Math.abs(t.ic - feat.avgDia) <= 2.5) ||
          tools.find((t) => t.drillType === 'TAP');
        return bestTap?.id || tools.find((t) => t.category === 'DRILL')?.id || 't15';
      }
      if (type === 'DRILL') {
        const targetDr = feat.side === 'ID' ? Math.max(4, feat.xMinDia - 0.5) : 10;
        const fitting = tools
          .filter(
            (t) =>
              t.category === 'DRILL' &&
              t.drillType !== 'TAP' &&
              !t.centerDrillPilotDia &&
              t.ic <= targetDr + 0.5
          )
          .sort((a, b) => b.ic - a.ic);
        return fitting[0]?.id || tools.find((t) => t.category === 'DRILL')?.id || 't6';
      }
      if (type === 'CENTER_DRILL') {
        return tools.find((t) => t.centerDrillPilotDia !== undefined)?.id || 't13';
      }
      if (type === 'ID_ROUGH' || type === 'ID_FINISH') {
        const fittingBars = tools
          .filter((t) => t.category === 'ID_BORE' && t.shank * 1.2 <= Math.max(6, feat.xMinDia))
          .sort((a, b) => b.shank - a.shank);
        return fittingBars[0]?.id || tools.find((t) => t.category === 'ID_BORE')?.id || 't7';
      }
      if (type === 'ID_GROOVE') {
        return (
          tools.find((t) => t.category === 'GROOVE' && t.name.toLowerCase().includes('id'))?.id ||
          tools.find((t) => t.category === 'GROOVE')?.id ||
          't4'
        );
      }
      if (type === 'OD_GROOVE' || type === 'PART_OFF') {
        return tools.find((t) => t.category === 'GROOVE')?.id || 't4';
      }
      if (type === 'OD_THREAD' || type === 'ID_THREAD') {
        const isId = type === 'ID_THREAD';
        return (
          tools.find(
            (t) =>
              t.category === 'THREAD' &&
              (isId
                ? t.insert.includes('IR') || t.insert.includes('IL')
                : t.insert.includes('ER') || t.insert.includes('EL'))
          )?.id ||
          tools.find((t) => t.category === 'THREAD')?.id ||
          't5'
        );
      }
      if (type === 'OD_FINISH') {
        return (
          tools.find((t) => t.category === 'OD_TURN' && (t.shape === 'V' || t.shape === 'D'))?.id ||
          tools.find((t) => t.category === 'OD_TURN')?.id ||
          't2'
        );
      }
      return tools.find((t) => t.category === 'OD_TURN')?.id || tools[0]?.id || 't1';
    };

    const toolId = pickToolId();
    const chosenTool = tools.find((t) => t.id === toolId);
    const zStartFeat = Number(feat.zStart.toFixed(2));
    const zEndFeat = Number(feat.zEnd.toFixed(2));
    const tapPitch = chosenTool?.tapPitchMm ?? 1.5;
    const estThreadPitch = feat.avgDia >= 20 ? 2.5 : feat.avgDia >= 12 ? 1.75 : 1.5;

    const created: CamOperation = {
      id: newId,
      enabled: true,
      type,
      name: `${BLOCK_TYPE_LABELS[type]} (Z${units === 'INCH' ? formatDisplayLen(zStartFeat, units) : zStartFeat.toFixed(0)}..${units === 'INCH' ? formatDisplayLen(zEndFeat, units) : zEndFeat.toFixed(0)})`,
      toolId,
      spindleMode: type === 'TAP' || type === 'DRILL' || type === 'CENTER_DRILL' ? 'RPM' : 'CSS',
      ...cuttingDataPatch({ type, pitch: tapPitch }, mat, chosenTool, shopSettings.cuttingData),
      maxRpm: 3000,
      doc: 1.8,
      docZ: 1.0,
      allowX: 0.4,
      allowZ: 0.1,
      retract: 0.8,
      roughStyle: 'pockets_last',
      minFreeAngleDeg: 3.0,
      // Feature-constrained bounds!
      regionEnabled:
        type === 'OD_ROUGH' || type === 'OD_FINISH' || type === 'ID_ROUGH' || type === 'ID_FINISH',
      regionZStart: Number((zStartFeat + 0.8).toFixed(2)),
      regionZEnd: Number((zEndFeat - 0.4).toFixed(2)),
      startZ:
        type === 'FACE'
          ? Math.max(0.5, stock.faceAllow)
          : type === 'TAP' || type === 'DRILL' || type === 'CENTER_DRILL'
            ? 2.5
            : zStartFeat,
      endZ: type === 'FACE' ? 0 : type === 'CENTER_DRILL' ? -6.0 : zEndFeat,
      startDia:
        type === 'STRAIGHT_TURN' || type === 'OD_GROOVE'
          ? Math.max(feat.xMaxDia + 2, stock.od)
          : feat.xMaxDia,
      targetDia:
        type === 'FACE'
          ? 0
          : type === 'OD_GROOVE'
            ? feat.xMinDia
            : type === 'ID_GROOVE'
              ? feat.xMaxDia
              : feat.avgDia,
      pilotDia: Math.max(6, stock.id || feat.xMinDia - 2),
      zStart:
        type === 'OD_GROOVE' || type === 'ID_GROOVE'
          ? zStartFeat
          : type === 'OD_THREAD' || type === 'ID_THREAD'
            ? zStartFeat + 2.0
            : zStartFeat,
      zEnd: zEndFeat,
      width: Math.max(chosenTool?.ic || 3.0, feat.lengthZ || 3.5),
      peck: type === 'TAP' ? tapPitch * 4 : 3.0,
      dwell: 0.2,
      majorDia: type === 'TAP' ? chosenTool?.ic || 10 : feat.avgDia,
      pitch: type === 'TAP' ? tapPitch : estThreadPitch,
      threadDesignation:
        type === 'TAP'
          ? `M${chosenTool?.ic || 10} x ${tapPitch}`
          : `M${Math.round(feat.avgDia)} x ${estThreadPitch}`,
      tapHand: 'RH',
      peckingTap: false,
      passes: 7,
      springPasses: 2,
      firstDepth: 0.35,
      angle: 60,
      drillMode: type === 'CENTER_DRILL' ? 'DWELL' : 'PECK',
      depthToFullDia: true,
      zCut: zEndFeat,
      endDia: 0,
    };

    pushOpsHistory(ops);
    setOps((prev) => [...prev, created]);
    setFlowSelection({ kind: 'BLOCK', opId: newId });
    showNotification(`Added ${BLOCK_TYPE_LABELS[type]} on ${feat.side} feature`);
  };

  const handleDuplicateSelectedBlock = () => {
    if (flowSelection.kind !== 'BLOCK') return;
    const idx = ops.findIndex((o) => o.id === flowSelection.opId);
    if (idx === -1) return;
    const src = ops[idx];
    const copyId = `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const copyOp: CamOperation = {
      ...src,
      id: copyId,
      name: `${src.name} (Copy)`,
      customMoves: src.customMoves ? src.customMoves.map((m) => ({ ...m })) : undefined,
      customChain: src.customChain ? src.customChain.map((v) => ({ ...v })) : undefined,
      customChainPieceIds: src.customChainPieceIds ? [...src.customChainPieceIds] : undefined,
    };
    pushOpsHistory(ops);
    const nextOps = [...ops];
    nextOps.splice(idx + 1, 0, copyOp);
    setOps(nextOps);
    setFlowSelection({ kind: 'BLOCK', opId: copyId });
  };

  const getPreferredSideForOp = (opType: OperationType): 'OD' | 'ID' => {
    if (
      opType === 'ID_ROUGH' ||
      opType === 'ID_FINISH' ||
      opType === 'ID_GROOVE' ||
      opType === 'ID_THREAD' ||
      opType === 'CENTER_DRILL' ||
      opType === 'DRILL' ||
      opType === 'TAP'
    ) {
      return 'ID';
    }
    return 'OD';
  };

  const handleOpenChainPickerForOp = (op: CamOperation) => {
    const side = getPreferredSideForOp(op.type);
    setSketchTargetSide(side);
    setChainPickOpId(op.id);
    setWorkspaceTab('CONTOURS');
  };

  const activeChainPickTarget = useMemo<ChainPickTarget | null>(() => {
    if (!chainPickOpId) return null;
    const targetOp = ops.find((o) => o.id === chainPickOpId);
    if (!targetOp || targetOp.type === 'MACHINE_FN') return null;
    return {
      opId: targetOp.id,
      opName: targetOp.name,
      opType: targetOp.type,
      preferredSide: getPreferredSideForOp(targetOp.type),
      initialPieceIds: targetOp.customChainPieceIds,
      initialChain: targetOp.customChain,
      initialReversed: targetOp.customChainReversed,
    };
  }, [chainPickOpId, ops]);

  const handleApplyChainPick = useCallback(
    (opId: string, vertices: ProfileVertex[], pieceIds: number[], reversed: boolean) => {
      if (vertices.length < 2) return;
      pushOpsHistory(ops);
      setOps((prev) =>
        prev.map((o) => {
          if (o.id !== opId) return o;
          const assignedTool = tools.find((t) => t.id === o.toolId);
          const derivedPatch = deriveOpGeometryFromChain(o, vertices, stock, assignedTool);
          return {
            ...o,
            ...derivedPatch,
            chainMode: 'CHAIN',
            customChain: vertices.map((v) => ({ ...v })),
            customChainPieceIds: [...pieceIds],
            customChainReversed: reversed,
          };
        })
      );
      setChainPickOpId(null);
      setFlowSelection({ kind: 'BLOCK', opId });
      setWorkspaceTab('FLOW');
      const updatedName = ops.find((o) => o.id === opId)?.name || 'operation';
      showNotification(`Applied ${vertices.length - 1}-segment sketch chain to ${updatedName}`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ops, tools, stock]
  );

  const handleSketchChangedForChains = useCallback(
    (sketchModel: SketchModel) => {
      // Dynamic import keeps the sketch editor in its own lazy chunk; it is already loaded here.
      void import('../components/ContourSketchEditor').then(({ extractChainFromPieceIds }) =>
        setOps((prev) => {
          let anyChanged = false;
          const next = prev.map((o) => {
            if (
              o.chainMode !== 'CHAIN' ||
              !o.customChainPieceIds ||
              o.customChainPieceIds.length === 0
            ) {
              return o;
            }
            const side = getPreferredSideForOp(o.type);
            const extracted = extractChainFromPieceIds(
              sketchModel,
              o.customChainPieceIds,
              side,
              Boolean(o.customChainReversed)
            );
            if (extracted.orderedVertices.length < 2) return o;
            if (JSON.stringify(extracted.orderedVertices) === JSON.stringify(o.customChain)) {
              return o;
            }
            anyChanged = true;
            const assignedTool = tools.find((t) => t.id === o.toolId);
            const derivedPatch = deriveOpGeometryFromChain(
              o,
              extracted.orderedVertices,
              stock,
              assignedTool
            );
            return {
              ...o,
              ...derivedPatch,
              customChain: extracted.orderedVertices,
            };
          });
          return anyChanged ? next : prev;
        })
      );
    },
    [tools, stock]
  );

  const handleDeleteSelectedBlock = () => {
    if (flowSelection.kind !== 'BLOCK') return;
    const idx = ops.findIndex((o) => o.id === flowSelection.opId);
    if (idx === -1) return;
    pushOpsHistory(ops);
    const nextOps = ops.filter((o) => o.id !== flowSelection.opId);
    setOps(nextOps);
    if (nextOps.length > 0) {
      const nextSel = nextOps[Math.min(idx, nextOps.length - 1)];
      setFlowSelection({ kind: 'BLOCK', opId: nextSel.id });
    } else {
      setFlowSelection({ kind: 'SETUP' });
    }
  };

  const handleMoveBlock = (dir: -1 | 1) => {
    if (flowSelection.kind !== 'BLOCK') return;
    const idx = ops.findIndex((o) => o.id === flowSelection.opId);
    const targetIdx = idx + dir;
    if (idx === -1 || targetIdx < 0 || targetIdx >= ops.length) return;
    pushOpsHistory(ops);
    const copy = [...ops];
    const [item] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, item);
    setOps(copy);
  };

  const focusOpRow = (opId: string) => {
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-op-row="${CSS.escape(opId)}"]`)?.focus();
    });
  };

  // Keyboard model for the Program Flow block list (WAI-ARIA listbox pattern):
  // Up/Down/Home/End select, Alt+Up/Down reorder, Space toggles enabled, Delete removes,
  // Enter/F2 jumps into the block inspector.
  const handleOpRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, idx: number) => {
    if (e.target !== e.currentTarget) return;
    const op = ops[idx];
    if (!op) return;
    const select = (target: number) => {
      const next = ops[Math.max(0, Math.min(ops.length - 1, target))];
      if (!next) return;
      setFlowSelection({ kind: 'BLOCK', opId: next.id });
      focusOpRow(next.id);
    };
    const move = (dir: -1 | 1) => {
      const targetIdx = idx + dir;
      if (targetIdx < 0 || targetIdx >= ops.length) return;
      const copy = [...ops];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      setOps(copy);
      setFlowSelection({ kind: 'BLOCK', opId: op.id });
      focusOpRow(op.id);
    };
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        if (e.altKey) move(-1);
        else select(idx - 1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        if (e.altKey) move(1);
        else select(idx + 1);
        break;
      case 'Home':
        e.preventDefault();
        select(0);
        break;
      case 'End':
        e.preventDefault();
        select(ops.length - 1);
        break;
      case ' ':
        e.preventDefault();
        setFlowSelection({ kind: 'BLOCK', opId: op.id });
        updateOp(op.id, { enabled: !op.enabled });
        break;
      case 'Delete': {
        e.preventDefault();
        const nextOps = ops.filter((o) => o.id !== op.id);
        setOps(nextOps);
        const nextSel = nextOps[Math.min(idx, nextOps.length - 1)];
        if (nextSel) {
          setFlowSelection({ kind: 'BLOCK', opId: nextSel.id });
          focusOpRow(nextSel.id);
        } else {
          setFlowSelection({ kind: 'SETUP' });
        }
        showNotification(`Deleted "${op.name}" (Ctrl+Z to undo)`);
        break;
      }
      case 'Enter':
      case 'F2': {
        e.preventDefault();
        setFlowSelection({ kind: 'BLOCK', opId: op.id });
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('[data-block-inspector-name]')?.focus();
        });
        break;
      }
    }
  };

  const updateOp = (opId: string, patch: Partial<CamOperation>) => {
    setOps((prev) => prev.map((o) => (o.id === opId ? { ...o, ...patch } : o)));
  };

  const handleDownloadNc = () => {
    if (
      !backplotActive && postConfig.dialect === 'FANUC_0T' &&
      (camResult.hookError || camResult.warnings.some((warning) => warning.level === 'error'))
    ) {
      showNotification('Resolve FANUC 0T program errors before downloading NC.');
      return;
    }
    const content = effectiveResult.lines.map((l) => l.text).join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const ext = postConfig.fileExtension || '.nc';
    a.download = `${postConfig.progNum || 'O1001'}_${stock.projectTitle
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .toLowerCase()}${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyNc = useCallback(() => {
    if (
      !backplotActive &&
      postConfig.dialect === 'FANUC_0T' &&
      (camResult.hookError || camResult.warnings.some((warning) => warning.level === 'error'))
    ) {
      showNotification('Resolve FANUC 0T program errors before copying NC.');
      return;
    }
    const content = effectiveResult.lines.map((l) => l.text).join('\n');
    navigator.clipboard.writeText(content);
    setCopyBanner('NC Program copied to clipboard');
    setTimeout(() => setCopyBanner(null), 2000);
  }, [
    backplotActive,
    camResult.hookError,
    camResult.warnings,
    effectiveResult.lines,
    postConfig.dialect,
  ]);

  const handleChangeDncMachines = (machines: DncMachineProfile[]) => {
    setDncMachines(machines);
    if (activeProjectId) {
      const updatedAt = new Date().toISOString();
      setSavedProjects((previous) =>
        previous.map((project) =>
          project.id === activeProjectId
            ? {
                ...project,
                updatedAt,
                dncMachines: machines.map((machine) => ({ ...machine })),
              }
            : project
        )
      );
    }
  };

  const handleRefreshDncPorts = async () => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    setDncPortsLoading(true);
    try {
      setDncPorts(await desktop.listSerialPorts());
      setDncTransferError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setDncTransferError(`Could not scan serial ports: ${message}`);
    } finally {
      setDncPortsLoading(false);
    }
  };

  const handleStartDncTransfer = async (machine: DncMachineProfile, file?: DncProgramFile) => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) {
      setDncTransferError('Serial DNC requires the installed desktop app.');
      return;
    }
    if (!file && !dncCanSend) {
      setDncTransferError('Resolve program errors, turret conflicts, or unsupported backplot features before sending.');
      return;
    }
    const program = file ? file.program : effectiveResult.lines.map((line) => line.text).join('\n');
    const lineCount = dncProgramLineCount(program);
    const sendChoice = await confirmDialog({
      title: 'Send NC Program to Machine',
      message: file
        ? `Send "${file.fileName}" (${lineCount} lines) to ${machine.name} (${machine.portPath})?\n\nThis external program has not been checked by AlphaTurn CAM. Review its G-code and verify it is suitable for this machine.\n\nVerify the machine setup and keep its emergency stop accessible.`
        : backplotActive
          ? `Send the active ${lineCount}-line edited or imported NC program to ${machine.name} (${machine.portPath})?\n\nBackplot simulation is approximate and does not verify controller-specific behavior. Review the program and machine setup and keep the emergency stop accessible.`
          : `Send the full ${lineCount}-line generated NC program to ${machine.name} (${machine.portPath})?\n\nVerify the machine setup and keep its emergency stop accessible.`,
      confirmLabel: 'Send Program',
    });
    if (sendChoice !== 'confirm') {
      return;
    }

    setDncTransferError(null);
    setDncTransferProgress({
      status: 'CONNECTING',
      sentLines: 0,
      totalLines: lineCount,
    });
    setDncTransferActive(true);
    try {
      const result = await desktop.startDncTransfer(machine, program);
      if (result.canceled) {
        setDncTransferError('Transfer canceled.');
      } else {
        showNotification(`NC transfer to "${machine.name}" completed`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setDncTransferError(message);
      showNotification(`DNC transfer failed: ${message}`);
    } finally {
      setDncTransferActive(false);
    }
  };

  const handleCancelDncTransfer = async () => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    try {
      await desktop.cancelDncTransfer();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setDncTransferError(`Could not stop DNC transfer: ${message}`);
    }
  };

  useEffect(() => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    return desktop.onDncTransferProgress(setDncTransferProgress);
  }, []);

  const currentProjectFileContent = useMemo(() => {
    const baseOp10 = activeSetup === 2 && op1Snapshot ? op1Snapshot : captureActiveSetupSnapshot();
    const currentOp20 =
      activeSetup === 2
        ? captureActiveSetupSnapshot()
        : op2Setup
          ? cloneSecondarySetup(op2Setup)
          : undefined;
    return serializeProjectFile({
      stock: baseOp10.stock,
      odProfile: baseOp10.odProfile,
      idProfile: baseOp10.idProfile,
      sketchModel: baseOp10.sketchModel,
      odContourName: baseOp10.odContourName,
      idContourName: baseOp10.idContourName,
      ops: baseOp10.ops,
      tools,
      postConfig: baseOp10.postConfig,
      approvedWarningKeys,
      op2Setup: currentOp20,
      dncMachines,
    });
  }, [
    activeSetup,
    approvedWarningKeys,
    idContourName,
    idProfile,
    sketchModel,
    odContourName,
    odProfile,
    op1Snapshot,
    op2Setup,
    dncMachines,
    ops,
    postConfig,
    stock,
    tools,
  ]);

  const recoveryContentRef = useRef(currentProjectFileContent);
  recoveryContentRef.current = currentProjectFileContent;
  const lastRecoveryContentRef = useRef<string | null>(null);

  const refreshRecoveryBackups = useCallback(async () => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) {
      setRecoveryBackups([]);
      return;
    }
    try {
      setRecoveryBackups(await desktop.listRecoveryBackups());
      setRecoveryBackupError(null);
    } catch (error) {
      setRecoveryBackupError(
        `Could not load recovery backups: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }, []);

  useEffect(() => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;

    let active = true;
    const saveRecoverySnapshot = async () => {
      const content = recoveryContentRef.current;
      if (!content || content === lastRecoveryContentRef.current) return;
      try {
        const backup = await desktop.createRecoveryBackup(content);
        lastRecoveryContentRef.current = content;
        if (active) {
          setRecoveryBackupError(null);
          setRecoveryBackups((prev) =>
            [backup, ...prev.filter((item) => item.id !== backup.id)].slice(0, 20)
          );
        }
      } catch (error) {
        if (active) {
          setRecoveryBackupError(
            `Automatic backup failed: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    };

    void saveRecoverySnapshot();
    const intervalId = window.setInterval(() => void saveRecoverySnapshot(), 60_000);
    window.addEventListener('pagehide', saveRecoverySnapshot);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('pagehide', saveRecoverySnapshot);
    };
  }, []);

  const downloadTextFile = (content: string, fileName: string) => {
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Writes a copy of a project (e.g. a library entry) without changing the open document. */
  const exportProjectFileCopy = async (content: string, defaultName: string) => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) {
      downloadTextFile(content, defaultName);
      return;
    }
    try {
      const result = await desktop.saveProjectFileAs(content, defaultName);
      if (!result.canceled) {
        showNotification(`Exported project file "${result.fileName || defaultName}"`);
      }
    } catch (error) {
      showNotification(
        `Could not save project file: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  /**
   * Saves the open project to disk (desktop). Without `saveAs`, re-uses the current file path.
   * Resolves true only when the file was written.
   */
  const writeProjectFile = async (saveAs: boolean): Promise<boolean> => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) {
      downloadTextFile(currentProjectFileContent, defaultProjectFileName(stock.projectTitle));
      return false;
    }
    const content = currentProjectFileContent;
    const signatureAtSave = projectSignature;
    try {
      const result =
        !saveAs && currentFile
          ? await desktop.saveProjectFileToPath(content, currentFile.path)
          : await desktop.saveProjectFileAs(
              content,
              currentFile?.name ?? defaultProjectFileName(stock.projectTitle)
            );
      if (result.canceled || !result.filePath) return false;
      const name = result.fileName || `${projectFileBaseName(result.filePath)}.atp`;
      setCurrentFile({ path: result.filePath, name });
      setCleanProjectSig(signatureAtSave);
      showNotification(`Saved "${name}"`);
      return true;
    } catch (error) {
      showNotification(
        `Could not save project file: ${error instanceof Error ? error.message : String(error)}`
      );
      return false;
    }
  };

  /** Ctrl+S / File ▸ Save: project file on desktop, browser library otherwise. */
  const handlePrimarySave = async (): Promise<boolean> => {
    if (window.alphaTurnDesktop) return writeProjectFile(false);
    handleSaveCurrentProject();
    return true;
  };

  const handleSaveProjectFile = () => {
    void writeProjectFile(true);
  };

  /** Asks to save unsaved work. Resolves false when the user cancels the pending action. */
  const confirmDiscardChanges = async (pendingAction: string): Promise<boolean> => {
    if (!isProjectDirty) return true;
    const choice = await confirmDialog({
      title: 'Unsaved Changes',
      message: `Save changes to "${currentFile?.name ?? stock.projectTitle}" before ${pendingAction}?`,
      confirmLabel: 'Save',
      alternateLabel: "Don't Save",
    });
    if (choice === 'cancel') return false;
    if (choice === 'alternate') return true;
    return handlePrimarySave();
  };

  const handleImportProjectText = (
    fileName: string,
    text: string,
    options: { file?: CurrentProjectFile; addToLibrary?: boolean } = {}
  ): boolean => {
    if (isProjectFileName(fileName)) {
      const parsed = parseProjectFile(text);
      if (!parsed.ok) {
        showNotification(`Could not open "${fileName}": ${parsed.error}`);
        return false;
      }
      const data = parsed.data;
      const nextTools: IsoTool[] = data.tools
        ? data.tools.map((t) => ({ ...t }))
        : tools.map((t) => ({ ...t }));
      const nextPost = data.postConfig || postConfig;
      const nextOp2Setup: SecondarySetupData | null = data.op2Setup
        ? cloneSecondarySetup(data.op2Setup)
        : null;

      setActiveSetup(1);
      setOp1Snapshot(null);
      setOp2Setup(nextOp2Setup);
      setDncMachines(data.dncMachines);
      if (nextOp2Setup?.stock?.customJawProfile) {
        upsertCustomJawProfile(nextOp2Setup.stock.customJawProfile);
      }
      setBackplotActive(false);
      setStock(data.stock);
      if (data.stock.customJawProfile) upsertCustomJawProfile(data.stock.customJawProfile);
      setOdProfile(data.odProfile);
      setIdProfile(data.idProfile);
      setSketchModel(data.sketchModel);
      setOdContourName(data.odContourName);
      setIdContourName(data.idContourName);
      setOps(data.ops);
      resetHistory();
      setApprovedWarningKeys(data.approvedWarningKeys);
      setShowApprovedFindings(false);
      if (data.tools) {
        setTools(nextTools);
        if (!nextTools.some((t) => t.id === selectedToolId)) {
          setSelectedToolId(nextTools[0].id);
        }
      }
      if (data.postConfig) {
        setPostConfig(data.postConfig);
        setCustomScriptTrusted(isTrustedShippedScript(data.postConfig.script || ''));
      }
      skipNextAutoSeekRef.current = true;
      setSimProgress(0);
      setFlowSelection(data.ops[0] ? { kind: 'BLOCK', opId: data.ops[0].id } : { kind: 'SETUP' });
      setCleanProjectSig(null);

      const projectName = data.stock.projectTitle || projectFileBaseName(fileName);
      const heldHook = !isTrustedShippedScript(nextPost.script || '');
      if (options.addToLibrary === false) {
        setActiveProjectId(null);
        setCurrentFile(options.file ?? null);
        showNotification(
          heldHook
            ? `Opened "${options.file?.name ?? fileName}" (custom post hook held for review)`
            : `Opened "${options.file?.name ?? fileName}"`
        );
        return true;
      }

      const impId = `proj_${Date.now().toString(36)}`;
      const impProj: SavedProject = {
        id: impId,
        name: projectName,
        updatedAt: new Date().toISOString(),
        stock: { ...data.stock, projectTitle: projectName },
        odProfile: data.odProfile,
        idProfile: data.idProfile,
        sketchModel: data.sketchModel,
        odContourName: data.odContourName,
        idContourName: data.idContourName,
        ops: data.ops,
        tools: nextTools,
        postConfig: nextPost,
        approvedWarningKeys: data.approvedWarningKeys,
        op2Setup: nextOp2Setup || undefined,
        dncMachines: data.dncMachines,
      };
      setSavedProjects((prev) => [impProj, ...prev]);
      setActiveProjectId(impId);
      setCurrentFile(null);
      showNotification(
        heldHook
          ? `Imported "${projectName}" (custom post hook held for review)`
          : `Imported & saved "${projectName}"`
      );
      return true;
    }

    if (fileName.toLowerCase().endsWith('.dxf')) {
      const parsed = parseDxfToProfileVertices(text);
      if (parsed.chains.length === 0) {
        showNotification('No valid 2D LINE/ARC/CIRCLE/POLYLINE entities found in DXF');
        return false;
      }
      setDxfImportDraft({ fileName, parsed });
      return true;
    }

    showNotification(`Unsupported file type: "${fileName}"`);
    return false;
  };

  const applyOpenedProjectFile = (result: DesktopOpenProjectResult) => {
    if (result.canceled || !result.content) return;
    const fileName = result.fileName || 'project.atp';
    const opened = handleImportProjectText(fileName, result.content, {
      addToLibrary: false,
      file: result.filePath ? { path: result.filePath, name: fileName } : undefined,
    });
    if (opened) {
      setProjectModalState((prev) => ({ ...prev, open: false }));
      setStartPageOpen(false);
    }
  };

  const handleOpenProjectFile = async () => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) {
      fileInputRef.current?.click();
      return;
    }
    if (!(await confirmDiscardChanges('opening another project'))) return;
    try {
      applyOpenedProjectFile(await desktop.openProjectFile());
    } catch (error) {
      showNotification(
        `Could not open project file: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const handleOpenProjectPath = async (filePath: string) => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    if (!(await confirmDiscardChanges('opening another project'))) return;
    try {
      applyOpenedProjectFile(await desktop.openProjectPath(filePath));
    } catch (error) {
      showNotification(
        `Could not open project file: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const handleCreateRecoveryBackup = async () => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    try {
      await desktop.createRecoveryBackup(currentProjectFileContent);
      lastRecoveryContentRef.current = currentProjectFileContent;
      setRecoveryBackupError(null);
      await refreshRecoveryBackups();
      showNotification('Recovery backup created');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setRecoveryBackupError(`Could not create recovery backup: ${message}`);
      showNotification(`Could not create recovery backup: ${message}`);
    }
  };

  const handleRestoreRecoveryBackup = async (id: string) => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    const choice = await confirmDialog({
      title: 'Restore Recovery Backup',
      message:
        'Your current workspace will be replaced by this backup. A recovery backup of the current workspace is created first.',
      confirmLabel: 'Restore',
      tone: 'danger',
    });
    if (choice !== 'confirm') return;
    try {
      await desktop.createRecoveryBackup(currentProjectFileContent);
      const content = await desktop.readRecoveryBackup(id);
      if (handleImportProjectText(id, content)) {
        setProjectModalState((prev) => ({ ...prev, open: false }));
        await refreshRecoveryBackups();
        showNotification('Recovery backup restored');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showNotification(`Could not restore recovery backup: ${message}`);
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (/\.(step|stp|iges|igs)$/i.test(file.name)) {
      setCadImportFile(file);
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      handleImportProjectText(file.name, String(reader.result || ''));
    };
    reader.onerror = () => showNotification(`Could not read "${file.name}"`);
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportDxfFile = () => {
    const dxfContent = exportProfilesToDxf(odProfile, idProfile, stock);
    const blob = new Blob([dxfContent], { type: 'application/dxf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(stock.projectTitle || 'lathe_part')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .toLowerCase()}_profile.dxf`;
    a.click();
    URL.revokeObjectURL(url);
    showNotification('Exported CAD .dxf profile (OD, ID, Stock & Centerline)');
  };

  const allBlocksChecked = ops.length > 0 && ops.every((o) => o.enabled);

  const activeSimInfo = useMemo(() => {
    if (displayedSegments.length === 0) {
      return { segIdx: 0, seg: undefined, gcodeIdx: 0 };
    }
    let acc = 0;
    let activeIdx = displayedSegments.length - 1;
    if (totalDuration > 0) {
      for (let i = 0; i < displayedSegments.length; i++) {
        if (
          simProgress <= acc + displayedSegments[i].duration + 1e-7 ||
          i === displayedSegments.length - 1
        ) {
          activeIdx = i;
          break;
        }
        acc += displayedSegments[i].duration;
      }
    }
    const seg = displayedSegments[activeIdx];
    return { segIdx: activeIdx, seg, gcodeIdx: seg?.gcodeIdx ?? 0 };
  }, [displayedSegments, simProgress, totalDuration]);

  const activeGcodeIdx =
    manualGcodeOverride && Math.abs(manualGcodeOverride.simProgress - simProgress) < 1e-9
      ? manualGcodeOverride.lineIdx
      : activeSimInfo.gcodeIdx;

  const activeLineLabel = effectiveResult.lines[activeGcodeIdx]?.text || 'READY';

  const activeMCodes = useMemo<ActiveMCodeState>(() => {
    const lines = effectiveResult.lines;
    const isManualLine =
      Boolean(manualGcodeOverride) &&
      Math.abs((manualGcodeOverride?.simProgress ?? -1) - simProgress) < 1e-9;
    const isAtProgramEnd =
      !isManualLine &&
      !simPlaying &&
      totalDuration > 0 &&
      simProgress >= totalDuration - 1e-6 &&
      !onlyUpToSelected;

    // If paused and inspecting a Machine Function block (M00 / M01 / M05 / M09), scan through that block's lines
    let machineFnLineIdx = -1;
    if (!isManualLine && !simPlaying && flowSelection.kind === 'BLOCK') {
      const selOp = ops.find((o) => o.id === flowSelection.opId);
      if (selOp?.type === 'MACHINE_FN') {
        for (let i = lines.length - 1; i >= 0; i--) {
          if (lines[i].opId === selOp.id) {
            machineFnLineIdx = i;
            break;
          }
        }
      }
    }

    const scanUpTo = isManualLine
      ? manualGcodeOverride!.lineIdx
      : machineFnLineIdx >= 0
        ? machineFnLineIdx
        : isAtProgramEnd
          ? lines.length - 1
          : activeGcodeIdx;

    let spindle: 'M03' | 'M04' | 'M05' = 'M05';
    let coolant: 'M08' | 'M07' | 'M88' | 'M09' = 'M09';
    let rigidTapSync = false;
    let tailstockEngaged = Boolean(stock.useTailstock);
    let progStatus: 'M00' | 'M01' | 'M02' | 'M30' | null = null;

    const maxIdx = Math.min(lines.length - 1, Math.max(0, scanUpTo));
    for (let i = 0; i <= maxIdx; i++) {
      const raw = lines[i]?.text || '';
      const clean = raw
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/;.*$/, '')
        .trim()
        .toUpperCase();
      if (!clean || clean === '%') continue;

      // Clear single-block M00/M01 pause once subsequent NC blocks execute
      if (progStatus === 'M00' || progStatus === 'M01') {
        progStatus = null;
      }

      const mMatches = clean.matchAll(/\bM0*(\d+)\b/g);
      let sawM29OnLine = false;
      for (const match of mMatches) {
        const mNum = Number(match[1]);
        if (mNum === 3) spindle = 'M03';
        else if (mNum === 4) spindle = 'M04';
        else if (mNum === 5) {
          spindle = 'M05';
          rigidTapSync = false;
        } else if (mNum === 8) coolant = 'M08';
        else if (mNum === 7) coolant = 'M07';
        else if (mNum === 88) coolant = 'M88';
        else if (mNum === 9) coolant = 'M09';
        else if (mNum === 29) {
          rigidTapSync = true;
          sawM29OnLine = true;
        } else if (mNum === 21 || mNum === 25) tailstockEngaged = true;
        else if (mNum === 22 || mNum === 26) tailstockEngaged = false;
        else if (mNum === 0) {
          spindle = 'M05';
          progStatus = 'M00';
        } else if (mNum === 1) {
          progStatus = 'M01';
        } else if (mNum === 2) {
          spindle = 'M05';
          coolant = 'M09';
          rigidTapSync = false;
          progStatus = 'M02';
        } else if (mNum === 30) {
          spindle = 'M05';
          coolant = 'M09';
          rigidTapSync = false;
          progStatus = 'M30';
        }
      }

      if (/\bG0*80\b/.test(clean) || /\bT\d+\b/.test(clean)) {
        if (!sawM29OnLine) rigidTapSync = false;
      }
      if (/\bG(?:0*84|184|33\.1)\b/.test(clean)) {
        rigidTapSync = true;
        if (spindle === 'M05') {
          spindle = /\bG184\b/.test(clean) ? 'M04' : 'M03';
        }
      } else if (/\bG0*[0123]\b/.test(clean) && !sawM29OnLine) {
        rigidTapSync = false;
      }
    }

    // Refine live spindle direction during active motion segments (e.g., canned G84 tap retract reversal)
    if (
      !isManualLine &&
      machineFnLineIdx < 0 &&
      !isAtProgramEnd &&
      spindle !== 'M05' &&
      activeSimInfo.seg?.spindleDir
    ) {
      spindle = activeSimInfo.seg.spindleDir === 'CCW' ? 'M04' : 'M03';
    }

    return {
      spindle,
      coolant,
      rigidTapSync,
      tailstockEngaged,
      progStatus,
    };
  }, [
    effectiveResult.lines,
    manualGcodeOverride,
    simProgress,
    simPlaying,
    totalDuration,
    onlyUpToSelected,
    flowSelection,
    ops,
    activeGcodeIdx,
    activeSimInfo.seg,
    stock.useTailstock,
  ]);
  const activeToolFor2D = useMemo(() => {
    return tools.find((t) => t.id === activeSimInfo.seg?.toolId) || tools[0];
  }, [activeSimInfo.seg, tools]);

  const selectedOpFor2D = useMemo(() => {
    if (flowSelection.kind !== 'BLOCK') return undefined;
    return ops.find((o) => o.id === flowSelection.opId);
  }, [flowSelection, ops]);

  useEffect(() => {
    try {
      appStorage.setItem('turncam_approved_warnings_v1', JSON.stringify(approvedWarningKeys));
    } catch {
      // Ignore storage quota errors
    }
  }, [approvedWarningKeys]);

  const getWarningSignature = useCallback(
    (w: CamWarning) => `${w.level}::${w.opId || 'global'}::${w.msg}`,
    []
  );

  const getTurretConflictSignature = useCallback(
    (station: number, uniqueToolIds: string[]) =>
      `tconf::${station}::${[...uniqueToolIds].sort().join(',')}`,
    []
  );

  const approvedWarningSet = useMemo(() => new Set(approvedWarningKeys), [approvedWarningKeys]);

  const visibleWarnings = useMemo(
    () => effectiveResult.warnings.filter((w) => !approvedWarningSet.has(getWarningSignature(w))),
    [effectiveResult.warnings, approvedWarningSet, getWarningSignature]
  );

  const approvedWarnings = useMemo(
    () => effectiveResult.warnings.filter((w) => approvedWarningSet.has(getWarningSignature(w))),
    [effectiveResult.warnings, approvedWarningSet, getWarningSignature]
  );

  const handleApproveWarningKey = useCallback((sig: string, toastMsg?: string) => {
    setApprovedWarningKeys((prev) => (prev.includes(sig) ? prev : [...prev, sig]));
    if (toastMsg) {
      setCopyBanner(toastMsg);
      setTimeout(() => setCopyBanner(null), 2600);
    }
  }, []);

  const handleUnapproveWarningKey = useCallback((sig: string) => {
    setApprovedWarningKeys((prev) => prev.filter((k) => k !== sig));
  }, []);

  const turretOccupancy = useMemo(
    () => computeTurretOccupancy(ops, tools, postConfig.tDigits, 8),
    [ops, tools, postConfig.tDigits]
  );

  const visibleTurretConflicts = useMemo(
    () =>
      backplotActive
        ? []
        : turretOccupancy.conflicts.filter(
            (c) => !approvedWarningSet.has(getTurretConflictSignature(c.station, c.uniqueToolIds))
          ),
    [backplotActive, turretOccupancy.conflicts, approvedWarningSet, getTurretConflictSignature]
  );

  const dncCanSend = backplotActive
    ? Boolean(backplotText.trim()) &&
      backplotLimitations(backplotText, stock.workOffset).length === 0 &&
      !effectiveResult.warnings.some((warning) => warning.level === 'error')
    : !camResult.hookError &&
      !camResult.warnings.some((warning) => warning.level === 'error') &&
      turretOccupancy.conflicts.length === 0;

  const approvedTurretConflicts = useMemo(
    () =>
      backplotActive
        ? []
        : turretOccupancy.conflicts.filter((c) =>
            approvedWarningSet.has(getTurretConflictSignature(c.station, c.uniqueToolIds))
          ),
    [backplotActive, turretOccupancy.conflicts, approvedWarningSet, getTurretConflictSignature]
  );

  const totalApprovedCount = approvedWarnings.length + approvedTurretConflicts.length;
  const totalUnapprovedCount = visibleWarnings.length + visibleTurretConflicts.length;

  const handleApproveAllVisibleFindings = useCallback(
    (cautionsOnly = false) => {
      const keysToAdd: string[] = [];
      for (const w of visibleWarnings) {
        if (cautionsOnly && w.level === 'error') continue;
        keysToAdd.push(getWarningSignature(w));
      }
      if (!cautionsOnly) {
        for (const c of visibleTurretConflicts) {
          keysToAdd.push(getTurretConflictSignature(c.station, c.uniqueToolIds));
        }
      }
      if (keysToAdd.length === 0) return;
      setApprovedWarningKeys((prev) => Array.from(new Set([...prev, ...keysToAdd])));
      showNotification(
        `Approved ${keysToAdd.length} verification ${
          keysToAdd.length === 1 ? 'finding' : 'findings'
        }`
      );
    },
    [visibleWarnings, visibleTurretConflicts, getWarningSignature, getTurretConflictSignature]
  );

  const handleRestoreAllApprovedFindings = useCallback(() => {
    setApprovedWarningKeys([]);
    setShowApprovedFindings(false);
    showNotification('Restored all approved verification findings');
  }, []);

  const perOpMetrics = useMemo(() => {
    const durationByOpId: Record<string, number> = {};
    const warningByOpId: Record<string, { count: number; level: 'error' | 'warn' }> = {};
    for (const seg of camResult.segments) {
      if (seg.opId) {
        durationByOpId[seg.opId] =
          (durationByOpId[seg.opId] || 0) + (seg.duration || 0) * cycleTimeFactor;
      }
    }
    for (const w of visibleWarnings) {
      if (!w.opId) continue;
      const cur = warningByOpId[w.opId];
      if (!cur) {
        warningByOpId[w.opId] = {
          count: 1,
          level: w.level === 'error' ? 'error' : 'warn',
        };
      } else {
        cur.count += 1;
        if (w.level === 'error') cur.level = 'error';
      }
    }
    return { durationByOpId, warningByOpId };
  }, [camResult.segments, visibleWarnings, cycleTimeFactor]);

  const handleAutoResolveTurretConflicts = useCallback(() => {
    if (turretOccupancy.conflicts.length === 0) return;
    const usedByTool = new Map<string, number>();
    const occupiedStations = new Set<number>();

    // First pass: preserve non-conflicting or primary tool in each station
    for (const pocket of turretOccupancy.pockets) {
      if (pocket.uniqueToolIds.length > 0) {
        const primaryToolId = pocket.uniqueToolIds[0];
        if (!usedByTool.has(primaryToolId)) {
          usedByTool.set(primaryToolId, pocket.station);
          occupiedStations.add(pocket.station);
        }
      }
    }

    const nextOpenStation = () => {
      for (let s = 1; s <= 24; s++) {
        if (!occupiedStations.has(s)) {
          occupiedStations.add(s);
          return s;
        }
      }
      return 8;
    };

    // Assign a dedicated free station to every conflicting secondary tool
    for (const conf of turretOccupancy.conflicts) {
      for (let i = 1; i < conf.uniqueToolIds.length; i++) {
        const tId = conf.uniqueToolIds[i];
        if (!usedByTool.has(tId)) {
          usedByTool.set(tId, nextOpenStation());
        }
      }
    }

    // Update library default stations + per-op overrides where needed
    setTools((prev) =>
      prev.map((t) => {
        const assigned = usedByTool.get(t.id);
        return assigned !== undefined ? { ...t, station: assigned } : t;
      })
    );
    pushOpsHistory(ops);
    setOps((prev) =>
      prev.map((op) => {
        if (!op.enabled || op.type === 'MACHINE_FN') return op;
        const assigned = usedByTool.get(op.toolId);
        if (assigned === undefined) return op;
        return op.toolStation !== undefined ? { ...op, toolStation: assigned } : op;
      })
    );
    showNotification('Auto-resolved turret station conflicts to open pockets');
  }, [turretOccupancy, ops]);

  const handleJumpToOpGcode = useCallback(
    (opId: string) => {
      setBottomPanelOpen(true);
      setBottomTab('GCODE');
      setBackplotActive(false);
      const idx = camResult.lines.findIndex((l) => l.opId === opId);
      if (idx >= 0) {
        handleJumpToGcodeLine(idx);
      }
    },
    [camResult.lines, handleJumpToGcodeLine]
  );

  const handleStartResizeBottom = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      startSplitterDrag(e, 'BOTTOM', e.clientY, bottomDockHeight);
    },
    [bottomDockHeight]
  );

  const handleResetBottomHeight = useCallback(() => {
    setBottomDockHeight(208);
  }, []);

  const handleToggleUseCanned = useCallback(() => {
    setPostConfig((prev) => ({ ...prev, useCanned: !prev.useCanned }));
  }, []);

  const handleToggleShowApprovedFindings = useCallback(() => {
    setShowApprovedFindings((v) => !v);
  }, []);

  const handleToggleFollowSimGcode = useCallback(() => {
    setFollowSimGcode((v) => !v);
  }, []);

  const handleSelectOpBlock = useCallback((opId: string) => {
    setFlowSelection({ kind: 'BLOCK', opId });
  }, []);

  const handleToggleBackplotActive = useCallback((active: boolean) => {
    skipNextAutoSeekRef.current = true;
    setBackplotActive(active);
    setSimPlaying(false);
    setSimProgress(0);
  }, []);

  const handleApplyEditedNc = async (text: string): Promise<boolean> => {
    if (!text.trim()) return false;
    if (!backplotActive && backplotText.trim() && backplotText !== text) {
      const choice = await confirmDialog({
        title: 'Replace NC Buffer?',
        message: 'Applying these edits replaces the existing Backplot NC buffer. Export or copy that program first if you need to keep it.',
        confirmLabel: 'Replace Buffer',
      });
      if (choice !== 'confirm') return false;
    }
    setBackplotText(text);
    skipNextAutoSeekRef.current = true;
    setBackplotActive(true);
    setBottomTab('GCODE');
    setBottomPanelOpen(true);
    setSimPlaying(false);
    setManualGcodeOverride(null);
    setSimProgress(0);
    return true;
  };

  const handleLoadBackplotNc = async (content: string, notice: string) => {
    if (backplotText.trim() && backplotText !== content) {
      const choice = await confirmDialog({
        title: 'Replace NC Buffer?',
        message: 'Loading this program replaces the current Backplot NC buffer. Export or copy that program first if you need to keep it.',
        confirmLabel: 'Replace Buffer',
      });
      if (choice !== 'confirm') return;
    }
    setBackplotText(content);
    skipNextAutoSeekRef.current = true;
    setBackplotActive(true);
    setBottomTab('BACKPLOT');
    setBottomPanelOpen(true);
    setSimPlaying(false);
    setManualGcodeOverride(null);
    setSimProgress(0);
    showNotification(notice);
  };

  const handleLoadCamIntoBackplot = () =>
    handleLoadBackplotNc(
      camResult.lines.map((line) => line.text).join('\n'),
      'Loaded current CAM G-code into External NC Backplotter'
    );

  const projectSignature = useMemo(
    () =>
      JSON.stringify({
        stock,
        odProfile,
        idProfile,
        sketchModel,
        op1Snapshot,
        op2Setup,
        ops,
        progNum: postConfig.progNum,
        units: postConfig.units,
        turret: postConfig.turret,
      }),
    [stock, odProfile, idProfile, sketchModel, op1Snapshot, op2Setup, ops, postConfig.progNum, postConfig.units, postConfig.turret]
  );

  useEffect(() => {
    if (cleanProjectSig === null) {
      setCleanProjectSig(projectSignature);
    }
  }, [cleanProjectSig, projectSignature]);

  const isProjectDirty = cleanProjectSig !== null && cleanProjectSig !== projectSignature;

  useEffect(() => {
    const desktop = window.alphaTurnDesktop;
    if (desktop) {
      desktop.setProjectDirty(isProjectDirty);
      return;
    }
    if (!isProjectDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isProjectDirty]);

  const kbActions = {
    workspaceTab,
    togglePlay: handleTogglePlay,
    stepSeg: handleStepSegment,
    save: () => void handlePrimarySave(),
    saveAs: () => void writeProjectFile(true),
    open: () => void handleOpenProjectFile(),
    newProject: () => setProjectModalState({ open: true, tab: 'NEW' }),
    contextHelp: () => {
      const selOp =
        flowSelection.kind === 'BLOCK' ? ops.find((o) => o.id === flowSelection.opId) : undefined;
      openHelp(selOp ? `block:${selOp.type}` : 'getting-started');
    },
    switchTab: (tab: MainWorkspaceTab) => {
      if (tab !== 'CONTOURS') setChainPickOpId(null);
      setWorkspaceTab(tab);
    },
  };
  const kbActionsRef = useRef(kbActions);
  kbActionsRef.current = kbActions;

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        kbActionsRef.current.contextHelp();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 's') {
          e.preventDefault();
          if (e.shiftKey && window.alphaTurnDesktop) kbActionsRef.current.saveAs();
          else kbActionsRef.current.save();
          return;
        }
        if (key === 'o' && !e.shiftKey) {
          e.preventDefault();
          kbActionsRef.current.open();
          return;
        }
        if (key === 'n' && !e.shiftKey) {
          e.preventDefault();
          kbActionsRef.current.newProject();
          return;
        }
        const tabIndex = ['1', '2', '3', '4'].indexOf(e.key);
        if (tabIndex >= 0 && !e.shiftKey) {
          e.preventDefault();
          kbActionsRef.current.switchTab(
            (['FLOW', 'CONTOURS', 'TOOLS', 'POST'] as const)[tabIndex]
          );
          return;
        }
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active?.isContentEditable) {
        return;
      }
      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        setAddBlockMenuOpen(false);
        setFlowContextMenu(null);
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (kbActionsRef.current.workspaceTab !== 'FLOW') return;
      if (e.key === ' ') {
        e.preventDefault();
        kbActionsRef.current.togglePlay();
      } else if (e.key === '[') {
        e.preventDefault();
        kbActionsRef.current.stepSeg(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        kbActionsRef.current.stepSeg(1);
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setShowDroStrip((v) => !v);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  const menuActionsRef = useRef<(command: DesktopMenuCommand) => void>(() => undefined);
  menuActionsRef.current = (command) => {
    const sendEditShortcut = (key: 'z' | 'y') => {
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || active?.isContentEditable) {
        document.execCommand(key === 'z' ? 'undo' : 'redo');
        return;
      }
      (active ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })
      );
    };
    switch (command) {
      case 'new-project':
        kbActions.newProject();
        break;
      case 'wizard':
        setWizardOpen(true);
        break;
      case 'open':
        kbActions.open();
        break;
      case 'save':
        kbActions.save();
        break;
      case 'save-as':
        kbActions.saveAs();
        break;
      case 'save-and-close':
        void writeProjectFile(false).then((saved) => {
          if (saved) window.alphaTurnDesktop?.closeAfterSave();
        });
        break;
      case 'project-library':
        setProjectModalState({ open: true, tab: 'SAVED' });
        break;
      case 'import-file':
        fileInputRef.current?.click();
        break;
      case 'export-dxf':
        handleExportDxfFile();
        break;
      case 'setup-sheet':
        setSetupSheetOpen(true);
        break;
      case 'dnc':
        setDncModalOpen(true);
        break;
      case 'undo':
        sendEditShortcut('z');
        break;
      case 'redo':
        sendEditShortcut('y');
        break;
      case 'tab-flow':
        kbActions.switchTab('FLOW');
        break;
      case 'tab-contours':
        kbActions.switchTab('CONTOURS');
        break;
      case 'tab-tools':
        kbActions.switchTab('TOOLS');
        break;
      case 'tab-post':
        kbActions.switchTab('POST');
        break;
      case 'toggle-theme':
        toggleTheme();
        break;
      case 'shortcuts':
        setShortcutsOpen(true);
        break;
      case 'start-page':
        setStartPageOpen(true);
        break;
      case 'theme-contrast':
        setTheme(theme === 'contrast' ? 'dark' : 'contrast');
        break;
      case 'help':
        kbActions.contextHelp();
        break;
      case 'about':
        setAboutOpen(true);
        break;
    }
  };

  const openPathRef = useRef(handleOpenProjectPath);
  openPathRef.current = handleOpenProjectPath;

  useEffect(() => {
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    const offMenu = desktop.onMenuCommand((command) => menuActionsRef.current(command));
    const offOpen = desktop.onOpenProjectRequest((filePath) => void openPathRef.current(filePath));
    // A project passed on the command line (double-clicked .atp) replaces the restored draft.
    void desktop.takePendingOpenPath().then((filePath) => {
      if (filePath) void openPathRef.current(filePath);
    });
    return () => {
      offMenu();
      offOpen();
    };
  }, []);

  useEffect(() => {
    const name = currentFile?.name ?? (stock.projectTitle || 'Untitled');
    document.title = `${isProjectDirty ? '• ' : ''}${name} — AlphaTurn`;
  }, [currentFile, stock.projectTitle, isProjectDirty]);

  useEffect(() => {
    if (!startPageOpen) return;
    const desktop = window.alphaTurnDesktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop
      .listRecentFiles()
      .then((paths) => {
        if (!cancelled) setRecentFilePaths(paths);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [startPageOpen]);

  const wizardMounted = useMountOnFirstOpen(wizardOpen);
  const customJawMounted = useMountOnFirstOpen(customJawModalOpen);
  const setupSheetMounted = useMountOnFirstOpen(setupSheetOpen);
  const toolholderEditorMounted = useMountOnFirstOpen(toolholderEditorToolId !== null);
  const softJawMounted = useMountOnFirstOpen(softJawModalOpen);
  return {
    aboutOpen,
    activeChainPickTarget,
    activeGcodeIdx,
    activeLineLabel,
    activeMCodes,
    shopSettings,
    shopSettingsError,
    saveShopSettings,
    shopSettingsTab,
    setShopSettingsTab,
    cycleCalibration,
    cycleTimeFactor,
    estimatedDuration,
    activeProjectId,
    activeResizeTarget,
    activeSetup,
    activeSimInfo,
    activeToolFor2D,
    addBlockMenuOpen,
    allBlocksChecked,
    approvedTurretConflicts,
    approvedWarnings,
    backplotActive,
    backplotResult,
    backplotText,
    bottomDockHeight,
    bottomPanelOpen,
    bottomTab,
    cadImportFile,
    camResult,
    effectiveResult,
    centerViewMode,
    confirmDialog,
    confirmDialogElement,
    confirmDiscardChanges,
    copyBanner,
    currentFile,
    customJawModalOpen,
    customJawMounted,
    customJawProfiles,
    customScriptTrusted,
    desktopMode,
    displayedResidualPoly,
    displayedResidualPolys,
    displayedMachinedPolys,
    displayedSegments,
    dncCanSend,
    dncMachines,
    dncModalOpen,
    dncPorts,
    dncPortsLoading,
    dncTransferActive,
    dncTransferError,
    dncTransferProgress,
    dragOpIdx,
    dropSlug,
    hideSlug,
    dropTarget,
    dxfImportDraft,
    fileInputRef,
    flowContextMenu,
    flowSelection,
    followSimGcode,
    getTurretConflictSignature,
    getWarningSignature,
    handleAddBlock,
    handleApplyChainPick,
    handleApplyWizard,
    handleApproveAllVisibleFindings,
    handleApproveWarningKey,
    handleAutoResolveTurretConflicts,
    handleCancelDncTransfer,
    handleCancelJawPick3D,
    handleChangeDncMachines,
    handleCopyNc,
    handleCreateNewProject,
    handleCreateRecoveryBackup,
    handleDeleteSavedProject,
    handleDeleteSelectedBlock,
    handleDownloadNc,
    handleDuplicateSavedProject,
    handleDuplicateSelectedBlock,
    handleExportDxfFile,
    handleExportSavedProjectFile,
    handleCreateRearSetup,
    handleRefreshRearStockAndJaws,
    prepareRearGripSelection,
    prepareRearDrawingUpdate,
    applyRearDrawingUpdate,
    rearDrawingStatus,
    handleImportFile,
    handleJumpToGcodeLine,
    handleJumpToOpGcode,
    handleLoadCamIntoBackplot,
    handleLoadBackplotNc,
    handleApplyEditedNc,
    handleLoadPreset,
    handleLoadSavedProject,
    handleMoveBlock,
    handleOpRowKeyDown,
    handleOpenChainPickerForOp,
    handleOpenProjectFile,
    handleOpenProjectPath,
    handlePickJawFeature3D,
    handlePrimarySave,
    handleQuickMachineFeature,
    handleRefreshDncPorts,
    handleResetBottomHeight,
    handleResetSim,
    handleRestoreAllApprovedFindings,
    handleRestoreRecoveryBackup,
    handleSaveCurrentProject,
    handleSaveProjectFile,
    handleScrubSim,
    handleSelectOpBlock,
    handleSketchChangedForChains,
    handleStartDncTransfer,
    handleStartResizeBottom,
    handleStepSegment,
    handleSwitchSetup,
    handleToggleBackplotActive,
    handleToggleDroStrip,
    handleToggleDropSlug,
    handleToggleHideSlug,
    handleToggleFollowSimGcode,
    handleTogglePlay,
    handleToggleShowApprovedFindings,
    handleToggleUnits,
    handleToggleUseCanned,
    handleUnapproveWarningKey,
    helpTopic,
    history,
    historyOpen,
    idContourName,
    idProfile,
    inspectorAdvancedOpen,
    inspectorHelpOpen,
    inspectorSectionTab,
    inspectorTurretOpen,
    isProjectDirty,
    jawPickMode,
    kbActions,
    leftCollapsed,
    leftPanelWidth,
    lenScale,
    odContourName,
    odProfile,
    onlyUpToSelected,
    op2Setup,
    openHelp,
    ops,
    perOpMetrics,
    pickedJawFeature3D,
    postConfig,
    postEditorInitialSection,
    preMaxStateRef,
    presetKey,
    prevViewBeforeJawPickRef,
    projectModalState,
    pushOpsHistory,
    recentFilePaths,
    recoveryBackupError,
    recoveryBackups,
    refreshRecoveryBackups,
    rightCollapsed,
    rightPanelWidth,
    savedProjects,
    selectedBlockOpId,
    selectedOpFor2D,
    selectedToolId,
    setAboutOpen,
    setAddBlockMenuOpen,
    setBackplotActive,
    setBackplotText,
    setBottomPanelOpen,
    setBottomTab,
    setCadImportFile,
    setCenterViewMode,
    setChainPickOpId,
    setCustomJawModalOpen,
    setCustomJawProfiles,
    setCustomScriptTrusted,
    setDncModalOpen,
    setDragOpIdx,
    setDropTarget,
    setDxfImportDraft,
    setFlowContextMenu,
    setFlowSelection,
    setHelpTopic,
    setHistoryOpen,
    setIdContourName,
    setIdProfile: replaceIdProfile,
    setSketchIdProfile: setIdProfile,
    setInspectorAdvancedOpen,
    setInspectorHelpOpen,
    setInspectorSectionTab,
    setInspectorTurretOpen,
    setJawPickMode,
    setLeftCollapsed,
    setLeftPanelWidth,
    setOdContourName,
    setOdProfile: replaceOdProfile,
    setSketchOdProfile: setOdProfile,
    sketchModel,
    setSketchModel,
    sketchSessionKey,
    setOnlyUpToSelected,
    setOps,
    setPostConfig,
    setPostEditorInitialSection,
    setProjectModalState,
    setRightCollapsed,
    setRightPanelWidth,
    setSelectedToolId,
    setSetupSheetOpen,
    setShortcutsOpen,
    setShowDroStrip,
    setShowStartAtLaunch,
    setSimSpeed,
    setSketchTargetSide,
    setSoftJawModalOpen,
    setStartPageOpen,
    setStock,
    setTheme,
    setToolCatalogOpen,
    setToolContextMenu,
    setToolholderEditorToolId,
    setTools,
    setToolsLeftWidth,
    setTurretMapOpenInTools,
    setUserPosts,
    setWizardOpen,
    setWorkspaceTab,
    setupSheetMounted,
    setupSheetOpen,
    shortcutsOpen,
    showApprovedFindings,
    showDroStrip,
    showNotification,
    showStartAtLaunch,
    simPlaying,
    simProgress,
    simSpeed,
    sketchTargetSide,
    softJawModalOpen,
    softJawMounted,
    startPageOpen,
    startSplitterDrag,
    stock,
    theme,
    toolCatalogOpen,
    toolContextMenu,
    toolholderEditorMounted,
    toolholderEditorToolId,
    tools,
    toolsLeftWidth,
    totalApprovedCount,
    totalDuration,
    totalUnapprovedCount,
    turretMapOpenInTools,
    turretOccupancy,
    uCss,
    uFeed,
    uLen,
    units,
    updateOp,
    upsertCustomJawProfile,
    userPosts,
    visibleTurretConflicts,
    visibleWarnings,
    wizardMounted,
    wizardOpen,
    workspaceTab,
  };
}

export type AppController = ReturnType<typeof useAppController>;
