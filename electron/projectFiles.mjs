import { app, dialog, ipcMain } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';

export const PROJECT_EXTENSION = 'atp';
const maxProjectFileBytes = 25 * 1024 * 1024;
const maxRecoveryBackups = 20;
const maxRecentFiles = 10;
const recoveryIdPattern = /^recovery-\d+-[a-f0-9]{6}\.(atp|alphaturn\.json)$/;
const projectDialogFilters = [
  { name: 'AlphaTurn Project (*.atp)', extensions: [PROJECT_EXTENSION] },
  { name: 'Legacy AlphaTurn Project (*.alphaturn.json, *.json)', extensions: ['json'] },
];

const recoveryDirectory = () => path.join(app.getPath('userData'), 'recovery');
const recentFilesPath = () => path.join(app.getPath('userData'), 'recent-files.json');

// Paths the renderer may write to or read from directly. Arbitrary renderer-supplied paths are
// refused: a path must come from a native dialog, the command line, or the recent-files list.
const approvedPaths = new Set();
const pathKey = (filePath) => path.resolve(filePath).toLowerCase();

let recentFiles;
let recoveryBackupQueue = Promise.resolve();

export function isProjectPath(filePath) {
  return typeof filePath === 'string' && /\.(atp|json)$/i.test(filePath);
}

export function approveProjectPath(filePath) {
  approvedPaths.add(pathKey(filePath));
}

function isApprovedPath(filePath) {
  if (!isProjectPath(filePath)) return false;
  const key = pathKey(filePath);
  return approvedPaths.has(key) || getRecentFiles().some((item) => pathKey(item) === key);
}

export function assertProjectContent(content) {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > maxProjectFileBytes) {
    throw new Error('Project file is invalid or exceeds the 25 MB limit.');
  }

  let project;
  try {
    project = JSON.parse(content);
  } catch {
    throw new Error('Project file is not valid JSON.');
  }

  if (
    !project ||
    typeof project !== 'object' ||
    Array.isArray(project) ||
    !project.stock ||
    !Array.isArray(project.odProfile) ||
    !Array.isArray(project.idProfile) ||
    !Array.isArray(project.ops)
  ) {
    throw new Error('File does not contain a valid AlphaTurn project.');
  }

  return project;
}

export function safeProjectFileName(name) {
  const base = path
    .basename(name || 'lathe_project')
    // oxlint-disable-next-line no-control-regex -- strip characters Windows forbids in file names
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.alphaturn\.json$/i, '')
    .replace(/\.(atp|json)$/i, '')
    .trim();
  return `${base || 'lathe_project'}.${PROJECT_EXTENSION}`;
}

async function writeFileAtomic(filePath, content) {
  const tempPath = `${filePath}.${randomBytes(3).toString('hex')}.tmp`;
  await fs.writeFile(tempPath, content, 'utf8');
  try {
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true });
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Recent files
// ---------------------------------------------------------------------------

export function getRecentFiles() {
  if (!recentFiles) {
    recentFiles = [];
    try {
      // Synchronous read keeps menu construction simple; the file is tiny.
      const parsed = JSON.parse(readFileSync(recentFilesPath(), 'utf8'));
      if (Array.isArray(parsed)) {
        recentFiles = parsed.filter((item) => typeof item === 'string' && isProjectPath(item));
      }
    } catch {
      recentFiles = [];
    }
  }
  return recentFiles.filter((item) => existsSync(item));
}

let onRecentFilesChanged = () => {};
export function setRecentFilesListener(listener) {
  onRecentFilesChanged = listener;
}

async function persistRecentFiles() {
  try {
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    await writeFileAtomic(recentFilesPath(), JSON.stringify(recentFiles, null, 2));
  } catch (error) {
    console.error('Could not save the recent files list:', error);
  }
  onRecentFilesChanged();
}

export function addRecentFile(filePath) {
  const resolved = path.resolve(filePath);
  const key = pathKey(resolved);
  getRecentFiles();
  recentFiles = [resolved, ...recentFiles.filter((item) => pathKey(item) !== key)].slice(
    0,
    maxRecentFiles
  );
  app.addRecentDocument(resolved);
  void persistRecentFiles();
}

export function clearRecentFiles() {
  recentFiles = [];
  app.clearRecentDocuments();
  void persistRecentFiles();
}

// ---------------------------------------------------------------------------
// Open / save
// ---------------------------------------------------------------------------

export async function readProjectAt(filePath) {
  if (!isProjectPath(filePath)) {
    throw new Error('Only AlphaTurn project files (.atp) can be opened.');
  }
  const stats = await fs.stat(filePath);
  if (stats.size > maxProjectFileBytes) {
    throw new Error('Project file exceeds the 25 MB limit.');
  }
  const content = await fs.readFile(filePath, 'utf8');
  assertProjectContent(content);
  approveProjectPath(filePath);
  addRecentFile(filePath);
  return {
    canceled: false,
    fileName: path.basename(filePath),
    filePath: path.resolve(filePath),
    content,
  };
}

