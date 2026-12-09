import assert from 'node:assert/strict';
import test from 'node:test';
import { WORK_MATERIALS } from '../data/latheData';
import { DEFAULT_POST, DEFAULT_TOOLS } from '../data/presets';
import {
  applyCuttingData,
  calibrationFactor,
  calibrationPostKey,
  cuttingDataPatch,
  emptyShopSettings,
  getCuttingData,
  parseShopSettings,
  recordCycleTime,
} from './shopSettings';

const material = WORK_MATERIALS[0];
const override = {
  materialId: material.id,
  grade: 'GC4325',
  operation: 'OD_ROUGH' as const,
  css: 175,
  feed: 0.19,
  rpm: 950,
};

test('grade-specific shop values take precedence over material-wide values and persist', () => {
  const settings = parseShopSettings(
    JSON.parse(
      JSON.stringify({
        ...emptyShopSettings(),
        cuttingData: [{ ...override, grade: '*', css: 150 }, override],
      })
    )
  );
  assert.equal(getCuttingData(material, ' gc4325 ', 'OD_ROUGH', settings.cuttingData).css, 175);
  assert.equal(getCuttingData(material, 'OTHER', 'OD_ROUGH', settings.cuttingData).css, 150);
  assert.equal(
    getCuttingData(material, 'GC4325', 'OD_FINISH', settings.cuttingData).source,
    'material'
  );
  assert.equal(
    getCuttingData(WORK_MATERIALS[1], 'GC4325', 'OD_ROUGH', settings.cuttingData).source,
    'material'
  );
});

test('wizard and block application resolve selected tooling without replacing synchronized pitch', () => {
  const tool = { ...DEFAULT_TOOLS[0], grade: 'GC4325', tapPitchMm: 1.25 };
  const ops = applyCuttingData(
    [
      { id: 'rough', name: 'Rough', enabled: true, type: 'OD_ROUGH', toolId: tool.id },
      { id: 'tap', name: 'Tap', enabled: true, type: 'TAP', toolId: tool.id, pitch: 1.75 },
    ],
    material,
    [tool],
    [override, { ...override, operation: 'TAP', feed: 0.1 }]
  );
  assert.equal(ops[0].css, 175);
  assert.equal(ops[0].feed, 0.19);
  assert.equal(ops[1].feed, 1.75);
  assert.equal(ops[1].pitch, 1.75);
  assert.equal(
    cuttingDataPatch({ type: 'OD_THREAD', pitch: 2 }, material, tool, []).feed,
    undefined
  );
  assert.deepEqual(cuttingDataPatch({ type: 'MACHINE_FN' }, material, tool, []), {});
});

test('calibration learns from raw estimates, stays per post and survives serialization', () => {
  let settings = recordCycleTime(emptyShopSettings(), DEFAULT_POST, 100, 130);
  settings = recordCycleTime(settings, DEFAULT_POST, 200, 220);
  const calibration = settings.calibrations[0];
  assert.equal(calibration.samples, 2);
  assert.equal(calibrationFactor(calibration), 350 / 300);
  assert.equal(calibrationFactor(undefined), 1);
  assert.equal(
    calibrationPostKey({ ...DEFAULT_POST, progNum: 'O9999', units: 'INCH' }),
    calibrationPostKey(DEFAULT_POST)
  );
  settings = recordCycleTime(settings, { ...DEFAULT_POST, id: 'another-post' }, 100, 200);
  assert.equal(settings.calibrations.length, 2);
  assert.deepEqual(parseShopSettings(JSON.parse(JSON.stringify(settings))), settings);
  assert.deepEqual(
    parseShopSettings({
      version: 1,
      cuttingData: [],
      calibrations: [],
    }),
    emptyShopSettings()
  );
});

test('shop machine snapshots validate and retain post, turret tools, limits and serial settings', () => {
  const machineProfile = {
    id: 'lathe-1',
    name: 'Main lathe',
    machineName: 'Haas ST-10',
    spindlePowerKw: 11,
    maxSpindleRpm: 6000,
    postConfig: DEFAULT_POST,
    tools: DEFAULT_TOOLS,
    dncMachine: {
      id: 'serial-1',
      name: 'Haas RS-232',
      portPath: 'COM3',
      baudRate: 9600,
      dataBits: 7 as const,
      parity: 'even' as const,
      stopBits: 2 as const,
      flowControl: 'XON_XOFF' as const,
      xany: false,
      dtr: true,
      rts: true,
      lineEnding: 'CR' as const,
      transferMode: 'LINE_BY_LINE' as const,
      characterDelayMs: 0,
      lineDelayMs: 2,
    },
  };
  const settings = parseShopSettings({
    ...emptyShopSettings(),
    machineProfiles: [machineProfile],
  });
  assert.equal(settings.machineProfiles[0].postConfig.id, DEFAULT_POST.id);
  assert.equal(settings.machineProfiles[0].tools[0].station, DEFAULT_TOOLS[0].station);
  assert.equal(settings.machineProfiles[0].dncMachine?.lineEnding, 'CR');
  assert.deepEqual(parseShopSettings(JSON.parse(JSON.stringify(settings))), settings);
  assert.throws(() =>
    parseShopSettings({
      ...emptyShopSettings(),
      machineProfiles: [machineProfile, { ...machineProfile, id: 'lathe-2' }],
    })
  );
  assert.throws(() =>
    parseShopSettings({
      ...emptyShopSettings(),
      machineProfiles: [{ ...machineProfile, maxSpindleRpm: 0 }],
    })
  );
});

test('invalid library data and calibration times are rejected rather than silently accepted', () => {
  for (const value of [0, -1, Infinity, NaN]) {
    assert.throws(() => recordCycleTime(emptyShopSettings(), DEFAULT_POST, 100, value));
    assert.throws(() => recordCycleTime(emptyShopSettings(), DEFAULT_POST, value, 100));
    assert.throws(() =>
      parseShopSettings({ ...emptyShopSettings(), cuttingData: [{ ...override, css: value }] })
    );
  }
  assert.throws(() =>
    parseShopSettings({ ...emptyShopSettings(), cuttingData: [override, override] })
  );
  assert.throws(() =>
    parseShopSettings({
      ...emptyShopSettings(),
      cuttingData: [{ ...override, materialId: 'missing' }],
    })
  );
  assert.throws(() => parseShopSettings({ ...emptyShopSettings(), version: 3 }));
});
