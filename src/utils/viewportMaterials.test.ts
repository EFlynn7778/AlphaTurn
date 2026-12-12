import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { isSoftwareRenderer, mapTurnedSurfaceUVs } from './viewportMaterials';

test('turned texture coordinates follow physical axial and radial distances', () => {
  const shortCylinder = new THREE.LatheGeometry([
    new THREE.Vector2(5, 0), new THREE.Vector2(5, 20),
  ], 8);
  const longCylinder = new THREE.LatheGeometry([
    new THREE.Vector2(5, 0), new THREE.Vector2(5, 20), new THREE.Vector2(5, 40),
  ], 8);
  const face = new THREE.LatheGeometry([
    new THREE.Vector2(5, 20), new THREE.Vector2(10, 20),
  ], 8);
  for (const geometry of [shortCylinder, longCylinder, face]) mapTurnedSurfaceUVs(geometry);
  assert.ok(Math.abs(shortCylinder.getAttribute('uv').getY(1) - 5) < 1e-5);
  assert.ok(Math.abs(longCylinder.getAttribute('uv').getY(1) - 5) < 1e-5);
  assert.ok(Math.abs(face.getAttribute('uv').getY(0) - 1.25) < 1e-5);
  assert.ok(Math.abs(face.getAttribute('uv').getY(1) - 2.5) < 1e-5);
  shortCylinder.dispose();
  longCylinder.dispose();
  face.dispose();
});

test('software renderer detection distinguishes common fallback drivers', () => {
  assert.equal(isSoftwareRenderer('ANGLE (Google, Vulkan SwiftShader Device)'), true);
  assert.equal(isSoftwareRenderer('llvmpipe'), true);
  assert.equal(isSoftwareRenderer('ANGLE (NVIDIA GeForce RTX Direct3D11)'), false);
});
