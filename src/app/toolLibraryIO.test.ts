import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { IsoTool } from '../types/cam';
import {
  mergeToolLibraries,
  parseCsv,
  parseToolLibraryJson,
  parseToolsCsv,
  serializeToolLibraryJson,
  toolsToCsv,
} from './toolLibraryIO';

const tool = (over: Partial<IsoTool> = {}): IsoTool => ({
  id: 't1',
  station: 1,
  offsetNumber: 0,
  toolbox: 'Turret',
  category: 'OD_TURN',
  holder: 'PCLNR 2525 M12',
  insert: 'CNMG 120408',
  name: 'OD Rough, "heavy"',
  shape: 'C',
  kr: 95,
  nr: 0.8,
  ic: 12.7,
  shank: 25,
  tip: 3,
  grade: 'GC4325',
  hand: 'R',
  ...over,
});

describe('tool library JSON', () => {
  it('round-trips and rejects foreign or newer files', () => {
    const tools = [tool(), tool({ id: 't2', station: 2, drillLength: 40 })];
    const parsed = parseToolLibraryJson(serializeToolLibraryJson(tools));
    assert.deepEqual(parsed, { ok: true, tools, partial: false });
    assert.equal(parseToolLibraryJson('{"format":"other","tools":[]}').ok, false);
    assert.equal(
      parseToolLibraryJson(JSON.stringify({ format: 'alphaturn-tool-library', version: 99, tools }))
        .ok
    , false);
    const bad = parseToolLibraryJson(JSON.stringify([{ ...tool(), category: 'LASER' }]));
    assert.equal(bad.ok, false);
  });
});

describe('tool library CSV', () => {
  it('parses quoted fields with commas, quotes and newlines', () => {
    assert.deepEqual(parseCsv('a,"b,""c""",d\r\n"x\ny",2\n'), [
      ['a', 'b,"c"', 'd'],
      ['x\ny', '2'],
    ]);
  });

  it('round-trips core fields and keeps extended geometry of matching ids', () => {
    const existing = [tool({ drillLength: 55 })];
    const csv = toolsToCsv([tool({ nr: 0.4 })]);
    const parsed = parseToolsCsv(csv, existing);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.tools[0].name, 'OD Rough, "heavy"');
    assert.equal(parsed.tools[0].nr, 0.4);
    assert.equal(parsed.tools[0].drillLength, 55);
    assert.equal(parsed.partial, false);
  });

  it('reports rows with invalid numbers', () => {
    const parsed = parseToolsCsv('station,name,category\nabc,Drill,DRILL\n');
    assert.equal(parsed.ok, false);
  });
});

describe('mergeToolLibraries', () => {
  it('replaces same-id tools in place and appends new ones', () => {
    const merged = mergeToolLibraries(
      [tool(), tool({ id: 't2', station: 2 })],
      [tool({ id: 't2', name: 'new' }), tool({ id: 't3' })]
    );
    assert.deepEqual(merged.tools.map((t) => t.id), ['t1', 't2', 't3']);
    assert.equal(merged.tools[1].name, 'new');
    assert.equal(merged.added, 1);
    assert.equal(merged.updated, 1);
  });
});
