import { app, dialog, ipcMain } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const maxToolFileBytes = 10 * 1024 * 1024;
const jsonFilter = { name: 'AlphaTurn Tool Library (*.json)', extensions: ['json'] };
const csvFilter = { name: 'Tool List CSV (*.csv)', extensions: ['csv'] };

// The linked shop-wide library path lives in the main process so the renderer never supplies a
// path to read or write; it can only pick one through a native dialog.
const sharedConfigPath = () => path.join(app.getPath('userData'), 'shared-tool-library.json');
let sharedPath;

async function loadSharedPath() {
  if (sharedPath !== undefined) return sharedPath;
  try {
    const data = JSON.parse(await fs.readFile(sharedConfigPath(), 'utf8'));
    sharedPath = typeof data.path === 'string' && /\.json$/i.test(data.path) ? data.path : null;
  } catch {
    sharedPath = null;
  }
  return sharedPath;
}

async function saveSharedPath(next) {
  sharedPath = next;
  await fs.writeFile(sharedConfigPath(), JSON.stringify({ path: next }), 'utf8');
}

function assertContent(content) {
  if (typeof content !== 'string' || content.length === 0) throw new Error('Nothing to save.');
  if (Buffer.byteLength(content, 'utf8') > maxToolFileBytes) {
    throw new Error('The tool library is too large to save.');
  }
}

async function readTextFile(filePath) {
  const stat = await fs.stat(filePath);
  if (stat.size > maxToolFileBytes) throw new Error('The file is too large to be a tool library.');
  return { content: await fs.readFile(filePath, 'utf8'), mtimeMs: stat.mtimeMs };
}

async function writeTextFileAtomic(filePath, content) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(tmp, content, 'utf8');
  try {
    await fs.rename(tmp, filePath);
  } catch (error) {
    await fs.rm(tmp, { force: true });
    throw error;
  }
  return (await fs.stat(filePath)).mtimeMs;
}

async function describeShared() {
  const filePath = await loadSharedPath();
  if (!filePath) return { path: null };
  try {
    const { content, mtimeMs } = await readTextFile(filePath);
    return { path: filePath, exists: true, content, mtimeMs };
  } catch (error) {
    return {
      path: filePath,
      exists: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function registerToolLibraryHandlers({ getWindow }) {
  ipcMain.handle('alphaturn:tools:export', async (_event, { content, defaultName, kind }) => {
    assertContent(content);
    const isCsv = kind === 'csv';
    const ext = isCsv ? 'csv' : 'json';
    const base = Array.from(String(defaultName || 'tool-library'), (ch) =>
      ch.charCodeAt(0) < 0x20 || '<>:"/\\|?*'.includes(ch) ? '_' : ch
    ).join('');
    const result = await dialog.showSaveDialog(getWindow(), {
      title: isCsv ? 'Export Tool List (CSV)' : 'Export Tool Library',
      defaultPath: path.join(app.getPath('documents'), `${base}.${ext}`),
      filters: [isCsv ? csvFilter : jsonFilter],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    let filePath = result.filePath;
    if (!filePath.toLowerCase().endsWith(`.${ext}`)) filePath = `${filePath}.${ext}`;
    await writeTextFileAtomic(filePath, content);
    return { canceled: false, filePath };
  });

  ipcMain.handle('alphaturn:tools:import', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Import Tools',
      properties: ['openFile'],
      filters: [{ name: 'Tool Library (*.json, *.csv)', extensions: ['json', 'csv'] }, jsonFilter, csvFilter],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    const filePath = result.filePaths[0];
    const { content } = await readTextFile(filePath);
    return { canceled: false, fileName: path.basename(filePath), content };
  });

  ipcMain.handle('alphaturn:tools:shared-get', () => describeShared());

  ipcMain.handle('alphaturn:tools:shared-link', async (_event, { mode, content }) => {
    const win = getWindow();
    let filePath;
    if (mode === 'create') {
      assertContent(content);
      const result = await dialog.showSaveDialog(win, {
        title: 'Create Shared Tool Library',
        defaultPath: path.join(app.getPath('documents'), 'shop-tool-library.json'),
        filters: [jsonFilter],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      filePath = result.filePath;
      if (!/\.json$/i.test(filePath)) filePath = `${filePath}.json`;
      await writeTextFileAtomic(filePath, content);
    } else {
      const result = await dialog.showOpenDialog(win, {
        title: 'Link Shared Tool Library',
        properties: ['openFile'],
        filters: [jsonFilter],
      });
      if (result.canceled || result.filePaths.length === 0) return { canceled: true };
      filePath = result.filePaths[0];
    }
    await saveSharedPath(path.resolve(filePath));
    return { canceled: false, ...(await describeShared()) };
  });

  ipcMain.handle('alphaturn:tools:shared-unlink', async () => {
    await saveSharedPath(null);
    return { path: null };
  });

  ipcMain.handle('alphaturn:tools:shared-write', async (_event, { content, expectedMtimeMs, force }) => {
    assertContent(content);
    const filePath = await loadSharedPath();
    if (!filePath) throw new Error('No shared tool library is linked.');
    if (!force && typeof expectedMtimeMs === 'number') {
      try {
        const stat = await fs.stat(filePath);
        if (Math.abs(stat.mtimeMs - expectedMtimeMs) > 1) {
          return { conflict: true, mtimeMs: stat.mtimeMs };
        }
      } catch {
        // Missing file: writing recreates it.
      }
    }
    const mtimeMs = await writeTextFileAtomic(filePath, content);
    return { conflict: false, mtimeMs };
  });
}
