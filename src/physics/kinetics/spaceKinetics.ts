// The neutron flux of a whole core, in space and time.
//
//   (1/v) dphi/dt = -M phi + (1 - beta) F phi + sum(lambda_i C_i) + q
//   dC_i/dt       = beta_i F phi - lambda_i C_i
//
// phi is the flux in every node, M the losses (leakage and absorption), F the production by
// fission, C_i the delayed neutron precursors, which stay where they were born, and q a source.
//
// Solving this head-on would need a full system solve every few milliseconds. Instead the flux is
// split into a shape and an amplitude,
//
//     phi(r, t) = n(t) * psi(r, t)
//
// which is the quasi-static method every reactor kinetics code uses. The amplitude n carries the
// fast part (the prompt jump, the exponential rise) and obeys the point kinetics equations, with
// reactivity and generation time computed from the current shape and the current materials:
// cheap, and stepped as finely as needed. The shape changes only as fast as rods move or steam
// forms, and is brought up to date by one implicit solve now and then, more often when it is
// changing. Nothing is assumed about the shape: when the bottom of a core goes critical on its
// own, the shape follows.
//
// Units: lengths in metres, cross-sections in 1/m, flux in neutrons/(m2 s), sources and
// precursors in neutrons/m3 (per second for the source).

import { Criticality, type CriticalityOptions, type CriticalityResult } from './criticality';
import type { DelayedData } from './delayed';
import type { Diffusion } from './diffusion';
import { PointKinetics } from './pointKinetics';
import { DiffusionSolver, type Coarsening } from './solver';

export interface SpaceKineticsOptions {
  delayed: DelayedData;
  /** Neutron speed of the one-group model, m/s. The generation time is 1 / (speed * nuSigF). */
  speed: number;
  coarsening?: Coarsening;
  /** Longest time the shape may go without being recomputed, s. */
  maxShapeInterval?: number;
  /** Shortest time between two shape solves, s. */
  minShapeInterval?: number;
}

export class SpaceKinetics {
  readonly solver: DiffusionSolver;
  readonly criticality: Criticality;
  readonly delayed: DelayedData;
  /** Neutron speed of the one-group model, m/s; may be reset to tune the generation time. */
  speed: number;

  /** Absorption and production cross-sections of every node, 1/m. The plant model rewrites them as conditions change. */
  readonly sigA: Float64Array;
  readonly nuSigF: Float64Array;
  /** Independent neutron source, neutrons/(m3 s). */
  readonly source: Float64Array;
  /**
   * A factor on all production. A model's cross-sections never make a core exactly critical;
   * after the plant has done what an operator would (moved rods), the last few parts in 100,000
   * are taken up here.
   */
  productionScale = 1;

  /** Flux shape; the flux is amplitude * shape. Scaled so that total production was 1 when the shape was last solved. */
  readonly shape: Float64Array;
  /** With that scaling: neutrons produced per second in the whole core. */
  amplitude = 1;
  /** Precursor densities, group after group. */
  readonly precursors: Float64Array;

  /** Reactivity of the present state (shape-weighted), absolute (not in beta). */
  reactivity = 0;
  /** Prompt generation time, s. */
  generation = 0;
  /** (dn/dt)/n, 1/s: the inverse of the reactor period. */
  rate = 0;
  /** Sum over nodes of production * shape * volume; 1 just after a shape solve. */
  productionIntegral = 1;
  /** Shape solves done, and what the last one found. */
  shapeSolves = 0;
  lastShapeChange = 0;
  lastAmplitudeMismatch = 0;
  /** Simulated seconds since the shape was last solved. */
  shapeAge = 0;

  maxShapeInterval: number;
  minShapeInterval: number;
  /** Interval the solver currently allows itself, between the two limits. */
  shapeInterval: number;

