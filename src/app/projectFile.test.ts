import assert from 'node:assert/strict';
import test from 'node:test';
import { PART_PRESETS } from '../data/presets';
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
});

test('project file names use the .atp extension and strip legacy suffixes', () => {
  assert.equal(defaultProjectFileName('  Pulley Hub #2 '), 'pulley_hub_2.atp');
  assert.equal(defaultProjectFileName('***'), 'lathe_project.atp');
  assert.equal(projectFileBaseName('C:\\parts\\shaft.atp'), 'shaft');
  assert.equal(projectFileBaseName('shaft.alphaturn.json'), 'shaft');
  assert.equal(projectFileBaseName('/tmp/old.turncam.json'), 'old');
});
