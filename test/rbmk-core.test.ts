// The RBMK core: layout, rods, the reference state, the reactivity effects, regulators.
// Bounds are the published ranges (see params.ts for the sources), a little widened.
import { beforeAll, describe, expect, it } from 'vitest';
import { pack, unpack } from '../src/core/pack';
import { saturationTemperature } from '../src/physics/thermal/water';
import { AR, AZ, DETECTOR, FUEL, LAR, RR, USP } from '../src/plants/rbmk/layout';
import { CIRCUIT, CORE, LAYERS, NEUTRONICS, PROVISIONAL, RODS } from '../src/plants/rbmk/params';
import type { RbmkCore } from '../src/plants/rbmk/sim/core';
import { Regulators } from '../src/plants/rbmk/sim/regulators';
import { fastPowerCoefficient, lowPowerState, referenceCore, scramWorth } from './support/reference';

const beta = NEUTRONICS.beta;
const NZ = LAYERS;
const STALE = 'public/rbmk/reference.bin does not belong to the figures now in params.ts: run `npm run build:states`';

let core: RbmkCore;
let data: ArrayBuffer;
let found: { k: number; drift: number; sameParams: boolean };

beforeAll(() => {
  const r = referenceCore();
  core = r.core;
  data = r.data;
  found = r;
}, 60_000);

const reload = (): void => void core.load(data);

/** k of the core with a change made and nothing answering it; the core is then put back. */
function probe(change: () => void): number {
  change();
  const k = core.multiplication();
  reload();
  return k;
}

/** Run the core in time with its regulators. */
function run(seconds: number, regulators?: Regulators, each?: (t: number) => void): void {
  let t = 0;
  while (t < seconds - 1e-9) {
    const dt = Math.min(0.05, core.kinetics.suggestedStep(0.05, 0.05));
    regulators?.step(dt);
    core.step(dt);
    t += dt;
    each?.(t);
  }
  regulators?.step(0);
}

/** Two manual rods on one side pulled half a metre: a little reactivity, off centre. */
function disturb(): void {
  let moved = 0;
  for (const r of core.sequence) {
    if (moved < 2 && core.rods.position[r]! > 1 && core.layout.lattice.x(core.rods.column[r]!) > 1) {
      core.rods.position[r]! -= 0.5;
      moved++;
    }
  }
  core.rods.compose();
}

const worst = (values: ArrayLike<number>): number => {
  let w = 0;
  for (let i = 0; i < values.length; i++) w = Math.max(w, Math.abs(values[i]!));
  return w;
};

describe('RBMK figures', () => {
  it('has no figure left unchecked against the sources', () => {
    expect(PROVISIONAL).toEqual([]);
  });

  it('packs and unpacks a saved state', () => {
    const buffer = pack('test', { a: 1.5, b: 'two' }, { x: [1, 2, 3], y: new Float64Array([0.25, -4]) });
    const back = unpack(buffer);
    expect(back.kind).toBe('test');
    expect(back.meta).toEqual({ a: 1.5, b: 'two' });
    expect(Array.from(back.sections.x!)).toEqual([1, 2, 3]);
    expect(Array.from(back.sections.y!)).toEqual([0.25, -4]);
    expect(() => unpack(new ArrayBuffer(16))).toThrow();
  });
});

