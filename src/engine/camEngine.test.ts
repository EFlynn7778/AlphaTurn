import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POST, DEFAULT_TOOLS, PART_PRESETS, TOOL_CATALOG } from '../data/presets';
import { SHIPPED_POSTS } from '../data/latheData';
import type { CamOperation, IsoTool, ProfileVertex } from '../types/cam';
import { computeTool2DGeometry } from '../utils/toolGeometry';
import { collisionTimelineTicks } from '../utils/collisionTimeline';
import { getWizardGrooveGeometry } from '../components/PartSetupWizardModal';
import {
  classifyFanuc0tG71,
  compileCamProgram,
  maxProfileDiameterInZRange,
  planRadialOdRoughing,
  resolveProfile,
} from './camEngine';
import { backplotLimitations, backplotNcProgram } from './gcodeBackplotter';
import { parsePostIniText, serializePostToIni } from '../components/PostEditorView';

const profileVertex = (z: number, x: number): ProfileVertex =>
  ({ type: 'LINE', x, z, arcR: 0, corner: 'NONE', cr: 0 });

test('edited NC coordinates and feed change the backplot while preserving displayed lines', () => {
  const original = 'G21 G99\nT0101\nG00 X60 Z2\nG01 X40 Z-10 F0.2\nM30';
  const edited = original.replace('X40 Z-10 F0.2', 'X35 Z-20 F0.1');
  const run = (nc: string) => backplotNcProgram(nc, PART_PRESETS.stepped_shaft.stock, DEFAULT_TOOLS, DEFAULT_POST);
  const before = run(original);
  const after = run(edited);
  const beforeCut = before.segments.find((segment) => segment.gcodeIdx === 3);
  const afterCut = after.segments.find((segment) => segment.gcodeIdx === 3);
  assert.ok(beforeCut && afterCut);
  assert.deepEqual(afterCut.to, { x: 35, z: -20 });
  assert.notDeepEqual(afterCut.to, beforeCut.to);
  assert.notEqual(afterCut.duration, beforeCut.duration);
  assert.equal(after.lines.map((line) => line.text).join('\n'), edited);
});

test('backplot limitations flag risky control features but ignore comments', () => {
  assert.deepEqual(backplotLimitations('(G91 #1)\nG21 G18\nG01 X20 ; G42'), []);
  assert.deepEqual(backplotLimitations('G91 G01 X5\nG41\nX[#1]\nM98 P10'), [
    'Line 1: G91', 'Line 2: G41', 'Line 3: macro expression', 'Line 4: M98',
  ]);
  assert.deepEqual(backplotLimitations('G55\nG28 U0 W0\nG54\nG28 X0', 'G55'), [
    'Line 3: G54', 'Line 4: G28',
  ]);
});

test('completed part-offs remove detached stock from later rapid collision checks', () => {
  const stock = { ...PART_PRESETS.stepped_shaft.stock, od: 40, id: 0, length: 60, stickout: 60, setupNumber: 2 as const };
  const cutoff: CamOperation = {
    id: 'cutoff', enabled: true, type: 'PART_OFF', name: 'Part off',
    toolId: 't4', zCut: -20, startDia: 40, endDia: 0, peck: 4, dwell: 0,
  };
  const rapid: CamOperation = {
    id: 'rapid', enabled: true, type: 'CUSTOM_PATH', name: 'Rapid',
    toolId: 't1', customMoves: [{ id: 'r', kind: 'RAPID', x: 20, z: -10 }],
  };
  const compile = (op: CamOperation) =>
    compileCamProgram(stock, [], [], [op, rapid], DEFAULT_TOOLS, DEFAULT_POST);
  const complete = compile(cutoff);
  const incomplete = compile({ ...cutoff, endDia: 10 });
  assert.equal(complete.segments.filter((s) => s.partOffSeparation).length, 1);
  assert.equal(incomplete.segments.filter((s) => s.partOffSeparation).length, 0);
  assert.ok(!complete.segments.some((s) => s.opId === 'rapid' && s.collision?.kind === 'stock_shoulder'));
  assert.ok(incomplete.segments.some((s) => s.opId === 'rapid' && s.collision?.kind === 'stock_shoulder'));
  assert.ok(!compile({ ...cutoff, enabled: false }).segments.some((s) => s.partOffSeparation));
});

test('a part-off separates a bored tube only after reaching its bore', () => {
  const stock = { ...PART_PRESETS.stepped_shaft.stock, od: 40, id: 12, length: 60, stickout: 60 };
  const cutoff: CamOperation = {
    id: 'cutoff', enabled: true, type: 'PART_OFF', name: 'Part off',
    toolId: 't4', zCut: -20, startDia: 40, endDia: 12, peck: 4, dwell: 0,
  };
  const compile = (endDia: number) =>
    compileCamProgram(stock, [], [], [{ ...cutoff, endDia }], DEFAULT_TOOLS, DEFAULT_POST);
  assert.equal(compile(12).segments.filter((s) => s.partOffSeparation).length, 1);
  assert.equal(compile(12.02).segments.filter((s) => s.partOffSeparation).length, 0);
});

test('NC backplot detects complete grooving-tool cutoffs without removing incomplete cuts', () => {
  const stock = { ...PART_PRESETS.stepped_shaft.stock, od: 40, id: 0, length: 60, stickout: 60 };
  const run = (endDia: number) => backplotNcProgram(
    `G21 G90\nT0404\nG00 X42 Z-23\nG01 X${endDia} F0.1\nG00 X50\nG00 Z5\nT0101\nG00 X20 Z-10`,
    stock, DEFAULT_TOOLS, DEFAULT_POST
  );
  const complete = run(0);
  const incomplete = run(10);
  assert.equal(complete.segments.filter((s) => s.partOffSeparation).length, 1);
  assert.equal(incomplete.segments.filter((s) => s.partOffSeparation).length, 0);
  assert.ok(!complete.segments.some((s) => s.gcodeIdx === 7 && s.collision?.kind === 'stock_shoulder'));
  assert.ok(incomplete.segments.some((s) => s.gcodeIdx === 7 && s.collision?.kind === 'stock_shoulder'));
});

test('canned G75 cutoff separation survives posting and NC backplot', () => {
  const stock = { ...PART_PRESETS.stepped_shaft.stock, od: 40, id: 0, length: 60, stickout: 60 };
  const cutoff: CamOperation = {
    id: 'cutoff', enabled: true, type: 'PART_OFF', name: 'Part off',
    toolId: 't4', zCut: -20, startDia: 40, endDia: 0, peck: 4, dwell: 0, centerSlowdownDiaMm: 0,
  };
  for (const post of [SHIPPED_POSTS.fanuc_0i, SHIPPED_POSTS.fanuc_0t]) {
    const compiled = compileCamProgram(stock, [], [], [cutoff], DEFAULT_TOOLS, { ...post, useCanned: true });
    const nc = compiled.lines.map((line) => line.text).join('\n');
    assert.match(nc, /\bG75\b/);
    assert.equal(compiled.segments.filter((s) => s.partOffSeparation).length, 1);
    const backplot = backplotNcProgram(nc, stock, DEFAULT_TOOLS, post);
    assert.equal(backplot.segments.filter((s) => s.partOffSeparation).length, 1, post.id);
  }
});

test('cutoff separation respects configured insert offsets', () => {
  const stock = { ...PART_PRESETS.stepped_shaft.stock, od: 40, id: 0, length: 60, stickout: 60 };
  const cutoff: CamOperation = {
    id: 'cutoff', enabled: true, type: 'PART_OFF', name: 'Part off',
    toolId: 't4', zCut: -20, startDia: 40, endDia: 0, peck: 4, dwell: 0,
  };
  const withOffset = (z: number, r: number): IsoTool[] => DEFAULT_TOOLS.map((tool) =>
    tool.id === 't4'
      ? { ...tool, holderGeometry: { ...tool.holderGeometry, mode: tool.holderGeometry?.mode ?? 'PARAMETRIC', insertOffsetZMm: z, insertOffsetRMm: r } }
      : tool
  );
  const compile = (endDia: number, tools = withOffset(0, 1)) =>
    compileCamProgram(stock, [], [], [{ ...cutoff, endDia }], tools, DEFAULT_POST);
  assert.equal(compile(0).segments.filter((s) => s.partOffSeparation).length, 0);
  assert.equal(compile(-3).segments.filter((s) => s.partOffSeparation).length, 1);
  assert.equal(compile(-3, withOffset(5, 0)).segments.filter((s) => s.partOffSeparation).length, 0);
  const backplot = (endDia: number) => backplotNcProgram(
    `G21 G90\nT0404\nG00 X42 Z-23\nG01 X${endDia} F0.1`,
    stock, withOffset(0, 1), DEFAULT_POST
  );
  assert.equal(backplot(0).segments.filter((s) => s.partOffSeparation).length, 0);
  assert.equal(backplot(-3).segments.filter((s) => s.partOffSeparation).length, 1);
});