  private readonly pk: PointKinetics;
  private readonly n: number;
  private readonly nz: number;
  private readonly vol: Float64Array;
  private readonly a: Float64Array;
  private readonly b: Float64Array;
  private readonly work: Float64Array;
  private readonly old: Float64Array;
  /** Materials as they were at the last shape solve, to judge how stale the shape is. */
  private readonly sigA0: Float64Array;
  private readonly nuSigF0: Float64Array;
  private leak = 0; // psi . L psi, constant between shape solves
  private sourceTerm = 0; // psi . q, in point-kinetics units
  private amplitude0 = 1;
  private wanted = false;
  private readonly decay: Float64Array;
  private readonly gain: Float64Array;
  private readonly cOld: Float64Array;

  constructor(
    readonly diffusion: Diffusion,
    options: SpaceKineticsOptions,
  ) {
    const lat = diffusion.lattice;
    const n = lat.n;
    this.n = n;
    this.nz = lat.nz;
    this.delayed = options.delayed;
    this.speed = options.speed;
    this.solver = new DiffusionSolver(diffusion, options.coarsening);
    this.criticality = new Criticality(diffusion, this.solver);
    this.maxShapeInterval = options.maxShapeInterval ?? 2;
    this.minShapeInterval = options.minShapeInterval ?? 0.02;
    this.shapeInterval = this.minShapeInterval;
    this.sigA = new Float64Array(n);
    this.nuSigF = new Float64Array(n);
    this.source = new Float64Array(n);
    this.shape = new Float64Array(n).fill(1);
    const groups = this.delayed.lambda.length;
    this.precursors = new Float64Array(groups * n);
    this.pk = new PointKinetics(this.delayed, 1e-3);
    this.vol = new Float64Array(n);
    for (let i = 0; i < n; i++) this.vol[i] = lat.volume(i % this.nz);
    this.a = new Float64Array(n);
    this.b = new Float64Array(n);
    this.work = new Float64Array(n);
    this.old = new Float64Array(n);
    this.sigA0 = new Float64Array(n);
    this.nuSigF0 = new Float64Array(n);
    this.decay = new Float64Array(groups);
    this.gain = new Float64Array(groups);
    this.cOld = new Float64Array(groups);
  }

  // -------------------------------------------------------------------------------------------
  // Steady states

  /**
   * Multiplication factor and fundamental shape for the present materials (productionScale
   * included). The shape found replaces the current one; total production and the precursors are
   * left as they were.
   */
  solveCriticality(options?: CriticalityOptions): CriticalityResult {
    const before = this.production;
    const scaled = this.scaledProduction(this.work);
    const result = this.criticality.solve(this.sigA, scaled, this.shape, options);
    this.adoptShape();
    this.amplitude = before;
    this.amplitude0 = before;
    return result;
  }

  /**
   * Take up whatever reactivity is left in productionScale, so that the present shape and
   * materials are exactly critical. For use after solveCriticality, once the plant has brought k
   * close to 1 by its own means.
   */
  makeCritical(): void {
    this.evaluate();
    this.productionScale *= 1 - this.reactivity;
    this.evaluate();
  }

  /** Each group's precursors as a multiple of what would be in balance with the present flux (1 in a steady state). */
  precursorExcess(): number[] {
    const { n, delayed, nuSigF, shape, precursors, vol } = this;
    const scale = this.productionScale * this.amplitude;
    const out: number[] = [];
    for (let g = 0; g < delayed.lambda.length; g++) {
      const f = (delayed.beta[g]! / delayed.lambda[g]!) * scale;
      const o = g * n;
      let have = 0;
      let balanced = 0;
      for (let i = 0; i < n; i++) {
        have += precursors[o + i]! * vol[i]!;
        balanced += f * nuSigF[i]! * shape[i]! * vol[i]!;
      }
      const ratio = have / balanced;
      out.push(Number.isFinite(ratio) && ratio > 0 ? ratio : 1);
    }
    return out;
  }

  /** Multiply each group's precursors by a factor: what precursorExcess gave for the state being taken up. */
  scalePrecursors(by: ArrayLike<number>): void {
    const { n, precursors } = this;
    for (let g = 0; g < by.length && g < this.delayed.lambda.length; g++) {
      const f = by[g]!;
      if (!Number.isFinite(f) || f <= 0) continue;
      const o = g * n;
      for (let i = 0; i < n; i++) precursors[o + i]! *= f;
    }
  }

