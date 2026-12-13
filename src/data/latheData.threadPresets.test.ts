import assert from 'node:assert/strict';
import test from 'node:test';
import { parseThreadDesignation, threadPresetGroups } from './latheData';

const round3 = (value: number) => Number(value.toFixed(3));

test('barrel and muzzle presets parse to the callout major, pitch, and 60 degree form', () => {
  const cases: Array<[string, number, number]> = [
    ['1/2-28 UNEF', 0.5 * 25.4, 25.4 / 28],
    ['5/8-24 UNEF', 0.625 * 25.4, 25.4 / 24],
    ['9/16-24 UNEF', (9 / 16) * 25.4, 25.4 / 24],
    ['11/16-24 UNEF', (11 / 16) * 25.4, 25.4 / 24],
    ['3/4-24 UNS', 0.75 * 25.4, 25.4 / 24],
    ['.578-28', 0.578 * 25.4, 25.4 / 28],
    ['1/2-36 UNS', 0.5 * 25.4, 25.4 / 36],
    ['5/8-32 UNS', 0.625 * 25.4, 25.4 / 32],
    ['M13.5 x 1.0 LH', 13.5, 1],
    ['M14 x 1.0 LH', 14, 1],
    ['M15 x 1.0', 15, 1],
    ['M18 x 1.5', 18, 1.5],
    ['M24 x 1.5 (AK-74)', 24, 1.5],
  ];
  for (const [designation, major, pitch] of cases) {
    const parsed = parseThreadDesignation(designation);
    assert.ok(parsed, designation);
    assert.equal(parsed.majorDia, round3(major), designation);
    assert.equal(parsed.pitch, round3(pitch), designation);
    assert.equal(parsed.angle, 60, designation);
    assert.equal(parsed.taperDeg, 0, designation);
    assert.equal(parsed.starts, 1, designation);
    assert.match(parsed.standard, /^Barrel \/ muzzle device/, designation);
  }
});

test('muzzle sizes are grouped for both internal and external preset lists without moving machine threads', () => {
  const groups = threadPresetGroups();
  const keys = (label: string) => groups.find((group) => group.label === label)?.keys ?? [];
  const muzzle = keys('Barrel & Muzzle Device');
  assert.ok(muzzle.includes('1/2-28 UNEF'));
  assert.ok(muzzle.includes('5/8-24 UNEF'));
  assert.ok(muzzle.includes('M14 x 1.0 LH'));
  assert.ok(muzzle.includes('M24 x 1.5 (AK-74)'));
  assert.ok(!muzzle.includes('1/2-13 UNC'));
  assert.ok(!muzzle.includes('M24 x 3.0'));
  assert.ok(keys('Unified').includes('1/2-13 UNC'));
  assert.ok(keys('ISO Metric').includes('M24 x 1.5'));
  assert.ok(keys('ISO Metric').includes('M24 x 3.0'));
  assert.equal(keys('ISO Metric').includes('M14 x 1.0'), false);
});
