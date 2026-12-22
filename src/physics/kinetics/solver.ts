// Solving (L + diag(a)) x = b, where L is the leakage operator.
//
// Every implicit step of the flux and every criticality search comes down to this system. It is
// symmetric and positive definite, so conjugate gradients apply, but a large loosely coupled core
// makes it badly conditioned: the long-wavelength flux shapes (the fundamental and its first
// harmonics) are almost free to move, the cell-to-cell ones are stiff, and plain conjugate
// gradients would need hundreds of passes.
//
// The remedy is a two-level preconditioner. A coarse mesh is laid over the lattice, one coarse
// column every few lattice positions, with the flux in between interpolated linearly. The system
// restricted to that coarse mesh is small enough to factorise outright, and it takes care of the
// long wavelengths. A sweep of symmetric Gauss-Seidel on the fine mesh takes care of the rest.
// Together they bring the count down to a dozen or two passes whatever the core size.

import type { Diffusion } from './diffusion';

export interface SolveResult {
  /** False when the matrix was not positive definite: the caller asked for a step the physics does not allow. */
  ok: boolean;
  iterations: number;
  /** Norm of the residual over the norm of b. */
  residual: number;
}

export interface Coarsening {
  /** Lattice positions between coarse columns. */
  across: number;
  /** Layers lumped into one coarse layer. */
  layers: number;
}

export class DiffusionSolver {
  private readonly n: number;
  private readonly nz: number;
  private readonly columns: number;
  /** Coarse layer of each fine layer. */
  private readonly layerOf: Int32Array;
  private readonly coarseLayers: number;
  /** Up to four coarse columns each fine column interpolates from, and their weights (0 where unused). */
  private readonly parent: Int32Array;
  private readonly weight: Float64Array;
  private readonly unknowns: number;
  private readonly band: number;
  /** Coarse form of L, banded lower triangle: row i holds columns i-band..i. */
  private readonly coarseL: Float64Array;
  private readonly coarse: Float64Array;
  private readonly coarseRhs: Float64Array;

  private readonly a: Float64Array;
  private readonly diag: Float64Array;
  private readonly r: Float64Array;
  private readonly z: Float64Array;
  private readonly p: Float64Array;
  private readonly q: Float64Array;
  private factorised = false;

  /** Totals since construction, for performance reports. */
  solves = 0;
  totalIterations = 0;

