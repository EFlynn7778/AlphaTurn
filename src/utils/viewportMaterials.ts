import * as THREE from 'three';

/**
 * Use physical profile coordinates rather than LatheGeometry's vertex-index UVs.
 * Cylinders are marked along Z and faces along their radius.
 */
export function mapTurnedSurfaceUVs(geometry: THREE.BufferGeometry): void {
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const uvs = geometry.getAttribute('uv');
  for (let i = 0; i < positions.count; i++) {
    const radius = Math.hypot(positions.getX(i), positions.getZ(i));
    const faceWeight = Math.abs(normals.getY(i));
    const profileCoordinate = positions.getY(i) * (1 - faceWeight) + radius * faceWeight;
    uvs.setY(i, profileCoordinate / 4);
  }
  uvs.needsUpdate = true;
}

export function isSoftwareRenderer(renderer: string): boolean {
  return /SwiftShader|llvmpipe|softpipe|software|basic render/i.test(renderer);
}