test('reports an oversized tool for a planned pilot even if the operation label is smaller', () => {
  const op: CamOperation = {
    id: 'pilot-check', enabled: true, type: 'DRILL', name: 'Pilot',
    toolId: 't6', maxDrillDiameter: 7.5, endZ: -20,
  };
  const result = compileCamProgram(
    PART_PRESETS.stepped_shaft.stock, PART_PRESETS.stepped_shaft.odProfile,
    [], [op], DEFAULT_TOOLS, DEFAULT_POST
  );
  assert.ok(result.warnings.some((w) => w.opId === op.id && w.level === 'error' && w.msg.includes('exceeds the planned maximum')));
});

test('flags a back-turning flank and respects reversed-chain tool direction', () => {
  const profile = [
    profileVertex(0, 40), profileVertex(-10, 40),
    profileVertex(-10, 30), profileVertex(-20, 24),
  ];
  const forward: CamOperation = {
    id: 'forward', enabled: true, type: 'OD_FINISH', name: 'Finish',
    toolId: 't2', tnrComp: 'G42',
  };
  const backCatalog = TOOL_CATALOG.find((t) => t.holder === 'MVJNL 2525 M16')!;
  const backTool = { ...backCatalog, id: 'back', station: 20, offsetNumber: 0, toolbox: 'test' };
  const back: CamOperation = {
    id: 'back', enabled: true, type: 'OD_FINISH', name: 'Back finish',
    toolId: 'back', chainMode: 'CHAIN', customChain: profile.slice(1, 3),
    customChainReversed: true, tnrComp: 'G41',
  };
  const result = compileCamProgram(
    PART_PRESETS.stepped_shaft.stock, profile, [], [forward, back],
    [...DEFAULT_TOOLS, backTool], DEFAULT_POST
  );
  assert.ok(result.warnings.some((w) => w.opId === 'forward' && w.critical && w.msg.includes('may require back turning')));
  assert.ok(!result.warnings.some((w) => w.opId === 'back' && w.msg.includes('whereas this cycle feeds right-to-left')));
});

test('wizard groove uses the OD across its full blade and corner-break span', () => {
  const stepped = [
    profileVertex(0, 20), profileVertex(-10, 20),
    profileVertex(-10, 40), profileVertex(-20, 40),
    profileVertex(-20, 24), profileVertex(-40, 24),
  ];
  assert.equal(getWizardGrooveGeometry(stepped, 12, 3, 3).profileDia, 40);
  assert.equal(getWizardGrooveGeometry(stepped, 25, 3, 3).profileDia, 24);
  assert.equal(getWizardGrooveGeometry(stepped, 18, 1, 3).profileDia, 40);
  assert.equal(getWizardGrooveGeometry(stepped, 39, 3, 3).profileDia, undefined);
  const taper = [profileVertex(0, 20), profileVertex(-20, 40)];
  assert.ok(Math.abs(getWizardGrooveGeometry(taper, 10, 3, 3).profileDia! - 33.3) < 1e-8);
});

test('groove OD range includes exact arc extrema and clipped arc endpoints', () => {
  const profile = resolveProfile([
    profileVertex(-5, 20),
    { ...profileVertex(-15, 20), type: 'CCW', arcR: 6 },
  ]);
  const full = maxProfileDiameterInZRange(profile, -15, -5)!;
  assert.ok(Math.abs(full - 2 * (16 - Math.sqrt(11))) < 1e-8);
  const clipped = maxProfileDiameterInZRange(profile, -8, -6)!;
  assert.ok(Math.abs(clipped - 2 * (10 - Math.sqrt(11) + Math.sqrt(32))) < 1e-8);
  assert.equal(maxProfileDiameterInZRange(profile, -16, -5), undefined);
});

const radialStock = { ...PART_PRESETS.stepped_shaft.stock, od: 45 };
const radialFace: CamOperation = {
  id: 'radial-face', enabled: true, type: 'FACE', name: 'Face', toolId: 't1', cycle: 'EXPANDED',
};
const radialOdRough: CamOperation = {
  id: 'radial-od-rough', enabled: true, type: 'OD_ROUGH', name: 'OD rough', toolId: 't1',
  doc: 1.5, allowX: 0.4, allowZ: 0.1, feed: 0.2, gougeProtect: true,
};
const radialFinish: CamOperation = {
  id: 'radial-finish', enabled: true, type: 'OD_FINISH', name: 'Finish', toolId: 't2',
};
const radialOp = (changes: Partial<CamOperation> = {}): CamOperation => ({
  id: 'radial-rough', enabled: true, type: 'OD_RADIAL_ROUGH', name: 'X rough', toolId: 't4',
  feed: 0.08, allowX: 0.4, allowZ: 0.1, retract: 0.8, radialStepMm: 0, radialAxialStepMm: 2.25,
  radialRegionMode: 'CONTOUR', cycle: 'AUTO', ...changes,
});
// A head with a neck behind it: the forward turning tool cannot reach the flank at Z-5.
const backTurnPocket = [
  profileVertex(0, 40), profileVertex(-5, 40), profileVertex(-5, 30), profileVertex(-7, 24),
  profileVertex(-45, 24), profileVertex(-45, 40), profileVertex(-60, 40),
];
const steppedForward = [
  profileVertex(0, 20), profileVertex(-15, 20), profileVertex(-15, 30),
  profileVertex(-30, 36), profileVertex(-45, 36),
];
const compileRadial = (
  profile: ProfileVertex[],
  ops: CamOperation[],
  post = SHIPPED_POSTS.fanuc_0t,
  tools = DEFAULT_TOOLS
) => {
  const result = compileCamProgram(radialStock, profile, [], ops, tools, post);
  const lines = result.lines.filter((line) => line.opId === 'radial-rough').map((line) => line.text);
  const segments = result.segments.filter((segment) => segment.opId === 'radial-rough');
  const backplot = backplotNcProgram(
    result.lines.map((line) => line.text).join('\n'), radialStock, tools, post
  );
  return { result, lines, segments, backplot };
};
// Every sampled tool position, rapids and cycle moves included, keeps the whole blade above the contour.
const assertBladeClearsContour = (
  profile: ProfileVertex[],
  segments: ReturnType<typeof compileRadial>['segments'],
  bladeSpan: [number, number]
) => {
  const resolved = resolveProfile(profile);
  const front = Math.max(...profile.map((vertex) => vertex.z));
  const back = Math.min(...profile.map((vertex) => vertex.z));
  for (const segment of segments) {
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const angle = segment.arc
        ? segment.arc.startA + (segment.arc.endA - segment.arc.startA) * t
        : 0;
      const z = segment.arc
        ? segment.arc.cz + segment.arc.r * Math.cos(angle)
        : segment.from.z + (segment.to.z - segment.from.z) * t;
      const dia = segment.arc
        ? (segment.arc.cr + segment.arc.r * Math.sin(angle)) * 2
        : segment.from.x + (segment.to.x - segment.from.x) * t;
      const lo = Math.max(back, z + bladeSpan[0] + 1e-3);
      const hi = Math.min(front, z + bladeSpan[1] - 1e-3);
      if (hi <= lo) continue;
      const contour = maxProfileDiameterInZRange(resolved, lo, hi);
      assert.ok(
        contour === undefined || dia >= contour - 1e-6,
        `blade at Z${z.toFixed(3)} X${dia.toFixed(3)} is below the contour (X${contour?.toFixed(3)})`
      );
    }
  }
};
const plungeDepths = (segments: Array<{ type: string; from: { x: number; z: number }; to: { x: number; z: number } }>) => {
  const depths = new Map<string, number>();
  for (const segment of segments) {
    if (segment.type === 'RAPID' || segment.from.z !== segment.to.z) continue;
    const key = segment.to.z.toFixed(2);
    depths.set(key, Math.min(depths.get(key) ?? Infinity, segment.to.x));
  }
  return depths;
};

