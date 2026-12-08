import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POST, DEFAULT_TOOLS, PART_PRESETS } from '../data/presets';
import type { CamOperation } from '../types/cam';
import { compileCamProgram } from './camEngine';

const fanuc0tPost = { ...DEFAULT_POST, dialect: 'FANUC_0T' as const, useCanned: true };

const preset = PART_PRESETS.stepped_shaft;
const baseThread = preset.ops.find((op) => op.type === 'OD_THREAD')!;
const compileThread = (changes: Partial<CamOperation>, post = fanuc0tPost) => {
  const op = { ...baseThread, passes: 2, firstDepth: 1.301, minDepth: 0.08,
    springPasses: 1, threadInfeedMode: 'RADIAL' as const, ...changes };
  const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile,
    [op], DEFAULT_TOOLS, post);
  return {
    result,
    lines: result.lines.filter((line) => line.opId === op.id).map((line) => line.text),
    segments: result.segments.filter((segment) => segment.opId === op.id),
  };
};

test('Fanuc 0T G76 uses the matching radial schedule and returns to its programmed start', () => {
  const { lines, segments, result } = compileThread({});
  assert.ok(lines.some((line) => /\bG76 P020000 Q80 R0\./.test(line)));
  assert.ok(lines.some((line) => /\bG76 X20\.32 Z-25\. P1840 Q1301 F3\./.test(line)));
  assert.ok(!lines.some((line) => /\bG32\b/.test(line)));
  assert.equal(segments.filter((segment) => segment.type === 'THREAD').length, 3);
  const firstCut = segments.findIndex((segment) => segment.type === 'THREAD');
  const approach = segments[firstCut - 1];
  assert.equal(approach.from.x, 28);
  assert.equal(approach.from.z, 3);
  const lastCut = segments.map((segment) => segment.type).lastIndexOf('THREAD');
  assert.deepEqual(segments[lastCut + 2].to, { x: 28, z: 3 });
  assert.deepEqual(segments[lastCut + 3].from, { x: 28, z: 3 });
  assert.ok(!result.warnings.some((warning) => warning.msg.includes('preview approximates')));
});

test('Fanuc 0T G76 counts the final cut as one finishing repetition', () => {
  const { lines, segments } = compileThread({ springPasses: 0 });
  assert.ok(lines.some((line) => /\bG76 P010000\b/.test(line)));
  assert.equal(segments.filter((segment) => segment.type === 'THREAD').length, 2);
});

test('Fanuc 0T G76 preserves taper sign and uses inch input increments', () => {
  const od = compileThread({ threadTaperDeg: 1 });
  assert.ok(od.lines.some((line) => /\bG76 X.* R-0\.489 P1840 Q1301/.test(line)));
  const id = compileThread({ type: 'ID_THREAD', threadTaperDeg: 1 });
  assert.ok(id.lines.some((line) => /\bG76 X.* R0\.489 P1840 Q1301/.test(line)));
  const inch = compileThread({ firstDepth: 1.30175 }, { ...fanuc0tPost, units: 'INCH' });
  assert.ok(inch.lines.some((line) => /\bG76 P020000 Q31 R0\./.test(line)));
  assert.ok(inch.lines.some((line) => /\bG76 X.* P724 Q513 F0\.1181/.test(line)));
});

test('Fanuc 0T falls back when the cycle cannot reproduce requested settings', () => {
  for (const changes of [
    { passes: 4 },
    { threadInfeedMode: 'ALTERNATING' as const },
    { threadInfeedMode: 'MODIFIED_FLANK' as const, compoundAngleDeg: 29.5 },
    { springPasses: 99 },
    { threadStarts: 2 },
    { angle: 45, threadInfeedMode: 'MODIFIED_FLANK' as const, compoundAngleDeg: 22.5 },
    { threadInfeedMode: 'MODIFIED_FLANK' as const, compoundAngleDeg: 30, threadTaperDeg: 1 },
  ]) {
    const { lines, result } = compileThread(changes);
    assert.ok(lines.some((line) => /\bG32\b/.test(line)));
    assert.ok(!lines.some((line) => /\bG76\b/.test(line)));
    assert.ok(!result.warnings.some((warning) => warning.msg.includes('expanded G32 passes')));
  }
});

test('disabling canned cycles retains expanded G32 even for a compatible schedule', () => {
  const { lines } = compileThread({}, { ...fanuc0tPost, useCanned: false });
  assert.ok(lines.some((line) => /\bG32\b/.test(line)));
  assert.ok(!lines.some((line) => /\bG76\b/.test(line)));
});

test('Fanuc 0T uses the specified supported single-edge angle only for matching infeed', () => {
  const { lines } = compileThread({ threadInfeedMode: 'MODIFIED_FLANK', compoundAngleDeg: 30 });
  assert.ok(lines.some((line) => /\bG76 P020060\b/.test(line)));
});

