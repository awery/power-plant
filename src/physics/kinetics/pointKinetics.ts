// Point kinetics: the reactor as a single number.
//
//   dn/dt   = (rho - beta) / L * n  +  sum(lambda_i c_i)  +  q
//   dc_i/dt = beta_i / L * n  -  lambda_i c_i
//
// n is the neutron population (or power), c_i the delayed neutron precursors, L the generation
// time, q an independent source. Over a step with constant reactivity the system is linear, so the
// step is taken exactly with a matrix exponential: no step-size limit from stiffness, and the
// prompt jump comes out right even when the step is far longer than the prompt time constant.
//
// It serves twice: as the reference the space-time solver is tested against, and as the amplitude
// equation inside that solver.

import type { DelayedData } from './delayed';

/** exp(A) of a small dense matrix (row-major, size m), by scaling, a Taylor series and squaring. */
export class SmallExpm {
  private readonly a: Float64Array;
  private readonly term: Float64Array;
  private readonly tmp: Float64Array;
  readonly out: Float64Array;

  constructor(readonly m: number) {
    const n = m * m;
    this.a = new Float64Array(n);
    this.term = new Float64Array(n);
    this.tmp = new Float64Array(n);
    this.out = new Float64Array(n);
  }

  private mul(x: Float64Array, y: Float64Array, z: Float64Array): void {
    const m = this.m;
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        let s = 0;
        for (let k = 0; k < m; k++) s += x[i * m + k]! * y[k * m + j]!;
        z[i * m + j] = s;
      }
    }
  }

  /** Returns exp(src) in `out`. */
  compute(src: Float64Array): Float64Array {
    const m = this.m;
    const n = m * m;
    let norm = 0;
    for (let i = 0; i < m; i++) {
      let row = 0;
      for (let j = 0; j < m; j++) row += Math.abs(src[i * m + j]!);
      if (row > norm) norm = row;
    }
    let squarings = 0;
    let scale = 1;
    while (norm * scale > 0.25 && squarings < 60) {
      scale *= 0.5;
      squarings++;
    }
    const { a, term, tmp, out } = this;
    for (let i = 0; i < n; i++) a[i] = src[i]! * scale;
    out.fill(0);
    term.fill(0);
    for (let i = 0; i < m; i++) {
      out[i * m + i] = 1;
      term[i * m + i] = 1;
    }
    for (let k = 1; k <= 12; k++) {
      this.mul(term, a, tmp);
      for (let i = 0; i < n; i++) {
        term[i] = tmp[i]! / k;
        out[i]! += term[i]!;
      }
    }
    for (let s = 0; s < squarings; s++) {
      this.mul(out, out, tmp);
      out.set(tmp);
    }
    return out;
  }
}

export class PointKinetics {
  /** Neutron population, in whatever unit the caller keeps (relative power, watts, neutrons). */
  n = 1;
  /** Precursor populations, in units of n. */
  readonly c: Float64Array;
  /** Prompt neutron generation time, s. */
  generation: number;
  /** Delayed yields in use; the space-time solver overwrites them with flux-weighted values. */
  readonly beta: Float64Array;
  readonly lambda: Float64Array;

  private readonly groups: number;
  private readonly matrix: Float64Array;
  private readonly expm: SmallExpm;
  private readonly state: Float64Array;

  constructor(data: DelayedData, generation: number) {
    this.groups = data.lambda.length;
    this.generation = generation;
    this.beta = Float64Array.from(data.beta);
    this.lambda = Float64Array.from(data.lambda);
    this.c = new Float64Array(this.groups);
    const m = this.groups + 2;
    this.matrix = new Float64Array(m * m);
    this.expm = new SmallExpm(m);
    this.state = new Float64Array(m);
    this.equilibrium(1);
  }

  get betaTotal(): number {
    let b = 0;
    for (let i = 0; i < this.groups; i++) b += this.beta[i]!;
    return b;
  }

  /** Precursors in balance with a steady population n. */
  equilibrium(n: number): void {
    this.n = n;
    for (let i = 0; i < this.groups; i++) this.c[i] = (this.beta[i]! * n) / (this.generation * this.lambda[i]!);
  }

  /** The rate at which delayed neutrons are appearing, in units of n per second. */
  delayedSource(): number {
    let s = 0;
    for (let i = 0; i < this.groups; i++) s += this.lambda[i]! * this.c[i]!;
    return s;
  }

  /**
   * Advance by dt with constant reactivity `rho` and source `q` (units of n per second).
   * Returns the mean logarithmic rate over the step, ln(n1/n0)/dt, which the space-time solver
   * uses to carry the precursors forward.
   */
  step(dt: number, rho: number, q = 0): number {
    const g = this.groups;
    const m = g + 2;
    const a = this.matrix;
    a.fill(0);
    const L = this.generation;
    a[0] = ((rho - this.betaTotal) / L) * dt;
    for (let i = 0; i < g; i++) {
      a[1 + i] = this.lambda[i]! * dt;
      a[(1 + i) * m] = (this.beta[i]! / L) * dt;
      a[(1 + i) * m + 1 + i] = -this.lambda[i]! * dt;
    }
    // the source rides along as a constant extra state
    a[m - 1] = q * dt;
    const e = this.expm.compute(a);
    const s = this.state;
    s[0] = this.n;
    for (let i = 0; i < g; i++) s[1 + i] = this.c[i]!;
    s[m - 1] = 1;
    const n0 = this.n;
    let n1 = 0;
    for (let j = 0; j < m; j++) n1 += e[j]! * s[j]!;
    for (let i = 0; i < g; i++) {
      let ci = 0;
      for (let j = 0; j < m; j++) ci += e[(1 + i) * m + j]! * s[j]!;
      this.c[i] = ci > 0 ? ci : 0;
    }
    this.n = n1 > 0 ? n1 : 0;
    return n0 > 0 && n1 > 0 ? Math.log(n1 / n0) / dt : 0;
  }

  /** Instantaneous inverse period, (dn/dt)/n, for the given reactivity and source. */
  rate(rho: number, q = 0): number {
    if (this.n <= 0) return 0;
    return (rho - this.betaTotal) / this.generation + (this.delayedSource() + q) / this.n;
  }
}
