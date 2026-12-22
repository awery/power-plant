// Hours in minutes: the plant in time-lapse, where only the slow things (xenon, iodine, decay
// heat, graphite) are hurried and the regulators, the hand on the rods and the rest of the plant
// keep their own pace. Kept apart from the other plant tests because it takes minutes to compute.
import { describe, expect, it } from 'vitest';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { referenceData } from './support/reference';

describe('RBMK plant in time-lapse', () => {
  it('rides out the xenon after a reduction to half power', () => {
    const sim = new RbmkSim({ reference: referenceData() });
    sim.step(60);
    const start = { ...sim.outputs };
    sim.timeLapse = 60;

    // ten minutes at full power: nothing moves
    let worstZone = 0;
    const watch = (seconds: number): void => {
      const until = sim.time + seconds;
      while (sim.time < until - 1) {
        sim.step(Math.min(120, until - sim.time));
        worstZone = Math.max(worstZone, sim.outputs.zoneError!);
        if (sim.protection.scram) throw new Error(`AZ-5 at ${(sim.time / 3600).toFixed(2)} h: ${sim.protection.cause}`);
      }
    };
    watch(600);
    expect(sim.outputs.warp!).toBeGreaterThan(30);
    expect(Math.abs(sim.outputs.margin! - start.margin!)).toBeLessThan(1.5);
    expect(Math.abs(sim.outputs.axialOffset! - start.axialOffset!)).toBeLessThan(0.02);
    expect(Math.abs(sim.outputs.rhoXenon! - start.rhoXenon!)).toBeLessThan(0.05);
    expect(worstZone).toBeLessThan(0.04);

    // down to 50 %, and an hour and a half on: xenon builds up as the iodine made at full power decays into it,
    // rods have to come out to hold the power, and the margin shrinks (25 April 1986: from 31 rods to 13 over six hours)
    sim.setInput('demand', 0.5);
    watch(1.5 * 3600);
    const o = sim.outputs;
    expect(o.neutronPower!).toBeGreaterThan(0.48);
    expect(o.neutronPower!).toBeLessThan(0.52);
    expect(o.rhoXenon! - start.rhoXenon!).toBeLessThan(-0.8);
    expect(o.rhoXenon! - start.rhoXenon!).toBeGreaterThan(-2);
    expect(o.rhoGraphite! - start.rhoGraphite!).toBeLessThan(-1);
    expect(o.margin!).toBeLessThan(start.margin! - 8);
    expect(o.margin!).toBeGreaterThan(8);
    // the hand on the manual rods has kept the regulators in their range and the power's shape in bounds
    expect(worstZone).toBeLessThan(0.15);
    expect(Math.abs(o.axialOffset! - start.axialOffset!)).toBeLessThan(0.2);
    expect(o.peaking!).toBeLessThan(2.2);
    // and the plant has followed: half the steam, both machines on the grid at half load, levels and pressure where they were
    expect(o.steamFlow! / start.steamFlow!).toBeGreaterThan(0.44);
    expect(o.steamFlow! / start.steamFlow!).toBeLessThan(0.58);
    expect(o.gross! / start.gross!).toBeGreaterThan(0.42);
    expect(o.gross! / start.gross!).toBeLessThan(0.58);
    expect(Math.abs(o.level1!)).toBeLessThan(0.08);
    expect(Math.abs(o.drumPressure1! - start.drumPressure1!) / 1e6).toBeLessThan(0.05);
    expect(sim.time).toBeGreaterThan(1.5 * 3600 + 600);
  }, 900_000);
});
