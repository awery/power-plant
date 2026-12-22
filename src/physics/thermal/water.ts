// Water and steam along the saturation line.
//
// Source: IAPWS, "Revised Supplementary Release on Saturation Properties of Ordinary Water
// Substance" (1992), the auxiliary equations of Wagner and Pruss (J. Phys. Chem. Ref. Data 22, 783,
// 1993). They give vapour pressure, both densities, both enthalpies and both entropies as closed
// forms of temperature, good to a few parts in 10,000 from the triple point to the critical point.
//
// Units throughout the physics kit: pascals, degrees Celsius, J/kg, kg/m3, J/(kg K).
//
// A plant model asks for these properties tens of thousands of times a step, so they are tabulated
// once, against temperature and against pressure, and read by linear interpolation.
//
// Simplification: subcooled water is given the properties of saturated water at its own
// temperature. At 270 C and 8 MPa that is 0.5 % off in density and under 1 kJ/kg in enthalpy.

const TC = 647.096; // K
const PC = 22.064e6; // Pa
const RHOC = 322; // kg/m3
const ZERO = 273.15;

const A = [-7.85951783, 1.84408259, -11.7866497, 22.6807411, -15.9618719, 1.80122502];
const A_EXP = [1, 1.5, 3, 3.5, 4, 7.5];
const B = [1.99274064, 1.09965342, -0.510839303, -1.7549347, -45.5170352, -6.7469445e5];
const B_EXP = [1 / 3, 2 / 3, 5 / 3, 16 / 3, 43 / 3, 110 / 3];
const C = [-2.0315024, -2.6830294, -5.38626492, -17.2991605, -44.7586581, -63.9201063];
const C_EXP = [2 / 6, 4 / 6, 8 / 6, 18 / 6, 37 / 6, 71 / 6];
const D_ALPHA = -1135.905627715;
const D_PHI = 2319.5246;
const D = [-5.65134998e-8, 2690.66631, 127.287297, -135.003439, 0.981825814];

/** Everything about the saturation state at one temperature or pressure. */
export interface Saturation {
  /** Temperature, C. */
  t: number;
  /** Pressure, Pa. */
  p: number;
  /** Density of the water and of the steam, kg/m3. */
  rhof: number;
  rhog: number;
  /** Enthalpy of the water and of the steam, J/kg. */
  hf: number;
  hg: number;
  /** Entropy of the water and of the steam, J/(kg K). */
  sf: number;
  sg: number;
}

export function newSaturation(): Saturation {
  return { t: 0, p: 0, rhof: 0, rhog: 0, hf: 0, hg: 0, sf: 0, sg: 0 };
}

