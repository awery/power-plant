// Every procedure, exercise and experiment on the RBMK-1000's list, carried out by itself on the
// bare plant: each step has to come true by what the step before it did, in the plant's own
// time. The two that ride out hours of xenon are in rbmk-lapse.test.ts.
import { describe, expect, it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { rbmk1000 } from '../src/plants/rbmk';
import { CHECKLISTS } from '../src/plants/rbmk/checklists';
import { CIRCUIT, CORE, PUMPS } from '../src/plants/rbmk/params';
import type { RbmkSim } from '../src/plants/rbmk/sim';
import { CONTROLS } from '../src/plants/rbmk/spec';
import { INITIAL_CONDITIONS } from '../src/plants/rbmk/states';
import { LONG, MW, plantAtFullPower, plantIn, run } from './support/plant';

const list = (id: string): Checklist => {
  const found = CHECKLISTS.find((c) => c.id === id);
  if (!found) throw new Error(`no procedure called ${id}`);
  return found;
};

/** Carry a procedure out; fails with the step it stopped at. Returns what the plant reported on the way. */
async function carryOut(sim: RbmkSim, id: string, watch?: (sim: RbmkSim) => void): Promise<string[]> {
  const said: string[] = [];
  const steps = list(id).steps;
  const failed = await runChecklistHeadless(sim, list(id), {
    dt: 0.5,
    maxDt: 300,
    each: (_, events) => {
      for (const e of events) if (e.kind === 'message') said.push(String(e.text));
      watch?.(sim);
    },
  });
  expect(failed < 0 ? 'done' : `stopped at step ${failed + 1}: ${steps[failed]!.text}`).toBe('done');
  return said;
}

describe('RBMK procedures: the list', () => {
  it('is the plant’s, with steps that say what to do and point at controls the console has', () => {
    expect(rbmk1000.checklists).toBe(CHECKLISTS);
    expect(new Set(CHECKLISTS.map((c) => c.id)).size).toBe(CHECKLISTS.length);
    const controls = new Set(CONTROLS.map((c) => c.id));
    for (const c of CHECKLISTS) {
      expect(c.title.length, c.id).toBeGreaterThan(8);
      expect(c.description.length, c.id).toBeGreaterThan(60);
      expect(c.steps.length, c.id).toBeGreaterThanOrEqual(3);
      for (const step of c.steps) {
        expect(step.text.length, c.id).toBeGreaterThan(8);
        for (const id of step.controls ?? []) expect(controls.has(id), `${c.id}: ${id}`).toBe(true);
      }
    }
  });

  it('has something left to do in each, on the plant as the app opens it', () => {
    const sim = plantAtFullPower();
    for (const c of CHECKLISTS) expect(c.steps.every((s) => s.done(sim)), c.id).toBe(false);
  });

  it('lists states of the plant that exist, each saved with the present figures', () => {
    expect(rbmk1000.initialConditions!.map((c) => c.id)).toEqual(INITIAL_CONDITIONS.map((c) => c.id));
    for (const c of INITIAL_CONDITIONS) {
      const sim = plantIn(c.id);
      expect(sim.report.current, `${c.id} was saved with other figures: npm run build:states`).toBe(true);
      expect(Math.abs(sim.report.k - 1), c.id).toBeLessThan(2e-4);
      expect(sim.time).toBe(0);
      expect(sim.protection.scram).toBe(false);
    }
  }, LONG);
});

describe('RBMK procedures: shutdown', () => {
  it('emergency shutdown: rods in, turbines off, feed on the small valves, and three quarters of an hour of decay heat', async () => {
    const sim = plantAtFullPower();
    let highest = 0;
    let lowest = Infinity;
    let deepest = 0;
    const said = await carryOut(sim, 'shutdown', (s) => {
      highest = Math.max(highest, s.outputs.drumPressure1!);
      lowest = Math.min(lowest, s.outputs.drumPressure1!);
      deepest = Math.min(deepest, s.outputs.level1!, s.outputs.level2!);
    });
    const o = sim.outputs;
    expect(said).toContain('AZ-5: AZ-5 button');
    expect(said).toContain('Protection reset');
    expect(said.filter((t) => t.startsWith('AZ-'))).toHaveLength(1);
    expect(said.some((t) => t.includes('Safety valve'))).toBe(false);
    expect(o.neutronPower!).toBeLessThan(1e-3);
    expect(o.reactivity!).toBeLessThan(-15);
    // decay heat after long running: 1.5 % of full power some 40 to 50 minutes after shutdown
    expect(sim.time).toBeGreaterThan(2000);
    expect(sim.time).toBeLessThan(3600);
    expect(o.decayPower! / CORE.thermalPower).toBeGreaterThan(0.012);
    expect(o.decayPower! / CORE.thermalPower).toBeLessThan(0.015);
    expect(highest / 1e6).toBeLessThan(7.2);
    expect(lowest / 1e6).toBeGreaterThan(6.3);
    expect(deepest).toBeGreaterThan(-0.3);
    expect(Math.abs(o.level1!)).toBeLessThan(0.15);
    expect(o.feedMain1!).toBeLessThan(0.02);
    expect(o.steamLostTotal!).toBe(0);
    // the water still goes round, the turbines have coasted most of the way down, and the xenon has begun to build
    expect(o.coreFlow! * 3.6).toBeGreaterThan(30_000);
    expect(o.tg7Rpm!).toBeLessThan(1500);
    expect(o.xenonTrend!).toBeGreaterThan(0.1);
  }, 2 * LONG);

  it('will not be reset while the rods are still going in', () => {
    const sim = plantAtFullPower();
    sim.trigger('az5');
    run(sim, 5);
    sim.trigger('reset');
    run(sim, 30);
    expect(sim.outputs.scram).toBe(1);
    const rods = sim.rods;
    for (let r = 0; r < rods.count; r++) if (rods.scrams(r)) expect(rods.position[r]! / rods.travel(r)).toBeGreaterThan(0.999);
    sim.trigger('reset');
    run(sim, 1);
    expect(sim.outputs.scram).toBe(0);
  }, LONG);
});

describe('RBMK procedures: exercises', () => {
  it('a circulation pump trips: run-back, standby pump, and back to full power', async () => {
    const sim = plantAtFullPower();
    await carryOut(sim, 'pump-trip');
    const o = sim.outputs;
    expect(sim.faults.mcpTrip).toBe(true);
    expect(sim.protection.scram).toBe(false);
    expect(o.neutronPower!).toBeGreaterThan(0.985);
    // still turning on its flywheel two minutes on, behind a shut check valve
    expect(o.mcpSpeed12!).toBeLessThan(0.3 * PUMPS.speed);
    expect(o.mcpFlow12!).toBeLessThan(1e-3);
    expect(o.mcpSpeed14!).toBeGreaterThan(0.97 * PUMPS.speed);
    expect(o.flow1! / o.flow2!).toBeGreaterThan(0.97);
    expect(o.flow1! / o.flow2!).toBeLessThan(1.03);
  }, LONG);

  it('a feed pump trips: the standby pump brings the levels back before anything trips', async () => {
    const sim = plantAtFullPower();
    let deepest = 0;
    await carryOut(sim, 'feed-pump-trip', (s) => (deepest = Math.min(deepest, s.outputs.level1!, s.outputs.level2!)));
    const o = sim.outputs;
    expect(deepest).toBeLessThan(-0.02);
    expect(deepest).toBeGreaterThan(-0.3);
    expect(sim.protection.scram).toBe(false);
    expect(o.setback!).toBe(0);
    expect(o.neutronPower!).toBeGreaterThan(0.98);
    expect(o.fpFlow2!).toBeLessThan(1e-3);
    expect(o.fpFlow5!).toBeGreaterThan(0);
  }, LONG);

  it('a turbine trips and is brought back: latched, run up, synchronised, loaded, and the reactor back to full power', async () => {
    const sim = plantAtFullPower();
    let slowest = 3000;
    await carryOut(sim, 'turbine-back', (s) => (slowest = Math.min(slowest, s.outputs.tg8Rpm!)));
    const o = sim.outputs;
    expect(slowest).toBeLessThan(2990);
    expect(sim.faults.turbineTrip).toBe(false);
    expect(sim.protection.scram).toBe(false);
    expect(o.neutronPower!).toBeGreaterThan(0.985);
    expect(o.tg7Output! / MW).toBeGreaterThan(450);
    expect(o.tg8Output! / MW).toBeGreaterThan(450);
    expect(Math.abs(o.tg7Output! - o.tg8Output!) / MW).toBeLessThan(40);
    expect(o.bypassFlow!).toBeLessThan(1);
    expect(Math.abs(o.drumPressure1! - CIRCUIT.drumPressure) / 1e6).toBeLessThan(0.1);
  }, 2 * LONG);
});

describe('RBMK procedures: experiments', () => {
  it('generator rundown: four pumps slow with the coasting generator, and come back when the grid has them again', async () => {
    const sim = plantAtFullPower();
    let lowestFlow = Infinity;
    let lowestHz = 50;
    let flowBefore = 0;
    await carryOut(sim, 'rundown', (s) => {
      if (s.inputs.tg8Stop! > 0 && s.outputs.mcpSpeed14! > 0.97 * PUMPS.speed) flowBefore = s.outputs.coreFlow!;
      if (s.inputs.tg8Stop! <= 0) {
        lowestFlow = Math.min(lowestFlow, s.outputs.coreFlow!);
        if (s.outputs.bus8RA! > 0) lowestHz = Math.min(lowestHz, s.outputs.bus8RA!);
      }
    });
    const o = sim.outputs;
    expect(flowBefore).toBeGreaterThan(0);
    // the flow lost a tenth or so while the generator ran down to 40 Hz
    expect(lowestHz).toBeLessThan(41);
    expect(lowestFlow / flowBefore).toBeLessThan(0.95);
    expect(lowestFlow / flowBefore).toBeGreaterThan(0.8);
    expect(sim.protection.scram).toBe(false);
    expect(o.neutronPower!).toBeLessThan(0.55);
    expect(o.neutronPower!).toBeGreaterThan(0.45);
    for (const n of [13, 14, 23, 24]) expect(o[`mcpSpeed${n}`]! / PUMPS.speed).toBeGreaterThan(0.97);
  }, LONG);

  it('steam and reactivity: more water, less reactivity; less water or less pressure, more', async () => {
    const sim = plantAtFullPower();
    const before = { ...sim.outputs };
    const eight = { steam: Infinity, rods: -Infinity, flow: 0 };
    const after = { steam: -Infinity, rods: Infinity };
    let highest = 0;
    let lowest = 1;
    await carryOut(sim, 'steam-effect', (s) => {
      const o = s.outputs;
      highest = Math.max(highest, o.neutronPower!);
      lowest = Math.min(lowest, o.neutronPower!);
      if (s.inputs.mcp14! > 0) {
        eight.steam = Math.min(eight.steam, o.rhoSteam!);
        eight.rods = Math.max(eight.rods, o.rhoRods!);
        eight.flow = Math.max(eight.flow, o.coreFlow!);
      } else if (eight.flow > 0) {
        after.steam = Math.max(after.steam, o.rhoSteam!);
        after.rods = Math.min(after.rods, o.rhoRods!);
      }
    });
    // eight pumps: a tenth more water, steam worth 0.1 to 0.3 beta less, and rods pulled to pay for it
    expect(eight.flow / before.coreFlow!).toBeGreaterThan(1.08);
    expect(eight.flow / before.coreFlow!).toBeLessThan(1.16);
    expect(eight.steam - before.rhoSteam!).toBeLessThan(-0.1);
    expect(eight.steam - before.rhoSteam!).toBeGreaterThan(-0.35);
    expect(eight.rods - before.rhoRods!).toBeGreaterThan(0.02);
    // and back, then further as the pressure falls: more steam than at the start, rods further in than at the start
    expect(after.steam - before.rhoSteam!).toBeGreaterThan(0.03);
    expect(after.rods - before.rhoRods!).toBeLessThan(-0.01);
    // (the fourth pump of a loop starting is the largest disturbance of the experiment: some 6 % of the power for moments)
    expect(highest).toBeLessThan(1.04);
    expect(lowest).toBeGreaterThan(0.92);
    expect(sim.protection.scram).toBe(false);
    expect(Math.abs(sim.outputs.drumPressure1! - CIRCUIT.drumPressure) / 1e6).toBeLessThan(0.06);
    expect(Math.abs(sim.outputs.neutronPower! - 1)).toBeLessThan(0.02);
  }, LONG);
});
