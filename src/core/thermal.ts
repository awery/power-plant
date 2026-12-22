import * as THREE from 'three';
import { clamp01 } from './mathx';

/**
 * Temperature colour scale for the thermal view: a black-body style ramp that
 * rises steadily in brightness, so it still reads correctly without colour
 * vision (dark = cold, bright = hot).
 */
const STOPS: [number, number][] = [
  [0.0, 0x0b1026],
  [0.14, 0x2b1a66],
  [0.3, 0x7a1f7a],
  [0.46, 0xc2305a],
  [0.62, 0xee6230],
  [0.78, 0xf9a71c],
  [0.9, 0xfbe04a],
  [1.0, 0xfffbe0],
];

const stopColors = STOPS.map(([, hex]) => new THREE.Color(hex));

/** Colour for a position 0..1 on the scale. */
export function thermalColor(t: number, out: THREE.Color): THREE.Color {
  const x = clamp01(t);
  for (let i = 1; i < STOPS.length; i++) {
    if (x <= STOPS[i][0]) {
      const a = STOPS[i - 1][0];
      const b = STOPS[i][0];
      return out.copy(stopColors[i - 1]).lerp(stopColors[i], (x - a) / (b - a));
    }
  }
  return out.copy(stopColors[stopColors.length - 1]);
}

/**
 * Map a temperature to 0..1 on a scale that gives more room to the low end,
 * where most of a plant sits, while still reaching the temperatures of hot metal.
 */
export function thermalPosition(tempC: number, minC: number, maxC: number): number {
  const x = clamp01((tempC - minC) / (maxC - minC));
  return Math.pow(x, 0.6);
}

/** CSS gradient of the scale, for the legend. */
export function thermalGradientCss(): string {
  const parts = STOPS.map(([p, hex]) => `#${hex.toString(16).padStart(6, '0')} ${(p * 100).toFixed(0)}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/** Temperature for a position 0..1 on the legend (inverse of thermalPosition). */
export function thermalTempAt(pos: number, minC: number, maxC: number): number {
  return minC + Math.pow(clamp01(pos), 1 / 0.6) * (maxC - minC);
}

/** Dull-red to orange glow of hot metal in the normal view; black below about 480 C. */
export function incandescence(tempC: number, out: THREE.Color): THREE.Color {
  const t = clamp01((tempC - 480) / 520);
  return out.setRGB(1.0 * t, 0.22 * t * t, 0.02 * t * t * t);
}
