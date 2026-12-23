// `TUNE="..." FROM=<designed core> npm run sim:report -- scripts/quick.report.ts`: the state of
// 01:23 on 26 April by a short cut, for calibration. The day is walked in a few long strides with
// the core alone: at each, the rods and the flux for the power of the hour, then xenon, iodine and
// graphite moved on by the length of the stride. No plant round it, no operator, no regulators:
// what comes out is near enough to what the full history gives (scripts/history.report.ts) to
// sort candidates, in two minutes where that takes an hour, and says what the first metres of a
// scram would be worth there. It cannot say whether the operator's hand keeps the core in balance
// through the day: only the full history can.
//   FILES=a.bin,b.bin   only print what saved plant states hold as the channels' boundary conditions
//   USP=0.4             shortened rods held at this fraction of their travel (otherwise set at 00:28 to keep the division of power)
//   MIND=1              the division of power between top and bottom looked after to the end
//   FINALDEPTH=0.2      experiment: from 00:28 the manual rods still in stand at this fraction of travel
//   AZ=0                skip the played scram at the end
import './tune';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { unpack } from '../src/core/pack';
import { waterEnthalpy, waterTemperature } from '../src/physics/thermal/water';
import { USP } from '../src/plants/rbmk/layout';
import { CORE, LAYERS, NEUTRONICS, OPERATION, RODS } from '../src/plants/rbmk/params';
import { RbmkCore } from '../src/plants/rbmk/sim/core';