test('X-direction OD roughing plans from the deep end and never below the contour', () => {
  const turningTool = DEFAULT_TOOLS.find((tool) => tool.id === 't2')!;
  const grooveTool = DEFAULT_TOOLS.find((tool) => tool.id === 't4')!;
  const options = { turret: 'REAR' as const, axialStepMm: 2.25, allowXDia: 0.4, allowZ: 0.1 };
  const pocket = resolveProfile(backTurnPocket);

  const auto = planRadialOdRoughing(pocket, grooveTool, { ...options, mode: 'AUTO', turningTool });
  assert.deepEqual(auto.regions, [{ zMin: -45, zMax: -5, direction: 1 }]);
  assert.ok(auto.lanes.length > 0);

  const whole = planRadialOdRoughing(pocket, grooveTool, { ...options, mode: 'CONTOUR' });
  assert.deepEqual(whole.regions.map((region) => region.direction), [1, -1]);
  for (const lane of [...auto.lanes, ...whole.lanes]) {
    assert.ok(lane.targetDia >=
      maxProfileDiameterInZRange(pocket, Math.max(-60, lane.zLo), Math.min(0, lane.zHi) - 1e-3)! + 0.4 - 1e-6);
  }

  const cylinder = resolveProfile([profileVertex(0, 40), profileVertex(-25, 40)]);
  assert.equal(
    planRadialOdRoughing(cylinder, grooveTool, { ...options, mode: 'AUTO', turningTool }).lanes.length, 0
  );
  // A turning insert cannot drop behind the head, so it stops at the flank.
  const turning = planRadialOdRoughing(pocket, DEFAULT_TOOLS.find((tool) => tool.id === 't1')!, {
    ...options, mode: 'CONTOUR',
  });
  assert.ok(turning.truncatedAtZ !== undefined && turning.truncatedAtZ > -8);
  assert.ok(turning.lanes.every((lane) => lane.z > -5));
});

test('0T posts G72 for back-turn regions left by OD roughing, stepping toward the shoulder', () => {
  const { result, lines, segments, backplot } = compileRadial(backTurnPocket, [
    radialFace, radialOdRough, radialOp({ radialRegionMode: 'AUTO' }), radialFinish,
  ]);
  const cycleIdx = lines.findIndex((line) => /\bG72 P\d+ Q\d+/.test(line));
  assert.ok(cycleIdx > 0);
  const p = lines[cycleIdx].match(/\bP(\d+)/)![1];
  const q = lines[cycleIdx].match(/\bQ(\d+)/)![1];
  const first = lines.find((line) => line.startsWith(`N${p} `))!;
  assert.match(first, /^N\d+ G00 Z-?[\d.]+$/);
  assert.ok(lines.some((line) => line.startsWith(`N${q} `)));

  const cycleSeg = result.lines.find((line) => line.text.includes(`P${p} Q${q}`))!.segIdx!;
  const startZ = result.segments[cycleSeg].from.z;
  const farZ = Number(first.match(/Z(-?[\d.]+)/)![1]);
  assert.ok(farZ > startZ);
  assert.ok(Math.abs(farZ - (-5.1 - 3)) < 1e-6);

  const profile = resolveProfile(backTurnPocket);
  const plunges = segments.filter((segment) => segment.type === 'GROOVE');
  assert.ok(plunges.length > 3);
  for (const plunge of plunges) {
    const floor = maxProfileDiameterInZRange(profile, plunge.to.z + 0.001, plunge.to.z + 3 - 0.001)!;
    assert.ok(plunge.to.x >= floor + 0.4 - 1e-6);
  }
  assert.ok(segments.every((segment) => !segment.collision));
  assert.ok(!backplot.warnings.some((warning) => warning.collisionKind));
  assert.ok(!result.warnings.some((warning) => warning.opId === 'radial-rough'));
  assertBladeClearsContour(backTurnPocket, segments, [0, 3]);

  const posted = plungeDepths(backplot.segments.filter((segment) => segment.type === 'GROOVE'));
  const planned = plungeDepths(plunges);
  assert.equal(posted.size, planned.size);
  for (const [z, x] of planned) assert.ok(Math.abs(posted.get(z)! - x) < 0.02);
});

test('explicit Z traverse direction controls G72 and expanded radial passes', () => {
  const profile = [profileVertex(0, 30), profileVertex(-30, 30)];
  for (const radialZDirection of ['NEGATIVE', 'POSITIVE'] as const) {
    const direction = radialZDirection === 'NEGATIVE' ? -1 : 1;
    for (const cycle of ['G72', 'EXPANDED']) {
      const { result, lines, segments, backplot } = compileRadial(profile, [
        radialFace, radialOp({ radialZDirection, cycle }),
      ]);
      const cuts = segments.filter((segment) => segment.type === 'GROOVE');
      assert.ok(cuts.length > 2);
      assert.ok(cuts.slice(1).every((cut, i) =>
        direction * (cut.to.z - cuts[i].to.z) > 0
      ));
      if (cycle === 'G72') {
        const line = result.lines.find((line) =>
          line.opId === 'radial-rough' && /\bG72 P\d+ Q\d+/.test(line.text)
        )!;
        assert.ok(line);
        const p = line.text.match(/\bP(\d+)/)![1];
        const far = lines.find((text) => text.startsWith(`N${p} `))!;
        const farZ = Number(far.match(/Z(-?[\d.]+)/)![1]);
        assert.ok(direction * (farZ - result.segments[line.segIdx!].from.z) > 0);
      } else {
        assert.ok(!lines.some((line) => /\bG72\b/.test(line)));
      }
      assertBladeClearsContour(profile, segments, [0, 3]);
      assert.ok(!backplot.warnings.some((warning) => warning.collisionKind));
    }
  }
});

test('direction override retains cycle fallback and turning-tool orientation checks', () => {
  const reversed = compileRadial(steppedForward, [
    radialFace, radialOp({ radialZDirection: 'POSITIVE', cycle: 'G72' }),
  ]);
  assert.ok(!reversed.lines.some((line) => /\bG72\b/.test(line)));
  assert.ok(reversed.segments.some((segment) => segment.type === 'GROOVE'));
  assertBladeClearsContour(steppedForward, reversed.segments, [0, 3]);
  assert.ok(reversed.result.warnings.some((warning) =>
    warning.opId === 'radial-rough' && warning.msg.includes('G72 was requested')
  ));
  const wrongHand = compileRadial(steppedForward, [
    radialFace, radialOp({ toolId: 't1', radialZDirection: 'POSITIVE' }),
  ]);
  assert.equal(wrongHand.segments.length, 0);
  assert.ok(wrongHand.result.warnings.some((warning) =>
    warning.opId === 'radial-rough' && warning.level === 'error' &&
    warning.msg.includes('orientation')
  ));
});

