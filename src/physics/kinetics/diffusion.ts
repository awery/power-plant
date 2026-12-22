// Neutron diffusion on a lattice: the leakage operator.
//
// Neutrons wander from where there are many to where there are few. In diffusion theory the net
// current is J = -D grad(phi), with D the diffusion coefficient (a length, about a third of the
// mean free path). Integrated over one node of the mesh, the neutrons it loses to its six
// neighbours are
//
//     sum over faces of  c_face * (phi_node - phi_neighbour)
//
// with c_face = area / (h1 / 2 D1 + h2 / 2 D2): two half-cells in series. At an outer face the
// flux is taken to fall to zero a short "extrapolation distance" beyond the surface.
//
// This file holds that operator, L. It depends only on the geometry and on D, so it is built once.
// Everything that changes while a reactor runs (absorption, fission, the time step) enters as an
// extra term on the diagonal, which the callers supply.

import type { Lattice } from './lattice';

export interface Extrapolation {
  /** Distance beyond each outer surface at which the flux extrapolates to zero, m. 0 means zero flux at the surface itself. */
  side: number;
  bottom: number;
  top: number;
}

export class Diffusion {
  /** Coupling to the neighbour in each direction; 0 where there is none. */
  readonly cxm: Float64Array;
  readonly cxp: Float64Array;
  readonly cym: Float64Array;
  readonly cyp: Float64Array;
  readonly czm: Float64Array;
  readonly czp: Float64Array;
  /** Diagonal of L: the six couplings plus the leak through outer faces. */
  readonly diagonal: Float64Array;
  /** Leak through outer faces alone. */
  readonly outer: Float64Array;
  /** First node of the column next to each column, or of the column itself where there is none (its coupling is then 0). */
  readonly side: Int32Array;

  constructor(
    readonly lattice: Lattice,
    /** Diffusion coefficient of each node, m. */
    readonly d: Float64Array,
    extrapolation: Extrapolation,
  ) {
    const lat = lattice;
    const { nz, columns, n, pitch } = lat;
    this.cxm = new Float64Array(n);
    this.cxp = new Float64Array(n);
    this.cym = new Float64Array(n);
    this.cyp = new Float64Array(n);
    this.czm = new Float64Array(n);
    this.czp = new Float64Array(n);
    this.diagonal = new Float64Array(n);
    this.outer = new Float64Array(n);
    this.side = new Int32Array(columns * 4);

    const lateral = [this.cxm, this.cxp, this.cym, this.cyp];
    for (let c = 0; c < columns; c++) {
      for (let s = 0; s < 4; s++) {
        const nb = lat.neighbour[c * 4 + s]!;
        this.side[c * 4 + s] = (nb < 0 ? c : nb) * nz;
        for (let k = 0; k < nz; k++) {
          const i = c * nz + k;
          const area = pitch * lat.dz[k]!;
          if (nb < 0) {
            this.outer[i]! += area / (pitch / (2 * d[i]!) + extrapolation.side / d[i]!);
          } else {
            const j = nb * nz + k;
            lateral[s]![i] = area / (pitch / (2 * d[i]!) + pitch / (2 * d[j]!));
          }
        }
      }
      const area = pitch * pitch;
      for (let k = 0; k < nz; k++) {
        const i = c * nz + k;
        const half = lat.dz[k]! / (2 * d[i]!);
        if (k === 0) this.outer[i]! += area / (half + extrapolation.bottom / d[i]!);
        else this.czm[i] = area / (half + lat.dz[k - 1]! / (2 * d[i - 1]!));
        if (k === nz - 1) this.outer[i]! += area / (half + extrapolation.top / d[i]!);
        else this.czp[i] = area / (half + lat.dz[k + 1]! / (2 * d[i + 1]!));
      }
    }
    for (let i = 0; i < n; i++) {
      this.diagonal[i] = this.cxm[i]! + this.cxp[i]! + this.cym[i]! + this.cyp[i]! + this.czm[i]! + this.czp[i]! + this.outer[i]!;
    }
  }

  /** y = L x + a * x (a per node; pass null for L alone). */
  apply(a: Float64Array | null, x: Float64Array, y: Float64Array): void {
    const { nz, columns } = this.lattice;
    const { cxm, cxp, cym, cyp, czm, czp, diagonal, side } = this;
    const top = nz - 1;
    for (let c = 0; c < columns; c++) {
      const base = c * nz;
      const xm = side[c * 4]!;
      const xp = side[c * 4 + 1]!;
      const ym = side[c * 4 + 2]!;
      const yp = side[c * 4 + 3]!;
      // a missing neighbour has coupling 0, so the ends of the column only need a harmless index
      let below = 0;
      let here = x[base]!;
      for (let k = 0; k < nz; k++) {
        const i = base + k;
        const above = k < top ? x[i + 1]! : 0;
        y[i] =
          diagonal[i]! * here -
          cxm[i]! * x[xm + k]! -
          cxp[i]! * x[xp + k]! -
          cym[i]! * x[ym + k]! -
          cyp[i]! * x[yp + k]! -
          czm[i]! * below -
          czp[i]! * above;
        below = here;
        here = above;
      }
    }
    if (a) {
      const n = this.lattice.n;
      for (let i = 0; i < n; i++) y[i]! += a[i]! * x[i]!;
    }
  }

  /** x . L x: the leakage of a flux shape, weighted by itself. */
  leakage(x: Float64Array, work: Float64Array): number {
    this.apply(null, x, work);
    let s = 0;
    for (let i = 0; i < x.length; i++) s += x[i]! * work[i]!;
    return s;
  }
}
