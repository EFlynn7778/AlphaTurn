import assert from 'node:assert/strict';
import test from 'node:test';
import { sectionCadMesh, type CadMesh } from './cadImport';

function tube(outer: number, inner: number, length: number): CadMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const steps = 32;
  for (const radius of inner ? [outer, inner] : [outer]) {
    for (const z of [0, length]) {
      for (let i = 0; i < steps; i++) {
        const angle = 2 * Math.PI * i / steps;
        positions.push(radius * Math.cos(angle), radius * Math.sin(angle), z);
      }
    }
  }
  for (let surface = 0; surface < (inner ? 2 : 1); surface++) {
    const base = surface * steps * 2;
    for (let i = 0; i < steps; i++) {
      const j = (i + 1) % steps;
      indices.push(base + i, base + j, base + steps + i, base + j, base + steps + j, base + steps + i);
    }
  }
  return { name: 'tube', attributes: { position: { array: positions } }, index: { array: indices } };
}

test('sections a round bar and normalizes its front to Z0', () => {
  const section = sectionCadMesh(tube(10, 0, 40), 'Z', 0, 0, 1, false);
  assert.equal(section.id.length, 0);
  assert.equal(section.od[0].z, 0);
  assert.equal(section.od.at(-1)?.z, -40);
  assert.ok(section.od.every((p) => Math.abs(p.x - 20) < 1e-6));
});

test('extracts the ID of a tube and supports the opposite section and direction', () => {
  const section = sectionCadMesh(tube(10, 4, 40), 'Z', 0, 0, -1, true);
  assert.equal(section.od[0].z, 0);
  assert.equal(section.od.at(-1)?.z, -40);
  assert.ok(section.od.every((p) => Math.abs(p.x - 20) < 1e-6));
  assert.ok(section.id.every((p) => Math.abs(p.x - 8) < 1e-6));
  assert.ok(section.id.length >= 2);
});

test('includes the bottom face of a blind bore', () => {
  const outer = tube(10, 0, 40);
  const bore = tube(4, 0, 20);
  const offset = outer.attributes.position.array.length / 3;
  for (let i = 2; i < bore.attributes.position.array.length; i += 3) bore.attributes.position.array[i] += 20;
  outer.attributes.position.array.push(...bore.attributes.position.array);
  outer.index.array.push(...bore.index.array.map((i) => i + offset));
  const section = sectionCadMesh(outer, 'Z', 0, 0, 1, false);
  assert.equal(section.id[0].z, 0);
  assert.equal(section.id[0].x, 8);
  assert.equal(section.id.at(-1)?.z, -20);
  assert.equal(section.id.at(-1)?.x, 0);
});

test('preserves shoulders and supports an X turning axis', () => {
  const first = tube(10, 0, 20);
  const second = tube(5, 0, 20);
  for (let i = 2; i < second.attributes.position.array.length; i += 3) second.attributes.position.array[i] += 20;
  const offset = first.attributes.position.array.length / 3;
  first.attributes.position.array.push(...second.attributes.position.array);
  first.index.array.push(...second.index.array.map((i) => i + offset));
  const positions = first.attributes.position.array;
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.slice(i, i + 3);
    positions.splice(i, 3, z, x, y);
  }
  const section = sectionCadMesh(first, 'X', 0, 0, 1, false);
  const shoulder = section.od.filter((p) => Math.abs(p.z + 20) < 1e-6);
  assert.deepEqual(shoulder.map((p) => Math.round(p.x)), [10, 20]);
});

test('rejects a plane that misses the body and complex radial sections', () => {
  assert.throws(() => sectionCadMesh(tube(10, 0, 40), 'Z', 0, 20, 1, false), /usable section/);
  const a = tube(10, 4, 40);
  const b = tube(2, 0, 40);
  const offset = a.attributes.position.array.length / 3;
  a.attributes.position.array.push(...b.attributes.position.array);
  a.index.array.push(...b.index.array.map((i) => i + offset));
  assert.throws(() => sectionCadMesh(a, 'Z', 0, 0, 1, false), /multiple radial regions/);
});
