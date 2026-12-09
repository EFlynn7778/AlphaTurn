import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProfileVertex } from '../types/cam';
import { axialValue, editAxialValue, validateBuilderProfile } from './latheProfileBuilderHelpers';

const vertex = (x: number, z: number, patch: Partial<ProfileVertex> = {}): ProfileVertex => ({
  x,
  z,
  type: 'LINE',
  arcR: 0,
  corner: 'NONE',
  cr: 0,
  ...patch,
});

test('relative edits preserve later lengths and never mutate the original mm geometry', () => {
  const original = [vertex(25.4, 5), vertex(25.4, -20.4), vertex(12.7, -30.4)];
  original.forEach(Object.freeze);
  Object.freeze(original);
  assert.equal(axialValue(original, 1, 'RELATIVE'), -25.4);
  const edited = editAxialValue(original, 1, -50.8, 'RELATIVE');
  assert.deepEqual(
    edited.map((v) => v.z),
    [5, -45.8, -55.8]
  );
  assert.equal(axialValue(edited, 2, 'RELATIVE'), -10);
  assert.equal(original[1].z, -20.4);
  assert.notEqual(edited[0], original[0]);
  const shifted = editAxialValue(edited, 0, 0, 'RELATIVE');
  assert.deepEqual(
    shifted.map((v) => v.z),
    [0, -50.8, -60.8]
  );
});

test('absolute edits change only the selected Z and preserve optional metadata', () => {
  const profile = [vertex(30, 0), vertex(20, -10, { taperDeg: 30 }), vertex(20, -20)];
  const edited = editAxialValue(profile, 1, -12, 'ABSOLUTE');
  assert.deepEqual(
    edited.map((v) => v.z),
    [0, -12, -20]
  );
  assert.equal(edited[1].taperDeg, 30);
  assert.equal(axialValue(profile, 0, 'RELATIVE'), 0);
  assert.equal(axialValue(profile, 1, 'ABSOLUTE'), -10);
});

test('validation rejects too few points, invalid dimensions, and duplicate vertices', () => {
  assert.match(validateBuilderProfile([]).issues[0].message, /at least two/);
  for (const bad of [vertex(-1, 0), vertex(NaN, 0), vertex(20, Infinity)]) {
    assert.ok(validateBuilderProfile([bad, vertex(20, -10)]).issues.length);
  }
  assert.match(
    validateBuilderProfile([vertex(20, 0), vertex(20, 0)]).issues[0].message,
    /distinct/
  );
});

test('arc validation uses radial X, rejects silent line fallbacks, and resolves both directions', () => {
  for (const type of ['CW', 'CCW'] as const) {
    const profile = [vertex(20, 0), vertex(40, 0, { type, arcR: 5 })];
    const result = validateBuilderProfile(profile);
    assert.deepEqual(result.issues, []);
    assert.equal(result.resolved?.segments[0].type, type);
    assert.ok(result.resolved?.segments[0].arc);
    assert.ok(validateBuilderProfile([profile[0], { ...profile[1], arcR: 4 }]).issues.length);
    assert.ok(validateBuilderProfile([profile[0], { ...profile[1], arcR: 0 }]).issues.length);
  }
});

test('arcs that cross the spindle axis are rejected even with nonnegative endpoint diameters', () => {
  const result = validateBuilderProfile([vertex(0, 0), vertex(0, 10, { type: 'CCW', arcR: 5 })]);
  assert.ok(result.issues.some((issue) => issue.message.includes('spindle axis')));
});

test('corners resolve without silent size clamping and reject unsupported placement', () => {
  const profile = [vertex(40, 0), vertex(40, -10, { corner: 'RADIUS', cr: 2 }), vertex(20, -10)];
  const result = validateBuilderProfile(profile);
  assert.deepEqual(result.issues, []);
  assert.ok(result.resolved?.segments.some((segment) => segment.arc));
  assert.deepEqual(
    validateBuilderProfile([profile[0], { ...profile[1], corner: 'CHAMFER' }, profile[2]]).issues,
    []
  );
  assert.ok(
    validateBuilderProfile([profile[0], { ...profile[1], cr: 5 }, profile[2]]).issues.some(
      (issue) => issue.message.includes('too large')
    )
  );
  assert.ok(
    validateBuilderProfile([{ ...profile[0], corner: 'CHAMFER', cr: 1 }, profile[2]]).issues.some(
      (issue) => issue.message.includes('interior')
    )
  );
  assert.ok(
    validateBuilderProfile([
      profile[0],
      profile[1],
      { ...profile[2], type: 'CW', arcR: 10 },
    ]).issues.some((issue) => issue.message.includes('adjoining LINE'))
  );
});
