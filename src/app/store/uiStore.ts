import type { Dispatch, SetStateAction } from 'react';
import { create } from 'zustand';
import type { BottomDockTab } from '../../components/BottomGcodeDock';
import type { MainWorkspaceTab } from '../workspace';

export type ResizeTarget = 'LEFT' | 'RIGHT' | 'BOTTOM' | 'TOOLS_LEFT';
export type InspectorSectionTab = 'GEOMETRY' | 'TOOLING' | 'FEEDS' | 'ALL';

/**
 * Window-level UI state: layout, menus, open dialogs and view toggles. None of this is part of
 * the project document, so it is not saved in .atp files or tracked by undo/redo.
 */
export interface UiState {
  shopSettingsTab: 'CUTTING' | 'CALIBRATION' | 'MACHINES' | null;
  workspaceTab: MainWorkspaceTab;
  centerViewMode: '3D' | '2D' | 'SPLIT';
  sketchTargetSide: 'OD' | 'ID';
  onlyUpToSelected: boolean;
  addBlockMenuOpen: boolean;

  bottomPanelOpen: boolean;
  bottomTab: BottomDockTab;
  leftPanelWidth: number;
  rightPanelWidth: number;
  toolsLeftWidth: number;
  bottomDockHeight: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  activeResizeTarget: ResizeTarget | null;
  showDroStrip: boolean;
  followSimGcode: boolean;

  dragOpIdx: number | null;
  dropTarget: { idx: number; pos: 'BEFORE' | 'AFTER' } | null;
  flowContextMenu: { x: number; y: number; opId: string } | null;
  toolContextMenu: { x: number; y: number; toolId: string } | null;

  turretMapOpenInTools: boolean;
  inspectorTurretOpen: boolean;
  inspectorAdvancedOpen: boolean;
  inspectorSectionTab: InspectorSectionTab;
  inspectorHelpOpen: boolean;
  showApprovedFindings: boolean;

  shortcutsOpen: boolean;
  /** Open help topic id, or null when the Help panel is closed. */
  helpTopic: string | null;
  aboutOpen: boolean;
  startPageOpen: boolean;
  historyOpen: boolean;
  toolCatalogOpen: boolean;
  toolholderEditorToolId: string | null;
  dncModalOpen: boolean;
  setupSheetOpen: boolean;
  wizardOpen: boolean;
  customJawModalOpen: boolean;
  softJawModalOpen: boolean;
  postEditorInitialSection: string | null;
  copyBanner: string | null;
}

export const initialUiState: UiState = {
  shopSettingsTab: null,
  workspaceTab: 'FLOW',
  centerViewMode: '3D',
  sketchTargetSide: 'OD',
  onlyUpToSelected: false,
  addBlockMenuOpen: false,

  bottomPanelOpen: true,
  bottomTab: 'GCODE',
  leftPanelWidth: 300,
  rightPanelWidth: 390,
  toolsLeftWidth: 380,
  bottomDockHeight: 208,
  leftCollapsed: false,
  rightCollapsed: false,
  activeResizeTarget: null,
  showDroStrip: true,
  followSimGcode: true,

  dragOpIdx: null,
  dropTarget: null,
  flowContextMenu: null,
  toolContextMenu: null,

  turretMapOpenInTools: true,
  inspectorTurretOpen: false,
  inspectorAdvancedOpen: false,
  inspectorSectionTab: 'GEOMETRY',
  inspectorHelpOpen: false,
  showApprovedFindings: false,

  shortcutsOpen: false,
  helpTopic: null,
  aboutOpen: false,
  startPageOpen: false,
  historyOpen: false,
  toolCatalogOpen: false,
  toolholderEditorToolId: null,
  dncModalOpen: false,
  setupSheetOpen: false,
  wizardOpen: false,
  customJawModalOpen: false,
  softJawModalOpen: false,
  postEditorInitialSection: null,
  copyBanner: null,
};

export const useUiStore = create<UiState>()(() => ({ ...initialUiState }));

type UiSetter<K extends keyof UiState> = Dispatch<SetStateAction<UiState[K]>>;

const setterCache = new Map<keyof UiState, unknown>();

/** Stable setter for one key; accepts a value or an updater function like a useState setter. */
export function uiSetter<K extends keyof UiState>(key: K): UiSetter<K> {
  let setter = setterCache.get(key) as UiSetter<K> | undefined;
  if (!setter) {
    setter = (action) =>
      useUiStore.setState(
        (state) =>
          ({
            [key]:
              typeof action === 'function'
                ? (action as (prev: UiState[K]) => UiState[K])(state[key])
                : action,
          }) as Partial<UiState>
      );
    setterCache.set(key, setter);
  }
  return setter;
}

/** Drop-in replacement for `useState` backed by the shared UI store. */
export function useUiState<K extends keyof UiState>(key: K): [UiState[K], UiSetter<K>] {
  return [useUiStore((state) => state[key]), uiSetter(key)];
}
