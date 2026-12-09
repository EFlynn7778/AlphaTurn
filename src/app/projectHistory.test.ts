import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TOOLS, PART_PRESETS } from '../data/presets';
import { describeProjectChange, type ProjectHistoryDoc } from './projectHistory';
import { pushHistory, stepHistory, type HistoryEntry } from './useDocumentHistory';

const preset = PART_PRESETS.stepped_shaft;
const base: ProjectHistoryDoc = {
  stock: preset.stock,
  odProfile: preset.odProfile,
  idProfile: preset.idProfile,
  ops: preset.ops,
  tools: DEFAULT_TOOLS,
};

test('history merges same-kind edits and steps back and forth across several entries', () => {
  let past: HistoryEntry<number>[] = [];
  past = pushHistory(past, 0, 'Edit A', 1, false, 100);
  past = pushHistory(past, 1, 'Edit A', 2, true, 100);
  assert.equal(past.length, 1, 'merged edit keeps the state before the burst');
  past = pushHistory(past, 2, 'Edit B', 3, false, 100);
  past = pushHistory(past, 3, 'Edit C', 4, false, 100);

  const back = stepHistory(past, [], 4, -2);
  assert.ok(back);
  assert.equal(back.doc, 2);
  assert.deepEqual(
    back.future.map((e) => [e.label, e.doc]),
    [
      ['Edit B', 3],
      ['Edit C', 4],
    ]
  );
  const forward = stepHistory(back.past, back.future, back.doc, 2);
  assert.ok(forward);
  assert.equal(forward.doc, 4);
  assert.equal(forward.past.length, 3);
  assert.equal(stepHistory(forward.past, forward.future, 4, 1), null);
  assert.equal(pushHistory([...Array(5)].map((_, i) => ({ doc: i, label: 'x', at: i })), 9, 'y', 9, false, 5).length, 5);
});

test('history labels describe the kind of project change', () => {
  const [first, second] = base.ops;
  assert.equal(describeProjectChange(base, { ...base, ops: [second, first, ...base.ops.slice(2)] }), 'Reorder blocks');
  assert.equal(describeProjectChange(base, { ...base, ops: base.ops.slice(1) }), `Delete ${first.name}`);
  assert.equal(
    describeProjectChange(base, { ...base, ops: [{ ...first, enabled: !first.enabled }, ...base.ops.slice(1)] }),
    `${first.enabled ? 'Disable' : 'Enable'} ${first.name}`
  );
  assert.equal(describeProjectChange(base, { ...base, stock: { ...base.stock, od: 99 } }), 'Edit stock & setup');
  assert.equal(
    describeProjectChange(base, { ...base, odProfile: [...base.odProfile], idProfile: [...base.idProfile] }),
    'Edit OD contour + Edit ID contour'
  );
});

test('history captures construction-only sketches and restores absence on legacy documents', () => {
  const edited: ProjectHistoryDoc = {
    ...base,
    sketchModel: {
      points: { 1: { id: 1, x: 7, z: -3 } },
      lines: {}, arcs: {}, constraints: {}, nextId: 2,
    },
  };
  assert.equal(describeProjectChange(base, edited), 'Edit sketch');
  const back = stepHistory([{ doc: base, label: 'Edit sketch', at: 1 }], [], edited, -1);
  assert.ok(back);
  assert.equal(back.doc.sketchModel, undefined);
  const forward = stepHistory(back.past, back.future, back.doc, 1);
  assert.ok(forward);
  assert.deepEqual(forward.doc.sketchModel, edited.sketchModel);
});
