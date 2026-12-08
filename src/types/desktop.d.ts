import type { DncMachineProfile } from './cam';

export interface DesktopOpenProjectResult {
  canceled: boolean;
  fileName?: string;
  filePath?: string;
  content?: string;
}

export interface DesktopSaveProjectResult {
  canceled: boolean;
  fileName?: string;
  filePath?: string;
}

export interface DesktopAppInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  v8: string;
  platform: string;
  userDataPath: string;
}

export type DesktopMenuCommand =
  | 'new-project'
  | 'wizard'
  | 'start-page'
  | 'open'
  | 'save'
  | 'save-as'
  | 'save-and-close'
  | 'project-library'
  | 'import-file'
  | 'export-dxf'
  | 'setup-sheet'
  | 'dnc'
  | 'undo'
  | 'redo'
  | 'tab-flow'
  | 'tab-contours'
  | 'tab-tools'
  | 'tab-post'
  | 'toggle-theme'
  | 'theme-contrast'
  | 'help'
  | 'shortcuts'
  | 'about';

export interface DesktopStorageBridge {
  snapshot: Record<string, string>;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface RecoveryBackupSummary {
  id: string;
  projectName: string;
  createdAt: string;
  sizeBytes: number;
}

export interface DncSerialPortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  vendorId?: string;
  productId?: string;
}

export interface DncTransferProgress {
  status: 'CONNECTING' | 'SENDING' | 'COMPLETED' | 'CANCELED';
  sentLines: number;
  totalLines: number;
}

export interface AlphaTurnDesktopBridge {
  storage: DesktopStorageBridge;
  getAppInfo: () => Promise<DesktopAppInfo>;
  openDataFolder: () => Promise<string>;
  checkForUpdates: () => Promise<void>;
  onMenuCommand: (callback: (command: DesktopMenuCommand) => void) => () => void;
  onOpenProjectRequest: (callback: (filePath: string) => void) => () => void;
  takePendingOpenPath: () => Promise<string | null>;
  openProjectFile: () => Promise<DesktopOpenProjectResult>;
  openProjectPath: (filePath: string) => Promise<DesktopOpenProjectResult>;
  saveProjectFileAs: (content: string, defaultName: string) => Promise<DesktopSaveProjectResult>;
  saveProjectFileToPath: (content: string, filePath: string) => Promise<DesktopSaveProjectResult>;
  listRecentFiles: () => Promise<string[]>;
  setProjectDirty: (isDirty: boolean) => void;
  closeAfterSave: () => void;
  createRecoveryBackup: (content: string) => Promise<RecoveryBackupSummary>;
  listRecoveryBackups: () => Promise<RecoveryBackupSummary[]>;
  readRecoveryBackup: (id: string) => Promise<string>;
  listSerialPorts: () => Promise<DncSerialPortInfo[]>;
  startDncTransfer: (
    profile: DncMachineProfile,
    program: string
  ) => Promise<{ canceled: boolean }>;
  cancelDncTransfer: () => Promise<void>;
  onDncTransferProgress: (callback: (progress: DncTransferProgress) => void) => () => void;
  exportToolFile: (
    content: string,
    defaultName: string,
    kind: 'json' | 'csv'
  ) => Promise<{ canceled: boolean; filePath?: string }>;
  importToolFile: () => Promise<{ canceled: boolean; fileName?: string; content?: string }>;
  getSharedToolLibrary: () => Promise<SharedToolLibraryInfo>;
  linkSharedToolLibrary: (
    mode: 'open' | 'create',
    content?: string
  ) => Promise<SharedToolLibraryInfo & { canceled?: boolean }>;
  unlinkSharedToolLibrary: () => Promise<SharedToolLibraryInfo>;
  writeSharedToolLibrary: (
    content: string,
    expectedMtimeMs?: number,
    force?: boolean
  ) => Promise<{ conflict: boolean; mtimeMs: number }>;
}

export interface SharedToolLibraryInfo {
  path: string | null;
  exists?: boolean;
  content?: string;
  mtimeMs?: number;
  error?: string;
}

declare global {
  interface Window {
    alphaTurnDesktop?: AlphaTurnDesktopBridge;
  }
}