describe('RBMK core layout', () => {
  it('has the channels and rods of an RBMK-1000', () => {
    const layout = core.layout;
    const count = (kind: number): number => layout.kind.reduce((n, k) => n + (k === kind ? 1 : 0), 0);
    expect(layout.lattice.columns).toBe(1884);
    expect(count(FUEL)).toBe(CORE.fuelChannels);
    expect(CORE.fuelChannels).toBe(1661);
    expect(layout.rods.length).toBe(211);
    expect(count(RR)).toBe(139);
    expect(count(AR)).toBe(12);
    expect(count(LAR)).toBe(12);
    expect(count(AZ)).toBe(24);
    expect(count(USP)).toBe(24);
    expect(count(DETECTOR)).toBe(12);
    for (const group of [1, 2, 3]) expect(core.rods.ofKind(AR, group).length).toBe(4);
    for (let zone = 1; zone <= 12; zone++) expect(core.rods.ofKind(LAR, zone).length).toBe(1);
    expect(new Set(layout.rods.map((r) => r.column)).size).toBe(211);
    expect(new Set(layout.rods.map((r) => r.label)).size).toBe(211);
  });

  it('feeds half the fuel channels from each circulation loop', () => {
    const [a, b] = core.layout.loopChannels;
    expect(a.length + b.length).toBe(1661);
    expect(Math.abs(a.length - b.length)).toBeLessThan(40);
  });

  it('builds a manual rod with water under its displacer, and a redesigned one without', () => {
    const rods = core.rods;
    const r = rods.ofKind(RR)[0]!;
    const dz = CORE.height / NZ;
    const waterBelow = (): number => {
      // metres of water in the channel below the first node that has none
      let depth = 0;
      for (let k = 0; k < NZ; k++) {
        const w = rods.water[r * NZ + k]!;
        depth += w * dz;
        if (w < 1e-9) break;
      }
      return depth;
    };
    const absorber = (): number => {
      let length = 0;
      for (let k = 0; k < NZ; k++) length += rods.absorber[r * NZ + k]! * dz;
      return length;
    };
    const column = RODS.travel - RODS.link - RODS.displacer;
    rods.position[r] = 0;
    rods.compose();
    expect(waterBelow()).toBeCloseTo(column, 6);
    expect(column).toBeCloseTo(1.25, 6);
    expect(absorber()).toBe(0);
    // the first 1.25 m of travel push that water out with graphite before any absorber has gone far
    rods.position[r] = 1.25;
    rods.compose();
    expect(waterBelow()).toBeCloseTo(0, 6);
    expect(absorber()).toBeCloseTo(1.25 - RODS.parked, 6);
    rods.position[r] = RODS.travel;
    rods.compose();
    expect(absorber()).toBeCloseTo(Math.min(RODS.absorber, CORE.height), 6);
    rods.design.noWaterColumn = true;
    rods.position[r] = 0;
    rods.compose();
    expect(waterBelow()).toBeCloseTo(0, 6);
    rods.design.noWaterColumn = false;
    reload();
  });
});