  /**
   * Make the present state a steady one producing `production` neutrons per second: the shape is
   * taken as it stands, the amplitude set, the precursors put in balance with the flux.
   */
  settle(production: number): void {
    this.adoptShape();
    this.amplitude = production / this.productionIntegral;
    this.balancePrecursors();
    this.evaluate();
  }

  /** Precursors in equilibrium with the present flux. */
  balancePrecursors(): void {
    const { n, delayed, nuSigF, shape, precursors } = this;
    const scale = this.productionScale * this.amplitude;
    for (let g = 0; g < delayed.lambda.length; g++) {
      const f = (delayed.beta[g]! / delayed.lambda[g]!) * scale;
      const o = g * n;
      for (let i = 0; i < n; i++) precursors[o + i] = f * nuSigF[i]! * shape[i]!;
    }
  }

  /**
   * The steady flux a source maintains in a subcritical core (reactor shut down): solves
   * (M - F) phi = q. Returns false if the core is not subcritical.
   */
  solveSource(): boolean {
    const { n, a, b, vol, sigA, nuSigF, source, shape } = this;
    for (let i = 0; i < n; i++) {
      a[i] = vol[i]! * (sigA[i]! - this.productionScale * nuSigF[i]!);
      b[i] = vol[i]! * source[i]!;
    }
    if (!this.solver.prepare(a)) return false;
    const result = this.solver.solve(b, shape, 1e-8, 500);
    if (!result.ok) return false;
    this.amplitude = 1;
    this.adoptShape();
    // adoptShape rescaled the shape to unit production; the amplitude takes the factor
    this.balancePrecursors();
    this.evaluate();
    return true;
  }

  private scaledProduction(out: Float64Array): Float64Array {
    const s = this.productionScale;
    for (let i = 0; i < this.n; i++) out[i] = s * this.nuSigF[i]!;
    return out;
  }

  /** Rescale the shape to unit production (carrying the factor into the amplitude) and remember the materials it belongs to. */
  private adoptShape(): void {
    const { n, vol, shape, nuSigF } = this;
    let production = 0;
    for (let i = 0; i < n; i++) production += vol[i]! * nuSigF[i]! * shape[i]!;
    production *= this.productionScale;
    if (production > 0) {
      const f = 1 / production;
      for (let i = 0; i < n; i++) shape[i]! *= f;
      this.amplitude *= production;
    }
    this.productionIntegral = production > 0 ? 1 : 0;
    this.leak = this.diffusion.leakage(shape, this.work);
    this.sigA0.set(this.sigA);
    this.nuSigF0.set(nuSigF);
    this.amplitude0 = this.amplitude;
    this.shapeAge = 0;
    this.wanted = false;
  }

  // -------------------------------------------------------------------------------------------
  // The point-kinetics view of the present state

  /**
   * Reactivity, generation time and the rest for the present materials and shape. Called by
   * step(); call it yourself after changing materials if you need the numbers before the next step.
   */
  evaluate(): void {
    const { n, vol, shape, sigA, nuSigF, source, precursors, delayed, pk } = this;
    const scale = this.productionScale;
    let prod2 = 0; // psi F psi
    let abs2 = 0; // psi Sigma_a psi
    let psi2 = 0; // psi psi
    let prod1 = 0; // 1 F psi
    let src = 0; // psi q
    for (let i = 0; i < n; i++) {
      const s = shape[i]!;
      const vs = vol[i]! * s;
      const f = scale * nuSigF[i]!;
      prod1 += vs * f;
      prod2 += vs * s * f;
      abs2 += vs * s * sigA[i]!;
      psi2 += vs * s;
      src += vs * source[i]!;
    }
    this.productionIntegral = prod1;
    if (!(prod2 > 0)) {
      // no fuel in the flux at all: nothing multiplies
      this.reactivity = -1;
      this.generation = 1e-3;
      this.rate = 0;
      return;
    }
    this.reactivity = (prod2 - abs2 - this.leak) / prod2;
    this.generation = psi2 / (this.speed * prod2);
    pk.generation = this.generation;
    pk.n = this.amplitude;
    const groups = delayed.lambda.length;
    for (let g = 0; g < groups; g++) {
      const o = g * n;
      let s = 0;
      for (let i = 0; i < n; i++) s += vol[i]! * shape[i]! * precursors[o + i]!;
      pk.c[g] = s / (this.generation * prod2);
    }
    this.sourceTerm = src / (this.generation * prod2);
    this.rate = pk.rate(this.reactivity, this.sourceTerm);
  }

