import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TOOL_CATALOG } from '../data/presets';
import { ToolCatalogModal } from './ToolCatalogModal';
import { ToolIsoDiagram } from './ToolIsoDiagram';

test('catalog renders an individual schematic for every visible tool', () => {
  const html = renderToStaticMarkup(createElement(ToolCatalogModal, {
    units: 'MM',
    turret: 'REAR',
    nextStation: 1,
    onClose: () => {},
    onApplyToActive: () => {},
    onAddTool: () => {},
  }));
  const labels = [...html.matchAll(/aria-label="ISO Tool Geometry Diagram for ([^"]+)"/g)];
  assert.deepEqual(labels.map((match) => match[1]), TOOL_CATALOG.slice(0, 40).map((item) => item.holder));
  const clips = [...html.matchAll(/<clipPath id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(clips).size, labels.length);
});

test('all catalog tools render valid geometry for both turret orientations', () => {
  for (const item of TOOL_CATALOG) {
    for (const turret of ['REAR', 'FRONT'] as const) {
      const html = renderToStaticMarkup(createElement(ToolIsoDiagram, {
        tool: { ...item, id: 'preview', station: 0, offsetNumber: 0, toolbox: 'Catalog' },
        turret,
      }));
      assert.match(html, /<polygon/);
      assert.doesNotMatch(html, /\b(?:NaN|Infinity)\b/, `${item.holder} (${turret})`);
    }
  }
});