describe('RBMK reference core: full power, xenon in balance', () => {
  it('loads from the saved state, critical and settled', () => {
    expect(found.sameParams, STALE).toBe(true);
    expect(Math.abs(found.k - 1)).toBeLessThan(2e-4);
    expect(found.drift).toBeLessThan(0.01);
  });

  it('runs at the design operating point', () => {
    reload();
    expect(core.fissionPower / 1e6).toBeCloseTo(3200, 0);
    expect(core.coreFlow * 3.6).toBeGreaterThan(37_600 * 0.99);
    expect(core.coreFlow * 3.6).toBeLessThan(37_600 * 1.01);
    expect(core.steamFlow * 3.6).toBeGreaterThan(5_400);
    expect(core.steamFlow * 3.6).toBeLessThan(5_900);
    const peak = core.peakChannelPower / (core.thermalPower / core.fuelCount);
    expect(peak).toBeGreaterThan(1.3);
    expect(peak).toBeLessThan(1.6);
    // the regulations asked for a margin of 26 to 30 rods at rated power
    expect(core.margin).toBeGreaterThan(26);
    expect(core.margin).toBeLessThan(32);
    let hottestGraphite = 0;
    let hottestFuel = 0;
    for (let m = 0; m < core.fuelCount * NZ; m++) {
      hottestGraphite = Math.max(hottestGraphite, core.graphiteT[m]!);
      hottestFuel = Math.max(hottestFuel, core.fuelT[m]!);
    }
    // (the design limit for the graphite was 750 C: with the burn-up as fitted to April 1986, the model's hottest block stands some way above it)
    expect(hottestGraphite).toBeLessThan(830);
    expect(hottestFuel).toBeLessThan(1300);
    const b = core.balance;
    expect(b.rods).toBeLessThan(0);
    expect(b.xenon).toBeLessThan(0);
    expect(b.fuel).toBeLessThan(0);
    expect(b.steam).toBeGreaterThan(0);
    expect(b.graphite).toBeGreaterThan(0);
  });

  it('has its power in two low humps along the height, and flat across the plateau', () => {
    reload();
    const axial = new Array<number>(NZ).fill(0);
    for (let f = 0; f < core.fuelCount; f++) for (let k = 0; k < NZ; k++) axial[k]! += core.fission[f * NZ + k]!;
    const mean = axial.reduce((a, b) => a + b, 0) / NZ;
    const top = Math.max(...axial) / mean;
    expect(top).toBeGreaterThan(1.1);
    expect(top).toBeLessThan(1.45);
    // a burnt core: the middle of the height is the poorest part, and stands a little below the two humps either side of it;
    // the two ends, where neutrons leak out, below those
    const middle = Math.min(...axial.slice(5, 9)) / mean;
    const lower = Math.max(...axial.slice(0, 5)) / mean;
    const upper = Math.max(...axial.slice(9)) / mean;
    expect(middle).toBeLessThan(Math.min(lower, upper));
    expect(middle).toBeGreaterThan(0.8);
    expect(axial[0]! / mean).toBeLessThan(0.95);
    expect(axial[NZ - 1]! / mean).toBeLessThan(0.95);
    expect(axial[0]! / mean).toBeLessThan(lower);
    expect(axial[NZ - 1]! / mean).toBeLessThan(upper);
    // across the plateau (out to 0.62 of the radius) the mean power of a ring of channels hardly changes;
    // channel by channel it does, fresh fuel standing next to old
    const sum = [0, 0, 0];
    const count = [0, 0, 0];
    for (let f = 0; f < core.fuelCount; f++) {
      const band = Math.floor(core.layout.radius[core.layout.fuel[f]!]! / 1.2);
      if (band > 2) continue;
      sum[band]! += core.channelPower[f]!;
      count[band]!++;
    }
    const rings = sum.map((v, i) => v / count[i]!);
    expect(Math.max(...rings) / Math.min(...rings)).toBeLessThan(1.1);
  });

  it('saves and loads itself', () => {
    reload();
    const saved = core.save();
    core.setManualRods(60);
    core.xenon.xenon.fill(0);
    const back = core.load(saved);
    expect(back.sameParams).toBe(true);
    expect(Math.abs(back.k - 1)).toBeLessThan(2e-4);
    expect(back.drift).toBeLessThan(0.01);
    expect(core.fissionPower / 1e6).toBeCloseTo(3200, 0);
  });
});

