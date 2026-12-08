import assert from 'node:assert/strict';
import test from 'node:test';
import type { CamWarning, ToolCollisionInfo, ToolpathSegment } from '../types/cam';
import { collisionTimelineTicks } from './collisionTimeline';

function segment(opId: string, kind: ToolCollisionInfo['kind'], message: string): ToolpathSegment {
  return {
    opId, opIndex: 1, blockColor: '', toolId: 't1', type: 'RAPID',
    from: { x: 0, z: 0 }, to: { x: 0, z: -1 }, rpm: 0, feed: 0,
    duration: 1, arc: null, gcodeIdx: 0, collision: { kind, message, z: 0, r: 0 },
  };
}

test('approval hides only the associated collision group and restoring it brings markers back', () => {
  const segments = [
    segment('one', 'chuck_jaw', 'first collision'),
    segment('one', 'chuck_jaw', 'different position, same finding'),
    segment('one', 'stock_shoulder', 'stock'),
    segment('two', 'chuck_jaw', 'other operation'),
    segment('three', 'undercut_gouge', 'unmatched'),
  ];
  const jaw: CamWarning = { level: 'error', opId: 'one', collisionKind: 'chuck_jaw', msg: 'jaw finding' };
  const stock: CamWarning = { level: 'error', opId: 'one', collisionKind: 'stock_shoulder', msg: 'stock finding' };
  const other: CamWarning = { level: 'error', opId: 'two', collisionKind: 'chuck_jaw', msg: 'other finding' };
  assert.deepEqual(collisionTimelineTicks(segments, 5, [jaw], [stock, other]).map((t) => t.msg),
    ['stock', 'other operation', 'unmatched']);
  assert.equal(collisionTimelineTicks(segments, 5, [], [jaw, stock, other]).length, 5);
  assert.equal(collisionTimelineTicks(segments, 5, [jaw], [jaw, stock, other]).length, 5);
  assert.deepEqual(collisionTimelineTicks(segments, 0, [], []), []);
});
