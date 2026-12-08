import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerDncHandlers } from './dnc.mjs';
import { buildApplicationMenu } from './menu.mjs';
import { registerToolLibraryHandlers } from './toolLibraryFiles.mjs';
import {
  getRecentFiles,
  clearRecentFiles,
  isProjectPath,
  registerProjectHandlers,
  setRecentFilesListener,
} from './projectFiles.mjs';
import {
  flushStorage,
  flushStorageSync,
  hasPendingStorageWrites,
  registerStorageHandlers,
} from './storage.mjs';
import {
  checkForUpdates,
  getAutoCheckEnabled,
  initUpdater,
  setAutoCheckEnabled,
  updatesSupported,
} from './updater.mjs';
import { loadWindowState, trackWindowState } from './windowState.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const APP_USER_MODEL_ID = 'com.alphaturn.cam';

let mainWindow;
let splashWindow;
let splashShownAt = 0;
/** Minimum time the splash screen stays up, so it reads as intentional rather than a flicker. */
const SPLASH_MIN_VISIBLE_MS = 3000;
let projectIsDirty = false;
let closeConfirmationOpen = false;
let allowWindowClose = false;
let rendererReady = false;
let pendingOpenPath = null;
const offeredOpenPaths = new Set();

function findProjectPathInArgs(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  const match = args.find(
    (arg) =>
      typeof arg === 'string' && !arg.startsWith('-') && isProjectPath(arg) && existsSync(arg)
  );
  return match ? path.resolve(match) : null;
}

function sendCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('alphaturn:menu-command', command);
}

function requestOpenProject(filePath) {
  const resolved = path.resolve(filePath);
  offeredOpenPaths.add(resolved.toLowerCase());
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    mainWindow.webContents.send('alphaturn:project:open-request', resolved);
  } else {
    pendingOpenPath = resolved;
  }
}

function refreshApplicationMenu() {
  Menu.setApplicationMenu(
    buildApplicationMenu({
      sendCommand,
      recentFiles: getRecentFiles(),
      openRecent: (filePath) => requestOpenProject(filePath),
      clearRecent: () => clearRecentFiles(),
      updates: {
        supported: updatesSupported(),
        autoCheck: getAutoCheckEnabled(),
        check: () => void checkForUpdates({ manual: true }),
        setAutoCheck: (enabled) => setAutoCheckEnabled(enabled),
      },
    })
  );
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 440,
    height: 240,
    frame: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#141517',
    icon: path.join(currentDir, 'assets', 'AlphaTurn.ico'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  splashShownAt = Date.now();
  splashWindow.once('ready-to-show', () => splashWindow?.show());
  splashWindow.on('closed', () => {
    splashWindow = undefined;
  });
  void splashWindow.loadFile(path.join(currentDir, 'splash.html'), {
    query: { version: app.getVersion() },
  });
}

function closeSplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.destroy();
  splashWindow = undefined;
}

function isAppUrl(url) {
  if (url.startsWith('file://')) return true;
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  return Boolean(!app.isPackaged && devUrl && url.startsWith(new URL(devUrl).origin));
}

function createWindow() {
  const windowState = loadWindowState();
  mainWindow = new BrowserWindow({
    x: windowState.x,
    y: windowState.y,
    width: windowState.width,
    height: windowState.height,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: 'AlphaTurn',
    backgroundColor: '#141517',
    icon: path.join(currentDir, 'assets', 'AlphaTurn.ico'),
    webPreferences: {
      preload: path.join(currentDir, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  trackWindowState(mainWindow);

  const revealWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return;
    if (windowState.isMaximized) mainWindow.maximize();
    mainWindow.show();
    closeSplashWindow();
  };
  let revealScheduled = false;
  const revealAfterSplash = () => {
    if (revealScheduled) return;
    revealScheduled = true;
    const remaining = splashWindow ? SPLASH_MIN_VISIBLE_MS - (Date.now() - splashShownAt) : 0;
    setTimeout(revealWindow, Math.max(0, remaining));
  };
  mainWindow.once('ready-to-show', revealAfterSplash);
  // Never leave the user staring at the splash if the renderer is slow or fails to paint.
  setTimeout(revealWindow, 15_000);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  mainWindow.webContents.on('did-start-loading', () => {
    rendererReady = false;
  });

  mainWindow.on('close', (event) => {
    if (!projectIsDirty || allowWindowClose) return;
    event.preventDefault();
    if (closeConfirmationOpen) return;

    closeConfirmationOpen = true;
    void dialog
      .showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Unsaved Changes',
        message: 'Save changes to this project before closing?',
        detail: 'Your changes will be lost if you close without saving.',
        buttons: ['Save', "Don't Save", 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      })
      .then(({ response }) => {
        if (response === 0) {
          sendCommand('save-and-close');
        } else if (response === 1) {
          projectIsDirty = false;
          allowWindowClose = true;
          mainWindow.close();
        }
      })
      .catch((error) => {
        console.error('Could not confirm application close:', error);
      })
      .finally(() => {
        closeConfirmationOpen = false;
      });
  });
  mainWindow.on('closed', () => {
    mainWindow = undefined;
    projectIsDirty = false;
    closeConfirmationOpen = false;
    allowWindowClose = false;
    rendererReady = false;
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(path.join(currentDir, '..', 'dist', 'index.html'));
  }
}

function registerWindowHandlers() {
  ipcMain.on('alphaturn:window:set-project-dirty', (event, isDirty) => {
    if (event.sender !== mainWindow?.webContents || typeof isDirty !== 'boolean') return;
    projectIsDirty = isDirty;
  });
  ipcMain.on('alphaturn:window:close-after-save', (event) => {
    if (event.sender !== mainWindow?.webContents) return;
    projectIsDirty = false;
    allowWindowClose = true;
    mainWindow.close();
  });
  ipcMain.handle('alphaturn:app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8,
    platform: `${os.type()} ${os.release()} (${process.arch})`,
    userDataPath: app.getPath('userData'),
  }));
  ipcMain.handle('alphaturn:app:open-data-folder', () => shell.openPath(app.getPath('userData')));
  ipcMain.handle('alphaturn:app:check-for-updates', (event) => {
    if (event.sender !== mainWindow?.webContents) return;
    void checkForUpdates({ manual: true });
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  pendingOpenPath = findProjectPathInArgs(process.argv);

  app.on('second-instance', (_event, argv) => {
    const filePath = findProjectPathInArgs(argv);
    if (filePath) {
      requestOpenProject(filePath);
    } else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);
    registerStorageHandlers();
    registerProjectHandlers({
      getWindow: () => mainWindow,
      takePendingOpenPath: () => {
        rendererReady = true;
        const filePath = pendingOpenPath;
        pendingOpenPath = null;
        return filePath;
      },
      isOfferedPath: (filePath) => offeredOpenPaths.has(path.resolve(filePath).toLowerCase()),
    });
    registerDncHandlers();
    registerToolLibraryHandlers({ getWindow: () => mainWindow });
    registerWindowHandlers();
    initUpdater({ getWindow: () => mainWindow, onSettingsChanged: refreshApplicationMenu });
    setRecentFilesListener(refreshApplicationMenu);
    refreshApplicationMenu();
    createSplashWindow();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', (event) => {
    if (!hasPendingStorageWrites()) return;
    event.preventDefault();
    void flushStorage().finally(() => app.quit());
  });

  app.on('will-quit', () => {
    flushStorageSync();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
