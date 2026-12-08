import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCompatibleHoldersForInsert } from '../components/WizardToolConfigurator';
import { genericSmallHolders, INSERT_CATALOG, TOOL_CATALOG } from '../data/presets';
import { getDefaultHolderGeometryParams } from './toolGeometry';

test('generic external holder models cover every catalog insert, shank and hand in library and wizard', () => {
  for (const ins of INSERT_CATALOG) {
    const models = genericSmallHolders(ins);
    if (!models.length) continue;
    assert.equal(models.length, 12, ins.code);
    const role = ins.shape === 'TH' ? 'thread' : ins.shape === 'G' ? 'groove' : 'odFinish';
    const wizard = buildCompatibleHoldersForInsert(ins, role, 10);
    for (const size of [6, 8, 12, 16]) {
      for (const hand of ['R', 'L', 'N']) {
        const model = models.find((m) => m.shank === size && m.hand === hand)!;
        assert.ok(model, `${ins.code} ${size} ${hand}`);
        assert.ok(model.name.includes('verify fit'));
        assert.equal(model.ic, ins.ic);
        assert.equal(model.nr, ins.nr);
        assert.ok(TOOL_CATALOG.some((t) => t.holder === model.holder && t.insert === ins.code));
        assert.ok(wizard.some((h) => h.holder === model.holder && h.shank === size && h.hand === hand));
        assert.equal(getDefaultHolderGeometryParams({ ...model, id: 'test', station: 1, offsetNumber: 0, toolbox: 'test' }).shankSizeMm, size);
      }
    }
  }
});

test('drills, U-drill inserts and internal thread inserts do not acquire square-shank models', () => {
  for (const code of ['CARBIDE DRILL Ø5.0', 'WCMX 040208', '08IR AG60']) {
    assert.deepEqual(genericSmallHolders(INSERT_CATALOG.find((i) => i.code === code)!), []);
  }
  const boreInsert = INSERT_CATALOG.find((i) => i.code === 'CCMT 060202-PF')!;
  assert.ok(buildCompatibleHoldersForInsert(boreInsert, 'bore', 10).every((h) => h.category === 'ID_BORE'));
});