  /**
   * The weight each node's cross-sections carry in the reactivity: with
   * d(rho) = sum_i out[i] * (d nuSigF_i - d sigA_i). Lets a plant model say how much of the
   * reactivity is rods, how much steam, how much xenon.
   */
  reactivityWeights(out: Float64Array): Float64Array {
    const { n, vol, shape, nuSigF } = this;
    let prod2 = 0;
    for (let i = 0; i < n; i++) prod2 += vol[i]! * shape[i]! * shape[i]! * nuSigF[i]!;
    prod2 *= this.productionScale;
    const f = prod2 > 0 ? 1 / prod2 : 0;
    for (let i = 0; i < n; i++) out[i] = vol[i]! * shape[i]! * shape[i]! * f;
    return out;
  }

  /** Neutron production in node i, neutrons per second (multiply by the energy per fission neutron for watts). */
  productionAt(i: number): number {
    return this.amplitude * this.productionScale * this.nuSigF[i]! * this.shape[i]! * this.vol[i]!;
  }

  /** Total neutron production, neutrons per second. */
  get production(): number {
    return this.amplitude * this.productionIntegral;
  }

  /** How far the materials have moved since the shape was solved, as a reactivity (sum of the sizes of the changes, not their net). */
  staleness(): number {
    const { n, vol, shape, sigA, nuSigF, sigA0, nuSigF0 } = this;
    let moved = 0;
    let prod2 = 0;
    for (let i = 0; i < n; i++) {
      const w = vol[i]! * shape[i]! * shape[i]!;
      moved += w * (Math.abs(sigA[i]! - sigA0[i]!) + Math.abs(nuSigF[i]! - nuSigF0[i]!));
      prod2 += w * nuSigF[i]!;
    }
    return prod2 > 0 ? moved / prod2 : 0;
  }

  /** Ask for a shape solve at the next step whatever the criteria say. */
  requestShape(): void {
    this.wanted = true;
  }

  /** A step short enough for the amplitude not to change by more than `fraction` over it. */
  suggestedStep(fraction = 0.05, longest = 0.1): number {
    const r = Math.abs(this.rate);
    return r * longest > fraction ? fraction / r : longest;
  }

  // -------------------------------------------------------------------------------------------
  // Time stepping

  /**
   * Advance by dt with the materials as they now stand. The caller keeps dt short compared with
   * the period (see suggestedStep) so that its own feedback, applied between steps, keeps up.
   */
  step(dt: number): void {
    const { n, delayed, pk, precursors, nuSigF, shape } = this;
    const groups = delayed.lambda.length;
    this.evaluate();
    if (this.productionIntegral <= 0) return;

    // Amplitude: exact point kinetics over the step.
    const generation = this.generation;
    for (let g = 0; g < groups; g++) this.cOld[g] = pk.c[g]!;
    pk.step(dt, this.reactivity, this.sourceTerm);

    // Precursors: each node decays, and gains in proportion to its own production. The gain uses
    // the same time-integral of the amplitude that the point kinetics step just produced, so the
    // two descriptions stay exactly in step.
    for (let g = 0; g < groups; g++) {
      const e = Math.exp(-delayed.lambda[g]! * dt);
      this.decay[g] = e;
      const integral = ((pk.c[g]! - this.cOld[g]! * e) * generation) / delayed.beta[g]!;
      this.gain[g] = delayed.beta[g]! * this.productionScale * Math.max(0, integral);
    }
    for (let g = 0; g < groups; g++) {
      const o = g * n;
      const e = this.decay[g]!;
      const gain = this.gain[g]!;
      for (let i = 0; i < n; i++) precursors[o + i] = precursors[o + i]! * e + gain * nuSigF[i]! * shape[i]!;
    }
    this.amplitude = pk.n;
    this.shapeAge += dt;

    // Shape: solve again when it has gone stale.
    const swing = Math.abs(Math.log(Math.max(1e-300, this.amplitude) / Math.max(1e-300, this.amplitude0)));
    const due =
      this.wanted ||
      this.shapeAge >= this.shapeInterval ||
      (this.shapeAge >= this.minShapeInterval && (swing > 0.1 || this.staleness() > 0.03 * delayed.total));
    if (due) this.solveShape();
  }

