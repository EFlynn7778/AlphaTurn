import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines } from './lineDiff';

const render = (r: ReturnType<typeof diffLines>) =>
  r.lines.map((l) => (l.op === 'same' ? ' ' : l.op === 'add' ? '+' : '-') + l.text);

test('diffLines reports a changed line as delete + add with line numbers', () => {
  const r = diffLines(['G0', 'X10', 'Z1', 'M30'], ['G0', 'X12', 'Z1', 'M30']);
  assert.deepEqual(render(r), [' G0', '-X10', '+X12', ' Z1', ' M30']);
  assert.equal(r.added, 1);
  assert.equal(r.removed, 1);
  assert.deepEqual(r.lines[1], { op: 'del', text: 'X10', oldNo: 2 });
  assert.deepEqual(r.lines[2], { op: 'add', text: 'X12', newNo: 2 });
  assert.deepEqual(r.lines[4], { op: 'same', text: 'M30', oldNo: 4, newNo: 4 });
});

test('diffLines finds a minimal edit script for interleaved inserts and deletes', () => {
  const a = ['A', 'B', 'C', 'A', 'B', 'B', 'A'];
  const b = ['C', 'B', 'A', 'B', 'A', 'C'];
  const r = diffLines(a, b);
  assert.equal(r.added + r.removed, 5);
  assert.deepEqual(r.lines.filter((l) => l.op !== 'add').map((l) => l.text), a);
  assert.deepEqual(r.lines.filter((l) => l.op !== 'del').map((l) => l.text), b);
});

test('diffLines handles empty sides and ignored lines', () => {
  assert.deepEqual(render(diffLines([], ['X'])), ['+X']);
  assert.deepEqual(render(diffLines(['X'], [])), ['-X']);
  const ignore = (l: string) => l.startsWith('(DATE');
  const r = diffLines(['%', '(DATE 2024-01-01)', 'M30'], ['%', '(DATE 2025-02-02)', 'M30'], { ignore });
  assert.equal(r.added + r.removed, 0);
  assert.equal(r.lines[1].text, '(DATE 2025-02-02)');
});
