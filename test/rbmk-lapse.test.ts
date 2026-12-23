// Hours in minutes: the plant in time-lapse, where only the slow things (xenon, iodine, decay
// heat, graphite) are hurried and the regulators, the hand on the rods and the rest of the plant
// keep their own pace. Here the way down to half power, as the procedure has it; the way back up
// is in rbmk-lapse-up.test.ts. Kept apart from the other plant tests because they take minutes.
import { describe, expect, it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import { CHECKLISTS } from '../src/plants/rbmk/checklists';
import { LONG, plantAtFullPower, run } from './support/plant';

const HOUR = 3600;

describe('RBMK plant in time-lapse', () => {
  it('holds still at full power: ten minutes in ten seconds, and nothing has moved', () => {
    const sim = plantAtFullPower();
    run(sim, 10);
    const start = { ...sim.outputs };
    sim.timeLapse = 60;
    let worstZone = 0;
    const said = run(sim, 600, (s) => (worstZone = Math.max(worstZone, s.outputs.zoneError!)), 60);
    const o = sim.outputs;
    expect(said).toEqual([]);
    expect(o.warp!).toBeGreaterThan(30);
    expect(Math.abs(o.neutronPower! - start.neutronPower!)).toBeLessThan(0.01);
    expect(Math.abs(o.margin! - start.margin!)).toBeLessThan(1.5);
    expect(Math.abs(o.axialOffset! - start.axialOffset!)).toBeLessThan(0.02);
    expect(Math.abs(o.rhoXenon! - start.rhoXenon!)).toBeLessThan(0.05);
    expect(Math.abs(o.xenon! - start.xenon!)).toBeLessThan(0.005);
    expect(Math.abs(o.xenonTrend!)).toBeLessThan(0.003);
    expect(worstZone).toBeLessThan(0.04);
  }, LONG);

  it('reduce to half power: the procedure, through the hours of xenon that follow', async () => {
    const sim = plantAtFullPower();
    run(sim, 2);
    const start = { ...sim.outputs };
    const list = CHECKLISTS.find((c) => c.id === 'half-power')!;
    const said: string[] = [];
    const least = { margin: Infinity, at: 0, xenonWorth: 0 };
    const most = { xenon: 0, at: 0, zone: 0, peaking: 0, tilt: 0 };
    const held = { low: 1, high: 0 };
    const failed = await runChecklistHeadless(sim, list, {
      dt: 0.5,
      maxDt: 300,
      each: (_, events) => {
        for (const e of events) if (e.kind === 'message') said.push(`${(sim.time / HOUR).toFixed(2)} h: ${e.text}`);
        const o = sim.outputs;
        if (o.margin! < least.margin) Object.assign(least, { margin: o.margin!, at: sim.time });
        least.xenonWorth = Math.min(least.xenonWorth, o.rhoXenon!);
        if (o.xenon! > most.xenon) Object.assign(most, { xenon: o.xenon!, at: sim.time });
        most.zone = Math.max(most.zone, o.zoneError!);
        most.peaking = Math.max(most.peaking, o.peaking!);
        most.tilt = Math.max(most.tilt, Math.abs(o.axialOffset!));
        if (sim.time > 600) {
          held.low = Math.min(held.low, o.neutronPower!);
          held.high = Math.max(held.high, o.neutronPower!);
        }
      },
    });
    expect(failed < 0 ? 'done' : `stopped at step ${failed + 1}: ${list.steps[failed]!.text}`).toBe('done');
    // nothing tripped and nothing was said on the way
    expect(said).toEqual([]);
    expect(sim.protection.scram).toBe(false);
    const o = sim.outputs;

    // the xenon: a quarter to a third more of it than at full power, at its most five or six hours in
    // (the iodine made at full power decays into it while half the neutrons burn it)
    expect(start.xenon!).toBeGreaterThan(0.9);
    expect(start.xenon!).toBeLessThan(1.1);
    expect(most.xenon / start.xenon!).toBeGreaterThan(1.2);
    expect(most.xenon / start.xenon!).toBeLessThan(1.45);
    expect(most.at / HOUR).toBeGreaterThan(4);
    expect(most.at / HOUR).toBeLessThan(7.5);
    expect(least.xenonWorth - start.rhoXenon!).toBeLessThan(-0.9);
    expect(least.xenonWorth - start.rhoXenon!).toBeGreaterThan(-2);
    // the procedure ended once it had turned
    expect(sim.time).toBeGreaterThan(most.at);
    expect(sim.time / HOUR).toBeLessThan(8);
    expect(o.xenonTrend!).toBeLessThan(0.002);

    // the margin: rods had to come out to pay for it (25 April 1986: from 31 rods to 13 by 07:10)
    expect(least.margin).toBeLessThan(start.margin! - 8);
    expect(least.margin).toBeGreaterThan(10);
    expect(least.at / HOUR).toBeGreaterThan(1);
    expect(least.at / HOUR).toBeLessThan(4.5);
    expect(o.margin!).toBeGreaterThan(least.margin + 1.5);

    // the hand on the manual rods kept the regulators in their range, the power where it was asked and its shape in bounds.
    // Wide bounds: with half its rods out against the xenon this core leans towards its top for hours (at the worst two
    // thirds of the power are made in the upper half), and for moments a channel carries two and a half times the mean,
    // which at half power is still less than the hottest channel carries at full power
    expect(held.low).toBeGreaterThan(0.47);
    expect(held.high).toBeLessThan(0.53);
    expect(most.zone).toBeLessThan(0.25);
    expect(most.peaking).toBeLessThan(2.7);
    expect(most.tilt).toBeLessThan(0.38);
    // and the plant followed: half the steam, both machines on the grid at half load, levels and pressure where they were
    expect(o.steamFlow! / start.steamFlow!).toBeGreaterThan(0.44);
    expect(o.steamFlow! / start.steamFlow!).toBeLessThan(0.58);
    expect(o.gross! / start.gross!).toBeGreaterThan(0.42);
    expect(o.gross! / start.gross!).toBeLessThan(0.58);
    expect(Math.abs(o.level1!)).toBeLessThan(0.08);
    expect(Math.abs(o.drumPressure1! - start.drumPressure1!) / 1e6).toBeLessThan(0.05);
  }, 900_000);
});
