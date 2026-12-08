import { app, screen } from 'electron';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const statePath = () => path.join(app.getPath('userData'), 'window-state.json');
const DEFAULT_STATE = { width: 1440, height: 960, isMaximized: false };

function isVisibleOnSomeDisplay(bounds) {
  return screen.getAllDisplays().some(({ workArea }) => {
    const overlapX =
      Math.min(bounds.x + bounds.width, workArea.x + workArea.width) -
      Math.max(bounds.x, workArea.x);
    const overlapY =
      Math.min(bounds.y + bounds.height, workArea.y + workArea.height) -
      Math.max(bounds.y, workArea.y);
    return overlapX >= 120 && overlapY >= 80;
  });
}

export function loadWindowState() {
  try {
    const parsed = JSON.parse(readFileSync(statePath(), 'utf8'));
    const width = Number(parsed.width);
    const height = Number(parsed.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return { ...DEFAULT_STATE };
    const state = {
      width: Math.max(1024, Math.round(width)),
      height: Math.max(700, Math.round(height)),
      isMaximized: Boolean(parsed.isMaximized),
    };
    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      const positioned = { ...state, x: Math.round(parsed.x), y: Math.round(parsed.y) };
      if (isVisibleOnSomeDisplay(positioned)) return positioned;
    }
    return state;
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function trackWindowState(window) {
  let timer;
  const save = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
    const bounds = window.getNormalBounds();
    const state = { ...bounds, isMaximized: window.isMaximized() };
    try {
      mkdirSync(path.dirname(statePath()), { recursive: true });
      writeFileSync(`${statePath()}.tmp`, JSON.stringify(state, null, 2));
      renameSync(`${statePath()}.tmp`, statePath());
    } catch (error) {
      console.error('Could not save window state:', error);
    }
  };
  const saveSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  window.on('resize', saveSoon);
  window.on('move', saveSoon);
  window.on('maximize', saveSoon);
  window.on('unmaximize', saveSoon);
  window.on('close', () => {
    clearTimeout(timer);
    save();
  });
}