test('X-direction OD roughing chooses G72 or expanded plunges and reports a block that cannot cut', () => {
  const fromSolid = [radialFace, radialOp(), radialFinish];
  const cycle = compileRadial(steppedForward, fromSolid);
  assert.ok(cycle.lines.some((line) => /\bG72 P\d+ Q\d+/.test(line)));
  assert.ok(cycle.segments.every((segment) => !segment.collision));
  assert.ok(!cycle.backplot.warnings.some((warning) => warning.collisionKind));
  assertBladeClearsContour(steppedForward, cycle.segments, [0, 3]);
  // A neck between two shoulders is roughed from its floor outward in both directions.
  const pocket = compileRadial(backTurnPocket, fromSolid);
  assert.equal(pocket.lines.filter((line) => /\bG72 P\d+ Q\d+/.test(line)).length, 2);
  assert.ok(pocket.segments.every((segment) => !segment.collision));
  assertBladeClearsContour(backTurnPocket, pocket.segments, [0, 3]);

  const turning = compileRadial(steppedForward, [
    radialFace, radialOp({ toolId: 't1', radialAxialStepMm: 1.5, feed: 0.2 }), radialFinish,
  ]);
  assert.ok(turning.lines.some((line) => /\bG72 P\d+ Q\d+/.test(line)));
  assert.ok(turning.segments.every((segment) => !segment.collision));

  for (const changes of [{ cycle: 'EXPANDED' }, { radialStepMm: 2 }] as Partial<CamOperation>[]) {
    const expanded = compileRadial(steppedForward, [radialFace, radialOp(changes), radialFinish]);
    assert.ok(!expanded.lines.some((line) => /\bG72\b/.test(line)));
    const cuts = expanded.segments.filter((segment) => segment.type === 'GROOVE');
    assert.ok(cuts.length > 0);
    assert.ok(cuts.every((segment) => segment.from.z === segment.to.z));
    if (changes.radialStepMm) {
      assert.ok(cuts.every((segment) => segment.from.x - segment.to.x <= 2 * 2 + 2 * 0.8 + 1e-6));
    }
  }

  const fanuc0i = compileRadial(steppedForward, fromSolid, SHIPPED_POSTS.fanuc_0i);
  assert.ok(fanuc0i.lines.some((line) => /\bG72 P\d+ Q\d+/.test(line)));
  assert.ok(!fanuc0i.backplot.warnings.some((warning) => warning.collisionKind));

  const required = compileRadial(
    steppedForward, [radialFace, radialOp({ cycle: 'G72' }), radialFinish], SHIPPED_POSTS.linuxcnc_lathe
  );
  assert.ok(!required.lines.some((line) => /\bG72\b/.test(line)));
  assert.ok(required.segments.some((segment) => segment.type === 'GROOVE'));
  assert.ok(required.result.warnings.some((warning) =>
    warning.opId === 'radial-rough' && warning.msg.includes('G72 was requested')
  ));

  const afterRough = compileRadial(steppedForward, [radialFace, radialOdRough, radialOp(), radialFinish]);
  assert.equal(afterRough.segments.length, 0);
  assert.ok(afterRough.result.warnings.some((warning) =>
    warning.opId === 'radial-rough' && warning.msg.includes('nothing left to cut')
  ));
});

test('X-direction OD roughing skips plunges deeper than the blade reach beside a shoulder', () => {
  const shortBlade = {
    ...DEFAULT_TOOLS.find((tool) => tool.id === 't4')!,
    id: 'short-blade',
    holderGeometry: { mode: 'PARAMETRIC' as const, neckReachMm: 5 },
  };
  const tools = [...DEFAULT_TOOLS, shortBlade];
  const ops = [radialFace, radialOdRough, radialOp({ radialRegionMode: 'AUTO', toolId: 'short-blade' }), radialFinish];
  const { result, segments } = compileRadial(backTurnPocket, ops, SHIPPED_POSTS.fanuc_0t, tools);
  assert.ok(result.warnings.some((warning) =>
    warning.opId === 'radial-rough' && warning.msg.includes('blade reach')
  ));
  // The stock left in the neck stands more than this blade's 4 mm usable reach above the floor.
  assert.ok(!segments.some((segment) => segment.type === 'GROOVE'));
});

test('wizard groove approaches and retracts outside a larger front shoulder', () => {
  const profile = [
    profileVertex(0, 40), profileVertex(-20, 40),
    profileVertex(-20, 24), profileVertex(-40, 24),
  ];
  const geometry = getWizardGrooveGeometry(profile, 25, 3, 3);
  const op: CamOperation = {
    id: 'wizard-groove', enabled: true, type: 'OD_GROOVE', name: 'Wizard groove', toolId: 't4',
    zStart: geometry.zStart, width: geometry.width, startDia: geometry.profileDia,
    targetDia: 18, peck: 1, cornerBreakMm: geometry.cornerBreak,
  };
  for (const useCanned of [false, true]) {
    const stock = { ...PART_PRESETS.stepped_shaft.stock, od: 45 };
    const result = compileCamProgram(stock, profile, [], [op], DEFAULT_TOOLS, { ...DEFAULT_POST, useCanned });
    const moves = result.segments.filter((segment) => segment.opId === op.id);
    const firstCut = moves.findIndex((segment) => segment.type === 'GROOVE');
    const lastCut = moves.reduce((last, segment, index) => segment.type === 'GROOVE' ? index : last, -1);
    assert.ok(firstCut >= 0);
    assert.ok(moves.slice(0, firstCut).some((segment) => segment.to.x === 25.5));
    for (const move of [...moves.slice(0, firstCut), ...moves.slice(lastCut + 1)]) {
      if (move.type === 'RAPID' && move.from.z !== move.to.z) {
        assert.ok(Math.min(move.from.x, move.to.x) >= 45, `unsafe Z travel: ${JSON.stringify(move)}`);
      }
    }
  }
});

test('invalid modeled corner radius remains an error without routine tooling-fit advice', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const tool = { ...DEFAULT_TOOLS[0], shape: 'V' as const, ic: 4.76, nr: 5 };
  const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, preset.ops, [tool], DEFAULT_POST);
  assert.ok(result.warnings.some((w) => w.level === 'error' && w.msg.includes('exceeds the modeled geometry')));
  assert.ok(!result.warnings.some((w) => w.msg.includes('not manufacturer-verified')));
});

test('critical-only findings retain tailstock interference and wrong-side compensation', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const face = preset.ops.find((op) => op.type === 'FACE')!;
  const faceResult = compileCamProgram(
    { ...preset.stock, useTailstock: true }, preset.odProfile, preset.idProfile,
    [{ ...face, targetDia: 0 }], DEFAULT_TOOLS, DEFAULT_POST
  );
  assert.ok(faceResult.warnings.some((w) => w.critical && w.msg.includes('live center interferes')));
  const finish = preset.ops.find((op) => op.type === 'OD_FINISH')!;
  const finishResult = compileCamProgram(
    preset.stock, preset.odProfile, preset.idProfile,
    [{ ...finish, tnrComp: 'G41' }], DEFAULT_TOOLS, DEFAULT_POST
  );
  assert.ok(finishResult.warnings.some((w) => w.critical && w.msg.includes('into the part')));
});

test('NC backplot retains collision findings while hiding estimated overload advice', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const result = backplotNcProgram(
    'G21\nT0101\nG97 S3000 M03\nG00 X60 Z2\nG01 X10 Z-15 F5\nG00 Z-500',
    { ...preset.stock, spindlePowerKw: 1 }, DEFAULT_TOOLS, DEFAULT_POST
  );
  assert.ok(result.stats.peakLoadPct !== undefined && result.stats.peakLoadPct > 100,
    'test must exercise estimated spindle overload');
  assert.ok(!result.warnings.some((w) => w.msg.includes('Spindle Load')));
  assert.ok(result.segments.some((s) => s.collision));
  assert.ok(result.warnings.some((w) => w.level === 'error'));
  for (const s of result.segments.filter((segment) => segment.collision)) {
    assert.ok(result.warnings.some((w) => w.opId === s.opId && w.collisionKind === s.collision!.kind));
  }
  const finding = result.warnings.find((w) => w.collisionKind)!;
  const duration = result.segments.reduce((sum, segment) => sum + segment.duration, 0);
  assert.ok(collisionTimelineTicks(result.segments, duration, [finding], result.warnings.filter((w) => w !== finding)).length <
    collisionTimelineTicks(result.segments, duration, [], result.warnings).length);
});

test('CAM collision findings identify their segment group for timeline approvals', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const result = compileCamProgram(
    { ...preset.stock, stickout: 5 }, preset.odProfile, preset.idProfile, preset.ops, DEFAULT_TOOLS, DEFAULT_POST
  );
  const collisions = result.segments.filter((segment) => segment.collision);
  assert.ok(collisions.length > 0);
  for (const segment of collisions) {
    assert.ok(result.warnings.some((w) => w.opId === segment.opId && w.collisionKind === segment.collision!.kind));
  }
  const finding = result.warnings.find((w) => w.collisionKind)!;
  const duration = result.segments.reduce((sum, segment) => sum + segment.duration, 0);
  const before = collisionTimelineTicks(result.segments, duration, [], result.warnings);
  const after = collisionTimelineTicks(result.segments, duration, [finding], result.warnings.filter((w) => w !== finding));
  assert.ok(after.length > 0 && after.length < before.length);
  assert.equal(collisionTimelineTicks(result.segments, duration, [], result.warnings).length, before.length);
});

