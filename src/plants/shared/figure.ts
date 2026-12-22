import * as THREE from 'three';
import { cylinder, merge } from '../../core/geom';

/**
 * A standing figure, to give a plant its scale. Feet on y = 0, facing
 * +Z, 1.75 m tall unless told otherwise. Returned as two solids so the helmet
 * can have its own colour.
 */
export function figureGeometry(height = 1.75): { body: THREE.BufferGeometry; helmet: THREE.BufferGeometry } {
  const k = height / 1.75;
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    // legs, a little apart
    parts.push(cylinder(0.07, 0.82, 'y', 16, 0.085).translate(s * 0.1, 0.45, 0));
    parts.push(new THREE.BoxGeometry(0.1, 0.07, 0.26).translate(s * 0.1, 0.035, 0.04));
    // arms, hanging a little away from the body
    parts.push(
      cylinder(0.042, 0.62, 'y', 14, 0.05)
        .rotateZ(s * 0.13)
        .translate(s * 0.27, 1.13, 0),
    );
    parts.push(new THREE.SphereGeometry(0.05, 12, 10).translate(s * 0.31, 0.8, 0));
  }
  parts.push(new THREE.CapsuleGeometry(0.17, 0.36, 6, 18).scale(1.12, 1, 0.68).translate(0, 1.17, 0));
  parts.push(cylinder(0.05, 0.1, 'y', 14).translate(0, 1.5, 0));
  parts.push(new THREE.SphereGeometry(0.105, 20, 16).scale(0.92, 1.1, 1).translate(0, 1.63, 0));
  const body = merge(parts).scale(k, k, k);
  // a closed shell, so a section plane fills it like any other solid
  const dome = new THREE.SphereGeometry(0.124, 20, 14).scale(1, 0.62, 1.06).translate(0, 1.69, 0);
  const brim = cylinder(0.14, 0.012, 'y', 20).translate(0, 1.668, 0.02);
  const helmet = merge([dome, brim]).scale(k, k, k);
  return { body, helmet };
}
