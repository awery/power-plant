import type { Quantity, UnitSystem } from './types';

/**
 * Simulations publish values in these base units:
 *   rpm: rev/min · temperature: deg C · pressure: Pa (shown in MPa or psi) · smallPressure: Pa (kPa or psi)
 *   power: W (kW or hp) · megawatt: W (MW) · torque: N m · velocity: m/s
 *   massFlow: kg/s · tonneFlow: kg/s (t/h or thousands of lb/h) · volumeFlow: m3/s (m3/h or US gal/min)
 *   mass: kg (t or thousands of lb) · length: m · level: m (mm or in) · voltage: V (kV) · current: A · frequency: Hz
 *   percent: 0..1 · angle: degrees · ratio: plain number
 *   reactivity: Δk/k as a plain number (shown in pcm; plants that think in β publish β themselves as a ratio)
 *   seconds: s · enthalpy: J/kg (kJ/kg or Btu/lb)
 */

interface UnitDef {
  unit: string;
  /** converts from the base unit */
  to: (v: number) => number;
  decimals: number;
}

const same = (unit: string, decimals: number, to: (v: number) => number = (v) => v): Record<UnitSystem, UnitDef> => ({
  metric: { unit, to, decimals },
  imperial: { unit, to, decimals },
});

const TABLE: Record<Quantity, Record<UnitSystem, UnitDef>> = {
  none: same('', 1),
  rpm: same('rpm', 0),
  temperature: {
    metric: { unit: '°C', to: (v) => v, decimals: 0 },
    imperial: { unit: '°F', to: (v) => v * 1.8 + 32, decimals: 0 },
  },
  pressure: {
    metric: { unit: 'MPa', to: (v) => v / 1e6, decimals: 2 },
    imperial: { unit: 'psi', to: (v) => v / 6894.76, decimals: 0 },
  },
  smallPressure: {
    metric: { unit: 'kPa', to: (v) => v / 1e3, decimals: 1 },
    imperial: { unit: 'psi', to: (v) => v / 6894.76, decimals: 2 },
  },
  power: {
    metric: { unit: 'kW', to: (v) => v / 1e3, decimals: 0 },
    imperial: { unit: 'hp', to: (v) => v / 745.7, decimals: 0 },
  },
  megawatt: same('MW', 0, (v) => v / 1e6),
  torque: {
    metric: { unit: 'kN·m', to: (v) => v / 1e3, decimals: 0 },
    imperial: { unit: 'lb·ft', to: (v) => v / 1.35582, decimals: 0 },
  },
  velocity: {
    metric: { unit: 'm/s', to: (v) => v, decimals: 1 },
    imperial: { unit: 'ft/s', to: (v) => v / 0.3048, decimals: 1 },
  },
  massFlow: {
    metric: { unit: 'kg/s', to: (v) => v, decimals: 1 },
    imperial: { unit: 'lb/s', to: (v) => v / 0.453592, decimals: 1 },
  },
  tonneFlow: {
    metric: { unit: 't/h', to: (v) => v * 3.6, decimals: 0 },
    imperial: { unit: 'klb/h', to: (v) => (v / 0.453592) * 3.6, decimals: 0 },
  },
  volumeFlow: {
    metric: { unit: 'm³/h', to: (v) => v * 3600, decimals: 0 },
    imperial: { unit: 'gpm', to: (v) => v * 15850.3, decimals: 0 },
  },
  mass: {
    metric: { unit: 't', to: (v) => v / 1e3, decimals: 1 },
    imperial: { unit: 'klb', to: (v) => v / 453.592, decimals: 1 },
  },
  length: {
    metric: { unit: 'm', to: (v) => v, decimals: 2 },
    imperial: { unit: 'ft', to: (v) => v / 0.3048, decimals: 2 },
  },
  level: {
    metric: { unit: 'mm', to: (v) => v * 1e3, decimals: 0 },
    imperial: { unit: 'in', to: (v) => v / 0.0254, decimals: 1 },
  },
  voltage: same('kV', 2, (v) => v / 1e3),
  current: same('A', 0),
  frequency: same('Hz', 2),
  percent: same('%', 0, (v) => v * 100),
  angle: same('°', 1),
  ratio: same('', 2),
  reactivity: same('pcm', 0, (v) => v * 1e5),
  seconds: same('s', 1),
  enthalpy: {
    metric: { unit: 'kJ/kg', to: (v) => v / 1e3, decimals: 0 },
    imperial: { unit: 'Btu/lb', to: (v) => v / 2326, decimals: 0 },
  },
};

export function unitOf(q: Quantity, sys: UnitSystem): string {
  return TABLE[q][sys].unit;
}

export function convert(v: number, q: Quantity, sys: UnitSystem): number {
  return TABLE[q][sys].to(v);
}

export function defaultDecimals(q: Quantity, sys: UnitSystem): number {
  return TABLE[q][sys].decimals;
}

const nf = new Map<number, Intl.NumberFormat>();
function fmt(decimals: number): Intl.NumberFormat {
  let f = nf.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: true,
    });
    nf.set(decimals, f);
  }
  return f;
}

/** Number only, converted and rounded for display. */
export function formatNumber(v: number, q: Quantity, sys: UnitSystem, decimals?: number): string {
  if (!Number.isFinite(v)) return '–';
  const d = decimals ?? TABLE[q][sys].decimals;
  let x = TABLE[q][sys].to(v);
  // avoid "-0"
  if (Math.abs(x) < 0.5 * Math.pow(10, -d)) x = 0;
  return fmt(d).format(x);
}

/** Number with its unit. */
export function formatValue(v: number, q: Quantity, sys: UnitSystem, decimals?: number): string {
  const u = TABLE[q][sys].unit;
  const n = formatNumber(v, q, sys, decimals);
  if (!u) return n;
  return u === '°' || u === '%' ? `${n}${u}` : `${n} ${u}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number): string => String(n).padStart(2, '0');

/**
 * The plant clock. With an epoch, a date and a time of day ("26 Apr 1986
 * 01:23:40"); without one, the time that has passed ("1 d 02:13:05").
 *
 * @param seconds simulation time
 * @param epoch the moment simulation time zero stands for, ms since 1970
 */
export function formatClock(seconds: number, epoch?: number): string {
  if (epoch === undefined) {
    const s = Math.max(0, Math.floor(seconds));
    const d = Math.floor(s / 86400);
    const rest = `${two(Math.floor((s % 86400) / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
    return d > 0 ? `${d} d ${rest}` : rest;
  }
  const t = new Date(epoch + Math.floor(seconds) * 1000);
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()} ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())}`;
}

/** Time of day only, for a log line. */
export function formatClockTime(seconds: number, epoch?: number): string {
  const text = formatClock(seconds, epoch);
  return epoch === undefined ? text : text.slice(text.lastIndexOf(' ') + 1);
}
