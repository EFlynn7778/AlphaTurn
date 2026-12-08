import { app, dialog, shell } from 'electron';
import electronUpdater from 'electron-updater';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const { autoUpdater } = electronUpdater;

export const RELEASES_URL = 'https://github.com/EFlynn7778/AlphaTurn/releases';
const STARTUP_CHECK_DELAY_MS = 10_000;
const SETTINGS_FILE = 'update-settings.json';

let getWindow = () => undefined;
let onSettingsChanged = () => undefined;
let settings = { autoCheck: true, skippedVersion: null, feedUrl: null };
let checkInFlight = false;
let manualCheck = false;
let downloading = false;
let downloadedVersion = null;

const settingsPath = () => path.join(app.getPath('userData'), SETTINGS_FILE);

function loadSettings() {
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8'));
    settings = {
      autoCheck: parsed.autoCheck !== false,
      skippedVersion: typeof parsed.skippedVersion === 'string' ? parsed.skippedVersion : null,
      feedUrl: typeof parsed.feedUrl === 'string' && parsed.feedUrl.trim() ? parsed.feedUrl : null,
    };
  } catch (error) {
    if (error?.code !== 'ENOENT') console.error('Could not read update settings:', error);
  }
}

function saveSettings() {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(settingsPath(), `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  } catch (error) {
    console.error('Could not save update settings:', error);
  }
  onSettingsChanged();
}

/** The portable .exe extracts to a temp folder on every launch, so it cannot replace itself. */
const isPortableBuild = () => Boolean(process.env.PORTABLE_EXECUTABLE_DIR);

export const updatesSupported = () => app.isPackaged && !isPortableBuild();

export const getAutoCheckEnabled = () => settings.autoCheck;

export function setAutoCheckEnabled(enabled) {
  settings.autoCheck = Boolean(enabled);
  saveSettings();
}

function showMessage(options) {
  const win = getWindow();
  const base = { noLink: true, ...options };
  return win && !win.isDestroyed() ? dialog.showMessageBox(win, base) : dialog.showMessageBox(base);
}

function setProgress(fraction) {
  const win = getWindow();
  if (win && !win.isDestroyed()) win.setProgressBar(fraction);
}

function releaseNotesText(info) {
  const notes = Array.isArray(info.releaseNotes)
    ? info.releaseNotes.map((entry) => entry.note ?? '').join('\n\n')
    : (info.releaseNotes ?? '');
  const plain = String(notes)
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return plain.length > 900 ? `${plain.slice(0, 900).trimEnd()}…` : plain;
}

async function promptToDownload(info) {
  const notes = releaseNotesText(info);
  const { response } = await showMessage({
    type: 'info',
    title: 'Update Available',
    message: `AlphaTurn ${info.version} is available.`,
    detail: `You have version ${app.getVersion()}.${notes ? `\n\nWhat's new:\n${notes}` : ''}`,
    buttons: ['Download Update', 'Remind Me Later', 'Skip This Version'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) {
    downloading = true;
    setProgress(0.01);
    autoUpdater.downloadUpdate().catch(() => undefined);
  } else if (response === 2) {
    settings.skippedVersion = info.version;
    saveSettings();
  }
}

async function promptToInstall(info) {
  const { response } = await showMessage({
    type: 'info',
    title: 'Update Ready',
    message: `AlphaTurn ${info.version} has been downloaded.`,
    detail:
      'Restart now to install it, or keep working and it will be installed the next time you close AlphaTurn.',
    buttons: ['Restart and Install', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  // The main window's close handler still asks to save unsaved project changes first.
  if (response === 0) autoUpdater.quitAndInstall(true, true);
}

function registerUpdaterEvents() {
  autoUpdater.on('update-available', (info) => {
    const wasManual = manualCheck;
    checkInFlight = false;
    manualCheck = false;
    if (!wasManual && settings.skippedVersion === info.version) return;
    void promptToDownload(info);
  });

  autoUpdater.on('update-not-available', () => {
    const wasManual = manualCheck;
    checkInFlight = false;
    manualCheck = false;
    if (!wasManual) return;
    void showMessage({
      type: 'info',
      title: 'No Updates',
      message: "You're up to date.",
      detail: `AlphaTurn ${app.getVersion()} is the latest version.`,
      buttons: ['OK'],
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    setProgress(Math.max(0.01, Math.min(1, progress.percent / 100)));
  });

  autoUpdater.on('update-downloaded', (info) => {
    downloading = false;
    downloadedVersion = info.version;
    setProgress(-1);
    void promptToInstall(info);
  });

  autoUpdater.on('error', (error) => {
    const wasManual = manualCheck;
    const failedDownload = downloading;
    checkInFlight = false;
    manualCheck = false;
    downloading = false;
    setProgress(-1);
    console.error('Auto-update failed:', error);
    if (!wasManual && !failedDownload) return;
    void showMessage({
      type: 'error',
      title: failedDownload ? 'Update Download Failed' : 'Update Check Failed',
      message: failedDownload
        ? 'The update could not be downloaded.'
        : 'AlphaTurn could not check for updates.',
      detail: `${error?.message ?? String(error)}\n\nCheck your network connection, or download the latest installer from the releases page.`,
      buttons: ['OK', 'Open Releases Page'],
      defaultId: 0,
      cancelId: 0,
    }).then(({ response }) => {
      if (response === 1) void shell.openExternal(RELEASES_URL);
    });
  });
}

/**
 * Checks the update feed. Automatic checks stay silent unless an update is found; manual checks
 * always report the outcome.
 */
export async function checkForUpdates({ manual = false } = {}) {
  if (!updatesSupported()) {
    if (!manual) return;
    const portable = isPortableBuild();
    const { response } = await showMessage({
      type: 'info',
      title: 'Check for Updates',
      message: portable
        ? 'The portable edition of AlphaTurn does not update itself.'
        : 'Updates are only available in the installed version of AlphaTurn.',
      detail: 'Download the latest version from the releases page.',
      buttons: ['Open Releases Page', 'Close'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) void shell.openExternal(RELEASES_URL);
    return;
  }

  if (downloadedVersion) {
    if (manual) void promptToInstall({ version: downloadedVersion });
    return;
  }
  if (downloading) {
    if (manual) {
      void showMessage({
        type: 'info',
        title: 'Check for Updates',
        message: 'An update is already downloading.',
        detail: 'Progress is shown on the AlphaTurn taskbar button.',
        buttons: ['OK'],
      });
    }
    return;
  }
  if (checkInFlight) {
    if (manual) manualCheck = true;
    return;
  }

  checkInFlight = true;
  manualCheck = manual;
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // Reported through the 'error' event.
  }
}

/**
 * Configures electron-updater. Releases are read from GitHub by default; set "feedUrl" in
 * <userData>/update-settings.json (or the ALPHATURN_UPDATE_URL environment variable) to an
 * internal web server or HTTP-published file share containing latest.yml and the installer.
 */
export function initUpdater(options) {
  getWindow = options.getWindow;
  onSettingsChanged = options.onSettingsChanged ?? (() => undefined);
  loadSettings();
  if (!updatesSupported()) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = console;

  const feedUrl = process.env.ALPHATURN_UPDATE_URL?.trim() || settings.feedUrl;
  if (feedUrl) autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });

  registerUpdaterEvents();
  if (settings.autoCheck) {
    setTimeout(() => void checkForUpdates({ manual: false }), STARTUP_CHECK_DELAY_MS);
  }
}