test('unsupported small drills and inconsistent round inserts are reported as errors', () => {
  const preset = PART_PRESETS.stepped_shaft;
  for (const [tool, message] of [
    [{ ...DEFAULT_TOOLS[0], category: 'DRILL' as const, shape: 'DR' as const, ic: 1 }, 'below the supported minimum'],
    [{ ...DEFAULT_TOOLS[0], shape: 'R' as const, ic: 12.7, nr: 6 }, 'radius must equal half'],
  ] as const) {
    const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, preset.ops, [tool], DEFAULT_POST);
    assert.ok(result.warnings.some((w) => w.level === 'error' && w.msg.includes(message)));
  }
});

test('stepped shaft rough contour does not splice a shortcut across the relief shoulder', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const result = compileCamProgram(
    preset.stock, preset.odProfile, preset.idProfile, preset.ops, DEFAULT_TOOLS, DEFAULT_POST
  );
  const lines = result.lines.filter((line) => line.opId === 'op2').map((line) => line.text);
  const cycle = lines.find((line) => /\bG71\s+P\d+\s+Q\d+/.test(line));
  assert.ok(cycle);
  const p = Number(cycle.match(/\bP(\d+)/)?.[1]);
  const q = Number(cycle.match(/\bQ(\d+)/)?.[1]);
  let inContour = false;
  let x: number | undefined;
  let z: number | undefined;
  let crossingX: number | undefined;
  for (const line of lines) {
    const n = Number(line.match(/^N(\d+)/)?.[1]);
    if (n === p) inContour = true;
    if (!inContour) continue;
    const nextX = line.match(/\bX(-?\d+(?:\.\d*)?)/);
    const nextZ = line.match(/\bZ(-?\d+(?:\.\d*)?)/);
    const newX = nextX ? Number(nextX[1]) : x;
    const newZ = nextZ ? Number(nextZ[1]) : z;
    if (x !== undefined && z !== undefined && newX !== undefined && newZ !== undefined &&
        z > -28.9 && newZ <= -28.9) {
      crossingX = x + (newX - x) * ((-28.9 - z) / (newZ - z));
    }
    x = newX;
    z = newZ;
    if (n === q) break;
  }
  assert.ok(crossingX !== undefined, 'rough contour must cross Z-28.9');
  assert.ok(crossingX < 28.5, `unexpected shortcut at Z-28.9, X${crossingX}`);
});

test('OD G70 is used only when the rough contour and feed match the finish operation', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const finishLines = (toolId: string, feed: number) => {
    const ops = preset.ops.map((op) =>
      op.id === 'op3'
        ? { ...op, toolId, feed, minFreeAngleDeg: 3, tnrCompMode: 'CONTROL' as const }
        : op
    );
    return compileCamProgram(
      preset.stock, preset.odProfile, preset.idProfile, ops, DEFAULT_TOOLS, DEFAULT_POST
    ).lines.filter((line) => line.opId === 'op3').map((line) => line.text);
  };
  assert.ok(finishLines('t1', 0.28).some((line) => /\bG70\b/.test(line)));
  const differentFeed = finishLines('t1', 0.12);
  assert.ok(!differentFeed.some((line) => /\bG70\b/.test(line)));
  assert.ok(differentFeed.some((line) => /\bG01\b.*\bF0\.12\b/.test(line)));
  assert.ok(!finishLines('t2', 0.28).some((line) => /\bG70\b/.test(line)));
});

test('ID G70 falls back to standalone when the finishing feed differs', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const finishLines = (feed: number) => {
    const ops = preset.ops.map((op) =>
      op.id === 'op6'
        ? { ...op, toolId: 't7', feed, tnrCompMode: 'CONTROL' as const }
        : op
    );
    return compileCamProgram(
      preset.stock, preset.odProfile, preset.idProfile, ops, DEFAULT_TOOLS, DEFAULT_POST
    ).lines.filter((line) => line.opId === 'op6').map((line) => line.text);
  };
  assert.ok(finishLines(0.18).some((line) => /\bG70\b/.test(line)));
  const differentFeed = finishLines(0.09);
  assert.ok(!differentFeed.some((line) => /\bG70\b/.test(line)));
  assert.ok(differentFeed.some((line) => /\bG01\b.*\bF0\.09\b/.test(line)));
});

test('G70 returns to its cycle start before the next posted move', () => {
  for (const [name, opId, toolId, feed, minFreeAngleDeg] of [
    ['stepped_shaft', 'op3', 't1', 0.28, 3],
    ['flanged_bushing', 'op6', 't7', 0.18, 2],
  ] as const) {
    const preset = PART_PRESETS[name];
    const ops = preset.ops.map((op) =>
      op.id === opId
        ? { ...op, toolId, feed, minFreeAngleDeg, tnrCompMode: 'CONTROL' as const }
        : op
    );
    const result = compileCamProgram(
      preset.stock, preset.odProfile, preset.idProfile, ops, DEFAULT_TOOLS, DEFAULT_POST
    );
    const lines = result.lines.filter((line) => line.opId === opId);
    const cycleIdx = lines.findIndex((line) => /\bG70\b/.test(line.text));
    assert.ok(cycleIdx > 0);
    const approachIdx = lines[cycleIdx - 1].segIdx;
    const nextIdx = lines[cycleIdx + 1].segIdx;
    assert.ok(approachIdx !== null && nextIdx !== null);
    const cycleStart = result.segments[approachIdx].to;
    const nextMove = result.segments[nextIdx];
    assert.deepEqual(nextMove.from, cycleStart);
    assert.ok(result.segments.slice(approachIdx + 1, nextIdx).some(
      (segment) => segment.type === 'RAPID' &&
        segment.to.x === cycleStart.x && segment.to.z === cycleStart.z
    ));
  }
});

test('stepped shaft contours contain no staircase of tiny axis-aligned moves', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const result = compileCamProgram(
    preset.stock, preset.odProfile, preset.idProfile, preset.ops, DEFAULT_TOOLS, DEFAULT_POST
  );
  for (const opId of ['op2', 'op3']) {
    let x: number | undefined;
    let z: number | undefined;
    for (const line of result.lines.filter((l) => l.opId === opId)) {
      if (!/^N\d+\s+G0?[123]\b/.test(line.text)) continue;
      const nx = line.text.match(/\bX(-?\d+(?:\.\d*)?)/);
      const nz = line.text.match(/\bZ(-?\d+(?:\.\d*)?)/);
      const newX = nx ? Number(nx[1]) : x;
      const newZ = nz ? Number(nz[1]) : z;
      if (x !== undefined && z !== undefined && newX !== undefined && newZ !== undefined) {
        const dx = Math.abs(newX - x);
        const dz = Math.abs(newZ - z);
        const tinyAxisMove = (dx < 1e-9 && dz > 0 && dz < 0.1) || (dz < 1e-9 && dx > 0 && dx < 0.1);
        assert.ok(!tinyAxisMove, `${opId}: staircase move in "${line.text}"`);
      }
      x = newX;
      z = newZ;
    }
  }
});

