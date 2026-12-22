// `npm run sim:report -- scripts/rbmk.report.ts`: what the RBMK model gives, next to what the plant's documents say.
import { it } from 'vitest';
import { AR, AZ, LAR, RR, USP } from '../src/plants/rbmk/layout';
import { newSaturation, saturationAtP, waterTemperature } from '../src/physics/thermal/water';
import { CIRCUIT, CORE, LAYERS, NEUTRONICS } from '../src/plants/rbmk/params';
import type { RbmkCore } from '../src/plants/rbmk/sim/core';
import { Regulators } from '../src/plants/rbmk/sim/regulators';
import { fastPowerCoefficient, lowPowerState, referenceCore, scramWorth } from '../test/support/reference';

const NZ = LAYERS;
const fmt = (v: number, d = 2): string => v.toFixed(d);
const beta = NEUTRONICS.beta;

export function describeCore(core: RbmkCore, title: string): void {
  const n = core.fuelCount;
  let axial = new Array<number>(NZ).fill(0);
  let fuelMean = 0;
  let fuelMax = 0;
  let graphiteMean = 0;
  let graphiteMax = 0;
  let voidMean = 0;
  for (let f = 0; f < n; f++) {
    for (let k = 0; k < NZ; k++) {
      const m = f * NZ + k;
      axial[k]! += core.heat[m]!;
      fuelMean += core.fuelT[m]!;
      fuelMax = Math.max(fuelMax, core.fuelT[m]!);
      graphiteMean += core.graphiteT[m]!;
      graphiteMax = Math.max(graphiteMax, core.graphiteT[m]!);
      voidMean += core.void[m]!;
    }
  }
  const total = axial.reduce((a, b) => a + b, 0);
  axial = axial.map((v) => (v * NZ) / total);
  // radial shape: mean channel power in rings
  const rings = 8;
  const ring = new Array<number>(rings).fill(0);
  const ringCount = new Array<number>(rings).fill(0);
  const edge = Math.max(...core.layout.radius);
  let exitQ = 0;
  let exitQmax = 0;
  let margin = 99;
  for (let f = 0; f < n; f++) {
    const r = Math.min(rings - 1, Math.floor((core.layout.radius[core.layout.fuel[f]!]! / edge) * rings));
    ring[r]! += core.channelPower[f]!;
    ringCount[r]!++;
    const bank = core.banks[core.layout.loop[f]!]!;
    const j = core.layout.bankIndex[f]!;
    exitQ += bank.exitQuality[j]! * bank.flowOut[j]!;
    exitQmax = Math.max(exitQmax, bank.exitQuality[j]!);
    margin = Math.min(margin, bank.dryoutMargin[j]!);
  }
  const mean = core.thermalPower / n;
  const b = core.balance;
  console.log(`\n== ${title}`);
  console.log(`power ${fmt(core.thermalPower / 1e6, 0)} MW (fission ${fmt(core.fissionPower / 1e6, 0)}, decay ${fmt(core.decayPower / 1e6, 0)}); reactivity ${fmt((core.kinetics.reactivity / beta) * 100, 3)} cents; generation time ${fmt(core.kinetics.generation * 1e3, 3)} ms`);
  console.log(`channel power: mean ${fmt(mean / 1e6)} MW, peak ${fmt(core.peakChannelPower / 1e6)} MW (x${fmt(core.peakChannelPower / mean)})`);
  console.log(`radial (ring means / core mean): ${ring.map((v, i) => fmt(v / ringCount[i]! / mean)).join(' ')}`);
  console.log(`axial, bottom to top: ${axial.map((v) => fmt(v)).join(' ')}`);
  console.log(`flow ${fmt(core.coreFlow * 3.6, 0)} t/h; steam ${fmt(core.steamFlow * 3.6, 0)} t/h; exit quality mean ${fmt((exitQ / core.coreFlow) * 100, 1)} %, max ${fmt(exitQmax * 100, 1)} %; least dry-out margin ${fmt(margin)}`);
  console.log(`void: mean ${fmt((voidMean / (n * NZ)) * 100, 1)} %, as the flux sees it ${fmt(core.meanVoid * 100, 1)} %; core bottom pressure ${fmt(core.banks[0].pBottom / 1e6)} MPa`);
  console.log(`fuel: mean ${fmt(fuelMean / (n * NZ), 0)} C, hottest node ${fmt(fuelMax, 0)} C; graphite: mean ${fmt(graphiteMean / (n * NZ), 0)} C, hottest ${fmt(graphiteMax, 0)} C`);
  console.log(`reactivity held (beta): rods ${fmt(b.rods / beta)}, xenon ${fmt(b.xenon / beta)}, steam ${fmt(b.steam / beta)}, fuel temperature ${fmt(b.fuel / beta)}, graphite ${fmt(b.graphite / beta)}`);
  let manual = 0;
  for (const r of core.rods.ofKind(RR)) manual += core.rods.inserted(r);
  console.log(`rods: ${fmt(manual, 1)} manual rods' worth of travel in; absorber in the core ${fmt(core.rods.equivalentInserted(), 1)} rod-lengths; operating reactivity margin ${fmt(core.margin, 1)} rods`);
}