  constructor(
    readonly diffusion: Diffusion,
    coarsening: Coarsening = { across: 4, layers: 4 },
  ) {
    const lat = diffusion.lattice;
    const { nz, columns, n } = lat;
    const s = Math.max(2, coarsening.across);
    this.n = n;
    this.nz = nz;
    this.columns = columns;
    this.a = new Float64Array(n);
    this.diag = new Float64Array(n);
    this.r = new Float64Array(n);
    this.z = new Float64Array(n);
    this.p = new Float64Array(n);
    this.q = new Float64Array(n);

    const bz = Math.ceil(nz / coarsening.layers);
    this.coarseLayers = bz;
    this.layerOf = new Int32Array(nz);
    for (let k = 0; k < nz; k++) this.layerOf[k] = Math.floor(k / coarsening.layers);

    // Coarse columns stand on lattice positions o, o + s, o + 2s ..., one extra on each side so
    // that every fine column lies between two of them.
    const ox = Math.floor(((lat.nx - 1) % s) / 2) - s;
    const oy = Math.floor(((lat.ny - 1) % s) / 2) - s;
    const cx = Math.floor((lat.nx - 1 - ox) / s) + 2;
    const cy = Math.floor((lat.ny - 1 - oy) / s) + 2;
    const corner = new Int32Array(columns * 4);
    const w = new Float64Array(columns * 4);
    const total = new Float64Array(cx * cy);
    for (let c = 0; c < columns; c++) {
      const jx = Math.floor((lat.colX[c]! - ox) / s);
      const jy = Math.floor((lat.colY[c]! - oy) / s);
      const fx = (lat.colX[c]! - ox - jx * s) / s;
      const fy = (lat.colY[c]! - oy - jy * s) / s;
      for (let q = 0; q < 4; q++) {
        const dx = q & 1;
        const dy = q >> 1;
        const slot = jx + dx + (jy + dy) * cx;
        const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
        corner[c * 4 + q] = slot;
        w[c * 4 + q] = weight;
        total[slot]! += weight;
      }
    }
    // A coarse column out beyond the edge that hardly any fine column leans on would make the
    // coarse system nearly singular: drop it and share its weight among the others.
    const keep = new Int32Array(cx * cy).fill(-1);
    const threshold = 0.12 * s * s;
    let count = 0;
    for (let slot = 0; slot < cx * cy; slot++) if (total[slot]! >= threshold) keep[slot] = count++;
    for (let c = 0; c < columns; c++) {
      let sum = 0;
      let best = 0;
      for (let q = 0; q < 4; q++) {
        if (w[c * 4 + q]! > w[c * 4 + best]!) best = q;
        if (keep[corner[c * 4 + q]!]! >= 0) sum += w[c * 4 + q]!;
      }
      if (sum === 0) {
        // all four dropped: keep the nearest after all
        keep[corner[c * 4 + best]!] = count++;
        sum = w[c * 4 + best]!;
      }
      for (let q = 0; q < 4; q++) {
        if (keep[corner[c * 4 + q]!]! < 0) w[c * 4 + q] = 0;
        else w[c * 4 + q]! /= sum;
      }
    }
    // number again in row order, now that late additions are in
    count = 0;
    for (let slot = 0; slot < cx * cy; slot++) if (keep[slot]! >= 0) keep[slot] = count++;
    this.parent = new Int32Array(columns * 4);
    this.weight = w;
    for (let i = 0; i < columns * 4; i++) this.parent[i] = w[i]! > 0 ? keep[corner[i]!]! * bz : 0;
    this.unknowns = count * bz;

    // Coarse form of L (the Galerkin product P' L P), gathered as a list of entries first to find the band.
    const entries = new Map<number, number>();
    const m = this.unknowns;
    let band = 0;
    const add = (ci: number, ki: number, cj: number, kj: number, value: number): void => {
      if (value === 0) return;
      for (let qi = 0; qi < 4; qi++) {
        const wi = w[ci * 4 + qi]!;
        if (wi === 0) continue;
        const I = this.parent[ci * 4 + qi]! + this.layerOf[ki]!;
        for (let qj = 0; qj < 4; qj++) {
          const wj = w[cj * 4 + qj]!;
          if (wj === 0) continue;
          const J = this.parent[cj * 4 + qj]! + this.layerOf[kj]!;
          if (J > I) continue; // lower triangle only
          if (I - J > band) band = I - J;
          const key = I * m + J;
          entries.set(key, (entries.get(key) ?? 0) + wi * value * wj);
        }
      }
    };
    const d = diffusion;
    for (let c = 0; c < columns; c++) {
      for (let k = 0; k < nz; k++) {
        const i = c * nz + k;
        add(c, k, c, k, d.diagonal[i]!);
        for (let side = 0; side < 4; side++) {
          const nb = lat.neighbour[c * 4 + side]!;
          if (nb < 0) continue;
          const coupling = side === 0 ? d.cxm[i]! : side === 1 ? d.cxp[i]! : side === 2 ? d.cym[i]! : d.cyp[i]!;
          add(c, k, nb, k, -coupling);
        }
        if (k > 0) add(c, k, c, k - 1, -d.czm[i]!);
        if (k < nz - 1) add(c, k, c, k + 1, -d.czp[i]!);
      }
    }
    this.band = band;
    const width = band + 1;
    this.coarseL = new Float64Array(m * width);
    this.coarse = new Float64Array(m * width);
    this.coarseRhs = new Float64Array(m);
    for (const [key, value] of entries) {
      const I = Math.floor(key / m);
      const J = key - I * m;
      this.coarseL[I * width + band - (I - J)] = value;
    }
  }

  /** Size of the coarse system and of its band, for reports. */
  get coarseSize(): { unknowns: number; band: number } {
    return { unknowns: this.unknowns, band: this.band };
  }