test('OD rough and finish paths of every preset keep the insert out of the part', () => {
  type P = { z: number; r: number };
  const inside = (z: number, r: number, poly: P[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i];
      const b = poly[j];
      if (a.r > r !== b.r > r && z < ((b.z - a.z) * (r - a.r)) / (b.r - a.r) + a.z) c = !c;
    }
    return c;
  };
  const depth = (z: number, r: number, poly: P[]) => {
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dz = b.z - a.z;
      const dr = b.r - a.r;
      const t = Math.max(0, Math.min(1, ((z - a.z) * dz + (r - a.r) * dr) / (dz * dz + dr * dr || 1e-12)));
      best = Math.min(best, Math.hypot(z - (a.z + t * dz), r - (a.r + t * dr)));
    }
    return best;
  };
  for (const [name, preset] of Object.entries(PART_PRESETS)) {
    const result = compileCamProgram(
      preset.stock, preset.odProfile, preset.idProfile, preset.ops, DEFAULT_TOOLS, DEFAULT_POST
    );
    const prof = resolveProfile(preset.odProfile);
    if (prof.poly.length < 2) continue;
    const part: P[] = [
      ...prof.poly,
      { z: prof.poly[prof.poly.length - 1].z, r: 0 },
      { z: prof.poly[0].z, r: 0 },
    ];
    for (const op of preset.ops.filter((o) => o.enabled !== false && (o.type === 'OD_ROUGH' || o.type === 'OD_FINISH'))) {
      const insert = computeTool2DGeometry(
        DEFAULT_TOOLS.find((t) => t.id === op.toolId)!, 1.0, DEFAULT_POST.turret as 'REAR' | 'FRONT'
      ).insertPolygon as P[];
      let worst = 0;
      for (const s of result.segments.filter((m) => m.opId === op.id && (m.type === 'FINISH' || m.type === 'ROUGH'))) {
        for (let i = 0; i <= 40; i++) {
          const t = i / 40;
          const a = s.arc ? s.arc.startA + (s.arc.endA - s.arc.startA) * t : 0;
          const tz = s.arc ? s.arc.cz + s.arc.r * Math.cos(a) : s.from.z + (s.to.z - s.from.z) * t;
          const tr = s.arc ? s.arc.cr + s.arc.r * Math.sin(a) : (s.from.x + (s.to.x - s.from.x) * t) / 2;
          for (const v of insert) {
            const vz = tz + v.z;
            const vr = tr + v.r;
            if (vz <= 0 && inside(vz, vr, part)) worst = Math.max(worst, depth(vz, vr, part));
          }
        }
      }
      // 20 um: below the modelled insert's own nose-radius tolerance\r
      assert.ok(worst < 0.02, `${name}/${op.id}: insert penetrates part by ${worst.toFixed(3)} mm`);
    }
  }
});
test('radial walls are posted as pure X moves with no Z drift', () => {
  for (const [name, preset] of Object.entries(PART_PRESETS)) {
    const result = compileCamProgram(
      preset.stock, preset.odProfile, preset.idProfile, preset.ops, DEFAULT_TOOLS, DEFAULT_POST
    );
    let x: number | undefined;
    let z: number | undefined;
    for (const line of result.lines) {
      const motion = line.text.match(/^N\d+\s+(?:G\d+\s+)*?G0?([0123])\b/);
      const nx = line.text.match(/\bX(-?\d+(?:\.\d*)?)/);
      const nz = line.text.match(/\bZ(-?\d+(?:\.\d*)?)/);
      const newX = nx ? Number(nx[1]) : x;
      const newZ = nz ? Number(nz[1]) : z;
      if (motion && x !== undefined && z !== undefined && newX !== undefined && newZ !== undefined) {
        const dz = Math.abs(newZ - z);
        const dx = Math.abs(newX - x);
        assert.ok(!(dz > 1e-9 && dz <= 0.12 && dx >= 0.6), `${name}: Z drift on radial move "${line.text}"`);
      }
      if (nx || nz) {
        x = newX;
        z = newZ;
      }
    }
  }
});
test('stepped shaft shoulder wall is posted at exactly the drawn Z', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const result = compileCamProgram(
    preset.stock, preset.odProfile, preset.idProfile, preset.ops, DEFAULT_TOOLS, DEFAULT_POST
  );
  for (const opId of ['op2', 'op3']) {
    const moves = result.lines.filter((l) => l.opId === opId).map((l) => l.text);
    const idx = moves.findIndex((t) => /\bG0?1\b.*\bX30\.\s+Z-29\.|\bG0?1\b.*\bX29\.2\s+Z-29\./.test(t));
    assert.ok(idx > 0, `${opId}: wall end move not found`);
    assert.match(moves[idx - 1], /\bZ-29\.(?!\d)/, `${opId}: wall must start at Z-29.`);
  }
});

test('0T unit selection is an independent block for shipped, legacy and custom setup headers', () => {
  const preset = PART_PRESETS.stepped_shaft;
  for (const post of [
    SHIPPED_POSTS.fanuc_0t,
    { ...SHIPPED_POSTS.fanuc_0t, units: 'INCH' as const, header: '%\n{PROG}\nG21 G18 G40 G80 G99\nG54' },
    { ...SHIPPED_POSTS.fanuc_0t, header: '%\n{PROG}', concepts: { setup: 'G21 G18 G40 G80 G99\nG54' } },
  ]) {
    const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, [], DEFAULT_TOOLS, post);
    const unit = post.units === 'INCH' ? 'G20' : 'G21';
    const unitLines = result.lines.filter((line) => new RegExp(`\\b${unit}\\b`).test(line.text));
    assert.equal(unitLines.length, 1);
    assert.match(unitLines[0].text, new RegExp(`^(?:N\\d+\\s+)?${unit}$`));
    assert.ok(result.lines.findIndex((line) => line.text === unitLines[0].text) <
      result.lines.findIndex((line) => /\bG54\b/.test(line.text)));
  }
});

test('0T G71 and G72 reference existing contour blocks and return to their cycle starts', () => {
  for (const [name, type] of [
    ['flanged_bushing', 'ID_ROUGH'],
    ['stepped_shaft', 'FACE'],
  ] as const) {
    const preset = PART_PRESETS[name];
    const base = preset.ops.find((op) => op.type === type);
    assert.ok(base);
    for (const finishPass of [true, false]) {
      const op: CamOperation = { ...base, finishPass };
      const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, [op], DEFAULT_TOOLS, SHIPPED_POSTS.fanuc_0t);
      const lines = result.lines.filter((line) => line.opId === op.id);
      const code = type === 'FACE' ? 'G72' : 'G71';
      const idx = lines.findIndex((line) => new RegExp(`\\b${code}\\s+P\\d+\\s+Q\\d+`).test(line.text));
      assert.ok(idx > 0);
      const p = Number(lines[idx].text.match(/\bP(\d+)/)?.[1]);
      const q = Number(lines[idx].text.match(/\bQ(\d+)/)?.[1]);
      const pIdx = lines.findIndex((line) => new RegExp(`^N${p}\\s`).test(line.text));
      const qIdx = lines.findIndex((line) => new RegExp(`^N${q}\\s`).test(line.text));
      assert.ok(pIdx > idx && qIdx > pIdx);
      assert.match(lines[pIdx].text, type === 'FACE' ? /\bG00 Z/ : /\bG00 X/);
      const approach = lines[idx - 2].segIdx;
      const next = lines[qIdx + 1].segIdx;
      assert.ok(approach !== null && next !== null);
      const cycleStart = result.segments[approach].to;
      assert.deepEqual(result.segments[next].from, cycleStart);
      assert.ok(result.segments.slice(approach + 1, next).some((segment) =>
        segment.type === 'RAPID' && segment.to.x === cycleStart.x && segment.to.z === cycleStart.z
      ));
    }
  }
});

test('G72 backplot preserves positive and negative facing endpoints', () => {
  for (const endX of [12, -2]) {
    const program = [
      'G21 G90',
      'G00 X40 Z3',
      'G72 W1 R0.5',
      'G72 P100 Q110 U0 W0 F0.2',
      'N100 G00 Z0',
      `N110 G01 X${endX}`,
      'M30',
    ].join('\n');
    const result = backplotNcProgram(program, PART_PRESETS.stepped_shaft.stock, DEFAULT_TOOLS, SHIPPED_POSTS.fanuc_0t);
    const cuts = result.segments.filter((segment) => segment.type === 'FEED' && segment.from.z === segment.to.z);
    assert.ok(cuts.length > 0);
    assert.ok(cuts.every((segment) => Math.abs(segment.to.x - endX) < 1e-8));
  }
});

