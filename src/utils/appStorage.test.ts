import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopStorage, LOCAL_STORAGE_MIGRATION_MARKER } from './appStorage';

function fakeBridge(snapshot: Record<string, string> = {}) {
  const writes: Array<[string, string | null]> = [];
  return {
    writes,
    snapshot,
    setItem: (key: string, value: string) => writes.push([key, value]),
    removeItem: (key: string) => writes.push([key, null]),
  };
}

function fakeLocalStorage(entries: Record<string, string>) {
  const keys = Object.keys(entries);
  return {
    length: keys.length,
    key: (index: number) => keys[index] ?? null,
    getItem: (key: string) => entries[key] ?? null,
  };
}

test('desktop storage migrates legacy localStorage once, keeping the theme local', () => {
  const bridge = fakeBridge({ existing: 'file-value' });
  const storage = createDesktopStorage(
    bridge,
    fakeLocalStorage({ tools: '[1]', existing: 'old', turncam_theme_v1: 'dark' })
  );
  assert.equal(storage.getItem('tools'), '[1]');
  assert.equal(storage.getItem('existing'), 'file-value', 'file data wins over legacy data');
  assert.equal(storage.getItem('turncam_theme_v1'), null);
  assert.ok(storage.getItem(LOCAL_STORAGE_MIGRATION_MARKER));

  const second = createDesktopStorage(
    fakeBridge({ [LOCAL_STORAGE_MIGRATION_MARKER]: 'done' }),
    fakeLocalStorage({ tools: '[2]' })
  );
  assert.equal(second.getItem('tools'), null, 'migration does not run again');
});

test('desktop storage writes through to the bridge and serves reads from memory', () => {
  const bridge = fakeBridge({ [LOCAL_STORAGE_MIGRATION_MARKER]: 'done' });
  const storage = createDesktopStorage(bridge, null);
  storage.setItem('a', '1');
  assert.equal(storage.getItem('a'), '1');
  storage.removeItem('a');
  assert.equal(storage.getItem('a'), null);
  assert.deepEqual(bridge.writes, [
    ['a', '1'],
    ['a', null],
  ]);
});
