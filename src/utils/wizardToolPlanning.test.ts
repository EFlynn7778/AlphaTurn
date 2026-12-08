import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TOOLS, TOOL_CATALOG } from '../data/presets';
import type { ProfileVertex } from '../types/cam';
import { findBackTurningSegments } from './toolGeometry';
import { minimumDrillableId, selectPilotDrill, unreviewedWizardBlockers } from './wizardToolPlanning';
import { resolveProfile } from '../engine/camEngine';

const point = (z: number, x: number): ProfileVertex =>
  ({ z, x, type: 'LINE', arcR: 0, corner: 'NONE', cr: 0 });

test('wizard approvals are per finding and per plan and cannot approve a missing tool', () => {
  const blockers = [
    { id: 'drill', approvable: true },
    { id: 'bore', approvable: true },
    { id: 'stockBore', approvable: true },
  ];
  assert.deepEqual(unreviewedWizardBlockers(blockers, { drill: 'plan A' }, 'plan A'), ['bore', 'stockBore']);
  const approvals = { drill: 'plan A', bore: 'plan A', stockBore: 'plan A' };
  assert.deepEqual(unreviewedWizardBlockers(blockers, approvals, 'plan A'), []);
  assert.deepEqual(unreviewedWizardBlockers(blockers, approvals, 'plan B'), ['drill', 'bore', 'stockBore']);
  assert.deepEqual(unreviewedWizardBlockers([{ id: 'bore', approvable: false }], approvals, 'plan A'), ['bore']);
  assert.deepEqual(unreviewedWizardBlockers([], approvals, 'plan A'), []);
});

test('selects a real drill that fits the smallest bore and has enough reach', () => {
  const bore = [point(0, 37), point(-22, 21), point(-36, 7.924)];
  const minimum = minimumDrillableId(bore)!;
  assert.equal(minimum, 7.924);
  assert.equal(selectPilotDrill(DEFAULT_TOOLS, minimum - 0.5, 39, false), undefined);
  assert.equal(selectPilotDrill(TOOL_CATALOG, minimum - 0.5, 39, false)?.ic, 6.8);
  assert.equal(selectPilotDrill(TOOL_CATALOG, minimum - 0.5, 100, false), undefined);
  assert.equal(selectPilotDrill(TOOL_CATALOG, 7, 10, true), undefined);
});

test('does not treat a radial blind bottom as a zero-diameter bore', () => {
  assert.equal(minimumDrillableId([point(0, 12), point(-20, 12), point(-20, 0)]), 12);
  assert.equal(minimumDrillableId([point(0, 12), point(-20, 0)]), 0);
});

test('detects an inaccessible OD flank without treating normal forward tapers as back turns', () => {
  const tool = DEFAULT_TOOLS.find((t) => t.id === 't2')!;
  const profile = [point(0, 40), point(-14.6, 40), point(-14.6, 37), point(-22, 24)];
  assert.ok(findBackTurningSegments(resolveProfile(profile).poly, tool, 'REAR').length > 0);
  const simple = [point(0, 20), point(-20, 30)];
  assert.deepEqual(findBackTurningSegments(resolveProfile(simple).poly, tool, 'REAR'), []);
});
