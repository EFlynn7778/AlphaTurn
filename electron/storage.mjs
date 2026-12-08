import { app, ipcMain } from 'electron';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';

// Renderer key/value settings and libraries (tools, posts, saved projects, drafts) are stored as
// one file per key under <userData>/storage instead of Chromium localStorage, which is capped at
// roughly 5 MB per origin.
const KEY_PATTERN = /^[A-Za-z0-9_.-]{1,120}$/;
const FILE_SUFFIX = '.dat';
const MAX_VALUE_BYTES = 64 * 1024 * 1024;

const storageDirectory = () => path.join(app.getPath('userData'), 'storage');
const fileForKey = (key) => path.join(storageDirectory(), `${key}${FILE_SUFFIX}`);

let cache;
const pending = new Map();
let flushTimer;
let flushChain = Promise.resolve();
let activeBatches = 0;

function loadCache() {
  if (cache) return cache;
  cache = new Map();
  let names = [];
  try {
    names = readdirSync(storageDirectory());
  } catch (error) {
    if (error?.code !== 'ENOENT') console.error('Could not read settings storage:', error);
  }
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const key = name.slice(0, -FILE_SUFFIX.length);
    if (!KEY_PATTERN.test(key)) continue;
    try {
      cache.set(key, readFileSync(path.join(storageDirectory(), name), 'utf8'));
    } catch (error) {
      console.error(`Could not read stored setting "${key}":`, error);
    }
  }
  return cache;
}

async function writeEntry(key, value) {
  const filePath = fileForKey(key);
  if (value === null) {
    await fs.rm(filePath, { force: true });
    return;
  }
  await fs.mkdir(storageDirectory(), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  await fs.writeFile(tempPath, value, 'utf8');
  await fs.rename(tempPath, filePath);
}

function drainPending() {
  const batch = [...pending.entries()];
  pending.clear();
  if (batch.length === 0) return flushChain;
  activeBatches += 1;
  flushChain = flushChain.then(async () => {
    for (const [key, value] of batch) {
      try {
        await writeEntry(key, value);
      } catch (error) {
        console.error(`Could not save setting "${key}":`, error);
      }
    }
    activeBatches -= 1;
  });
  return flushChain;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    void drainPending();
  }, 100);
}

function isValidKey(key) {
  return typeof key === 'string' && KEY_PATTERN.test(key);
}

export function hasPendingStorageWrites() {
  return pending.size > 0 || flushTimer !== undefined || activeBatches > 0;
}

export async function flushStorage() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  await drainPending();
}

/** Last-resort synchronous flush used if the process exits before the async flush completes. */
export function flushStorageSync() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  if (pending.size === 0) return;
  mkdirSync(storageDirectory(), { recursive: true });
  for (const [key, value] of pending) {
    try {
      const filePath = fileForKey(key);
      if (value === null) {
        rmSync(filePath, { force: true });
      } else {
        writeFileSync(`${filePath}.tmp`, value, 'utf8');
        renameSync(`${filePath}.tmp`, filePath);
      }
    } catch (error) {
      console.error(`Could not save setting "${key}":`, error);
    }
  }
  pending.clear();
}

export function registerStorageHandlers() {
  ipcMain.on('alphaturn:storage:load-all', (event) => {
    event.returnValue = Object.fromEntries(loadCache());
  });

  ipcMain.on('alphaturn:storage:set', (_event, key, value) => {
    if (!isValidKey(key) || typeof value !== 'string') return;
    if (Buffer.byteLength(value, 'utf8') > MAX_VALUE_BYTES) {
      console.error(`Setting "${key}" exceeds the ${MAX_VALUE_BYTES / 1024 / 1024} MB limit.`);
      return;
    }
    loadCache().set(key, value);
    pending.set(key, value);
    scheduleFlush();
  });

  ipcMain.on('alphaturn:storage:remove', (_event, key) => {
    if (!isValidKey(key)) return;
    loadCache().delete(key);
    pending.set(key, null);
    scheduleFlush();
  });
}
