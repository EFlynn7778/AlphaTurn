import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProfileVertex } from '../types/cam';
import { frontDrawingSignature } from './rearSetup';

const vertex = (x: number, z: number): ProfileVertex => ({
  x,
  z,
  type: 'LINE',
  arcR: 0,
  corner: 'NONE',
  cr: 0,
});

test('front drawing signature changes with OD, ID or editable sketch state', () => {
  const od = [vertex(20, 0), vertex(20, -10)];
  const id = [vertex(8, 0), vertex(8, -10)];
  const original = frontDrawingSignature(od, id);
  assert.equal(frontDrawingSignature(od, id), original);
  assert.notEqual(frontDrawingSignature([vertex(22, 0), vertex(22, -10)], id), original);
  assert.notEqual(frontDrawingSignature(od, [vertex(10, 0), vertex(10, -10)]), original);
  assert.notEqual(
    frontDrawingSignature(od, id, {
      points: { 1: { id: 1, x: 10, z: 0 } },
      lines: {},
      arcs: {},
      constraints: {},
      nextId: 2,
    }),
    original
  );
});
