import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WorkholdingStepGeometry } from '../data/latheData';

export function createKitagawaJawGeometry(workholding: WorkholdingStepGeometry): THREE.BufferGeometry {
  const profile = workholding.jawPolygon2D;
  const noseIndex = profile.findIndex((point) => Math.abs(point.z - workholding.jawNoseZ) < 0.000001);
  if (noseIndex < 0) throw new Error('Kitagawa jaw profile has no front nose');
  const innerPoints = profile.slice(0, noseIndex + 1);
  const positiveRadii = innerPoints.filter((point) => point.r > 0).map((point) => point.r);
  if (positiveRadii.length === 0) throw new Error('Kitagawa jaw profile has no positive bore radius');
  const shape = new THREE.Shape(profile.map((point) => new THREE.Vector2(point.z, point.r)));
  const halfWidth = workholding.jawWidthMm * 0.5;
  const offsets = new Set([-halfWidth, 0, halfWidth]);
  for (const radius of new Set(positiveRadii)) {
    const maxAngle = Math.asin(Math.min(halfWidth / radius, Math.sqrt(3) / 2));
    const maxStep = 2 * Math.acos(Math.max(-1, 1 - 0.002 / radius));
    const count = Math.max(2, Math.ceil(2 * maxAngle / maxStep));
    for (let i = 0; i <= count; i++) {
      offsets.add(radius * Math.sin(-maxAngle + 2 * maxAngle * i / count));
    }
  }
  const tangents: number[] = [];
  for (const tangent of [...offsets].sort((a, b) => a - b)) {
    if (tangents.length === 0 || tangent - tangents[tangents.length - 1] > 0.00001) {
      tangents.push(tangent);
    }
  }
  tangents[tangents.length - 1] = halfWidth;
  const steps = tangents.length - 1;
  const extruded = new THREE.ExtrudeGeometry(shape, {
    depth: workholding.jawWidthMm,
    steps,
    bevelEnabled: false,
  });
  const positions = extruded.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const axial = positions.getX(i);
    const radial = positions.getY(i);
    const tangent = tangents[Math.round(positions.getZ(i) / workholding.jawWidthMm * steps)];
    const inner = innerPoints.find((point) =>
      Math.abs(point.z - axial) < 0.0001 && Math.abs(point.r - radial) < 0.0001);
    const curvedRadial = inner && inner.r >= 0
      ? Math.max(
          Math.sqrt(Math.max(0, inner.r * inner.r - tangent * tangent)),
          Math.abs(tangent) / Math.sqrt(3)
        )
      : radial;
    positions.setXYZ(i, -tangent, curvedRadial, axial);
  }
  const triangles: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < positions.count; i += 3) {
    a.fromBufferAttribute(positions, i);
    b.fromBufferAttribute(positions, i + 1);
    c.fromBufferAttribute(positions, i + 2);
    if (b.sub(a).cross(c.sub(a)).lengthSq() <= 1e-12) continue;
    for (let j = 0; j < 3; j++) {
      triangles.push(positions.getX(i + j), positions.getY(i + j), positions.getZ(i + j));
    }
  }
  const surface = new THREE.BufferGeometry();
  surface.setAttribute('position', new THREE.Float32BufferAttribute(triangles, 3));
  const geometry = toCreasedNormals(surface, Math.PI / 6);
  surface.dispose();
  extruded.dispose();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