test('0T G71 selects Type I or optional Type II only for compatible profiles', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const base = preset.ops.find((op) => op.type === 'OD_ROUGH')!;
  const vertex = (x: number, z: number) => ({
    type: 'LINE' as const, x, z, arcR: 0, corner: 'NONE' as const, cr: 0,
  });
  const mono = [[30, 0], [30, -10], [40, -10], [40, -25]].map(([x, z]) => vertex(x, z));
  const pocket = [[40, 0], [40, -5], [30, -5], [30, -10], [40, -10], [40, -25]]
    .map(([x, z]) => vertex(x, z));
  const compile = (profile: typeof mono, changes: Partial<CamOperation> = {}, enabled = false) => {
    const op: CamOperation = { ...base, allowZ: 0, roughStyle: 'standard', ...changes };
    const result = compileCamProgram(preset.stock, profile, [], [op], DEFAULT_TOOLS,
      { ...SHIPPED_POSTS.fanuc_0t, fanuc0tG71Type2: enabled });
    const lines = result.lines.filter((line) => line.opId === op.id).map((line) => line.text);
    return { result, lines };
  };
  for (const finishPass of [true, false]) {
    const { lines } = compile(mono, { finishPass });
    const cycle = lines.find((line) => /\bG71 P/.test(line));
    assert.ok(cycle);
    const p = cycle.match(/\bP(\d+)/)![1];
    const q = cycle.match(/\bQ(\d+)/)![1];
    assert.match(lines.find((line) => line.startsWith(`N${p} `))!, /\bG00 X(?!.*\bW)/);
    assert.ok(lines.some((line) => line.startsWith(`N${q} `)));
  }
  const type2 = compile(pocket, {}, true);
  const cycle = type2.lines.find((line) => /\bG71 P/.test(line));
  assert.ok(cycle);
  const p = cycle.match(/\bP(\d+)/)![1];
  assert.match(type2.lines.find((line) => line.startsWith(`N${p} `))!, /\bG00 X.*\bW0\./);
  assert.ok(compile(pocket, { regionEnabled: true }, true).lines.some((line) => /\bG71 P/.test(line)));
  for (const [changes, enabled, reason] of [
    [{}, false, 'option is disabled'],
    [{ allowZ: 0.1 }, true, 'zero Z finish allowance'],
    [{ roughStyle: 'pockets_last' }, true, 'pockets-last ordering'],
    [{ restMachining: true }, true, 'rest machining'],
  ] as Array<[Partial<CamOperation>, boolean, string]>) {
    const fallback = compile(pocket, changes, enabled);
    assert.ok(!fallback.lines.some((line) => /\bG71\b/.test(line)));
    assert.ok(!fallback.result.warnings.some((warning) => warning.msg.includes(reason)));
  }
});

test('OD roughing uses G71 for eligible axial regions and respects expanded selection', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const stock = { ...preset.stock, faceAllow: 0 };
  const profile = [
    profileVertex(0, 30), profileVertex(-10, 30),
    profileVertex(-10, 40), profileVertex(-25, 40),
  ];
  const base: CamOperation = {
    ...preset.ops.find((op) => op.type === 'OD_ROUGH')!,
    roughStyle: 'standard', allowZ: 0, regionEnabled: true,
    regionZStart: 0, regionZEnd: -15, regionXMin: 0, regionXMax: 52,
  };
  for (const post of [SHIPPED_POSTS.fanuc_0t, SHIPPED_POSTS.fanuc_0i]) {
    const compile = (changes: Partial<CamOperation> = {}, canned = true) => {
      const op = { ...base, ...changes };
      const result = compileCamProgram(stock, profile, [], [op], DEFAULT_TOOLS, { ...post, useCanned: canned });
      return {
        result,
        lines: result.lines.filter((line) => line.opId === op.id).map((line) => line.text),
        reason: result.cycleFallbackReasons?.[op.id],
      };
    };
    const { lines, result } = compile();
    const cycle = lines.find((line) => /\bG71\s+P\d+\s+Q\d+/.test(line));
    assert.ok(cycle, `${post.id} should use G71 for a front-accessible axial region`);
    const p = cycle.match(/\bP(\d+)/)![1];
    const q = cycle.match(/\bQ(\d+)/)![1];
    assert.ok(lines.some((line) => line.startsWith(`N${p} `)));
    assert.match(lines.find((line) => line.startsWith(`N${q} `))!, /\bZ-15(?:\.0*)?\b/);
    const plotted = backplotNcProgram(result.lines.map((line) => line.text).join('\n'), stock, DEFAULT_TOOLS, post);
    const cuts = plotted.segments.filter((segment) => segment.type === 'ROUGH');
    assert.ok(cuts.length > 0);
    assert.ok(cuts.every((segment) => segment.from.z >= -15.001 && segment.to.z >= -15.001));
    for (const [changes, reason] of [
      [{ regionZStart: -5 }, 'region starts behind the stock face'],
      [{ regionXMax: 45 }, 'region limits the radial cutting range'],
      [{ regionXMin: 10 }, 'region limits the radial cutting range'],
      [{ restMachining: true }, 'rest machining'],
    ] as Array<[Partial<CamOperation>, string]>) {
      const fallback = compile(changes);
      assert.ok(!fallback.lines.some((line) => /\bG71\b/.test(line)), `${post.id}: ${reason}`);
      assert.ok(fallback.reason?.includes(reason));
    }
    assert.ok(!compile({ cycle: 'EXPANDED' }).lines.some((line) => /\bG71\b/.test(line)));
    assert.ok(!compile({}, false).lines.some((line) => /\bG71\b/.test(line)));
    const withFaceAllowance = (regionZStart: number) => compileCamProgram(
      { ...stock, faceAllow: 1.5 }, profile, [],
      [{ ...base, regionZStart }], DEFAULT_TOOLS, post
    ).lines.filter((line) => line.opId === base.id).map((line) => line.text);
    assert.ok(withFaceAllowance(2).some((line) => /\bG71\s+P/.test(line)));
    assert.ok(!withFaceAllowance(0).some((line) => /\bG71\b/.test(line)));
  }
});

test('standard OD roughing lifts over unmachined stock before rapiding into later pockets', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const base = preset.ops.find((op) => op.type === 'OD_ROUGH')!;
  const arc = (x: number, z: number, arcR: number): ProfileVertex =>
    ({ type: 'CW', x, z, arcR, corner: 'NONE', cr: 0 });
  const profile = [
    profileVertex(0, 40), profileVertex(-19, 40), arc(52, -25, 6), profileVertex(-25, 59),
    profileVertex(-25.5, 60), profileVertex(-40, 60), arc(60.056862, -91.627145, 68.887938),
    profileVertex(-106.127142, 60.056862), profileVertex(-106.627142, 59.056862),
    profileVertex(-106.627142, 38), profileVertex(-131.627142, 38),
  ];
  const op: CamOperation = {
    ...base, toolId: 't3', roughStyle: 'standard', doc: 2, allowX: 0.4, allowZ: 0.1, retract: 1, restMachining: false,
  };
  const result = compileCamProgram({ ...preset.stock, od: 60, length: 200, stickout: 150 },
    profile, [], [op], DEFAULT_TOOLS, DEFAULT_POST);
  assert.ok(result.segments.some((s) => s.opId === op.id && s.type === 'RAPID' && s.to.z < -100));
  assert.deepEqual(result.warnings.filter((w) => w.msg.includes('RAPID COLLISION')).map((w) => w.msg), []);
});

test('0T Type II permits ten pockets but not eleven', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const base = preset.ops.find((op) => op.type === 'OD_ROUGH')!;
  for (const count of [10, 11]) {
    const vertices = [{ type: 'LINE' as const, x: 40, z: 0, arcR: 0, corner: 'NONE' as const, cr: 0 }];
    for (let i = 0; i < count; i++) {
      for (const [x, z] of [[40, -i * 6 - 1], [30, -i * 6 - 1], [30, -i * 6 - 4], [40, -i * 6 - 4]]) {
        vertices.push({ type: 'LINE', x, z, arcR: 0, corner: 'NONE', cr: 0 });
      }
    }
    vertices.push({ type: 'LINE', x: 40, z: -count * 6, arcR: 0, corner: 'NONE', cr: 0 });
    const op: CamOperation = { ...base, allowZ: 0, roughStyle: 'standard' };
    const result = compileCamProgram({ ...preset.stock, length: 100 }, vertices, [], [op], DEFAULT_TOOLS,
      { ...SHIPPED_POSTS.fanuc_0t, fanuc0tG71Type2: true });
    assert.equal(result.lines.some((line) => line.opId === op.id && /\bG71 P/.test(line.text)), count === 10);
    if (count === 11) assert.ok(!result.warnings.some((warning) => warning.msg.includes('more than 10 pockets')));
  }
});

test('0T ID pocket roughing uses Type II only when enabled', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const op: CamOperation = {
    ...preset.ops.find((item) => item.type === 'ID_ROUGH')!,
    allowZ: 0, roughStyle: 'standard',
  };
  const profile = [[20, 0], [20, -5], [30, -5], [30, -10], [20, -10], [20, -25]]
    .map(([x, z]) => ({ type: 'LINE' as const, x, z, arcR: 0, corner: 'NONE' as const, cr: 0 }));
  for (const enabled of [false, true]) {
    const result = compileCamProgram(preset.stock, preset.odProfile, profile, [op], DEFAULT_TOOLS,
      { ...SHIPPED_POSTS.fanuc_0t, fanuc0tG71Type2: enabled });
    const lines = result.lines.filter((line) => line.opId === op.id).map((line) => line.text);
    const cycle = lines.find((line) => /\bG71 P/.test(line));
    assert.equal(Boolean(cycle), enabled);
    if (cycle) {
      const p = cycle.match(/\bP(\d+)/)![1];
      assert.match(lines.find((line) => line.startsWith(`N${p} `))!, /\bG00 X.*\bW0\./);
      assert.match(cycle, /\bU-/);
    }
  }
});

