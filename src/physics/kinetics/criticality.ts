// The steady flux shape of a core, and how far it is from critical.
//
// In steady state the neutrons lost (leakage plus absorption, the operator M) balance the
// neutrons produced (fission, F) only if the materials are exactly right. For any other set of
// materials one asks: by what factor k would the production have to be divided for a steady state
// to exist?
//
//     M phi = (1/k) F phi
//
// The largest k and its everywhere-positive phi are the multiplication factor and the fundamental
// flux shape. They are found by inverse iteration with a shift (Wielandt's method): each pass
// solves (M - F/ks) x' = F x with ks a little above k, which converges in a handful of passes
// even when, as in a large core, the next shape up is less than 1 % away.

import type { Diffusion } from './diffusion';
import type { DiffusionSolver } from './solver';

export interface CriticalityOptions {
  /** Convergence on k. */
  tolerance?: number;
  /** Convergence on the shape, largest change relative to the peak. */
  shapeTolerance?: number;
  maxPasses?: number;
}

export interface CriticalityResult {
  k: number;
  passes: number;
  /** Conjugate gradient iterations in total. */
  iterations: number;
  converged: boolean;
}

export class Criticality {
  private readonly a: Float64Array;
  private readonly b: Float64Array;
  private readonly work: Float64Array;
  private readonly previous: Float64Array;

  constructor(
    readonly diffusion: Diffusion,
    readonly solver: DiffusionSolver,
  ) {
    const n = diffusion.lattice.n;
    this.a = new Float64Array(n);
    this.b = new Float64Array(n);
    this.work = new Float64Array(n);
    this.previous = new Float64Array(n);
  }

  /**
   * k of a given shape (the Rayleigh quotient): production over losses, each weighted by the
   * shape itself. Never above the true k, and close to it even for a rough shape, because the
   * operators are symmetric.
   */
  quotient(sigA: Float64Array, nuSigF: Float64Array, shape: Float64Array): number {
    const lat = this.diffusion.lattice;
    const { nz, n } = lat;
    let production = 0;
    let absorption = 0;
    for (let i = 0; i < n; i++) {
      const w = lat.volume(i % nz) * shape[i]! * shape[i]!;
      production += nuSigF[i]! * w;
      absorption += sigA[i]! * w;
    }
    return production / (absorption + this.diffusion.leakage(shape, this.work));
  }

  /**
   * Find k and the fundamental shape. `shape` is the starting guess (zeros are replaced by a flat
   * guess) and receives the result, scaled so that its largest value is 1.
   */
  solve(sigA: Float64Array, nuSigF: Float64Array, shape: Float64Array, options: CriticalityOptions = {}): CriticalityResult {
    const tolerance = options.tolerance ?? 1e-7;
    const shapeTolerance = options.shapeTolerance ?? 1e-5;
    const maxPasses = options.maxPasses ?? 80;
    const lat = this.diffusion.lattice;
    const { nz, n } = lat;
    const { a, b, previous } = this;

    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, shape[i]!);
    if (!(peak > 0)) shape.fill(1);

    let k = this.quotient(sigA, nuSigF, shape);
    let margin = 0.1;
    let iterations = 0;
    let passes = 0;
    let converged = false;
    while (passes < maxPasses) {
      passes++;
      const shift = k + margin;
      for (let i = 0; i < n; i++) {
        const v = lat.volume(i % nz);
        a[i] = v * (sigA[i]! - nuSigF[i]! / shift);
        b[i] = v * nuSigF[i]! * shape[i]!;
      }
      previous.set(shape);
      let ok = this.solver.prepare(a);
      if (ok) {
        // The answer is the starting shape scaled up by about 1/(1/k - 1/shift): start from there.
        const gain = 1 / (1 / k - 1 / shift);
        for (let i = 0; i < n; i++) shape[i] = previous[i]! * gain;
        const result = this.solver.solve(b, shape, 1e-6, 400);
        iterations += result.iterations;
        ok = result.ok;
      }
      if (ok) {
        // a shape that changed sign is the mark of a shift below the true k
        for (let i = 0; i < n; i++) if (shape[i]! < 0) ok = false;
      }
      if (!ok) {
        shape.set(previous);
        margin *= 3;
        if (margin > 10) break;
        continue;
      }
      peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, shape[i]!);
      let change = 0;
      for (let i = 0; i < n; i++) {
        shape[i]! /= peak;
        change = Math.max(change, Math.abs(shape[i]! - previous[i]!));
      }
      const kNew = this.quotient(sigA, nuSigF, shape);
      const dk = Math.abs(kNew - k);
      k = kNew;
      if (dk < tolerance && change < shapeTolerance) {
        converged = true;
        break;
      }
      // close in on k as it settles, but stay clear of it: the system becomes singular there
      margin = Math.max(0.003, Math.min(margin, 30 * dk));
    }
    return { k, passes, iterations, converged };
  }
}