describe('RBMK reactivity effects, against the published figures', () => {
  it('gains reactivity when water turns to steam, loses it when the fuel heats, gains it when the graphite heats', () => {
    reload();
    const nodes = core.fuelCount * NZ;
    const voided = (probe(() => (core.coolantDensity.fill(36), core.void.fill(1))) - 1) / beta;
    const flooded = (probe(() => (core.coolantDensity.fill(770), core.void.fill(0))) - 1) / beta;
    // from water throughout to steam throughout: 4 to 5 beta for the core of 1986
    expect(voided).toBeGreaterThan(2.5);
    expect(flooded).toBeLessThan(-1);
    expect(voided - flooded).toBeGreaterThan(4);
    expect(voided - flooded).toBeLessThan(5.6);
    const doppler = ((probe(() => { for (let m = 0; m < nodes; m++) core.fuelT[m]! += 100; }) - 1) / 100) * 1e5;
    expect(doppler).toBeGreaterThan(-1.4);
    expect(doppler).toBeLessThan(-1.0);
    const graphite = ((probe(() => { for (let m = 0; m < nodes; m++) core.graphiteT[m]! += 100; }) - 1) / 100) * 1e5;
    expect(graphite).toBeGreaterThan(5);
    expect(graphite).toBeLessThan(7);
  }, 60_000);

  it('holds 2 to 3 % in xenon, and 4 to 5 beta in the water of its control channels', () => {
    reload();
    const xenon = probe(() => core.xenon.xenon.fill(0)) - 1;
    expect(xenon).toBeGreaterThan(0.021);
    expect(xenon).toBeLessThan(0.03);
    const water = (probe(() => { core.controlWater = 0; }) - 1) / beta;
    expect(water).toBeGreaterThan(3.5);
    expect(water).toBeLessThan(5.5);
  }, 60_000);

  it('has rods worth what the plant\'s were', () => {
    reload();
    const out = probe(() => core.rods.setAll(-1, 0)) - 1;
    const manualIn = probe(() => core.setManualRods(139)) - 1;
    const manualOut = probe(() => core.setManualRods(0)) - 1;
    const scrammed = probe(() => { for (const kind of [RR, AR, LAR, AZ]) core.rods.setAll(kind, 99); }) - 1;
    // the margin is what the rods in the core hold: about 1 % for ten rods
    expect(out).toBeGreaterThan(0.025);
    expect(out).toBeLessThan(0.045);
    // published: manual rods 7.5 % from all out to all in; everything at least 10.5 % (the model's whole protection: some 9 %)
    expect(manualOut - manualIn).toBeGreaterThan(0.065);
    expect(manualOut - manualIn).toBeLessThan(0.09);
    expect(out - scrammed).toBeGreaterThan(0.085);
  }, 60_000);

  it('has a power coefficient that is negative at full power and positive at low power', () => {
    reload();
    const full = fastPowerCoefficient(core, 1);
    reload();
    const low = fastPowerCoefficient(core, 0.2);
    reload();
    expect(full.settled && low.settled).toBe(true);
    // published: -0.5e-6 per MW at the working point, "negative and near zero"; positive below about 20 %
    expect(full.coefficient).toBeLessThan(0);
    expect(full.coefficient).toBeGreaterThan(-1e-6);
    expect(low.coefficient).toBeGreaterThan(0.3e-6);
  }, 180_000);
});