// ---------------------------------------------------------------------------
// Recovery backups
// ---------------------------------------------------------------------------

async function listRecoveryBackups() {
  const directory = recoveryDirectory();
  let names;
  try {
    names = await fs.readdir(directory);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }

  const backups = await Promise.all(
    names
      .filter((name) => recoveryIdPattern.test(name))
      .map(async (id) => {
        const filePath = path.join(directory, id);
        const [content, stats] = await Promise.all([
          fs.readFile(filePath, 'utf8'),
          fs.stat(filePath),
        ]);
        let projectName = 'Untitled Project';
        try {
          projectName = assertProjectContent(content).stock.projectTitle || projectName;
        } catch {
          projectName = 'Unreadable recovery snapshot';
        }
        return {
          id,
          projectName,
          createdAt: stats.mtime.toISOString(),
          sizeBytes: stats.size,
        };
      })
  );

  return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function writeRecoveryBackup(content) {
  const project = assertProjectContent(content);
  const directory = recoveryDirectory();
  await fs.mkdir(directory, { recursive: true });

  const hash = createHash('sha256').update(content).digest('hex');
  const existing = await listRecoveryBackups();
  if (existing.length > 0) {
    const newestContent = await fs.readFile(path.join(directory, existing[0].id), 'utf8');
    if (createHash('sha256').update(newestContent).digest('hex') === hash) {
      return existing[0];
    }
  }

  const id = `recovery-${Date.now()}-${randomBytes(3).toString('hex')}.${PROJECT_EXTENSION}`;
  const filePath = path.join(directory, id);
  const tempPath = `${filePath}.tmp`;
  await fs.writeFile(tempPath, content, { encoding: 'utf8', flag: 'wx' });
  await fs.rename(tempPath, filePath);

  const backups = await listRecoveryBackups();
  await Promise.all(
    backups.slice(maxRecoveryBackups).map((backup) => fs.unlink(path.join(directory, backup.id)))
  );

  return {
    id,
    projectName: project.stock.projectTitle || 'Untitled Project',
    createdAt: new Date().toISOString(),
    sizeBytes: Buffer.byteLength(content, 'utf8'),
  };
}

function enqueueRecoveryBackup(content) {
  const result = recoveryBackupQueue.then(() => writeRecoveryBackup(content));
  recoveryBackupQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

export function registerProjectHandlers({ getWindow, takePendingOpenPath, isOfferedPath }) {
  ipcMain.handle('alphaturn:project:open', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Open AlphaTurn Project',
      properties: ['openFile'],
      filters: projectDialogFilters,
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    return readProjectAt(result.filePaths[0]);
  });

  ipcMain.handle('alphaturn:project:open-path', async (_event, filePath) => {
    if (typeof filePath !== 'string' || !(isApprovedPath(filePath) || isOfferedPath(filePath))) {
      throw new Error('This file was not selected through AlphaTurn and cannot be opened.');
    }
    return readProjectAt(filePath);
  });

  ipcMain.handle('alphaturn:project:take-pending', () => takePendingOpenPath());

  ipcMain.handle('alphaturn:project:save-as', async (_event, { content, defaultName }) => {
    assertProjectContent(content);
    const result = await dialog.showSaveDialog(getWindow(), {
      title: 'Save AlphaTurn Project As',
      defaultPath: path.join(app.getPath('documents'), safeProjectFileName(defaultName)),
      filters: [projectDialogFilters[0]],
    });
    if (result.canceled || !result.filePath) return { canceled: true };

    let filePath = result.filePath;
    if (!/\.atp$/i.test(filePath)) filePath = `${filePath}.${PROJECT_EXTENSION}`;
    await writeFileAtomic(filePath, content);
    approveProjectPath(filePath);
    addRecentFile(filePath);
    return { canceled: false, fileName: path.basename(filePath), filePath: path.resolve(filePath) };
  });

  ipcMain.handle('alphaturn:project:save-to-path', async (_event, { content, filePath }) => {
    assertProjectContent(content);
    if (typeof filePath !== 'string' || !isApprovedPath(filePath)) {
      throw new Error('Choose Save As to pick a location for this project.');
    }
    await writeFileAtomic(filePath, content);
    addRecentFile(filePath);
    return { canceled: false, fileName: path.basename(filePath), filePath: path.resolve(filePath) };
  });

  ipcMain.handle('alphaturn:recent:list', () => getRecentFiles());
  ipcMain.handle('alphaturn:recent:clear', () => clearRecentFiles());

  ipcMain.handle('alphaturn:recovery:create', (_event, content) => enqueueRecoveryBackup(content));
  ipcMain.handle('alphaturn:recovery:list', () => listRecoveryBackups());
  ipcMain.handle('alphaturn:recovery:read', async (_event, id) => {
    if (typeof id !== 'string' || !recoveryIdPattern.test(id)) {
      throw new Error('Invalid recovery snapshot.');
    }
    const content = await fs.readFile(path.join(recoveryDirectory(), id), 'utf8');
    assertProjectContent(content);
    return content;
  });
}
