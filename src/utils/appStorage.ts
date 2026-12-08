/**
 * Persistent key/value settings storage.
 *
 * Desktop builds keep settings as files in the Electron userData folder (via the preload bridge),
 * so tool libraries, posts and drafts survive cache clears and are not capped by localStorage
 * quotas. Browser builds fall back to localStorage, and non-DOM environments (unit tests) use an
 * in-memory map.
 */

export interface AppStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const LOCAL_STORAGE_MIGRATION_MARKER = '__alphaturn_migrated_from_localstorage_v1';

/** Keys that must stay in localStorage (read by the pre-paint script in index.html). */
const LOCAL_ONLY_KEYS = new Set(['turncam_theme_v1']);

interface StorageBridgeLike {
  snapshot: Record<string, string>;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

interface LocalStorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
}

export function createMemoryStorage(initial: Record<string, string> = {}): AppStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, String(value));
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

/**
 * File-backed storage. Reads are served from an in-memory copy of the snapshot loaded by the
 * preload script; writes update the copy immediately and are persisted asynchronously by main.
 * On first run, existing localStorage data from older versions is copied across once.
 */
export function createDesktopStorage(
  bridge: StorageBridgeLike,
  legacy?: LocalStorageLike | null
): AppStorage {
  const values = new Map(Object.entries(bridge.snapshot ?? {}));
  const write = (key: string, value: string) => {
    values.set(key, value);
    bridge.setItem(key, value);
  };

  if (legacy && !values.has(LOCAL_STORAGE_MIGRATION_MARKER)) {
    try {
      for (let index = 0; index < legacy.length; index += 1) {
        const key = legacy.key(index);
        if (!key || LOCAL_ONLY_KEYS.has(key) || values.has(key)) continue;
        const value = legacy.getItem(key);
        if (value !== null) write(key, value);
      }
    } catch (error) {
      console.warn('Could not migrate settings from browser storage:', error);
    }
    write(LOCAL_STORAGE_MIGRATION_MARKER, new Date().toISOString());
  }

  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => write(key, String(value)),
    removeItem: (key) => {
      values.delete(key);
      bridge.removeItem(key);
    },
  };
}

function createLocalStorageAdapter(storage: Storage): AppStorage {
  return {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => storage.setItem(key, value),
    removeItem: (key) => storage.removeItem(key),
  };
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function createDefaultStorage(): AppStorage {
  const bridge = typeof window !== 'undefined' ? window.alphaTurnDesktop?.storage : undefined;
  const local = safeLocalStorage();
  if (bridge) return createDesktopStorage(bridge, local);
  if (local) return createLocalStorageAdapter(local);
  return createMemoryStorage();
}

export const appStorage: AppStorage = createDefaultStorage();
