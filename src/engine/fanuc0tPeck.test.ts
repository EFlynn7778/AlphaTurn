import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POST, DEFAULT_TOOLS, PART_PRESETS } from '../data/presets';
import type { CamOperation } from '../types/cam';
import { compileCamProgram } from './camEngine';

const post = { ...DEFAULT_POST, dialect: 'FANUC_0T' as const, useCanned: true };
const preset = PART_PRESETS.flanged_bushing;
const run = (op: CamOperation, overrides: Partial<typeof post> = {}) => {
  const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile,
    [op], DEFAULT_TOOLS, { ...post, ...overrides });
  return { ...result, opLines: result.lines.filter((line) => line.opId === op.id) };
};
const drill: CamOperation = {
  id: 'drill', enabled: true, type: 'DRILL', name: 'Drill', toolId: 't6',
  startZ: 2, endZ: -8, depthToFullDia: false, peck: 2,
  drillMode: 'CHIP_BREAK', dwell: 0,
};
const groove: CamOperation = {
  id: 'groove', enabled: true, type: 'OD_GROOVE', name: 'Groove', toolId: 't4',
  startDia: 24, targetDia: 18, zStart: -10, width: 7, peck: 1,
  dwell: 0, finishPass: false,
};

function assertCycleReturns(result: ReturnType<typeof run>, pattern: RegExp) {
  const cycleLines = result.opLines.filter((line) => pattern.test(line.text));
  assert.ok(cycleLines.length);
  for (const cycle of cycleLines) {
    assert.notEqual(cycle.segIdx, null);
    const first = cycle.segIdx!;
    const start = result.segments[first].from;
    const nextLine = result.opLines.slice(result.opLines.indexOf(cycle) + 1)
      .find((line) => line.segIdx !== null);
    assert.ok(nextLine);
    const next = nextLine.segIdx!;
    assert.ok(result.segments.slice(first, next).some((segment) =>
      segment.type === 'RAPID' && segment.to.x === start.x && segment.to.z === start.z
    ));
    assert.deepEqual(result.segments[next].from, start);
  }
}

test('0T chip-break G74 uses Z-only pecks from the cycle start and returns before the next move', () => {
  const result = run(drill);
  assert.ok(result.opLines.some((l) => /\bG74 Z-8\.? Q2000\b/.test(l.text)));
  const cycle = result.opLines.find((l) => /\bG74 Z/.test(l.text))!;
  assert.doesNotMatch(cycle.text, /\bX/);
  const first = result.segments[cycle.segIdx!];
  assert.equal(first.from.z, 2);
  assert.equal(first.to.z, 0);
  assertCycleReturns(result, /\bG74 Z/);
});

test('0T full-retract peck and chip-break dwell use expanded moves without advisory findings', () => {
  for (const op of [{ ...drill, drillMode: 'PECK' as const, dwell: 0 },
    { ...drill, dwell: 0.7 }]) {
    const result = run(op);
    assert.ok(!result.opLines.some((l) => /\bG74\b/.test(l.text)));
    assert.ok(!result.warnings.some((w) => w.opId === op.id && w.msg.includes('expanded moves')));
    if (op.dwell) assert.ok(result.opLines.some((l) => /\bG04 X0\.70\b/.test(l.text)));
  }
});

test('0T OD, ID and face grooves use single-axis cycles and return at each station', () => {
  const operations: CamOperation[] = [
    groove,
    { ...groove, id: 'id', type: 'ID_GROOVE', pilotDia: 20, targetDia: 28 },
    { ...groove, id: 'face', type: 'FACE_GROOVE', startDia: 40, targetDia: 20, startZ: 0, endZ: -5 },
  ];
  for (const op of operations) {
    const result = run(op);
    const pattern = op.type === 'FACE_GROOVE' ? /\bG74 Z/ : /\bG75 X/;
    const cycles = result.opLines.filter((line) => pattern.test(line.text));
    assert.ok(cycles.length > 1, op.type);
    for (const cycle of cycles) {
      assert.doesNotMatch(cycle.text, op.type === 'FACE_GROOVE' ? /\b[XP]/ : /\b[ZQ]/);
    }
    assertCycleReturns(result, pattern);
  }
});

test('0T part-off preserves negative X and returns to the start', () => {
  const op: CamOperation = { ...groove, id: 'part', type: 'PART_OFF', zCut: -30,
    endDia: -1, peck: 2, dwell: 0 };
  const result = run(op);
  assert.ok(result.opLines.some((l) => /\bG75 X-1\.? P2000\b/.test(l.text)));
  assertCycleReturns(result, /\bG75 X/);
});

test('0T incompatible groove and part settings fall back and retain dwell', () => {
  for (const op of [
    { ...groove, width: 3, dwell: 0.6 },
    { ...groove, id: 'part', type: 'PART_OFF' as const, endDia: 0, dwell: 0.6 },
  ]) {
    const result = run(op);
    assert.ok(!result.opLines.some((l) => /\bG75\b/.test(l.text)));
    assert.ok(result.opLines.some((l) => /\bG04 X0\.60\b/.test(l.text)));
    assert.ok(!result.warnings.some((w) => w.opId === op.id && w.msg.includes('expanded moves')));
  }
});

test('0T inch radial mode keeps radial peck increment and signed endpoint units', () => {
  const op = { ...groove, id: 'inch-part', type: 'PART_OFF' as const, startDia: 25.4,
    endDia: -2.54, peck: 2.54, dwell: 0 };
  const result = run(op, { units: 'INCH', xMode: 'RAD' });
  assert.ok(result.opLines.some((l) => /\bG75 X-0\.05 P1000\b/.test(l.text)));
  assertCycleReturns(result, /\bG75 X/);
});

test('0T keeps groove finishing dwell after canned roughing', () => {
  const result = run({ ...groove, finishPass: true, dwell: 0.6 });
  assert.ok(result.opLines.some((line) => /\bG75 X/.test(line.text)));
  assert.ok(result.opLines.some((line) => /\bG04 X0\.30\b/.test(line.text)));
  assertCycleReturns(result, /\bG75 X/);
});

test('0T does not substitute canned code for an unverified custom cycle', () => {
  const result = run(groove, { concepts: { ...post.concepts, grooving_cycle: 'G75 X<X>' } });
  assert.ok(!result.opLines.some((line) => /\bG75\b/.test(line.text)));
  assert.ok(!result.warnings.some((w) => w.opId === groove.id && w.msg.includes('custom cycle')));
});

test('0T center drill chip-break uses inch Q increments', () => {
  const op: CamOperation = { ...drill, id: 'center', type: 'CENTER_DRILL',
    depthToFullDia: false, startZ: 2.54, endZ: -5.08, peck: 2.54 };
  const result = run(op, { units: 'INCH' });
  assert.ok(result.opLines.some((line) => /\bG74 Z-0\.2 Q1000\b/.test(line.text)));
  assertCycleReturns(result, /\bG74 Z/);
});
