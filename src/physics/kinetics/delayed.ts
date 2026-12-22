// Delayed neutrons.
//
// A fraction beta of the neutrons from fission (0.65 % for uranium-235, less once plutonium has
// bred in) is not born in the fission itself but seconds later, when certain fission products
// decay. Those few neutrons set the pace of every reactor: without them power would follow
// reactivity in milliseconds. They are lumped into six groups by half-life.

export interface DelayedData {
  /** Decay constants of the six precursor groups, 1/s. */
  readonly lambda: Float64Array;
  /** Yield of each group as a fraction of all fission neutrons; they add up to `total`. */
  readonly beta: Float64Array;
  /** The delayed neutron fraction, beta. */
  readonly total: number;
}

/** Keepin's six groups for thermal fission of uranium-235 (Keepin, "Physics of Nuclear Kinetics", 1965). */
const KEEPIN_LAMBDA = [0.0124, 0.0305, 0.111, 0.301, 1.14, 3.01];
const KEEPIN_SHARE = [0.033, 0.219, 0.196, 0.395, 0.115, 0.042];

/** Delayed fraction of fresh uranium-235 fuel. */
export const BETA_U235 = 0.0065;

/** The six groups scaled to a given total fraction (burnt fuel has a smaller one). */
export function delayedGroups(total: number = BETA_U235): DelayedData {
  const sum = KEEPIN_SHARE.reduce((a, b) => a + b, 0);
  return {
    lambda: Float64Array.from(KEEPIN_LAMBDA),
    beta: Float64Array.from(KEEPIN_SHARE, (s) => (s / sum) * total),
    total,
  };
}

/** Groups given directly, for benchmark problems that come with their own data. */
export function delayedFrom(lambda: number[], beta: number[]): DelayedData {
  return {
    lambda: Float64Array.from(lambda),
    beta: Float64Array.from(beta),
    total: beta.reduce((a, b) => a + b, 0),
  };
}

/**
 * The inhour equation: the reactivity that gives a stable period T (power multiplying by e every
 * T seconds). `generation` is the prompt neutron generation time.
 */
export function inhourReactivity(period: number, d: DelayedData, generation: number): number {
  const w = 1 / period;
  let rho = generation * w;
  for (let i = 0; i < d.lambda.length; i++) rho += (d.beta[i]! * w) / (w + d.lambda[i]!);
  return rho;
}

/**
 * The stable period for a constant reactivity: the inhour equation solved for its largest root.
 * Positive for a rising reactor, negative for a falling one (where it tends to -1/lambda of the
 * longest-lived group, about -80 s, however large the negative reactivity). Infinity at zero.
 */
export function stablePeriod(rho: number, d: DelayedData, generation: number): number {
  if (rho === 0) return Infinity;
  // The largest root lies above -lambda_min; the inhour function rises steadily there.
  const lmin = Math.min(...d.lambda);
  let lo = -lmin * (1 - 1e-12);
  let hi = 1;
  const f = (w: number): number => {
    let r = generation * w;
    for (let i = 0; i < d.lambda.length; i++) r += (d.beta[i]! * w) / (w + d.lambda[i]!);
    return r - rho;
  };
  if (rho > 0) {
    lo = 0;
    while (f(hi) < 0) hi *= 4;
  } else {
    hi = 0;
  }
  for (let k = 0; k < 200; k++) {
    const mid = 0.5 * (lo + hi);
    if (f(mid) > 0) hi = mid;
    else lo = mid;
    if (hi - lo < 1e-14 * Math.max(1, Math.abs(mid))) break;
  }
  return 1 / (0.5 * (lo + hi));
}
