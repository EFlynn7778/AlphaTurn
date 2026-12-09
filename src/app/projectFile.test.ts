import assert from 'node:assert/strict';
import test from 'node:test';
import { PART_PRESETS } from '../data/presets';
import { DEFAULT_POST } from '../data/presets';
import type { SketchModel } from '../components/ContourSketchEditor';
import { isSketchModel } from './sketchPersistence';
import { recordSketchCorner, restoreSketchCorner } from '../utils/sketchCorners';
import {
  defaultProjectFileName,
  parseProjectFile,
  PROJECT_FILE_FORMAT_VERSION,
  projectFileBaseName,
  serializeProjectFile,
  type ProjectFileData,
} from './projectFile';

const preset = Object.values(PART_PRESETS)[0];
const sample: ProjectFileData = {
  stock: preset.stock,
  odProfile: preset.odProfile,
  idProfile: preset.idProfile,
  odContourName: 'OD main',
  idContourName: 'Bore',
  ops: preset.ops,
  approvedWarningKeys: ['w1'],
  dncMachines: [],
};

const sketch: SketchModel = {
  points: { 1: { id: 1, x: 10, z: 0 }, 2: { id: 2, x: 12, z: -5 } },
  lines: { 3: { id: 3, kind: 'line', p1: 1, p2: 2, construction: true, feature: 'ID' } },
  arcs: { 4: { id: 4, kind: 'arc', centre: 1, start: 2, end: 2, ccw: true } },
  constraints: {
    5: { id: 5, kind: 'radius', refs: [4], value: 5, offsetX: 2, offsetZ: -3, userMoved: true },
  },
  nextId: 6,
};

test('editable construction, constraints and dimension placement round-trip per setup', () => {
  const input = {
    ...sample,
    sketchModel: sketch,
    op2Setup: {
      ...sample,
      postConfig: DEFAULT_POST,
      sketchModel: { ...sketch, nextId: 100 },
      sourceDrawingSignature: 'front-drawing-v1',
    },
  };
  const parsed = parseProjectFile(serializeProjectFile(input));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.sketchModel, sketch);
  assert.deepEqual(parsed.data.op2Setup?.sketchModel, input.op2Setup.sketchModel);
  assert.equal(parsed.data.op2Setup?.sourceDrawingSignature, 'front-drawing-v1');
});

test('validates archived editable corner metadata against its restored topology', () => {
  const cornerSketch: SketchModel = {
    points: {
      2: { id: 2, x: 10, z: 0 },
      3: { id: 3, x: 20, z: -10 },
      8: { id: 8, x: 10, z: -9 },
      9: { id: 9, x: 11, z: -10 },
    },
    lines: {
      4: { id: 4, kind: 'line', p1: 2, p2: 8 },
      5: { id: 5, kind: 'line', p1: 9, p2: 3 },
      7: { id: 7, kind: 'line', p1: 8, p2: 9 },
    },
    arcs: {},
    constraints: {},
    nextId: 10,
    cornerFeatures: {
      7: {
        kind: 'chamfer',
        sizeMm: 1,
        reversed: false,
        point: { id: 1, x: 10, z: -10 },
        lines: [
          { id: 4, kind: 'line', p1: 2, p2: 1 },
          { id: 5, kind: 'line', p1: 1, p2: 3 },
        ],
        constraints: [{ id: 6, kind: 'distance_z', refs: [-1, 1], value: 10 }],
        createdPointIds: [8, 9],
        signature: 'snapshot',
      },
    },
  };
  const archived = cornerSketch.cornerFeatures![7];
  recordSketchCorner(
    {
      points: { 1: archived.point, 2: cornerSketch.points[2], 3: cornerSketch.points[3] },
      lines: Object.fromEntries(archived.lines.map((line) => [line.id, line])),
      arcs: {},
      constraints: { 6: archived.constraints[0] },
      nextId: 7,
    },
    cornerSketch,
    7,
    1,
    'chamfer',
    1,
    false
  );
  assert.ok(isSketchModel(cornerSketch));
  const parsed = parseProjectFile(serializeProjectFile({ ...sample, sketchModel: cornerSketch }));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.sketchModel, cornerSketch);
  const restored = structuredClone(parsed.data.sketchModel!);
  assert.ok(restoreSketchCorner(restored, 7));
  assert.deepEqual(restored.points[1], archived.point);
  assert.deepEqual(restored.lines[4], archived.lines[0]);
  assert.deepEqual(restored.constraints[6], archived.constraints[0]);
  assert.equal(restored.points[8], undefined);
  const invalidFeatures = [
    { ...cornerSketch.cornerFeatures![7], point: { id: 1, x: Infinity, z: -10 } },
    { ...cornerSketch.cornerFeatures![7], sizeMm: -1 },
    { ...cornerSketch.cornerFeatures![7], signature: {} },
    { ...cornerSketch.cornerFeatures![7], reversed: 1 },
    { ...cornerSketch.cornerFeatures![7], createdPointIds: [8, 8] },
    { ...cornerSketch.cornerFeatures![7], createdPointIds: [10] },
    { ...cornerSketch.cornerFeatures![7], lines: [{ id: 4, kind: 'line', p1: 2, p2: 99 }] },
    {
      ...cornerSketch.cornerFeatures![7],
      lines: [{ id: 4, kind: 'line', p1: 2, p2: 99 }, archived.lines[1]],
    },
    { ...cornerSketch.cornerFeatures![7], constraints: [{ id: 6, kind: 'fixed', refs: [99] }] },
    { ...cornerSketch.cornerFeatures![7], constraints: [{ id: 10, kind: 'fixed', refs: [1] }] },
    { ...cornerSketch.cornerFeatures![7], constraints: [{ id: 4, kind: 'fixed', refs: [1] }] },
  ];
  for (const feature of invalidFeatures) {
    const sketchModel = { ...cornerSketch, cornerFeatures: { 7: feature } };
    assert.equal(isSketchModel(sketchModel), false);
    assert.equal(parseProjectFile(JSON.stringify({ ...sample, sketchModel })).ok, false);
  }
});