test('Fanuc 0T threading expands configured pass/infeed settings into preview-matched G32 passes', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const baseThread = preset.ops.find((op) => op.type === 'OD_THREAD');
  assert.ok(baseThread);
  const makeLines = (threadInfeedMode: 'RADIAL' | 'MODIFIED_FLANK') => {
    const op = {
      ...baseThread,
      passes: 4,
      springPasses: 1,
      threadInfeedMode,
    };
    const result = compileCamProgram(
      preset.stock,
      preset.odProfile,
      preset.idProfile,
      [op],
      DEFAULT_TOOLS,
      fanuc0tPost
    );
    return {
      lines: result.lines.filter((line) => line.opId === op.id).map((line) => line.text),
      warnings: result.warnings.filter((warning) => warning.opId === op.id),
    };
  };

  const radial = makeLines('RADIAL');
  const flank = makeLines('MODIFIED_FLANK');
  assert.equal(radial.lines.filter((line) => /\bG32\b/.test(line)).length, 5);
  assert.equal(flank.lines.filter((line) => /\bG32\b/.test(line)).length, 5);
  assert.ok(!radial.lines.some((line) => /\bG76\b/.test(line)));
  assert.ok(!flank.lines.some((line) => /\bG76\b/.test(line)));
  assert.notDeepEqual(
    radial.lines.filter((line) => /\bG00\b/.test(line)),
    flank.lines.filter((line) => /\bG00\b/.test(line))
  );
  assert.ok(!radial.warnings.some((warning) => warning.msg.includes('expanded G32 passes')));
});

test('Fanuc 0T refuses unsupported peck tapping rather than posting an unverified cycle', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const stock = { ...preset.stock, id: 8.5 };
  const tapOp: CamOperation = {
    id: 'tap-0t-lh',
    enabled: true,
    type: 'TAP',
    name: 'LH M10 tap',
    toolId: 't3',
    majorDia: 10,
    pitch: 1.5,
    zStart: 2.5,
    endZ: -8,
    rpm: 300,
    tapHand: 'LH',
    peckingTap: true,
    peck: 4,
  };
  const result = compileCamProgram(
    stock,
    preset.odProfile,
    preset.idProfile,
    [tapOp],
    DEFAULT_TOOLS,
    fanuc0tPost
  );
  const lines = result.lines.filter((line) => line.opId === tapOp.id).map((line) => line.text);
  assert.ok(!lines.some((line) => /\bG84\b/.test(line)));
  assert.ok(!lines.some((line) => /\bG74\b/.test(line)));
  assert.ok(lines.some((line) => /\bG97 S300\b/.test(line)));
  assert.ok(result.warnings.some((warning) => warning.level === 'error' && warning.msg.includes('peck tapping')));
  assert.ok(!result.warnings.some((warning) => warning.msg.includes('rigid-tapping option')));
});

test('Fanuc 0T LH tapping uses counter rigid G84 with an M29 speed and P1', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const op: CamOperation = {
    id: 'tap-lh', enabled: true, type: 'TAP', name: 'LH tap', toolId: 't3',
    majorDia: 10, pitch: 1.5, endZ: -8, rpm: 300, tapHand: 'LH',
  };
  const result = compileCamProgram(
    { ...preset.stock, id: 8.5 }, preset.odProfile, preset.idProfile,
    [op], DEFAULT_TOOLS, fanuc0tPost
  );
  const lines = result.lines.filter((line) => line.opId === op.id).map((line) => line.text);
  assert.ok(lines.some((line) => /\bM29 S300 P1\b/.test(line)));
  assert.ok(lines.some((line) => /\bG84 Z-8\./.test(line)));
  assert.ok(!lines.some((line) => /\bG74\b/.test(line)));
});

test('Fanuc 0T does not substitute unsynchronized expanded tapping when canned cycles are disabled', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const op: CamOperation = {
    id: 'tap-no-cycle', enabled: true, type: 'TAP', name: 'tap', toolId: 't3',
    majorDia: 10, pitch: 1.5, endZ: -8, rpm: 300,
  };
  const result = compileCamProgram(
    { ...preset.stock, id: 8.5 }, preset.odProfile, preset.idProfile,
    [op], DEFAULT_TOOLS, { ...fanuc0tPost, useCanned: false }
  );
  assert.ok(result.warnings.some((warning) => warning.level === 'error' && warning.opId === op.id));
  assert.ok(!result.lines.some((line) => line.opId === op.id && /\bG(?:32|84)\b/.test(line.text)));
});

test('Fanuc 0T RH tapping retains the ordinary M29/G84 format', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const tapOp: CamOperation = {
    id: 'tap-0t-rh',
    enabled: true,
    type: 'TAP',
    name: 'RH M10 tap',
    toolId: 't3',
    majorDia: 10,
    pitch: 1.5,
    zStart: 2.5,
    endZ: -8,
    rpm: 300,
    tapHand: 'RH',
  };
  const result = compileCamProgram(
    { ...preset.stock, id: 8.5 },
    preset.odProfile,
    preset.idProfile,
    [tapOp],
    DEFAULT_TOOLS,
    fanuc0tPost
  );
  const lines = result.lines.filter((line) => line.opId === tapOp.id).map((line) => line.text);

  assert.ok(lines.some((line) => /\bM29 S300\b/.test(line)));
  assert.ok(lines.some((line) => /\bG84 Z-8\./.test(line)));
  assert.ok(!lines.some((line) => /\bG74\b/.test(line)));
});
