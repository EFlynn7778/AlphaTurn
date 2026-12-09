import { PART_PRESETS } from '../data/presets';
import type {
  CamOperation,
  DncMachineProfile,
  ProfileVertex,
  SecondarySetupData,
  StockConfig,
} from '../types/cam';
import { appStorage } from '../utils/appStorage';
import { parseDncMachineProfiles } from '../utils/dnc';
import type { FlowSelection, MainWorkspaceTab } from './workspace';
import type { SketchModel } from '../components/ContourSketchEditor';
import { cloneSketchModel, isSketchModel } from './sketchPersistence';

export const WORKING_DRAFT_STORAGE_KEY = 'turncam_working_draft_v1';

export interface WorkingDraftSnapshot {
  sketchModel?: SketchModel;
  version: 1;
  presetKey: string;
  activeProjectId: string | null;
  workspaceTab: MainWorkspaceTab;
  centerViewMode: '3D' | '2D' | 'SPLIT';
  sketchTargetSide: 'OD' | 'ID';
  flowSelection: FlowSelection;
  stock: StockConfig;
  odProfile: ProfileVertex[];
  idProfile: ProfileVertex[];
  odContourName: string;
  idContourName: string;
  ops: CamOperation[];
  activeSetup: 1 | 2;
  op1Snapshot: SecondarySetupData | null;
  op2Setup: SecondarySetupData | null;
  dncMachines: DncMachineProfile[];
  cleanProjectSig: string | null;
  customScriptTrusted: boolean;
  currentFile: CurrentProjectFile | null;
}

export interface CurrentProjectFile {
  path: string;
  name: string;
}

export function loadWorkingDraft(): WorkingDraftSnapshot | null {
  try {
    const raw = appStorage.getItem(WORKING_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.stock ||
      typeof parsed.stock.od !== 'number' ||
      !Array.isArray(parsed.odProfile) ||
      !Array.isArray(parsed.idProfile) ||
      !Array.isArray(parsed.ops)
    ) {
      return null;
    }
    let sketchModel = cloneSketchModel(parsed.sketchModel);
    if (parsed.sketchModel === undefined) {
      try {
        const legacyKey = 'turncam_active_sketch_draft_v1';
        const legacyRaw = appStorage.getItem(legacyKey);
        if (legacyRaw) {
          const legacy = JSON.parse(legacyRaw);
          if (
            legacy?.odJson === JSON.stringify(parsed.odProfile) &&
            legacy?.idJson === JSON.stringify(parsed.idProfile)
          ) {
            if (!isSketchModel(legacy.sketch)) {
              console.error(
                'Could not migrate the legacy sketch working draft.',
                new Error('Invalid editable sketch')
              );
            } else {
              sketchModel = structuredClone(legacy.sketch);
              try {
                appStorage.setItem(
                  WORKING_DRAFT_STORAGE_KEY,
                  JSON.stringify({ ...parsed, sketchModel })
                );
                appStorage.removeItem(legacyKey);
              } catch (error) {
                console.error('Could not save the migrated sketch working draft.', error);
              }
            }
          }
        }
      } catch (error) {
        console.error('Could not migrate the legacy sketch working draft.', error);
      }
    }
    const workspaceTab: MainWorkspaceTab =
      parsed.workspaceTab === 'FLOW' ||
      parsed.workspaceTab === 'CONTOURS' ||
      parsed.workspaceTab === 'TOOLS' ||
      parsed.workspaceTab === 'POST'
        ? parsed.workspaceTab
        : 'FLOW';
    const centerViewMode: '3D' | '2D' | 'SPLIT' =
      parsed.centerViewMode === '3D' ||
      parsed.centerViewMode === '2D' ||
      parsed.centerViewMode === 'SPLIT'
        ? parsed.centerViewMode
        : '3D';
    const sketchTargetSide: 'OD' | 'ID' = parsed.sketchTargetSide === 'ID' ? 'ID' : 'OD';
    const ops: CamOperation[] = parsed.ops;
    let flowSelection: FlowSelection =
      ops.length > 0 ? { kind: 'BLOCK', opId: ops[0].id } : { kind: 'SETUP' };
    if (parsed.flowSelection && typeof parsed.flowSelection === 'object') {
      const fs = parsed.flowSelection as FlowSelection;
      if (fs.kind === 'SETUP' || fs.kind === 'CONTOUR_OD' || fs.kind === 'CONTOUR_ID') {
        flowSelection = fs;
      } else if (fs.kind === 'BLOCK' && ops.some((o) => o.id === fs.opId)) {
        flowSelection = fs;
      }
    }
    let dncMachines: DncMachineProfile[] = [];
    try {
      dncMachines = parseDncMachineProfiles(parsed.dncMachines);
    } catch (error) {
      console.error('Could not restore DNC machine profiles from the working draft.', error);
    }
    return {
      version: 1,
      sketchModel,
      presetKey: typeof parsed.presetKey === 'string' ? parsed.presetKey : 'stepped_shaft',
      activeProjectId: typeof parsed.activeProjectId === 'string' ? parsed.activeProjectId : null,
      workspaceTab,
      centerViewMode,
      sketchTargetSide,
      flowSelection,
      stock: { ...PART_PRESETS.stepped_shaft.stock, ...parsed.stock },
      odProfile: parsed.odProfile,
      idProfile: parsed.idProfile,
      odContourName: typeof parsed.odContourName === 'string' ? parsed.odContourName : 'Outside',
      idContourName:
        typeof parsed.idContourName === 'string' ? parsed.idContourName : 'Inside Bore',
      ops,
      activeSetup: parsed.activeSetup === 2 ? 2 : 1,
      op1Snapshot:
        parsed.op1Snapshot && typeof parsed.op1Snapshot === 'object'
          ? { ...parsed.op1Snapshot, sketchModel: cloneSketchModel(parsed.op1Snapshot.sketchModel) }
          : null,
      op2Setup:
        parsed.op2Setup && typeof parsed.op2Setup === 'object'
          ? { ...parsed.op2Setup, sketchModel: cloneSketchModel(parsed.op2Setup.sketchModel) }
          : null,
      dncMachines,
      cleanProjectSig: typeof parsed.cleanProjectSig === 'string' ? parsed.cleanProjectSig : null,
      customScriptTrusted:
        typeof parsed.customScriptTrusted === 'boolean' ? parsed.customScriptTrusted : true,
      currentFile:
        parsed.currentFile &&
        typeof parsed.currentFile.path === 'string' &&
        typeof parsed.currentFile.name === 'string'
          ? { path: parsed.currentFile.path, name: parsed.currentFile.name }
          : null,
    };
  } catch (error) {
    console.error('Could not restore the working draft.', error);
    return null;
  }
}