  /**
   * Set the diagonal term a (per node, already multiplied by the node volume) and factorise the
   * coarse system. Returns false if the matrix is not positive definite.
   */
  prepare(a: Float64Array): boolean {
    const { n, nz, columns, band, unknowns, coarse, parent, weight, layerOf } = this;
    const width = band + 1;
    this.a.set(a);
    const dl = this.diffusion.diagonal;
    let positive = true;
    for (let i = 0; i < n; i++) {
      const v = dl[i]! + a[i]!;
      this.diag[i] = v;
      if (!(v > 0)) positive = false;
    }
    this.factorised = false;
    if (!positive) return false;

    coarse.set(this.coarseL);
    for (let c = 0; c < columns; c++) {
      const o = c * 4;
      for (let k = 0; k < nz; k++) {
        const ai = a[c * nz + k]!;
        const kz = layerOf[k]!;
        for (let qi = 0; qi < 4; qi++) {
          const wi = weight[o + qi]! * ai;
          if (wi === 0) continue;
          const I = parent[o + qi]! + kz;
          for (let qj = 0; qj < 4; qj++) {
            const wj = weight[o + qj]!;
            if (wj === 0) continue;
            const J = parent[o + qj]! + kz;
            if (J <= I) coarse[I * width + band - (I - J)]! += wi * wj;
          }
        }
      }
    }

    // Banded Cholesky, in place: coarse becomes the lower factor.
    for (let j = 0; j < unknowns; j++) {
      const rowJ = j * width + band - j; // coarse[rowJ + k] is element (j, k)
      let s = coarse[rowJ + j]!;
      const first = j - band > 0 ? j - band : 0;
      for (let k = first; k < j; k++) s -= coarse[rowJ + k]! * coarse[rowJ + k]!;
      if (!(s > 0)) return false;
      const pivot = Math.sqrt(s);
      coarse[rowJ + j] = pivot;
      const last = j + band < unknowns - 1 ? j + band : unknowns - 1;
      for (let i = j + 1; i <= last; i++) {
        const rowI = i * width + band - i;
        const from = i - band > 0 ? i - band : 0;
        let t = coarse[rowI + j]!;
        for (let k = from; k < j; k++) t -= coarse[rowI + k]! * coarse[rowJ + k]!;
        coarse[rowI + j] = t / pivot;
      }
    }
    this.factorised = true;
    return true;
  }

  /** z = preconditioner applied to r. */
  private precondition(r: Float64Array, z: Float64Array): void {
    const { nz, columns, band, unknowns, coarse, coarseRhs, diag, parent, weight, layerOf } = this;
    const width = band + 1;
    const d = this.diffusion;
    const { cxm, cxp, cym, cyp, czm, czp, side } = d;

    // Symmetric Gauss-Seidel from a zero start: a forward sweep, then a backward one. On the way
    // forward only the neighbours already visited count; a missing neighbour has coupling 0.
    z.fill(0);
    for (let c = 0; c < columns; c++) {
      const base = c * nz;
      const xm = side[c * 4]!;
      const ym = side[c * 4 + 2]!;
      let below = 0;
      for (let k = 0; k < nz; k++) {
        const i = base + k;
        below = (r[i]! + cxm[i]! * z[xm + k]! + cym[i]! * z[ym + k]! + czm[i]! * below) / diag[i]!;
        z[i] = below;
      }
    }
    for (let c = columns - 1; c >= 0; c--) {
      const base = c * nz;
      const xm = side[c * 4]!;
      const xp = side[c * 4 + 1]!;
      const ym = side[c * 4 + 2]!;
      const yp = side[c * 4 + 3]!;
      let above = 0;
      for (let k = nz - 1; k >= 0; k--) {
        const i = base + k;
        const lower = k > 0 ? czm[i]! * z[i - 1]! : 0;
        above =
          (r[i]! + cxm[i]! * z[xm + k]! + cxp[i]! * z[xp + k]! + cym[i]! * z[ym + k]! + cyp[i]! * z[yp + k]! + lower + czp[i]! * above) /
          diag[i]!;
        z[i] = above;
      }
    }

    // Coarse correction, added to the sweep: restrict, solve with the factor, interpolate back.
    coarseRhs.fill(0);
    for (let c = 0; c < columns; c++) {
      const o = c * 4;
      const p0 = parent[o]!;
      const p1 = parent[o + 1]!;
      const p2 = parent[o + 2]!;
      const p3 = parent[o + 3]!;
      const w0 = weight[o]!;
      const w1 = weight[o + 1]!;
      const w2 = weight[o + 2]!;
      const w3 = weight[o + 3]!;
      const base = c * nz;
      for (let k = 0; k < nz; k++) {
        const v = r[base + k]!;
        const kz = layerOf[k]!;
        coarseRhs[p0 + kz]! += w0 * v;
        coarseRhs[p1 + kz]! += w1 * v;
        coarseRhs[p2 + kz]! += w2 * v;
        coarseRhs[p3 + kz]! += w3 * v;
      }
    }
    for (let i = 0; i < unknowns; i++) {
      const row = i * width + band - i;
      const from = i - band > 0 ? i - band : 0;
      let s = coarseRhs[i]!;
      for (let k = from; k < i; k++) s -= coarse[row + k]! * coarseRhs[k]!;
      coarseRhs[i] = s / coarse[row + i]!;
    }
    for (let i = unknowns - 1; i >= 0; i--) {
      const last = i + band < unknowns - 1 ? i + band : unknowns - 1;
      let s = coarseRhs[i]!;
      for (let k = i + 1; k <= last; k++) s -= coarse[k * width + band - k + i]! * coarseRhs[k]!;
      coarseRhs[i] = s / coarse[i * width + band]!;
    }
    for (let c = 0; c < columns; c++) {
      const o = c * 4;
      const p0 = parent[o]!;
      const p1 = parent[o + 1]!;
      const p2 = parent[o + 2]!;
      const p3 = parent[o + 3]!;
      const w0 = weight[o]!;
      const w1 = weight[o + 1]!;
      const w2 = weight[o + 2]!;
      const w3 = weight[o + 3]!;
      const base = c * nz;
      for (let k = 0; k < nz; k++) {
        const kz = layerOf[k]!;
        z[base + k]! += w0 * coarseRhs[p0 + kz]! + w1 * coarseRhs[p1 + kz]! + w2 * coarseRhs[p2 + kz]! + w3 * coarseRhs[p3 + kz]!;
      }
    }
  }