test('0T G71 detects reversals inside arcs, not just at endpoints', () => {
  const arc = { cz: 0, cr: 20, r: 5, startA: 0.1, endA: Math.PI + 0.2, ccw: true };
  const profile = { segments: [{
    z1: arc.cz + arc.r * Math.cos(arc.startA), r1: arc.cr + arc.r * Math.sin(arc.startA),
    z2: arc.cz + arc.r * Math.cos(arc.endA), r2: arc.cr + arc.r * Math.sin(arc.endA),
    type: 'CCW' as const, arc,
  }], poly: [] };
  assert.ok(profile.segments[0].z2 < profile.segments[0].z1);
  assert.equal(classifyFanuc0tG71(profile, false).zReversal, true);
});

test('0T Type II post option survives INI and JSON import with safe legacy defaults', () => {
  for (const enabled of [true, false]) {
    const post = { ...SHIPPED_POSTS.fanuc_0t, fanuc0tG71Type2: enabled };
    assert.equal(parsePostIniText(serializePostToIni(post)).fanuc0tG71Type2, enabled);
    assert.equal(parsePostIniText(JSON.stringify(post)).fanuc0tG71Type2, enabled);
  }
  const base = { ...SHIPPED_POSTS.fanuc_0t, fanuc0tG71Type2: true };
  assert.equal(parsePostIniText('[post]\ndialect = FANUC_0T', base).fanuc0tG71Type2, false);
  assert.equal(parsePostIniText('{"dialect":"FANUC_0T"}', base).fanuc0tG71Type2, false);
});

test('0T contour sequence renumbering never changes G74 peck increments', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const face = preset.ops.find((op) => op.type === 'FACE')!;
  const drill: CamOperation = {
    id: 'large-peck', enabled: true, type: 'DRILL', name: 'Drill', toolId: 't6',
    startZ: 2, endZ: -200, depthToFullDia: false, peck: 90.01,
    drillMode: 'CHIP_BREAK', dwell: 0,
  };
  const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile,
    [face, drill], DEFAULT_TOOLS, SHIPPED_POSTS.fanuc_0t);
  assert.ok(result.lines.some((line) => line.opId === drill.id && /\bG74 Z.*\bQ90010\b/.test(line.text)));
});

test('0T blocks out-of-range or duplicate referenced sequence numbers', () => {
  const preset = PART_PRESETS.stepped_shaft;
  const face = preset.ops.find((op) => op.type === 'FACE')!;
  const compile = (post: typeof SHIPPED_POSTS.fanuc_0t) =>
    compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, [face], DEFAULT_TOOLS, post);
  const large = compile({ ...SHIPPED_POSTS.fanuc_0t, nStep: 5000 });
  assert.ok(large.warnings.some((warning) => warning.level === 'error' && warning.msg.includes('1–9999')));
  const duplicate = compile({ ...SHIPPED_POSTS.fanuc_0t, nStep: 0,
    header: '%\n{PROG}\nG21\nN100 G18 G40 G80 G99\nG54' });
  assert.ok(duplicate.warnings.some((warning) => warning.level === 'error' && warning.msg.includes('unique sequence')));
});

test('0T G70 reuses matching uncompensated OD and ID contours and returns to start', () => {
  for (const [name, roughType, finishType] of [
    ['stepped_shaft', 'OD_ROUGH', 'OD_FINISH'],
    ['flanged_bushing', 'ID_ROUGH', 'ID_FINISH'],
  ] as const) {
    const preset = PART_PRESETS[name];
    const baseRough = preset.ops.find((op) => op.type === roughType)!;
    const baseFinish = preset.ops.find((op) => op.type === finishType)!;
    const rough: CamOperation = { ...baseRough, allowZ: 0, roughStyle: 'standard' };
    const finish: CamOperation = { ...baseFinish, toolId: rough.toolId, feed: rough.feed,
      tnrComp: 'NONE', cornerSlowdown: false, minFreeAngleDeg: rough.minFreeAngleDeg };
    const post = { ...SHIPPED_POSTS.fanuc_0t, fanuc0tG71Type2: true };
    const compile = (op: CamOperation) => compileCamProgram(preset.stock, preset.odProfile,
      preset.idProfile, [rough, op], DEFAULT_TOOLS, post);
    const result = compile(finish);
    const lines = result.lines.filter((line) => line.opId === finish.id);
    const idx = lines.findIndex((line) => /\bG70 P\d+ Q\d+/.test(line.text));
    assert.ok(idx > 0);
    const approach = lines[idx - 1].segIdx;
    const next = lines[idx + 1].segIdx;
    assert.ok(approach !== null && next !== null);
    assert.deepEqual(result.segments[next].from, result.segments[approach].to);
    for (const op of [
      { ...finish, feed: (finish.feed || 0.1) / 2 },
      { ...finish, tnrComp: 'G41' as const, tnrCompMode: 'CONTROL' as const },
      { ...finish, cornerSlowdown: true },
    ]) {
      assert.ok(!compile(op).lines.some((line) => line.opId === finish.id && /\bG70\b/.test(line.text)));
    }
  }
});

test('0T OD and ID spring passes post their radial and axial retracts', () => {
  for (const [name, type] of [
    ['stepped_shaft', 'OD_FINISH'],
    ['flanged_bushing', 'ID_FINISH'],
  ] as const) {
    const preset = PART_PRESETS[name];
    const base = preset.ops.find((op) => op.type === type);
    assert.ok(base);
    const op = { ...base, springPasses: 1, tnrCompMode: 'CONTROL' as const };
    const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, [op], DEFAULT_TOOLS, SHIPPED_POSTS.fanuc_0t);
    const lines = result.lines.filter((line) => line.opId === op.id);
    const idx = lines.findIndex((line) => /\bG00\b.*\bG40\b.*\bX/.test(line.text));
    assert.ok(idx > 0, `${type}: missing compensation-cancel retract`);
    assert.match(lines[idx + 1].text, /\bG00\b.*\bZ/);
    const radial = lines[idx].segIdx;
    const axial = lines[idx + 1].segIdx;
    assert.ok(radial !== null && axial !== null);
    assert.deepEqual(result.segments[radial].to, result.segments[axial].from);
  }
});

test('0T peck and chip-break drilling post their different simulated retracts', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const base = preset.ops.find((op) => op.type === 'DRILL');
  assert.ok(base);
  for (const drillMode of ['PECK', 'CHIP_BREAK'] as const) {
    const op: CamOperation = { ...base, drillMode };
    const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, [op], DEFAULT_TOOLS, SHIPPED_POSTS.fanuc_0t);
    const lines = result.lines.filter((line) => line.opId === op.id);
    assert.ok(!lines.some((line) => /\bG74\b/.test(line.text)));
    const firstFeed = lines.findIndex((line) => /\bG01\b.*\bZ/.test(line.text));
    assert.ok(firstFeed >= 0);
    const retract = lines[firstFeed + 1];
    assert.match(retract.text, drillMode === 'PECK' ? /\bG00 Z2\./ : /\bG00 Z-3\.8\b/);
    assert.ok(retract.segIdx !== null);
    assert.equal(result.segments[retract.segIdx].to.z, drillMode === 'PECK' ? 2 : -3.8);
  }
});

test('0T reports an error when expanded drilling exceeds its pass limit', () => {
  const preset = PART_PRESETS.flanged_bushing;
  const base = preset.ops.find((op) => op.type === 'DRILL');
  assert.ok(base);
  const op = { ...base, drillMode: 'PECK' as const, peck: 0.5, endZ: -100 };
  const result = compileCamProgram(preset.stock, preset.odProfile, preset.idProfile, [op], DEFAULT_TOOLS, SHIPPED_POSTS.fanuc_0t);
  assert.ok(result.warnings.some((warning) => warning.opId === op.id && warning.level === 'error' && warning.msg.includes('pass limit')));
});