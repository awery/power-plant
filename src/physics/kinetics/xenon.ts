// Iodine-135 and xenon-135.
//
// About 6 % of fissions yield iodine-135, which decays (half-life 6.6 h) into xenon-135, the
// strongest neutron absorber there is. Xenon is removed by its own decay (9.1 h) and by the very
// neutrons it absorbs ("burn-out"). At steady power the two balance. Cut the power and burn-out
// stops at once while the iodine already made keeps turning into xenon: the poison rises for
// hours before it decays away. That delay is what an operator works against after any power
// reduction, and it is why a reactor held at low power becomes hard, then impossible, to keep
// critical.
//
//   dI/dt = yI * f - lI * I
//   dX/dt = yX * f + lI * I - (lX + b) * X
//
// f is the fission rate density and b the burn-out rate (xenon's cross-section times the flux),
// both per node. With f and b constant over a step the solution is closed-form, so the step can be
// seconds or an hour.

export interface XenonData {
  /** Yields per fission. */
  yieldIodine: number;
  yieldXenon: number;
  /** Decay constants, 1/s. */
  lambdaIodine: number;
  lambdaXenon: number;
}

/** Thermal fission of uranium-235; half-lives 6.57 h and 9.14 h. */
export const XENON_U235: XenonData = {
  yieldIodine: 0.0629,
  yieldXenon: 0.0026,
  lambdaIodine: Math.LN2 / (6.57 * 3600),
  lambdaXenon: Math.LN2 / (9.14 * 3600),
};

export class XenonField {
  /** Concentrations per node, atoms/m3. */
  readonly iodine: Float64Array;
  readonly xenon: Float64Array;

  constructor(
    readonly nodes: number,
    readonly data: XenonData = XENON_U235,
  ) {
    this.iodine = new Float64Array(nodes);
    this.xenon = new Float64Array(nodes);
  }

  /** The concentrations a node settles at under steady fission rate f (1/(m3 s)) and burn-out rate b (1/s). */
  equilibriumXenon(f: number, b: number): number {
    const d = this.data;
    return ((d.yieldIodine + d.yieldXenon) * f) / (d.lambdaXenon + b);
  }

  /** Put every node in equilibrium with the given fission and burn-out rates. */
  equilibrium(fission: ArrayLike<number>, burnout: ArrayLike<number>): void {
    const d = this.data;
    for (let i = 0; i < this.nodes; i++) {
      this.iodine[i] = (d.yieldIodine * fission[i]!) / d.lambdaIodine;
      this.xenon[i] = this.equilibriumXenon(fission[i]!, burnout[i]!);
    }
  }

  /** Rate at which the xenon of all nodes together is changing just now, atoms/m3 per second, summed over the nodes. */
  trend(fission: ArrayLike<number>, burnout: ArrayLike<number>): number {
    const d = this.data;
    let sum = 0;
    for (let i = 0; i < this.nodes; i++) sum += d.lambdaIodine * this.iodine[i]! + d.yieldXenon * fission[i]! - (d.lambdaXenon + burnout[i]!) * this.xenon[i]!;
    return sum;
  }

  /** Advance by dt seconds with the given rates held constant. */
  step(dt: number, fission: ArrayLike<number>, burnout: ArrayLike<number>): void {
    const d = this.data;
    const lI = d.lambdaIodine;
    const eI = Math.exp(-lI * dt);
    const { iodine, xenon } = this;
    for (let i = 0; i < this.nodes; i++) {
      const f = fission[i]!;
      const mu = d.lambdaXenon + burnout[i]!;
      const i0 = iodine[i]!;
      const iInf = (d.yieldIodine * f) / lI;
      const eX = Math.exp(-mu * dt);
      // the term fed by the iodine that was there at the start; its two exponentials can coincide
      const gap = mu - lI;
      const fed = Math.abs(gap * dt) < 1e-6 ? dt * eI * (1 - 0.5 * gap * dt) : (eI - eX) / gap;
      xenon[i] = xenon[i]! * eX + ((d.yieldXenon * f + lI * iInf) * (1 - eX)) / mu + lI * (i0 - iInf) * fed;
      iodine[i] = iInf + (i0 - iInf) * eI;
    }
  }
}