/** The equations themselves, at an absolute temperature. Slow: used to fill the tables. */
export function saturationExact(tK: number, out: Saturation): Saturation {
  const tau = 1 - tK / TC;
  const theta = tK / TC;
  let f = 0;
  let df = 0;
  for (let i = 0; i < 6; i++) {
    f += A[i]! * Math.pow(tau, A_EXP[i]!);
    df += A[i]! * A_EXP[i]! * Math.pow(tau, A_EXP[i]! - 1);
  }
  const lnp = (TC / tK) * f;
  const p = PC * Math.exp(lnp);
  const dpdt = -(p / tK) * (lnp + df);

  let rl = 1;
  let lg = 0;
  for (let i = 0; i < 6; i++) {
    rl += B[i]! * Math.pow(tau, B_EXP[i]!);
    lg += C[i]! * Math.pow(tau, C_EXP[i]!);
  }
  const rhof = RHOC * rl;
  const rhog = RHOC * Math.exp(lg);

  const alpha =
    1000 *
    (D_ALPHA + D[0]! * Math.pow(theta, -19) + D[1]! * theta + D[2]! * Math.pow(theta, 4.5) + D[3]! * Math.pow(theta, 5) + D[4]! * Math.pow(theta, 54.5));
  const phi =
    (1000 / TC) *
    (D_PHI +
      (19 / 20) * D[0]! * Math.pow(theta, -20) +
      D[1]! * Math.log(theta) +
      (9 / 7) * D[2]! * Math.pow(theta, 3.5) +
      (5 / 4) * D[3]! * Math.pow(theta, 4) +
      (109 / 107) * D[4]! * Math.pow(theta, 53.5));

  out.t = tK - ZERO;
  out.p = p;
  out.rhof = rhof;
  out.rhog = rhog;
  out.hf = alpha + (tK / rhof) * dpdt;
  out.hg = alpha + (tK / rhog) * dpdt;
  out.sf = phi + dpdt / rhof;
  out.sg = phi + dpdt / rhog;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Tables

/** The tables stop short of the critical point, where the two phases merge and every slope blows up. */
export const T_MIN = 0.01;
export const T_MAX = 370;
const FIELDS = 8; // t, p, rhof, rhog, hf, hg, sf, sg

const NT = 1481; // every quarter of a degree
const DT = (T_MAX - T_MIN) / (NT - 1);
const byT = new Float64Array(NT * FIELDS);

const NP = 2401;
let LNP_MIN = 0;
let DLNP = 0;
const byP = new Float64Array(NP * FIELDS);

function store(table: Float64Array, i: number, s: Saturation): void {
  const o = i * FIELDS;
  table[o] = s.t;
  table[o + 1] = s.p;
  table[o + 2] = s.rhof;
  table[o + 3] = s.rhog;
  table[o + 4] = s.hf;
  table[o + 5] = s.hg;
  table[o + 6] = s.sf;
  table[o + 7] = s.sg;
}

(function build(): void {
  const s = newSaturation();
  for (let i = 0; i < NT; i++) store(byT, i, saturationExact(T_MIN + i * DT + ZERO, s));
  const pMin = byT[1]!;
  const pMax = byT[(NT - 1) * FIELDS + 1]!;
  LNP_MIN = Math.log(pMin);
  DLNP = (Math.log(pMax) - LNP_MIN) / (NP - 1);
  let tK = T_MIN + ZERO;
  for (let i = 0; i < NP; i++) {
    const target = LNP_MIN + i * DLNP;
    // Newton on ln p(T): the curve is smooth and monotonic, three or four passes are enough
    for (let k = 0; k < 30; k++) {
      saturationExact(tK, s);
      const err = Math.log(s.p) - target;
      if (Math.abs(err) < 1e-13) break;
      const h = 1e-3;
      const up = Math.log(saturationExact(tK + h, s).p);
      const down = Math.log(saturationExact(tK - h, s).p);
      tK -= err / ((up - down) / (2 * h));
      tK = Math.min(T_MAX + ZERO, Math.max(T_MIN + ZERO, tK));
    }
    store(byP, i, saturationExact(tK, s));
  }
})();

// Water by enthalpy: temperature and density, every kJ/kg. Channel models carry enthalpy and ask
// for these two in every node at every step.
const H_MIN = 0;
const DH = 1000;
const NH = 1 + Math.ceil(byT[(NT - 1) * FIELDS + 4]! / DH);
const byH = new Float64Array(NH * 2);

(function buildByEnthalpy(): void {
  let lo = 0;
  for (let j = 0; j < NH; j++) {
    const h = H_MIN + j * DH;
    while (lo < NT - 2 && byT[(lo + 1) * FIELDS + 4]! < h) lo++;
    const a0 = byT[lo * FIELDS + 4]!;
    const b0 = byT[(lo + 1) * FIELDS + 4]!;
    const f = Math.min(1, Math.max(0, (h - a0) / (b0 - a0)));
    byH[j * 2] = byT[lo * FIELDS]! * (1 - f) + byT[(lo + 1) * FIELDS]! * f;
    byH[j * 2 + 1] = byT[lo * FIELDS + 2]! * (1 - f) + byT[(lo + 1) * FIELDS + 2]! * f;
  }
})();

function read(table: Float64Array, n: number, x: number, out: Saturation): Saturation {
  const xi = x <= 0 ? 0 : x >= n - 1 ? n - 1 - 1e-9 : x;
  const i = Math.floor(xi);
  const f = xi - i;
  const o = i * FIELDS;
  const g = 1 - f;
  out.t = table[o]! * g + table[o + FIELDS]! * f;
  out.p = table[o + 1]! * g + table[o + 1 + FIELDS]! * f;
  out.rhof = table[o + 2]! * g + table[o + 2 + FIELDS]! * f;
  out.rhog = table[o + 3]! * g + table[o + 3 + FIELDS]! * f;
  out.hf = table[o + 4]! * g + table[o + 4 + FIELDS]! * f;
  out.hg = table[o + 5]! * g + table[o + 5 + FIELDS]! * f;
  out.sf = table[o + 6]! * g + table[o + 6 + FIELDS]! * f;
  out.sg = table[o + 7]! * g + table[o + 7 + FIELDS]! * f;
  return out;
}

/** Saturation state at a temperature in C. Outside the tables the nearest end is returned. */
export function saturationAtT(tC: number, out: Saturation): Saturation {
  return read(byT, NT, (tC - T_MIN) / DT, out);
}

/** Saturation state at a pressure in Pa. Outside the tables the nearest end is returned. */
export function saturationAtP(p: number, out: Saturation): Saturation {
  // the pressure column is exact at the nodes; between them it is interpolated in its logarithm,
  // which is what the caller asked for, so it is written back as given
  const s = read(byP, NP, (Math.log(p > 1 ? p : 1) - LNP_MIN) / DLNP, out);
  const lo = byP[1]!;
  const hi = byP[(NP - 1) * FIELDS + 1]!;
  s.p = p < lo ? lo : p > hi ? hi : p;
  return s;
}

const scratch = newSaturation();

/** Boiling temperature at a pressure, C. */
export function saturationTemperature(p: number): number {
  return saturationAtP(p, scratch).t;
}

/** Vapour pressure at a temperature, Pa. */
export function saturationPressure(tC: number): number {
  return saturationAtT(tC, scratch).p;
}

// ---------------------------------------------------------------------------------------------
// Water below boiling, taken as saturated water at its own temperature

/** Enthalpy of water at a temperature, J/kg. */
export function waterEnthalpy(tC: number): number {
  return saturationAtT(tC, scratch).hf;
}

/** Density of water at a temperature, kg/m3. */
export function waterDensity(tC: number): number {
  return saturationAtT(tC, scratch).rhof;
}

/** Temperature of water that holds a given enthalpy, C. */
export function waterTemperature(h: number): number {
  const x = (h - H_MIN) / DH;
  if (x <= 0) return byH[0]!;
  if (x >= NH - 1) return byH[(NH - 1) * 2]!;
  const i = Math.floor(x);
  const f = x - i;
  return byH[i * 2]! * (1 - f) + byH[i * 2 + 2]! * f;
}

/** Density of water that holds a given enthalpy, kg/m3. */
export function waterDensityAtEnthalpy(h: number): number {
  const x = (h - H_MIN) / DH;
  if (x <= 0) return byH[1]!;
  if (x >= NH - 1) return byH[(NH - 1) * 2 + 1]!;
  const i = Math.floor(x);
  const f = x - i;
  return byH[i * 2 + 1]! * (1 - f) + byH[i * 2 + 3]! * f;
}

/** Specific heat of water at a temperature, J/(kg K), as the slope of the enthalpy column. */
export function waterSpecificHeat(tC: number): number {
  const t = Math.min(T_MAX - 1, Math.max(T_MIN + 1, tC));
  return (waterEnthalpy(t + 1) - waterEnthalpy(t - 1)) / 2;
}

/**
 * Viscosity of water, Pa s. The Vogel form fitted to the steam tables between 20 C and 340 C
 * (1.0 mPa s at 20 C, 0.28 at 100 C, 0.094 at 285 C): within 6 % over that range.
 */
export function waterViscosity(tC: number): number {
  const tK = Math.max(ZERO, tC + ZERO);
  return 2.414e-5 * Math.pow(10, 247.8 / (tK - 140));
}

/** Surface tension against its own vapour, N/m (IAPWS 1994). */
export function surfaceTension(tC: number): number {
  const tau = Math.max(0, 1 - (tC + ZERO) / TC);
  return 0.2358 * Math.pow(tau, 1.256) * (1 - 0.625 * tau);
}

// ---------------------------------------------------------------------------------------------
// Steam above boiling

/**
 * Specific heat of steam just above saturation, J/(kg K). Steam is far from an ideal gas near the
 * saturation line: 2.0 kJ/(kg K) at 0.1 MPa, 5.4 at 7 MPa. A fit to the steam tables, which falls
 * back towards the ideal-gas value as the steam superheats.
 */
export function steamSpecificHeat(p: number, superheat: number): number {
  const pr = Math.min(0.95, Math.max(0, p / PC));
  const atSaturation = 1900 + 9500 * pr + 12000 * pr * pr * pr;
  const ideal = 2100;
  // most of the excess is gone 60 to 80 K above saturation
  return ideal + (atSaturation - ideal) * Math.exp(-Math.max(0, superheat) / 45);
}

/** Enthalpy of superheated steam, J/kg: saturated steam plus the heat of superheating. */
export function steamEnthalpy(p: number, tC: number): number {
  const s = saturationAtP(p, scratch);
  const dT = tC - s.t;
  if (dT <= 0) return s.hg;
  // integral of the fit above from 0 to dT
  const pr = Math.min(0.95, Math.max(0, p / PC));
  const excess = 1900 + 9500 * pr + 12000 * pr * pr * pr - 2100;
  return s.hg + 2100 * dT + excess * 45 * (1 - Math.exp(-dT / 45));
}

/** Density of superheated steam, kg/m3: saturated steam thinned in proportion to absolute temperature. */
export function steamDensity(p: number, tC: number): number {
  const s = saturationAtP(p, scratch);
  if (tC <= s.t) return s.rhog;
  // just above saturation steam is denser than an ideal gas; the correction fades with superheat
  const z = (s.p * 18.015e-3) / (s.rhog * 8.314462 * (s.t + ZERO));
  const dT = tC - s.t;
  const zHot = 1 - (1 - z) * Math.exp(-dT / 120);
  return (p * 18.015e-3) / (zHot * 8.314462 * (tC + ZERO));
}

// ---------------------------------------------------------------------------------------------
// Wet steam

/** Quality (mass fraction of steam) of a mixture with enthalpy h at saturation state s. Below 0 it is subcooled water, above 1 superheated steam. */
export function quality(h: number, s: Saturation): number {
  return (h - s.hf) / (s.hg - s.hf);
}

/** Enthalpy reached by expanding from (h, s) to pressure p2 at constant entropy, as long as the end state is wet or just dry. J/kg. */
export function isentropicEnthalpy(s1: number, p2: number): number {
  const s = saturationAtP(p2, scratch);
  const x = (s1 - s.sf) / (s.sg - s.sf);
  if (x <= 1) return s.hf + Math.max(0, x) * (s.hg - s.hf);
  // slightly superheated at the end: dh = T ds along the isobar
  return s.hg + (s.t + ZERO) * (s1 - s.sg);
}

/** Entropy of a wet mixture, J/(kg K). */
export function wetEntropy(h: number, s: Saturation): number {
  const x = quality(h, s);
  return s.sf + x * (s.sg - s.sf);
}
