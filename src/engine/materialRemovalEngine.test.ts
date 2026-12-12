import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POST, DEFAULT_TOOLS, PART_PRESETS } from '../data/presets';
import type { CamOperation, IsoTool, ToolpathSegment } from '../types/cam';
import { compileCamProgram } from './camEngine';
import { buildDexelCheckpointSession, buildFlippedOp20StockAndProfile, computeLiveWorkpieceState, evaluateDexelSession, probeWorkpieceAtZ } from './materialRemovalEngine';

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

test('completed cutoff detaches stock at the correct time and preserves it for display and rear setup', () => {
  const cutoff: CamOperation = {
    id: 'cutoff', enabled: true, type: 'PART_OFF', name: 'Part off',
    toolId: 't4', zCut: -20, startDia: 40, endDia: 0, peck: 4, dwell: 0,
  };
  const result = compileCamProgram(stock, [], [], [cutoff], DEFAULT_TOOLS, DEFAULT_POST);
  const index = result.segments.findIndex((s) => s.partOffSeparation);
  assert.ok(index >= 0);
  const separationStart = result.segments.slice(0, index).reduce((sum, s) => sum + s.duration, 0);
  const separationEnd = separationStart + result.segments[index].duration;
  const session = buildDexelCheckpointSession(stock, result.segments, DEFAULT_TOOLS);
  const before = evaluateDexelSession(session, separationStart + result.segments[index].duration * 0.5);
  const after = evaluateDexelSession(session, separationEnd + 0.001);
  const final = session.finalResult;
  const probe = (polys: typeof final.polygons) => probeWorkpieceAtZ(-10, polys, [], []).machinedOuterDia;
  assert.ok((probe(before.polygons) ?? 0) > 39);
  assert.equal(before.detachedPolygons?.length ?? 0, 0);
  assert.equal(probe(after.polygons), null);
  assert.ok((probe(after.detachedPolygons ?? []) ?? 0) > 39);
  assert.equal(probe(final.polygons), null);
  assert.ok((probe(final.detachedPolygons ?? []) ?? 0) > 39);
  const direct = computeLiveWorkpieceState(stock, result.segments, DEFAULT_TOOLS, session.totalDuration);
  assert.equal(probe(direct.polygons), null);
  assert.ok((probe(direct.detachedPolygons ?? []) ?? 0) > 39);
  const flipped = buildFlippedOp20StockAndProfile(stock, [...final.polygons, ...(final.detachedPolygons ?? [])]);
  assert.ok(flipped.stock.length < 25, `flipped part length: ${flipped.stock.length}`);
});

test('multiple cutoffs remain separated across checkpoints and later toolpaths', () => {
  const cutoff: CamOperation = {
    id: 'first', enabled: true, type: 'PART_OFF', name: 'Part off',
    toolId: 't4', zCut: -20, startDia: 40, endDia: 0, peck: 1, dwell: 0,
  };
  const second = { ...cutoff, id: 'second', zCut: -40 };
  const result = compileCamProgram(stock, [], [], [cutoff, second], DEFAULT_TOOLS, DEFAULT_POST);
  const indexes = result.segments.flatMap((s, i) => s.partOffSeparation ? [i] : []);
  assert.equal(indexes.length, 2);
  const session = buildDexelCheckpointSession(stock, result.segments, DEFAULT_TOOLS);
  assert.ok(session.checkpoints.length > 1);
  const timeAfter = (index: number) => result.segments.slice(0, index + 1).reduce((sum, s) => sum + s.duration, 0) + 0.001;
  const mid = evaluateDexelSession(session, timeAfter(indexes[0]));
  const end = evaluateDexelSession(session, timeAfter(indexes[1]));
  const probe = (polys: typeof end.polygons, z: number) => probeWorkpieceAtZ(z, polys, [], []).machinedOuterDia;
  assert.equal(mid.detachedPolygons?.length, 1);
  assert.equal(end.detachedPolygons?.length, 2);
  assert.equal(probe(end.polygons, -10), null);
  assert.equal(probe(end.polygons, -30), null);
  assert.ok((probe(end.polygons, -50) ?? 0) > 39);
  assert.ok((probe(end.detachedPolygons ?? [], -10) ?? 0) > 39);
  assert.ok((probe(end.detachedPolygons ?? [], -30) ?? 0) > 39);
  assert.equal(evaluateDexelSession(session, timeAfter(indexes[0])).detachedPolygons?.length, 1);
});

test('a short retained custom-stock body does not restore the original stock after parting', () => {
  const shortStock = {
    ...stock,
    setupNumber: 2 as const,
    customStockPoly: [{ z: -10, r: 0 }, { z: -10, r: 20 }, { z: 0, r: 20 }, { z: 0, r: 0 }],
  };
  const cutoff: CamOperation = {
    id: 'short', enabled: true, type: 'PART_OFF', name: 'Part off',
    toolId: 't4', zCut: -6, startDia: 40, endDia: 0, peck: 4, dwell: 0,
  };
  const compiled = compileCamProgram(shortStock, [], [], [cutoff], DEFAULT_TOOLS, DEFAULT_POST);
  assert.ok(compiled.segments.some((s) => s.partOffSeparation));
  const final = buildDexelCheckpointSession(shortStock, compiled.segments, DEFAULT_TOOLS).finalResult;
  assert.ok((probeWorkpieceAtZ(-9.5, final.polygons, [], []).machinedOuterDia ?? 0) > 39);
  assert.equal(probeWorkpieceAtZ(-4, final.polygons, [], []).machinedOuterDia, null);
  assert.ok((probeWorkpieceAtZ(-4, final.detachedPolygons ?? [], [], []).machinedOuterDia ?? 0) > 39);
});
