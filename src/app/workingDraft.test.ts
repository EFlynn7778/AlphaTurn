import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POST, PART_PRESETS } from '../data/presets';
import { appStorage } from '../utils/appStorage';
import { loadWorkingDraft, WORKING_DRAFT_STORAGE_KEY } from './workingDraft';

test('draft restores each setup sketch independently, discarding malformed sketches and accepting legacy', () => {
  const setup = { ...PART_PRESETS.stepped_shaft, postConfig: DEFAULT_POST };
  const sketchModel = {
    points: { 1: { id: 1, x: 7, z: -9 } },
    lines: {},
    arcs: {},
    constraints: {},
    nextId: 2,
  };
  const original = appStorage.getItem(WORKING_DRAFT_STORAGE_KEY);
  try {
    appStorage.setItem(
      WORKING_DRAFT_STORAGE_KEY,
      JSON.stringify({
        ...setup,
        sketchModel,
        activeSetup: 2,
        op1Snapshot: { ...setup, sketchModel: { ...sketchModel, nextId: 10 } },
        op2Setup: { ...setup, sketchModel },
      })
    );
    const restored = loadWorkingDraft()!;
    assert.deepEqual(restored.sketchModel, sketchModel);
    assert.equal(restored.op1Snapshot?.sketchModel?.nextId, 10);
    assert.deepEqual(restored.op2Setup?.sketchModel, sketchModel);
    appStorage.setItem(
      WORKING_DRAFT_STORAGE_KEY,
      JSON.stringify({
        ...setup,
        sketchModel: { ...sketchModel, nextId: 1 },
        op1Snapshot: { ...setup, sketchModel: null },
        op2Setup: setup,
      })
    );
    const malformed = loadWorkingDraft()!;
    assert.equal(malformed.sketchModel, undefined);
    assert.equal(malformed.op1Snapshot?.sketchModel, undefined);
    assert.equal(malformed.op2Setup?.sketchModel, undefined);
    appStorage.setItem(WORKING_DRAFT_STORAGE_KEY, JSON.stringify(setup));
    assert.equal(loadWorkingDraft()?.sketchModel, undefined);
  } finally {
    if (original === null) appStorage.removeItem(WORKING_DRAFT_STORAGE_KEY);
    else appStorage.setItem(WORKING_DRAFT_STORAGE_KEY, original);
  }
});

test('migrates only an exact matching legacy sketch into the working draft and persists it once', () => {
  const legacyKey = 'turncam_active_sketch_draft_v1';
  const originalDraft = appStorage.getItem(WORKING_DRAFT_STORAGE_KEY);
  const originalLegacy = appStorage.getItem(legacyKey);
  const setup = { ...PART_PRESETS.stepped_shaft, postConfig: DEFAULT_POST };
  const sketch = {
    points: { 1: { id: 1, x: 7, z: -9 }, 2: { id: 2, x: 9, z: -12 } },
    lines: { 3: { id: 3, kind: 'line', p1: 1, p2: 2, construction: true } },
    arcs: {},
    constraints: {},
    nextId: 4,
  };
  const legacy = {
    odJson: JSON.stringify(setup.odProfile),
    idJson: JSON.stringify(setup.idProfile),
    sketch,
  };
  try {
    appStorage.setItem(legacyKey, JSON.stringify(legacy));
    appStorage.removeItem(WORKING_DRAFT_STORAGE_KEY);
    assert.equal(loadWorkingDraft(), null, 'a global sketch alone must not create a project');
    appStorage.setItem(WORKING_DRAFT_STORAGE_KEY, JSON.stringify(setup));
    for (const mismatch of [
      { ...legacy, odJson: `${legacy.odJson} ` },
      { ...legacy, idJson: `${legacy.idJson} ` },
    ]) {
      appStorage.setItem(legacyKey, JSON.stringify(mismatch));
      assert.equal(loadWorkingDraft()?.sketchModel, undefined);
      assert.notEqual(appStorage.getItem(legacyKey), null);
    }
    appStorage.setItem(legacyKey, JSON.stringify(legacy));
    const existing = { ...sketch, nextId: 10 };
    appStorage.setItem(
      WORKING_DRAFT_STORAGE_KEY,
      JSON.stringify({ ...setup, sketchModel: existing })
    );
    assert.deepEqual(loadWorkingDraft()?.sketchModel, existing);
    assert.notEqual(appStorage.getItem(legacyKey), null);
    appStorage.setItem(WORKING_DRAFT_STORAGE_KEY, JSON.stringify({ ...setup, sketchModel: null }));
    assert.equal(
      loadWorkingDraft()?.sketchModel,
      undefined,
      'malformed present models do not trigger migration'
    );
    assert.notEqual(appStorage.getItem(legacyKey), null);
    appStorage.setItem(WORKING_DRAFT_STORAGE_KEY, JSON.stringify(setup));
    assert.deepEqual(loadWorkingDraft()?.sketchModel, sketch);
    assert.deepEqual(
      JSON.parse(appStorage.getItem(WORKING_DRAFT_STORAGE_KEY)!).sketchModel,
      sketch
    );
    assert.equal(appStorage.getItem(legacyKey), null);
    assert.deepEqual(loadWorkingDraft()?.sketchModel, sketch);
  } finally {
    for (const [key, original] of [
      [WORKING_DRAFT_STORAGE_KEY, originalDraft],
      [legacyKey, originalLegacy],
    ] as const) {
      if (original === null) appStorage.removeItem(key);
      else appStorage.setItem(key, original);
    }
  }
});

test('logs malformed legacy sketch and storage failures without losing the restored project', (context) => {
  const legacyKey = 'turncam_active_sketch_draft_v1';
  const originalDraft = appStorage.getItem(WORKING_DRAFT_STORAGE_KEY);
  const originalLegacy = appStorage.getItem(legacyKey);
  const setup = { ...PART_PRESETS.stepped_shaft, postConfig: DEFAULT_POST };
  const sketch = { points: {}, lines: {}, arcs: {}, constraints: {}, nextId: 1 };
  const legacy = {
    odJson: JSON.stringify(setup.odProfile),
    idJson: JSON.stringify(setup.idProfile),
    sketch,
  };
  const logged = context.mock.method(console, 'error', () => {});
  try {
    appStorage.setItem(WORKING_DRAFT_STORAGE_KEY, JSON.stringify(setup));
    for (const value of [
      '{invalid json',
      JSON.stringify({ ...legacy, sketch: { ...sketch, nextId: 0 } }),
    ]) {
      appStorage.setItem(legacyKey, value);
      assert.equal(loadWorkingDraft()?.sketchModel, undefined);
      assert.equal(appStorage.getItem(legacyKey), value);
    }
    assert.equal(logged.mock.callCount(), 2);
    appStorage.setItem(legacyKey, JSON.stringify(legacy));
    const failingWrite = context.mock.method(appStorage, 'setItem', () => {
      throw new Error('disk full');
    });
    assert.deepEqual(loadWorkingDraft()?.sketchModel, sketch);
    assert.notEqual(
      appStorage.getItem(legacyKey),
      null,
      'keep the only persisted copy if saving fails'
    );
    assert.equal(logged.mock.callCount(), 3);
    failingWrite.mock.restore();
  } finally {
    context.mock.restoreAll();
    for (const [key, original] of [
      [WORKING_DRAFT_STORAGE_KEY, originalDraft],
      [legacyKey, originalLegacy],
    ] as const) {
      if (original === null) appStorage.removeItem(key);
      else appStorage.setItem(key, original);
    }
  }
});
