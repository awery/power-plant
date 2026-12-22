// A vessel holding water and steam in equilibrium: a steam drum, a deaerator, a pressuriser.
//
// The state is the mass and the internal energy of what is inside. Because the vessel is rigid
// and the two phases are at saturation, those two numbers fix the pressure: there is exactly one
// pressure at which that much mass with that much energy fills that volume. Everything else
// (temperature, how much is water, the level) follows.
//
// This is what makes a boiling plant's pressure behave as it does: draw more steam than is being
// made and the pressure sags while water flashes to make up the difference; the level then swells
// although the vessel is losing mass.

import { newSaturation, saturationAtP, type Saturation } from './water';

export interface VesselShape {
  /** Internal volume, m3. */
  volume: number;
  /** A horizontal cylinder of this inner radius, m (its length follows from the volume). Omit for an upright vessel of constant cross-section. */
  radius?: number;
  /** Height of an upright vessel, m. */
  height?: number;
  /** Seconds a steam bubble spends rising through the water: sets how much the level swells with steam flow. */
  bubbleTime?: number;
}

export class TwoPhaseVessel {
  /** Mass, kg, and internal energy, J, of the contents. */
  mass = 0;
  energy = 0;
  /** Derived by update(): */
  pressure = 1e5;
  temperature = 100;
  /** Mass fraction that is steam. */
  quality = 0;
  waterMass = 0;
  steamMass = 0;
  /** Water volume, m3, without and with the bubbles it carries. */
  waterVolume = 0;
  swollenVolume = 0;
  /** Level above the bottom, m, of the swollen water. */
  level = 0;
  /** True when the vessel is full of water, or holds none. */
  flooded = false;
  dry = false;
  readonly sat: Saturation = newSaturation();

  private massRate = 0;
  private energyRate = 0;
  /** Steam being generated or passing up through the water, kg/s: feeds the swell. */
  private bubbling = 0;
  /** Volume of steam in transit under the surface, m3 (state: part of a saved vessel). */
  bubbles = 0;
  private readonly length: number;

  constructor(readonly shape: VesselShape) {
    this.length = shape.radius ? shape.volume / (Math.PI * shape.radius * shape.radius) : 0;
  }

  /**
   * Set the contents: saturated at pressure p, with the given fraction of the volume as water;
   * and, for a vessel in steady boiling, the steam flow passing up through that water, kg/s.
   */
  set(p: number, waterFraction: number, steamThrough = 0): void {
    const s = saturationAtP(p, this.sat);
    const vw = this.shape.volume * waterFraction;
    const mw = vw * s.rhof;
    const ms = (this.shape.volume - vw) * s.rhog;
    this.mass = mw + ms;
    this.energy = mw * (s.hf - p / s.rhof) + ms * (s.hg - p / s.rhog);
    this.pressure = p;
    this.bubbles = (steamThrough * (this.shape.bubbleTime ?? 0)) / s.rhog;
    this.update();
  }

  /** Something flowing in (w > 0) or out (w < 0) at enthalpy h, kg/s and J/kg. */
  flow(w: number, h: number): void {
    this.massRate += w;
    this.energyRate += w * h;
  }

  /** Saturated steam leaving, kg/s. */
  steamOut(w: number): void {
    this.flow(-w, this.sat.hg);
  }

  /** Saturated water leaving, kg/s. */
  waterOut(w: number): void {
    this.flow(-w, this.sat.hf);
  }

  /** A steam-water mixture arriving below the surface: its steam bubbles up through the water. */
  mixtureIn(w: number, h: number): void {
    this.flow(w, h);
    const x = (h - this.sat.hf) / (this.sat.hg - this.sat.hf);
    if (x > 0) this.bubbling += w * Math.min(1, x);
  }

  /** Heat added directly, W. */
  heat(q: number): void {
    this.energyRate += q;
  }

  /** Apply the flows declared since the last call over dt seconds, and work out the new state. */
  step(dt: number): void {
    this.mass = Math.max(1e-6, this.mass + this.massRate * dt);
    this.energy += this.energyRate * dt;
    // bubbles under the surface: volume of steam in transit, first-order towards flow * time / density
    const tau = this.shape.bubbleTime ?? 0;
    if (tau > 0) {
      const target = (this.bubbling * tau) / this.sat.rhog;
      this.bubbles += (target - this.bubbles) * (1 - Math.exp(-dt / Math.max(tau, 1e-3)));
    } else this.bubbles = 0;
    this.massRate = 0;
    this.energyRate = 0;
    this.bubbling = 0;
    this.update();
  }