const beta = NEUTRONICS.beta;
const NZ = LAYERS;
const read = (file: string): ArrayBuffer => {
  const b = readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const num = (name: string, fallback: number): number => (process.env[name] === undefined ? fallback : Number(process.env[name]));

/** Strides of the day: minutes, power as a fraction of full power over the stride, inlet temperature C, header and drum pressure MPa. */
const FULL = { pIn: 8.11, pOut: 6.86 };
const DAY: { label: string; minutes: number; power: number; inlet: number; pIn: number; pOut: number }[] = [
  { label: '01:06-01:46', minutes: 40, power: 0.94, inlet: 270.8, ...FULL },
  { label: '01:46-02:26', minutes: 40, power: 0.81, inlet: 272.5, ...FULL },
  { label: '02:26-03:06', minutes: 40, power: 0.69, inlet: 274.2, ...FULL },
  { label: '03:06-03:47', minutes: 41, power: 0.56, inlet: 276, ...FULL },
  { label: '03:47-05:20', minutes: 93, power: 0.5, inlet: 276.8, ...FULL },
  { label: '05:20-07:10', minutes: 110, power: 0.5, inlet: 276.8, ...FULL },
  { label: '07:10-10:00', minutes: 170, power: 0.5, inlet: 276.8, ...FULL },
  { label: '10:00-13:00', minutes: 180, power: 0.5, inlet: 276.8, ...FULL },
  { label: '13:00-16:00', minutes: 180, power: 0.5, inlet: 276.8, ...FULL },
  { label: '16:00-19:30', minutes: 210, power: 0.5, inlet: 276.8, ...FULL },
  { label: '19:30-23:10', minutes: 220, power: 0.5, inlet: 276.8, ...FULL },
  { label: '23:10-23:40', minutes: 30, power: 0.42, inlet: 277.5, ...FULL },
  { label: '23:40-00:05', minutes: 25, power: 0.29, inlet: 278.5, ...FULL },
  { label: '00:05-00:28', minutes: 23, power: 0.19, inlet: 279.5, ...FULL },
  { label: '00:28-01:00', minutes: 32, power: num('LOW', 0.03), inlet: 282, pIn: 8.0, pOut: 6.87 },
  { label: '01:00-01:23', minutes: 23.7, power: 0.0625, inlet: num('INLET', 283), pIn: num('PIN', 8.17), pOut: num('POUT', 6.8) },
];

it('quick', () => {
  if (process.env.FILES) {
    for (const f of process.env.FILES.split(',')) {
      const { meta } = unpack(read(f));
      const plant = JSON.parse(String(meta.plant));
      console.log(
        `${f.split('/').slice(-2).join('/')}: ${(Number(meta.power) / 1e6).toFixed(0)} MW, header ${(Number(meta.pIn0) / 1e6).toFixed(3)} MPa, drum ${(Number(meta.pOut0) / 1e6).toFixed(3)} MPa, ` +
          `inlet ${waterTemperature(Number(meta.inletEnthalpy0)).toFixed(1)} / ${waterTemperature(Number(meta.inletEnthalpy1)).toFixed(1)} C, t ${plant.time}`,
      );
    }
    return;
  }
  const core = new RbmkCore();
  const hidden = core as unknown as { xenonRates(power?: Float64Array): void; fissionRate: Float64Array; burnout: Float64Array; heat: Float64Array; deliverHeat(dt: number): void };
  core.load(read(process.env.FROM!));
  const layers = (): string => {
    const layer = new Float64Array(NZ);
    for (let f = 0; f < core.fuelCount; f++) for (let k = 0; k < NZ; k++) layer[k]! += core.fission[f * NZ + k]!;
    const mean = layer.reduce((a, c) => a + c, 0) / NZ;
    return Array.from(layer, (v) => (v / mean).toFixed(2)).join(' ');
  };
  const rodsOut = (): number => {
    let n = 0;
    for (let r = 0; r < core.rods.count; r++) if (core.rods.scrams(r) && core.rods.position[r]! < 0.05) n++;
    return n;
  };
  const metres = (): number => core.rods.equivalentInserted() * CORE.height;
  const t0 = performance.now();
  // The day: xenon, iodine and graphite follow the power of each stride, spread as the power of
  // the reference state is (left to follow its own shape in strides this long, the search runs
  // away along the height, as the core would with nobody minding it).
  const reference = Float64Array.from(core.fission);
  const heat = Float64Array.from(hidden.heat);
  const scaled = new Float64Array(reference.length);
  const target = core.axialOffset();
  const stride = (s: (typeof DAY)[number]): void => {
    for (let m = 0; m < scaled.length; m++) scaled[m] = reference[m]! * s.power;
    hidden.xenonRates(scaled);
    core.xenon.step(s.minutes * 60, hidden.fissionRate, hidden.burnout);
    for (let m = 0; m < heat.length; m++) hidden.heat[m] = heat[m]! * s.power;
    for (let left = s.minutes; left > 0; left -= 10) hidden.deliverHeat(Math.min(10, left) * 60);
  };
  const settle = (s: (typeof DAY)[number], label: string): ReturnType<RbmkCore['solveSteady']> => {
    core.banks.forEach((bank) => {
      bank.inletEnthalpy.fill(waterEnthalpy(s.inlet));
      bank.pIn = s.pIn * 1e6;
      bank.pOut = s.pOut * 1e6;
    });
    const r = core.solveSteady({ power: s.power * CORE.thermalPower, search: 'rods', xenon: 'keep', graphite: 'keep', passes: 80 });
    console.log(`${label}: ${r.converged ? '' : 'NOT SETTLED '}k ${r.k.toFixed(5)} manual ${r.rodsIn.toFixed(1)} margin ${core.margin.toFixed(1)} shortened rods ${shortAt().toFixed(2)} top less bottom ${(core.axialOffset() * 100).toFixed(0)} % | ${layers()}`);
    return r;
  };
  let short = process.env.USP === undefined ? OPERATION.shortRods : Number(process.env.USP);
  const shortAt = (): number => short;
  const setShort = (v: number): void => {
    short = Math.min(1, Math.max(0, v));
    core.rods.setAll(USP, short * RODS.shortTravel);
  };
  /** The operator's hand on the shortened rods: the division of power between top and bottom brought back to what it was at full power, as far as their travel allows. */
  const mind = (s: (typeof DAY)[number], label: string): ReturnType<RbmkCore['solveSteady']> => {
    let r = settle(s, label);
    let slope = 0.6;
    for (let i = 0; i < 6; i++) {
      const off = core.axialOffset() - target;
      if (Math.abs(off) < 0.02 || (off > 0 && short <= 0) || (off < 0 && short >= 1)) break;
      const before = short;
      setShort(short - off / slope);
      r = settle(s, `${label}, shortened rods moved`);
      const moved = core.axialOffset() - target - off;
      if (Math.abs(short - before) > 1e-3 && moved / (short - before) > 0.1) slope = moved / (short - before);
    }
    return r;
  };
  const low = DAY.length - 2;
  DAY.slice(0, low).forEach(stride);
  // an experiment: the rods still in late in the day standing at another depth than the design's
  if (process.env.FINALDEPTH) (OPERATION as { shimDepth: number }).shimDepth = Number(process.env.FINALDEPTH);
  // 00:28: the last moment the division of power was looked after (below a tenth of full power the detectors in the core that show it are out of their range)
  if (process.env.USP === undefined) mind({ ...DAY[low - 1]!, power: 500 / 3200, inlet: 280 }, '00:28');
  else setShort(short);
  DAY.slice(low).forEach(stride);
  // the moment itself
  const last = DAY[DAY.length - 1]!;
  const r = process.env.MIND ? mind(last, '01:23:40') : settle(last, '01:23:40');
  console.log(`\n01:23:40 in ${((performance.now() - t0) / 1000).toFixed(0)} s: ${r.converged ? '' : 'NOT SETTLED '}k ${r.k.toFixed(5)} manual rods ${r.rodsIn.toFixed(1)}; margin ${core.margin.toFixed(1)}; ${metres().toFixed(0)} m of absorber in; ${rodsOut()} rods at the top; xenon ${(core.balance.xenon / beta).toFixed(2)}`);
  console.log(`flow ${(core.coreFlow * 3.6).toFixed(0)} t/h; steam seen by the flux ${(core.meanVoid * 100).toFixed(1)} %; top less bottom ${(core.axialOffset() * 100).toFixed(0)} %`);
  console.log(`power, bottom to top: ${layers()}`);
  const data = core.save(false);
  const k0 = core.multiplication();
  const probe = (change: () => void): number => {
    change();
    const k = core.multiplication();
    core.load(data);
    return (k - k0) / beta;
  };
  const scram = (travel: number): number => probe(() => { for (let q = 0; q < core.rods.count; q++) if (core.rods.scrams(q)) core.rods.position[q] = Math.min(core.rods.travel(q), core.rods.position[q]! + travel); });
  const travels = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
  console.log(`AZ-5 by travel, beta (steam and temperatures held): ${travels.map((x) => `${x} m ${scram(x).toFixed(2)}`).join(', ')}`);
  // the same travel taken apart: what goes into the upper half of the core alone, and what leaves the lower half alone
  const part = (travel: number, upper: boolean): number => {
    const rods = core.rods;
    const n = rods.count * NZ;
    const absorber = new Float64Array(n);
    const water = new Float64Array(n);
    rods.compose();
    for (let q = 0; q < rods.count; q++) {
      const there = rods.scrams(q) ? rods.position[q]! + travel : rods.position[q]!;
      rods.contentAt(q, there, absorber, water);
      for (let k = upper ? NZ / 2 : 0; k < (upper ? NZ : NZ / 2); k++) {
        rods.absorber[q * NZ + k] = absorber[q * NZ + k]!;
        rods.water[q * NZ + k] = water[q * NZ + k]!;
      }
    }
    (core as unknown as { updateCrossSections(): void }).updateCrossSections();
    const k = core.kinetics.solveCriticality({ tolerance: 1e-7, shapeTolerance: 1e-5 }).k;
    core.load(data);
    return (k - k0) / beta;
  };
  console.log(`taken apart, beta: ${[0.75, 1.25, 2].map((x) => `${x} m: upper half ${part(x, true).toFixed(2)}, lower half ${part(x, false).toFixed(2)}`).join('; ')}`);
  console.log(`steam: all channels voided ${probe(() => { core.coolantDensity.fill(36); core.void.fill(1); }).toFixed(2)} beta`);

  if (process.env.AZ === '0') return;
  // the scram played, the core alone: pressures and inlet held as they were
  core.rods.scram = true;
  let t = 0;
  let line = '';
  let next = 0;
  let peak = 0;
  while (t < num('SECONDS', 12) && core.thermalPower < 100 * CORE.thermalPower) {
    const h = Math.min(0.02, core.kinetics.suggestedStep(0.05, 0.02));
    core.step(h);
    t += h;
    peak = Math.max(peak, core.thermalPower);
    if (t >= next - 1e-9) {
      line += ` ${t.toFixed(1)}s ${(core.fissionPower / 1e6).toFixed(0)}MW ${core.reactivityBeta.toFixed(2)}b`;
      next += 0.5;
    }
  }
  console.log(`AZ-5 played:${line}`);
  console.log(`peak ${(peak / 1e6).toFixed(0)} MW at most, after ${t.toFixed(1)} s; rods travelled ${(RODS.speed * t).toFixed(1)} m`);
}, 1_800_000);
