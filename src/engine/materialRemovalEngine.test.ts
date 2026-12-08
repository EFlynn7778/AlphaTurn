import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TOOLS, PART_PRESETS } from '../data/presets';
import type { IsoTool, ToolpathSegment } from '../types/cam';
import { computeLiveWorkpieceState, probeWorkpieceAtZ } from './materialRemovalEngine';

const stock = { ...PART_PRESETS.stepped_shaft.stock, od: 40, id: 0, length: 60, stickout: 60 };
const segment = (tool: IsoTool, type: ToolpathSegment['type'], from: ToolpathSegment['from'], to: ToolpathSegment['to']): ToolpathSegment => ({
  from, to, type, toolId: tool.id, opId: 'test', opIndex: 0, blockColor: '#fff',
  rpm: 1000, feed: 0.1, duration: 1, arc: null, gcodeIdx: 0,
});

test('material removal uses the configured sub-1.5 mm groove width', () => {
  const tool: IsoTool = { ...DEFAULT_TOOLS[0], category: 'GROOVE', shape: 'G', hand: 'R', ic: 0.8, nr: 0.1 };
  const result = computeLiveWorkpieceState(stock, [segment(tool, 'GROOVE', { z: -10, x: 40 }, { z: -10, x: 30 })], [tool], 1);
  const probe = (z: number) => probeWorkpieceAtZ(z, result.polygons, [], []).machinedOuterDia;
  assert.ok((probe(-9.6) ?? 40) < 31);
  assert.ok((probe(-9.0) ?? 0) > 39.9);
});

test('material removal uses the configured 3 mm drill diameter', () => {
  const tool: IsoTool = { ...DEFAULT_TOOLS[0], category: 'DRILL', shape: 'DR', ic: 3, drillType: 'TWIST' };
  const result = computeLiveWorkpieceState(stock, [segment(tool, 'DRILL', { z: 2, x: 0 }, { z: -10, x: 0 })], [tool], 1);
  const dia = probeWorkpieceAtZ(-5, result.polygons, [], []).machinedInnerDia;
  assert.ok(dia !== null && Math.abs(dia - 3) < 0.03, `drilled diameter: ${dia}`);
});