describe('RBMK emergency protection (AZ-5)', () => {
  it('takes reactivity out all the way from the reference state', () => {
    let last = 0;
    for (const travel of [0.5, 1.25, 3, RODS.travel]) {
      const worth = scramWorth(core, data, travel) / beta;
      expect(worth).toBeLessThan(last);
      last = worth;
    }
    expect(last).toBeLessThan(-10);
  }, 60_000);

  it('shuts the reference core down in time', () => {
    reload();
    core.rods.scram = true;
    const seen: number[] = [];
    let next = 1;
    run(4, undefined, (t) => {
      if (t >= next - 1e-9) {
        seen.push(core.reactivityBeta);
        next += 1;
      }
    });
    expect(seen.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeLessThan(seen[i - 1]!);
    expect(seen[0]!).toBeLessThan(-0.3);
    expect(core.fissionPower).toBeLessThan(0.25 * CORE.thermalPower);
    reload();
  }, 60_000);

  it('adds reactivity over its first metres when few rods are in and the flux sits low, and not with redesigned rods', () => {
    const nearBoiling = saturationTemperature(CIRCUIT.drumPressure) - 3;
    const lowState = (redesigned: boolean): { state: ArrayBuffer; bottomShare: number; margin: number } => {
      reload();
      core.rods.design.noWaterColumn = redesigned;
      core.rods.composeWithdrawn();
      lowPowerState(core, 60, 3, nearBoiling);
      core.solveSteady({ power: 200e6, search: 'scale', xenon: 'keep', graphite: 'equilibrium', passes: 25 });
      let bottom = 0;
      let all = 0;
      for (let f = 0; f < core.fuelCount; f++) {
        for (let k = 0; k < NZ; k++) {
          const p = core.fission[f * NZ + k]!;
          all += p;
          if (k < NZ / 2) bottom += p;
        }
      }
      return { state: core.save(), bottomShare: bottom / all, margin: core.margin };
    };
    const asBuilt = lowState(false);
    expect(asBuilt.bottomShare).toBeGreaterThan(0.6);
    expect(asBuilt.margin).toBeLessThan(15);
    // what the console's "AZ-5 at first" figure makes of it, from the flux as it stands, before anything moves
    const foreseen = core.scramPreview(1.25) / beta;
    // the regulations of 1986 forbade running below 15 rods; here is why
    const first = scramWorth(core, asBuilt.state, 1.25) / beta;
    expect(first).toBeGreaterThan(0.3);
    expect(scramWorth(core, asBuilt.state, RODS.travel) / beta).toBeLessThan(-8);
    // the figure is a first-order one: right in sign and in size, not to the decimal
    console.log(`AZ-5, first 1.25 m, as built: foreseen ${foreseen.toFixed(2)} beta, found ${first.toFixed(2)} beta`);
    expect(foreseen).toBeGreaterThan(0.4 * first);
    expect(foreseen).toBeLessThan(2.5 * first);

    const redesigned = lowState(true);
    const foreseenRedesigned = core.scramPreview(1.25) / beta;
    const firstRedesigned = scramWorth(core, redesigned.state, 1.25) / beta;
    console.log(`AZ-5, first 1.25 m, redesigned rods: foreseen ${foreseenRedesigned.toFixed(2)} beta, found ${firstRedesigned.toFixed(2)} beta`);
    expect(firstRedesigned).toBeLessThan(-0.3);
    expect(foreseenRedesigned).toBeLessThan(0.4 * firstRedesigned);
    expect(foreseenRedesigned).toBeGreaterThan(2.5 * firstRedesigned);
    core.rods.design.noWaterColumn = false;
    core.rods.composeWithdrawn();
    reload();
  }, 240_000);
});

describe('RBMK core in time', () => {
  it('holds full power under its local regulators, fast enough to run live', () => {
    reload();
    const regulators = new Regulators(core);
    regulators.engage('LAR');
    const started = performance.now();
    let low = Infinity;
    let high = 0;
    run(20, regulators, () => {
      low = Math.min(low, core.fissionPower);
      high = Math.max(high, core.fissionPower);
    });
    const costPerSecond = (performance.now() - started) / 20;
    expect(low).toBeGreaterThan(0.99 * CORE.thermalPower);
    expect(high).toBeLessThan(1.01 * CORE.thermalPower);
    expect(worst(regulators.zoneError)).toBeLessThan(0.02);
    // ms of computing per simulated second, on one thread: must leave room in a frame
    expect(costPerSecond).toBeLessThan(600);
  }, 120_000);

  it('local regulators bring back both the power and its shape after rods are moved', () => {
    reload();
    const regulators = new Regulators(core);
    regulators.engage('LAR');
    disturb();
    run(40, regulators);
    expect(Math.abs(regulators.error)).toBeLessThan(0.01);
    expect(worst(regulators.zoneError)).toBeLessThan(0.025);
    expect(regulators.atLimit).toBe(false);
    // and they follow the setpoint down
    regulators.demand = 0.95;
    run(30, regulators);
    expect(regulators.setpoint).toBeCloseTo(0.95, 6);
    expect(Math.abs(core.fissionPower / CORE.thermalPower - 0.95)).toBeLessThan(0.01);
  }, 120_000);

  it('the automatic regulator holds the total power but not its shape', () => {
    reload();
    const regulators = new Regulators(core);
    regulators.engage('AR-1');
    disturb();
    run(20, regulators);
    const early = worst(regulators.zoneError);
    run(40, regulators);
    expect(Math.abs(regulators.error)).toBeLessThan(0.015);
    // left to itself the lopsidedness grows: the reason the plant had local regulators
    expect(worst(regulators.zoneError)).toBeGreaterThan(early);
    expect(worst(regulators.zoneError)).toBeGreaterThan(0.1);
    reload();
  }, 120_000);
});