  /** Mismatch in specific internal energy at pressure p for the present mass and volume. */
  private mismatch(p: number): number {
    const s = saturationAtP(p, this.sat);
    const v = this.shape.volume / this.mass;
    const vf = 1 / s.rhof;
    const vg = 1 / s.rhog;
    const x = (v - vf) / (vg - vf);
    const uf = s.hf - p * vf;
    const ug = s.hg - p * vg;
    return this.energy / this.mass - (uf + x * (ug - uf));
  }

  /** Find the pressure that fits mass and energy into the volume, and derive the rest. */
  update(): void {
    // secant iteration from the last pressure; the mismatch falls steadily as pressure rises
    let p0 = this.pressure;
    let f0 = this.mismatch(p0);
    let p1 = p0 * (f0 > 0 ? 1.01 : 0.99);
    for (let i = 0; i < 40; i++) {
      const f1 = this.mismatch(p1);
      if (Math.abs(f1) < 0.5 || f1 === f0) break;
      let p2 = p1 - (f1 * (p1 - p0)) / (f1 - f0);
      p2 = Math.min(Math.max(p2, p1 * 0.5, 700), p1 * 2, 21e6);
      p0 = p1;
      f0 = f1;
      p1 = p2;
    }
    const s = saturationAtP(p1, this.sat);
    this.pressure = s.p;
    this.temperature = s.t;
    const v = this.shape.volume / this.mass;
    const vf = 1 / s.rhof;
    const vg = 1 / s.rhog;
    const x = (v - vf) / (vg - vf);
    this.flooded = x <= 0;
    this.dry = x >= 1;
    this.quality = x < 0 ? 0 : x > 1 ? 1 : x;
    this.steamMass = this.mass * this.quality;
    this.waterMass = this.mass - this.steamMass;
    this.waterVolume = this.waterMass * vf;
    this.swollenVolume = Math.min(this.shape.volume, this.waterVolume + this.bubbles);
    this.level = this.levelOf(this.swollenVolume);
  }

  /** Height of the surface above the bottom for a given volume of water. */
  levelOf(volume: number): number {
    const shape = this.shape;
    if (!shape.radius) return ((shape.height ?? 1) * volume) / shape.volume;
    // horizontal cylinder: invert the area of a circular segment by bisection
    const r = shape.radius;
    const target = volume / this.length;
    let lo = 0;
    let hi = 2 * r;
    for (let i = 0; i < 40; i++) {
      const h = 0.5 * (lo + hi);
      const a = r * r * Math.acos((r - h) / r) - (r - h) * Math.sqrt(Math.max(0, 2 * r * h - h * h));
      if (a < target) lo = h;
      else hi = h;
    }
    return 0.5 * (lo + hi);
  }
}

/**
 * A length of pipe as a row of cells the water moves through: what goes in at one end comes out
 * at the other after volume/flow seconds. Carries enthalpy only.
 */
export class TransportPipe {
  readonly enthalpy: Float64Array;

  constructor(
    /** Water held, kg. */
    readonly mass: number,
    cells = 12,
  ) {
    this.enthalpy = new Float64Array(cells);
  }

  fill(h: number): void {
    this.enthalpy.fill(h);
  }

  /** Enthalpy now leaving. */
  get outlet(): number {
    return this.enthalpy[this.enthalpy.length - 1]!;
  }

  /** Move the contents on by w * dt kilograms, taking in water at enthalpy hIn. */
  step(dt: number, w: number, hIn: number): void {
    if (!(w > 0)) return;
    const cells = this.enthalpy.length;
    const cellMass = this.mass / cells;
    let moved = (w * dt) / cellMass;
    // more than a cell's worth in one step: do it in several
    while (moved > 0) {
      const f = moved > 1 ? 1 : moved;
      for (let i = cells - 1; i > 0; i--) this.enthalpy[i]! += f * (this.enthalpy[i - 1]! - this.enthalpy[i]!);
      this.enthalpy[0]! += f * (hIn - this.enthalpy[0]!);
      moved -= f;
    }
  }

  /** Seconds the water takes to pass through at flow w. */
  delay(w: number): number {
    return w > 0 ? this.mass / w : Infinity;
  }
}
