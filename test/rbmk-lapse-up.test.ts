// The way back up, in time-lapse: from the saved plant at half power to full power, and the
// hours in which the xenon burns off. The way down is in rbmk-lapse.test.ts.
import { describe, expect, it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import { CHECKLISTS } from '../src/plants/rbmk/checklists';
import { MW, plantIn, run } from './support/plant';

const HOUR = 3600;

describe('RBMK plant in time-lapse, upwards', () => {
  it('raise to full power: the procedure, from the plant at half power, until the xenon turns', async () => {
    const sim = plantIn('half-power');
    run(sim, 2);
    const start = { ...sim.outputs };
    // a plant that has stood at half power for a day and a half: less xenon than at full power, and it has stopped moving
    expect(start.neutronPower!).toBeGreaterThan(0.49);
    expect(start.neutronPower!).toBeLessThan(0.51);
    expect(start.xenon!).toBeGreaterThan(0.75);
    expect(start.xenon!).toBeLessThan(0.95);
    expect(start.margin!).toBeGreaterThan(20);
    expect(start.gross! / MW).toBeGreaterThan(430);
    expect(start.gross! / MW).toBeLessThan(560);

    const list = CHECKLISTS.find((c) => c.id === 'full-power')!;
    const said: string[] = [];
    const least = { xenon: Infinity, at: 0 };
    const most = { margin: 0, power: 0, zone: 0, peaking: 0 };
    const failed = await runChecklistHeadless(sim, list, {
      dt: 0.5,
      maxDt: 300,
      each: (_, events) => {
        for (const e of events) if (e.kind === 'message') said.push(`${(sim.time / HOUR).toFixed(2)} h: ${e.text}`);
        const o = sim.outputs;
        if (o.xenon! < least.xenon) Object.assign(least, { xenon: o.xenon!, at: sim.time });
        most.margin = Math.max(most.margin, o.margin!);
        most.power = Math.max(most.power, o.neutronPower!);
        most.zone = Math.max(most.zone, o.zoneError!);
        most.peaking = Math.max(most.peaking, o.peaking!);
      },
    });
    expect(failed < 0 ? 'done' : `stopped at step ${failed + 1}: ${list.steps[failed]!.text}`).toBe('done');
    expect(said).toEqual([]);
    expect(sim.protection.scram).toBe(false);
    const o = sim.outputs;

    // twice the neutrons burn the xenon faster than the iodine of half power replaces it: a fifth of it gone in three hours, then it turns
    expect(least.xenon / start.xenon!).toBeLessThan(0.88);
    expect(least.xenon / start.xenon!).toBeGreaterThan(0.7);
    expect(least.at / HOUR).toBeGreaterThan(1.5);
    expect(least.at / HOUR).toBeLessThan(4.5);
    expect(sim.time).toBeGreaterThan(least.at);
    expect(sim.time / HOUR).toBeLessThan(6);
    expect(o.xenonTrend!).toBeGreaterThan(0);
    // rods went in to make up for it
    expect(most.margin).toBeGreaterThan(start.margin! + 8);
    expect(most.margin).toBeLessThan(start.margin! + 25);
    // and the plant is at full power, having never been far above it
    expect(o.neutronPower!).toBeGreaterThan(0.97);
    expect(most.power).toBeLessThan(1.05);
    // (on the way up a zone is for moments a fifth off its share, while the hand and the local regulators sort the rods out)
    expect(most.zone).toBeLessThan(0.25);
    expect(most.peaking).toBeLessThan(2.2);
    expect(o.gross! / MW).toBeGreaterThan(960);
    expect(o.steamLostTotal!).toBe(0);
    expect(Math.abs(o.level1!)).toBeLessThan(0.08);
  }, 900_000);
});