  /**
   * Solve for x, starting from the x passed in (a good guess saves most of the work).
   * `tolerance` is on the residual relative to b.
   */
  solve(b: Float64Array, x: Float64Array, tolerance = 1e-8, maxIterations = 200): SolveResult {
    const { n, r, z, p, q, a } = this;
    if (!this.factorised) return { ok: false, iterations: 0, residual: Infinity };
    this.solves++;
    let bb = 0;
    for (let i = 0; i < n; i++) bb += b[i]! * b[i]!;
    if (bb === 0) {
      x.fill(0);
      return { ok: true, iterations: 0, residual: 0 };
    }
    this.diffusion.apply(a, x, r);
    let rr = 0;
    for (let i = 0; i < n; i++) {
      r[i] = b[i]! - r[i]!;
      rr += r[i]! * r[i]!;
    }
    const target = tolerance * tolerance * bb;
    if (rr <= target) return { ok: true, iterations: 0, residual: Math.sqrt(rr / bb) };
    this.precondition(r, z);
    let rz = 0;
    for (let i = 0; i < n; i++) {
      p[i] = z[i]!;
      rz += r[i]! * z[i]!;
    }
    let it = 0;
    while (it < maxIterations) {
      it++;
      this.diffusion.apply(a, p, q);
      let pq = 0;
      for (let i = 0; i < n; i++) pq += p[i]! * q[i]!;
      if (!(pq > 0)) {
        this.totalIterations += it;
        return { ok: false, iterations: it, residual: Math.sqrt(rr / bb) };
      }
      const alpha = rz / pq;
      rr = 0;
      for (let i = 0; i < n; i++) {
        x[i]! += alpha * p[i]!;
        const ri = r[i]! - alpha * q[i]!;
        r[i] = ri;
        rr += ri * ri;
      }
      if (rr <= target) break;
      this.precondition(r, z);
      let rzNew = 0;
      for (let i = 0; i < n; i++) rzNew += r[i]! * z[i]!;
      const beta = rzNew / rz;
      rz = rzNew;
      for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!;
    }
    this.totalIterations += it;
    return { ok: true, iterations: it, residual: Math.sqrt(rr / bb) };
  }
}