  /**
   * Bring the shape up to date: one implicit step of the shape equation over the time since the
   * last solve,
   *
   *   [ (1/dt + w)/v + M - (1 - beta) F ] psi' = psi/(v dt) + (delayed source + q) / n
   *
   * with w the present (dn/dt)/n. The delayed source is what holds a shape back: precursors made
   * under the old shape go on emitting there for seconds.
   */
  solveShape(): boolean {
    const { n, vol, a, b, old, shape, sigA, nuSigF, source, precursors, delayed, speed } = this;
    const dt = Math.max(this.shapeAge, 1e-4);
    this.evaluate();
    if (this.productionIntegral <= 0 || !(this.amplitude > 0)) return false;
    const groups = delayed.lambda.length;
    const beta = delayed.total;
    const scale = this.productionScale;
    const inv = 1 / this.amplitude;

    // delayed source + q, per unit amplitude
    b.fill(0);
    for (let g = 0; g < groups; g++) {
      const o = g * n;
      const lam = delayed.lambda[g]! * inv;
      for (let i = 0; i < n; i++) b[i]! += lam * precursors[o + i]!;
    }
    old.set(shape);

    let step = dt;
    let ok = false;
    for (let attempt = 0; attempt < 6 && !ok; attempt++) {
      const timeTerm = (1 / step + this.rate) / speed;
      const carry = 1 / (speed * step);
      for (let i = 0; i < n; i++) a[i] = vol[i]! * (sigA[i]! - (1 - beta) * scale * nuSigF[i]! + timeTerm);
      const rhs = this.work;
      for (let i = 0; i < n; i++) rhs[i] = vol[i]! * (old[i]! * carry + b[i]! + source[i]! * inv);
      if (this.solver.prepare(a)) {
        shape.set(old);
        const result = this.solver.solve(rhs, shape, 1e-5, 300);
        ok = result.ok;
        if (ok) for (let i = 0; i < n; i++) if (!(shape[i]! >= 0)) ok = false;
      }
      // Not positive definite: the materials have moved so far that the old shape misjudges the
      // reactivity. Let the shape go only part of the way; the next solve follows at once.
      if (!ok) step /= 4;
    }
    if (!ok) {
      shape.set(old);
      this.shapeAge = 0;
      return false;
    }

    // The amplitude stays what point kinetics made it: scale the new shape so that it means the
    // same neutron population as the old one, seen through the old shape.
    let pOld = 0;
    let pNew = 0;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const w = vol[i]! * old[i]!;
      pOld += w * old[i]!;
      pNew += w * shape[i]!;
      if (old[i]! > peak) peak = old[i]!;
    }
    const mismatch = pNew / pOld;
    let change = 0;
    for (let i = 0; i < n; i++) {
      shape[i]! /= mismatch;
      const d = Math.abs(shape[i]! - old[i]!);
      if (d > change) change = d;
    }
    this.lastAmplitudeMismatch = mismatch - 1;
    this.lastShapeChange = peak > 0 ? change / peak : 0;
    this.shapeSolves++;

    // Solve sooner next time if the shape moved much, later if it hardly moved.
    const moved = Math.max(this.lastShapeChange, Math.abs(this.lastAmplitudeMismatch) * 5);
    if (step < dt || moved > 0.03) this.shapeInterval = Math.max(this.minShapeInterval, this.shapeInterval * 0.5);
    else if (moved < 0.006) this.shapeInterval = Math.min(this.maxShapeInterval, this.shapeInterval * 1.6);

    this.adoptShape();
    if (step < dt) this.wanted = true;
    this.evaluate();
    return true;
  }
}