/** `SECTION=scram npm run sim:report -- scripts/rbmk.report.ts` prints one part only: rods, effects, coefficient, time, regulators, scram or shape. */
const section = (name: string): boolean => !process.env.SECTION || process.env.SECTION === name;

const pcm = (k: number): string => `${fmt((k - 1) * 100, 3)} % (${fmt((k - 1) / beta, 2)} beta)`;

it('RBMK reference core', () => {
  let t0 = performance.now();
  const { core, data, k, drift, sameParams } = referenceCore();
  console.log(`loaded in ${fmt(performance.now() - t0, 0)} ms: k as found ${k.toFixed(6)}, largest node power change ${fmt(drift * 100, 2)} % of the mean, same figures as saved: ${sameParams}`);
  describeCore(core, 'full power, equilibrium xenon');
  console.log(`targets: flow ${fmt(CIRCUIT.coreFlow * 3.6, 0)} t/h, steam ${fmt(CIRCUIT.steamFlow * 3.6, 0)} t/h, exit quality ${fmt(CIRCUIT.exitQuality * 100, 1)} %, channel peak x1.48, axial peak 1.3 to 1.4, hottest graphite 700 C, margin 26 to 30 rods`);
  const NZc = NZ;
  const reload = (): void => void core.load(data);
  const probe = (change: () => void): number => {
    change();
    const v = core.multiplication();
    reload();
    return v;
  };

  if (section('rods')) {
    console.log('\n== what the rods are worth (everything else held)');
    const manual = core.manualRodsIn;
    const kMore = probe(() => core.setManualRods(manual + 5));
    const kLess = probe(() => core.setManualRods(manual - 5));
    console.log(`one manual rod's worth of travel, near the reference: ${fmt(((kLess - kMore) / 10) * 1e5, 1)} pcm (published: one standard rod about 50 pcm)`);
    console.log(`all rods withdrawn: ${pcm(probe(() => core.rods.setAll(-1, 0)))} for a margin of ${fmt(core.margin, 1)} rods (the 1986 history suggests about 3 % for 30 rods)`);
    console.log(`manual rods withdrawn, the rest as they are: ${pcm(probe(() => core.setManualRods(0)))}`);
    console.log(`all manual rods in: ${pcm(probe(() => core.setManualRods(139)))} (published: manual rods 7.5 %)`);
    console.log(`everything in but the shortened rods (AZ-5): ${pcm(probe(() => { for (const kind of [RR, AR, LAR, AZ]) core.rods.setAll(kind, 99); }))} (published: all rods at least 10.5 %)`);
    console.log(`emergency rods alone: ${pcm(probe(() => core.rods.setAll(AZ, 99)))}; shortened rods fully in: ${pcm(probe(() => core.rods.setAll(USP, 99)))}; out: ${pcm(probe(() => core.rods.setAll(USP, 0)))}`);
  }

  if (section('effects')) {
    console.log('\n== what each effect is worth (everything else held)');
    const nodes = core.fuelCount * NZc;
    console.log(`all the water in the channels turned to steam: ${pcm(probe(() => { core.coolantDensity.fill(36); core.void.fill(1); }))} (published: +4 to 5 beta in all from cold water; here from the working point)`);
    console.log(`no steam at all (water at 270 C): ${pcm(probe(() => { core.coolantDensity.fill(770); core.void.fill(0); }))}`);
    console.log(`fuel 100 C hotter: ${fmt(((probe(() => { for (let m = 0; m < nodes; m++) core.fuelT[m]! += 100; }) - 1) / 100) * 1e5, 2)} pcm/C (published -1.2)`);
    console.log(`graphite 100 C hotter: ${fmt(((probe(() => { for (let m = 0; m < nodes; m++) core.graphiteT[m]! += 100; }) - 1) / 100) * 1e5, 2)} pcm/C (published +6)`);
    console.log(`no xenon: ${pcm(probe(() => core.xenon.xenon.fill(0)))} (published 2.1 to 3.0 %)`);
    console.log(`no water in the control channels: ${pcm(probe(() => { core.controlWater = 0; }))} (published for the RBMK-1500: up to 4 to 5 beta)`);
  }

  if (section('coefficient')) {
    console.log('\n== fast power coefficient (xenon and graphite as at full power; steam and fuel temperature following; inlet water as in steady running at each power)');
    const rows: string[] = [];
    for (const level of [1, 0.75, 0.5, 0.3, 0.2, 0.1, 0.06]) {
      const c = fastPowerCoefficient(core, level);
      rows.push(
        `${fmt(level * 100, 0).padStart(4)} %: ${fmt(c.coefficient * 1e6, 2).padStart(6)} e-6 per MW (${fmt((c.coefficient / beta) * 1e4, 2)} e-4 beta/MW)  ` +
          `margin ${fmt(c.margin, 1)} rods, steam as the flux sees it ${fmt(c.voidSeen * 100, 1)} %, inlet ${fmt(waterTemperature(c.inlet), 1)} C${c.settled ? '' : '  [not settled]'}`,
      );
      reload();
    }
    console.log(rows.join('\n'));
    console.log('published: -0.5 e-6 per MW at full power; positive below about 20 % of full power');
  }

  if (section('time')) {
    console.log('\n== in time: left alone for 30 s, then AZ-5');
    const run = (seconds: number, every: number, label: string): void => {
      const rows: string[] = [];
      let t = 0;
      let next = 0;
      let steps = 0;
      const w0 = performance.now();
      const shapes0 = core.kinetics.shapeSolves;
      while (t < seconds - 1e-9) {
        if (t >= next - 1e-9) {
          rows.push(`${fmt(t, 1).padStart(5)} s  reactivity ${fmt(core.reactivityBeta, 3).padStart(7)} beta  power ${fmt(core.fissionPower / 1e6, 0).padStart(5)} MW  margin ${fmt((core.updateBalance(), core.margin), 1)}`);
          next += every;
        }
        const dt = Math.min(0.05, core.kinetics.suggestedStep(0.05, 0.05));
        core.step(dt);
        t += dt;
        steps++;
      }
      rows.push(`${fmt(t, 1).padStart(5)} s  reactivity ${fmt(core.reactivityBeta, 3).padStart(7)} beta  power ${fmt(core.fissionPower / 1e6, 0).padStart(5)} MW`);
      console.log(`${label}: ${steps} steps, ${core.kinetics.shapeSolves - shapes0} shape solves, ${fmt((performance.now() - w0) / seconds, 0)} ms of computing per second simulated\n${rows.join('\n')}`);
    };
    run(30, 10, 'left alone');
    core.rods.scram = true;
    run(20, 1, 'AZ-5 from the reference state');
    core.rods.scram = false;
    reload();
  }

  if (section('regulators')) {
    console.log('\n== the regulators, after two manual rods on one side are pulled half a metre');
    const regulators = new Regulators(core);
    const lat = core.layout.lattice;
    /** How far the centre of the power has moved from the middle of the core, m. */
    const offCentre = (): number => {
      let sx = 0;
      let sy = 0;
      let s = 0;
      for (let f = 0; f < core.fuelCount; f++) {
        const c = core.layout.fuel[f]!;
        const p = core.channelPower[f]!;
        sx += p * lat.x(c);
        sy += p * lat.y(c);
        s += p;
      }
      return Math.hypot(sx / s, sy / s);
    };
    const run = (from: number, to: number, label: string): number => {
      let t = from;
      let low = Infinity;
      let high = 0;
      let worstZone = 0;
      while (t < to - 1e-9) {
        const dt = Math.min(0.05, core.kinetics.suggestedStep(0.05, 0.05));
        regulators.step(dt);
        core.step(dt);
        t += dt;
        low = Math.min(low, core.fissionPower);
        high = Math.max(high, core.fissionPower);
      }
      regulators.step(0);
      for (const e of regulators.zoneError) worstZone = Math.max(worstZone, Math.abs(e));
      const where = regulators.activeRods().map((r) => fmt(core.rods.position[r]!, 2)).join(' ');
      console.log(
        `${label}, ${from} to ${to} s: power ${fmt(core.fissionPower / 1e6, 0)} MW (between ${fmt(low / 1e6, 0)} and ${fmt(high / 1e6, 0)}), setpoint ${fmt(regulators.setpoint * 3200, 0)}; ` +
          `zones within ${fmt(worstZone * 100, 1)} %, centre of power ${fmt(offCentre(), 2)} m off, channel peak x${fmt(core.peakChannelPower / (core.thermalPower / core.fuelCount))}` +
          (where ? `; its rods at ${where} m${regulators.atLimit ? ' (at a limit)' : ''}` : ''),
      );
      return offCentre();
    };
    const disturb = (): void => {
      let moved = 0;
      for (const r of core.sequence) {
        if (moved < 2 && core.rods.position[r]! > 1 && lat.x(core.rods.column[r]!) > 1) {
          core.rods.position[r]! -= 0.5;
          moved++;
        }
      }
      core.rods.compose();
    };
    reload();
    regulators.engage('manual');
    disturb();
    run(0, 15, 'no regulator');
    reload();
    regulators.engage('LAR');
    disturb();
    run(0, 60, 'LAR');
    regulators.demand = 0.9;
    run(60, 120, 'LAR, 90 % asked for');
    reload();
    regulators.engage('AR-1');
    disturb();
    const early = run(0, 60, 'AR-1');
    const late = run(60, 240, 'AR-1');
    console.log(
      `with the total held and the shape left alone, the lopsidedness grows e-fold in ${fmt(180 / Math.log(late / early) / 60, 1)} min ` +
        '(published: at a steam effect of about +5 beta the first azimuthal harmonic develops in about 3 min)',
    );
    reload();
  }

  if (section('scram')) {
    console.log('\n== the first metres of a scram, from states with few rods in (200 MW, xenon lying where the power was, water entering 3 C below boiling)');
    const sat = saturationAtP(CIRCUIT.drumPressure, newSaturation());
    const scramCurve = (state: ArrayBuffer): string => [0.5, 1.0, 1.25, 2.0, 3.0, 5.0, 7.2].map((travel) => `${travel} m ${fmt(scramWorth(core, state, travel) / beta, 2)}`).join('; ');
    console.log(`for comparison, from the reference state, beta: ${scramCurve(data)}`);
    for (const c of [
      { rods: 20, depth: 2.0, redesigned: false },
      { rods: 60, depth: 2.0, redesigned: false },
      { rods: 60, depth: 3.0, redesigned: false },
      { rods: 60, depth: 3.0, redesigned: true },
    ]) {
      reload();
      core.rods.design.noWaterColumn = c.redesigned;
      core.rods.composeWithdrawn();
      lowPowerState(core, c.rods, c.depth, sat.t - 3);
      const r = core.solveSteady({ power: 200e6, search: 'scale', xenon: 'keep', graphite: 'equilibrium', passes: 25 });
      const axial = new Array<number>(NZc).fill(0);
      for (let f = 0; f < core.fuelCount; f++) for (let j = 0; j < NZc; j++) axial[j]! += core.fission[f * NZc + j]!;
      const total = axial.reduce((a, b) => a + b, 0);
      console.log(
        `${c.rods} manual rods ${c.depth} m in${c.redesigned ? ', rods redesigned (no water column under the displacer)' : ''}: margin ${fmt(core.margin, 1)} rods, k ${r.k.toFixed(4)}\n` +
          `   axial, bottom to top: ${axial.map((v) => fmt((v * NZc) / total)).join(' ')}\n   scram rods travelling, beta: ${scramCurve(core.save())}`,
      );
      core.rods.design.noWaterColumn = false;
      core.rods.composeWithdrawn();
    }
    console.log('published: with the field towards the bottom the first metres add reactivity (found in 1983); calculated for the accident state, up to about +1 beta');
    reload();
  }

  if (section('shape')) {
    console.log('\n== how firmly the core holds its shape');
    const kin = core.kinetics;
    const lat = core.layout.lattice;
    const fundamental = Float64Array.from(kin.shape);
    const guess = (f: (c: number, layer: number) => number): Float64Array => {
      const g = new Float64Array(lat.n);
      for (let c = 0; c < lat.columns; c++) for (let j = 0; j < NZc; j++) g[c * NZc + j] = fundamental[c * NZc + j]! * f(c, j);
      return g;
    };
    const k0 = kin.criticality.quotient(kin.sigA, kin.nuSigF, fundamental);
    t0 = performance.now();
    const ax = guess((c) => lat.x(c));
    const rx = kin.criticality.harmonic(kin.sigA, kin.nuSigF, [fundamental], k0, ax);
    const ay = guess((c) => lat.y(c));
    const ry = kin.criticality.harmonic(kin.sigA, kin.nuSigF, [fundamental, ax], k0, ay);
    const az = guess((_c, j) => j - (NZc - 1) / 2);
    const rz = kin.criticality.harmonic(kin.sigA, kin.nuSigF, [fundamental, ax, ay], k0, az, { maxPasses: 12 });
    const below = (r: { k: number }): string => `${fmt((1 / r.k - 1 / k0) * 1000, 1)} mk`;
    console.log(`first azimuthal shapes lie ${below(rx)} and ${below(ry)} below critical (${rx.passes} and ${ry.passes} passes; published 6 to 7.5 mk)`);
    console.log(`first axial shape, roughly: ${below(rz)} (published 25 mk); ${fmt(performance.now() - t0, 0)} ms`);
  }
});
