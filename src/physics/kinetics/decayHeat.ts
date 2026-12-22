// Decay heat.
//
// The fission products go on releasing energy after the chain reaction has stopped: about 6.5 % of
// full power in the first second, 1.5 % after an hour, 0.5 % after a day. It cannot be switched
// off, which is why a shut-down reactor still needs cooling.
//
// The curve is the ANS-5.1 standard for uranium-235 after long operation (American Nuclear Society,
// "Decay heat power in light water reactors", ANSI/ANS-5.1-1979, table of F(t, infinity)), fitted
// here by a sum of exponentials one per decade. Each term becomes a state that power fills and
// time empties, so any power history gives its own decay heat.

/** Time constants of the groups, s. */
const TAU = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8];
/** Energy each group releases per fission, MeV. Filled by the fit below. */
const ENERGY = fit();
/** Total energy of a fission that ends up as heat in the reactor, MeV. */
const FISSION_ENERGY = 200;

/** ANS-5.1-1979, U-235, infinite operation: MeV per fission still being released t seconds after shutdown. */
function standardPoints(): [number, number][] {
  return [
    [1, 12.31],
    [10, 9.494],
    [100, 6.198],
    [1e3, 3.796],
    [1e4, 1.908],
    [1e5, 0.9691],
    [1e6, 0.5509],
    [1e7, 0.2538],
    [1e8, 0.1048],
  ];
}

/**
 * Coefficients A_k with sum A_k exp(-t/tau_k) passing through the standard's points: nine points,
 * nine groups, solved by Gauss-Seidel sweeps kept non-negative (the system is strongly diagonal:
 * each group mostly answers for its own decade).
 */
function fit(): number[] {
  const pts = standardPoints();
  const a = new Array<number>(TAU.length).fill(0);
  for (let sweep = 0; sweep < 4000; sweep++) {
    for (let k = TAU.length - 1; k >= 0; k--) {
      const [t, target] = pts[k]!;
      let rest = 0;
      for (let j = 0; j < TAU.length; j++) if (j !== k) rest += a[j]! * Math.exp(-t / TAU[j]!);
      a[k] = Math.max(0, (target - rest) / Math.exp(-t / TAU[k]!));
    }
  }
  return a;
}

/** Fraction of operating power still released t seconds after shutdown from long steady operation. */
export function decayHeatFraction(t: number): number {
  let s = 0;
  for (let k = 0; k < TAU.length; k++) s += ENERGY[k]! * Math.exp(-t / TAU[k]!);
  return s / FISSION_ENERGY;
}

/** The share of steady power that is decay heat: about 6.6 %. */
export const DECAY_HEAT_SHARE = decayHeatFraction(0);

export const DECAY_GROUPS = TAU.length;

/**
 * Decay heat of many nodes at once. `heat` holds, node after node, the power each group is
 * releasing now; fission power fills it, time drains it.
 */
export class DecayHeat {
  readonly heat: Float64Array;
  private readonly keep = new Float64Array(DECAY_GROUPS);
  private readonly fill = new Float64Array(DECAY_GROUPS);

  constructor(readonly nodes: number) {
    this.heat = new Float64Array(nodes * DECAY_GROUPS);
  }

  /** As after long operation at the given fission power per node (same unit as you want back). */
  equilibrium(fissionPower: ArrayLike<number>): void {
    for (let i = 0; i < this.nodes; i++) {
      for (let k = 0; k < DECAY_GROUPS; k++) this.heat[i * DECAY_GROUPS + k] = (ENERGY[k]! / FISSION_ENERGY) * fissionPower[i]!;
    }
  }

  /** As after operating for `seconds` at the given power, from clean fuel. */
  afterOperation(fissionPower: ArrayLike<number>, seconds: number): void {
    for (let i = 0; i < this.nodes; i++) {
      for (let k = 0; k < DECAY_GROUPS; k++) {
        this.heat[i * DECAY_GROUPS + k] = (ENERGY[k]! / FISSION_ENERGY) * fissionPower[i]! * (1 - Math.exp(-seconds / TAU[k]!));
      }
    }
  }

  /** Advance by dt with fission power constant over the step. */
  step(dt: number, fissionPower: ArrayLike<number>): void {
    for (let k = 0; k < DECAY_GROUPS; k++) {
      const e = Math.exp(-dt / TAU[k]!);
      this.keep[k] = e;
      this.fill[k] = (ENERGY[k]! / FISSION_ENERGY) * (1 - e);
    }
    const { heat, keep, fill } = this;
    for (let i = 0; i < this.nodes; i++) {
      const p = fissionPower[i]!;
      const o = i * DECAY_GROUPS;
      for (let k = 0; k < DECAY_GROUPS; k++) heat[o + k] = heat[o + k]! * keep[k]! + p * fill[k]!;
    }
  }

  /** Decay power of node i. */
  at(i: number): number {
    let s = 0;
    const o = i * DECAY_GROUPS;
    for (let k = 0; k < DECAY_GROUPS; k++) s += this.heat[o + k]!;
    return s;
  }

  /** Decay power of all nodes together. */
  total(): number {
    let s = 0;
    for (let i = 0; i < this.heat.length; i++) s += this.heat[i]!;
    return s;
  }
}