test('rejects malformed editable models and dangling refs in either setup', () => {
  const invalid = [
    { ...sketch, nextId: 5 },
    { ...sketch, nextId: 1.5 },
    { ...sketch, points: { 1: { id: 1, x: Infinity, z: 0 } } },
    { ...sketch, lines: { 3: { ...sketch.lines[3], p2: 99 } } },
    { ...sketch, arcs: { 4: { ...sketch.arcs[4], centre: 99 } } },
    { ...sketch, constraints: { 5: { ...sketch.constraints[5], refs: [99] } } },
    { ...sketch, constraints: { 5: { ...sketch.constraints[5], offsetZ: NaN } } },
    { ...sketch, constraints: { 5: { ...sketch.constraints[5], kind: 'unknown' } } },
    { ...sketch, points: { 9: sketch.points[1] } },
  ];
  for (const sketchModel of invalid) {
    assert.equal(isSketchModel(sketchModel), false);
    assert.equal(parseProjectFile(JSON.stringify({ ...sample, sketchModel })).ok, false);
    assert.equal(
      parseProjectFile(
        JSON.stringify({
          ...sample,
          op2Setup: { ...sample, postConfig: DEFAULT_POST, sketchModel },
        })
      ).ok,
      false
    );
  }
  assert.ok(isSketchModel({ points: {}, lines: {}, arcs: {}, constraints: {}, nextId: 1 }));
});

test('project file round-trips through serialize/parse', () => {
  const text = serializeProjectFile(sample);
  const parsed = parseProjectFile(text);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.stock, sample.stock);
  assert.deepEqual(parsed.data.ops, sample.ops);
  assert.equal(parsed.data.odContourName, 'OD main');
  assert.deepEqual(parsed.data.approvedWarningKeys, ['w1']);
  assert.equal(JSON.parse(text).formatVersion, PROJECT_FILE_FORMAT_VERSION);
  assert.equal(
    serializeProjectFile(sample),
    text,
    'serialization must be stable for dirty tracking'
  );
});

test('legacy JSON exports without a format header still open with defaults', () => {
  const { stock, odProfile, idProfile, ops } = sample;
  const parsed = parseProjectFile(JSON.stringify({ stock, odProfile, idProfile, ops }));
  assert.ok(parsed.ok);
  assert.equal(parsed.data.odContourName, 'Outside');
  assert.deepEqual(parsed.data.approvedWarningKeys, []);
  assert.equal(parsed.data.op2Setup, undefined);
  assert.equal(parsed.data.sketchModel, undefined);
});

test('rejects files from a newer format version, invalid JSON and incomplete data', () => {
  const newer = JSON.parse(serializeProjectFile(sample));
  newer.formatVersion = PROJECT_FILE_FORMAT_VERSION + 1;
  const newerResult = parseProjectFile(JSON.stringify(newer));
  assert.ok(!newerResult.ok);
  assert.match(newerResult.error, /newer version/);

  assert.ok(!parseProjectFile('{not json').ok);
  assert.ok(!parseProjectFile(JSON.stringify({ stock: sample.stock })).ok);
  assert.ok(!parseProjectFile(JSON.stringify({ ...sample, op2Setup: { stock: 1 } })).ok);
  assert.equal(
    parseProjectFile(
      JSON.stringify({
        ...sample,
        op2Setup: { ...sample, postConfig: DEFAULT_POST, sourceDrawingSignature: 42 },
      })
    ).ok,
    false
  );
});

test('project file names use the .atp extension and strip legacy suffixes', () => {
  assert.equal(defaultProjectFileName('  Pulley Hub #2 '), 'pulley_hub_2.atp');
  assert.equal(defaultProjectFileName('***'), 'lathe_project.atp');
  assert.equal(projectFileBaseName('C:\\parts\\shaft.atp'), 'shaft');
  assert.equal(projectFileBaseName('shaft.alphaturn.json'), 'shaft');
  assert.equal(projectFileBaseName('/tmp/old.turncam.json'), 'old');
});
