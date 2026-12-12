import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  cycleWords, ncCodeDescription, ncCompletionCodes, ncCycleCode, replaceCycleWord, tokenizeNcLine,
} from './gcodeEditing';
import { getGcodeWordTooltip, renderSyntaxHighlightedGcode } from '../components/BottomGcodeDock';

test('NC tokens preserve compact code, inline comments, and semicolon comments', () => {
  const line = 'n10g01x-2.5(comment G99)z.5 ; M03 G76';
  const tokens = tokenizeNcLine(line);
  assert.equal(tokens.map((token) => token.text).join(''), line);
  assert.deepEqual(tokens.filter((token) => token.kind === 'word').map((token) => token.text), [
    'n10', 'g01', 'x-2.5', 'z.5',
  ]);
  const markup = renderToStaticMarkup(renderSyntaxHighlightedGcode(line, false, 'FANUC_0I'));
  assert.match(markup, /text-tc-sky font-semibold[^>]*title="g01: Linear cutting/);
  assert.match(markup, /text-tc-fg5 italic[^>]*>\(comment G99\)/);
  assert.doesNotMatch(markup, /title="M03/);
});

test('G and M hover help normalizes zero padding and respects lathe dialects', () => {
  assert.match(getGcodeWordTooltip('g0001x5', 'g0001', 'FANUC_0T')!, /Linear cutting/);
  assert.match(getGcodeWordTooltip('M03', 'M03', 'FANUC_0T')!, /Spindle clockwise/);
  assert.match(ncCodeDescription('G90', 'FANUC_0I')!, /turning cycle, not absolute/);
  assert.match(ncCodeDescription('G90', 'LINUXCNC')!, /Absolute distance/);
  assert.match(ncCodeDescription('G99', 'HAAS_NGC')!, /per spindle revolution/);
  assert.match(ncCodeDescription('G99', 'LINUXCNC')!, /R plane/);
  for (const word of ['G123.4', 'M987', 'G00', 'M00']) {
    assert.ok(getGcodeWordTooltip(word, word, 'FANUC_0I'), word);
  }
  assert.match(ncCodeDescription('M987', 'HAAS_NGC')!, /machine-builder manuals/);
});

test('cycle word help handles compact/lowercase code and ignores comments', () => {
  assert.match(getGcodeWordTooltip('n20g071p100q200u.2w.1f.3', 'p100', 'FANUC_0I')!, /first contour block/);
  assert.match(getGcodeWordTooltip('(G76) G01 P2', 'P2', 'FANUC_0I')!, /block-dependent/);
  assert.equal(ncCycleCode('G090X20Z-10F.2', 'FANUC_0I'), 'G90');
  assert.equal(ncCycleCode('G90X20', 'LINUXCNC'), undefined);
  assert.match(getGcodeWordTooltip('G76 P1 I-1 J.2 K1', 'P1', 'LINUXCNC')!, /pitch/);
  assert.match(getGcodeWordTooltip('G76 X20 Z-10 P1000 Q200 F1', 'P1000', 'FANUC_0I')!, /thread height/);
});

test('cycle parameter replacement preserves sequence numbers, comments, and other words', () => {
  const line = 'N120 G76 X20 Z-25 P001840 Q450 F3 (keep this) ; Q999';
  const words = cycleWords(line);
  assert.deepEqual(words.map((word) => word.letter), ['X', 'Z', 'P', 'Q', 'F']);
  const depth = words.find((word) => word.letter === 'P')!;
  assert.equal(replaceCycleWord(line, depth, '002000'), line.replace('P001840', 'P002000'));
  assert.throws(() => replaceCycleWord(line, depth, '1 M03'), /numeric NC value/);
  assert.throws(() => replaceCycleWord(line, depth, ''), /numeric NC value/);
  const z = words.find((word) => word.letter === 'Z')!;
  assert.equal(replaceCycleWord(line, z, '-30.5'), line.replace('Z-25', 'Z-30.5'));
});

test('completion entries have normalized code names and dialect-specific help', () => {
  const entries = ncCompletionCodes('FANUC_0T');
  assert.ok(entries.some((entry) => entry.label === 'G01'));
  assert.ok(entries.some((entry) => entry.label === 'M03'));
  assert.match(entries.find((entry) => entry.label === 'G94')!.detail, /facing cycle/);
});
