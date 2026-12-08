const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// Loaded synchronously so the renderer can read settings during its first render.
let storageSnapshot = {};
try {
  storageSnapshot = ipcRenderer.sendSync('alphaturn:storage:load-all') || {};
} catch (error) {
  console.error('Could not load AlphaTurn settings storage:', error);
}

contextBridge.exposeInMainWorld('alphaTurnDesktop', {
  storage: {
    snapshot: storageSnapshot,
    setItem: (key, value) => ipcRenderer.send('alphaturn:storage:set', key, value),
    removeItem: (key) => ipcRenderer.send('alphaturn:storage:remove', key),
  },
  getAppInfo: () => ipcRenderer.invoke('alphaturn:app:info'),
  openDataFolder: () => ipcRenderer.invoke('alphaturn:app:open-data-folder'),
  checkForUpdates: () => ipcRenderer.invoke('alphaturn:app:check-for-updates'),
  onMenuCommand: subscribe('alphaturn:menu-command'),
  onOpenProjectRequest: subscribe('alphaturn:project:open-request'),
  takePendingOpenPath: () => ipcRenderer.invoke('alphaturn:project:take-pending'),
  openProjectFile: () => ipcRenderer.invoke('alphaturn:project:open'),
  openProjectPath: (filePath) => ipcRenderer.invoke('alphaturn:project:open-path', filePath),
  saveProjectFileAs: (content, defaultName) =>
    ipcRenderer.invoke('alphaturn:project:save-as', { content, defaultName }),
  saveProjectFileToPath: (content, filePath) =>
    ipcRenderer.invoke('alphaturn:project:save-to-path', { content, filePath }),
  listRecentFiles: () => ipcRenderer.invoke('alphaturn:recent:list'),
  setProjectDirty: (isDirty) => ipcRenderer.send('alphaturn:window:set-project-dirty', isDirty),
  closeAfterSave: () => ipcRenderer.send('alphaturn:window:close-after-save'),
  createRecoveryBackup: (content) => ipcRenderer.invoke('alphaturn:recovery:create', content),
  listRecoveryBackups: () => ipcRenderer.invoke('alphaturn:recovery:list'),
  readRecoveryBackup: (id) => ipcRenderer.invoke('alphaturn:recovery:read', id),
  listSerialPorts: () => ipcRenderer.invoke('alphaturn:dnc:list-ports'),
  startDncTransfer: (profile, program) =>
    ipcRenderer.invoke('alphaturn:dnc:start', { profile, program }),
  cancelDncTransfer: () => ipcRenderer.invoke('alphaturn:dnc:cancel'),
  onDncTransferProgress: subscribe('alphaturn:dnc:progress'),
  exportToolFile: (content, defaultName, kind) =>
    ipcRenderer.invoke('alphaturn:tools:export', { content, defaultName, kind }),
  importToolFile: () => ipcRenderer.invoke('alphaturn:tools:import'),
  getSharedToolLibrary: () => ipcRenderer.invoke('alphaturn:tools:shared-get'),
  linkSharedToolLibrary: (mode, content) =>
    ipcRenderer.invoke('alphaturn:tools:shared-link', { mode, content }),
  unlinkSharedToolLibrary: () => ipcRenderer.invoke('alphaturn:tools:shared-unlink'),
  writeSharedToolLibrary: (content, expectedMtimeMs, force) =>
    ipcRenderer.invoke('alphaturn:tools:shared-write', { content, expectedMtimeMs, force }),
});
