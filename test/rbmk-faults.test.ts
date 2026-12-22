// Every fault on the RBMK-1000's list, put on the plant at full power: what the fault itself
// does, and what the plant makes of it. The descriptions the app gives (faults.ts) say the same
// things in words; if the plant stops behaving as described, these fail.
//
// Equipment faults here; those of the reactor itself are in rbmk-faults-core.test.ts.
import { describe, expect, it } from 'vitest';
import { rbmk1000 } from '../src/plants/rbmk';
import { FAULTS, FAULT_AT } from '../src/plants/rbmk/faults';
import { DRUMS, PUMPS, STEAM, TURBINE } from '../src/plants/rbmk/params';
import { plantAtFullPower, run, TPH, MW, LONG } from './support/plant';

describe('RBMK faults: the list', () => {
  it('names each fault once, with what it is and what to look for', () => {
    expect(rbmk1000.faults).toBe(FAULTS);
    expect(new Set(FAULTS.map((f) => f.id)).size).toBe(FAULTS.length);
    for (const f of FAULTS) {
      expect(f.label.length, f.id).toBeGreaterThan(5);
      expect(f.description.length, f.id).toBeGreaterThan(40);
      expect(f.symptoms.length, f.id).toBeGreaterThan(60);
    }
  });

  it('leaves the plant alone until one is switched on, and lets go when a state is loaded', () => {
    const sim = plantAtFullPower();
    for (const f of FAULTS) sim.setFault(f.id, false);
    const said = run(sim, 5);
    expect(said).toEqual([]);
    sim.setFault('rodsStuck', true);
    sim.setFault('feedValveStuck', true);
    sim.setFault('regulatorRunaway', true);
    sim.step(0.2);
    expect(sim.core.rods.stuck.reduce((n, v) => n + v, 0)).toBe(FAULT_AT.stuckCount);
    sim.reset();
    expect(Object.values(sim.faults).some(Boolean)).toBe(false);
    expect(sim.core.rods.stuck.reduce((n, v) => n + v, 0)).toBe(0);
    expect(sim.feed.stuck).toEqual([false, false]);
    expect(sim.regulators.runaway).toBe(false);
    expect(run(sim, 5)).toEqual([]);
    expect(Math.abs(sim.outputs.neutronPower! - 1)).toBeLessThan(0.01);
  }, LONG);
});

describe('RBMK faults: circulation and feedwater', () => {
  it('circulation pump 12 trips: it runs down, AZ-1 runs the reactor back, and the pump will not start again', () => {
    const sim = plantAtFullPower();
    const before = { ...sim.outputs };
    sim.setFault('mcpTrip', true);
    const said = run(sim, 4);
    expect(said.some((t) => t.includes(`MCP ${FAULT_AT.pumpTripped} tripped`))).toBe(true);
    // on its flywheel: still turning after four seconds, and still giving some flow
    expect(sim.outputs.mcpSpeed12! / PUMPS.speed).toBeGreaterThan(0.6);
    expect(sim.outputs.flow1! / before.flow1!).toBeGreaterThan(0.9);
    sim.setInput('mcp12', 1);
    said.push(...run(sim, 26));
    expect(sim.inputs.mcp12).toBe(0);
    expect(said.some((t) => t.startsWith('AZ-1'))).toBe(true);
    expect(sim.protection.scram).toBe(false);
    expect(sim.outputs.mcpFlow12!).toBeLessThan(0.05 * PUMPS.flow);
    expect(sim.outputs.mcpFlow11!).toBeGreaterThan(1.05 * before.mcpFlow11!);
    expect(sim.outputs.setpoint!).toBeLessThan(0.75);
    // cleared, the pump is the operator's again
    sim.setFault('mcpTrip', false);
    sim.setInput('mcp12', 1);
    run(sim, 3);
    expect(sim.inputs.mcp12).toBe(1);
    expect(sim.outputs.mcpSpeed12!).toBeGreaterThan(0);
  }, LONG);

  it('circulation pump 21 seizes: the flow steps down, the power jumps and the protection shuts the reactor down', () => {
    const sim = plantAtFullPower();
    const before = { ...sim.outputs };
    sim.setFault('mcpSeize', true);
    let peak = 0;
    const said = run(sim, 1, (s) => (peak = Math.max(peak, s.outputs.neutronPower!)), 0.1);
    // no flywheel this time: a second on, the pump is standing and the loop has lost its share
    expect(sim.outputs.mcpSpeed21!).toBe(0);
    expect(sim.outputs.flow2! / before.flow2!).toBeLessThan(0.87);
    expect(sim.outputs.flow1! / before.flow1!).toBeGreaterThan(0.99);
    said.push(...run(sim, 4, (s) => (peak = Math.max(peak, s.outputs.neutronPower!)), 0.1));
    expect(peak).toBeGreaterThan(1.05);
    expect(sim.protection.scram).toBe(true);
    expect(said.some((t) => t.startsWith('AZ-5'))).toBe(true);
  }, LONG);

  it('feed pump 2 trips: three pumps cannot keep up, valves go wide open and the levels sink', () => {
    const sim = plantAtFullPower();
    sim.setFault('feedPumpTrip', true);
    const said = run(sim, 40);
    const o = sim.outputs;
    expect(said.some((t) => t.includes(`Feed pump ${FAULT_AT.feedPump} tripped`))).toBe(true);
    expect(sim.inputs.fp2).toBe(0);
    expect(o.fpFlow2!).toBeLessThan(1e-3);
    expect((o.steamFlow! - o.feedFlow!) * TPH).toBeGreaterThan(250);
    expect((o.steamFlow! - o.feedFlow!) * TPH).toBeLessThan(900);
    expect(o.feedMain1!).toBeGreaterThan(0.95);
    expect(o.feedMain2!).toBeGreaterThan(0.95);
    expect(o.level1!).toBeLessThan(-0.01);
    expect(o.level2!).toBeLessThan(-0.01);
    expect(o.level1!).toBeGreaterThan(DRUMS.lowLevelTrip);
    expect(sim.protection.scram).toBe(false);
    expect(o.setback!).toBe(0);
  }, LONG);

  it('the feed valve of loop 1 sticks: it shows when the steam flow changes', () => {
    const sim = plantAtFullPower();
    sim.setFault('feedValveStuck', true);
    run(sim, 2);
    const valve = [sim.outputs.feedMain1!, sim.outputs.feedMain2!];
    sim.setInput('demand', 0.85);
    run(sim, 75);
    const o = sim.outputs;
    expect(o.neutronPower!).toBeLessThan(0.87);
    expect(o.feedMain1!).toBe(valve[0]);
    expect(o.feedMain2!).toBeLessThan(valve[1]! - 0.04);
    // the regulator asks for less and less, and nothing happens: the left drums fill while the right ones hold
    expect(sim.inputs.feedValve1!).toBeLessThan(valve[0]! - 0.1);
    expect(o.level1! - o.level2!).toBeGreaterThan(0.03);
    expect(Math.abs(o.level2!)).toBeLessThan(0.06);
    // freed, the valve goes where its regulator has been asking
    sim.setFault('feedValveStuck', false);
    run(sim, 3);
    expect(sim.outputs.feedMain1!).toBeLessThan(valve[0]! - 0.05);
  }, LONG);
});

describe('RBMK faults: steam side and supply', () => {
  it('turbine 8 trips and will not latch: AZ-2, and the bypass takes the surplus', () => {
    const sim = plantAtFullPower();
    sim.setFault('turbineTrip', true);
    let bypass = 0;
    const said = run(sim, 12, (s) => (bypass = Math.max(bypass, s.outputs.bypassFlow!)));
    expect(said.some((t) => t.includes('Turbine 8 tripped'))).toBe(true);
    expect(said.some((t) => t.startsWith('AZ-2'))).toBe(true);
    expect(sim.steam.units[1].latched).toBe(false);
    expect(sim.steam.units[0].latched).toBe(true);
    expect(sim.outputs.tg8StopValve!).toBeLessThan(0.01);
    expect(bypass * TPH).toBeGreaterThan(300);
    expect(sim.protection.scram).toBe(false);
    sim.setInput('tg8Stop', 1);
    run(sim, 2);
    expect(sim.inputs.tg8Stop).toBe(0);
    expect(sim.steam.units[1].latched).toBe(false);
  }, LONG);

  it('loss of the grid: the turbines catch their speed and carry the unit, AZ-3 starts, and the pressure ends it', () => {
    // from the moment the plant is loaded: nothing has to have been running first for a loss to be seen
    const sim = plantAtFullPower();
    sim.setFault('gridLoss', true);
    let fastest = 0;
    const said = run(sim, 4, (s) => (fastest = Math.max(fastest, s.outputs.tg7Rpm!, s.outputs.tg8Rpm!)), 0.2);
    expect(said.some((t) => t.startsWith('AZ-3'))).toBe(true);
    expect(sim.inputs.tg7Breaker).toBe(0);
    expect(sim.inputs.tg8Breaker).toBe(0);
    // thrown off at full load, they stay under the overspeed trip and latched
    expect(fastest).toBeGreaterThan(3020);
    expect(fastest).toBeLessThan(3000 * TURBINE.overspeed);
    expect(sim.steam.units.every((u) => u.latched)).toBe(true);
    said.push(...run(sim, 16));
    expect(sim.protection.scram).toBe(true);
    expect(sim.protection.cause).toContain('pressure');
    // every section still has its generator, at about 50 Hz
    for (const bus of ['bus7RA', 'bus7RB', 'bus8RA', 'bus8RB']) {
      expect(sim.outputs[bus]!).toBeGreaterThan(48);
      expect(sim.outputs[bus]!).toBeLessThan(52);
    }
    expect(sim.outputs.coreFlow! * TPH).toBeGreaterThan(35_000);
    expect(sim.outputs.net!).toBe(0);
  }, LONG);

  it('a bypass valve hangs open: steam past the turbines, less power out for the same reactor', () => {
    const sim = plantAtFullPower();
    const before = { ...sim.outputs };
    sim.setFault('bypassStuck', true);
    run(sim, 25);
    const o = sim.outputs;
    expect(o.tg7Bypass! * TPH).toBeGreaterThan(500);
    expect(o.tg7Bypass! * TPH).toBeLessThan(800);
    expect(o.tg8Bypass!).toBe(0);
    expect((before.gross! - o.gross!) / MW).toBeGreaterThan(90);
    expect(Math.abs(o.neutronPower! - 1)).toBeLessThan(0.015);
    expect(Math.abs(o.drumPressure1! - before.drumPressure1!)).toBeLessThan(0.05e6);
    expect(sim.protection.scram).toBe(false);
    sim.setFault('bypassStuck', false);
    run(sim, 4);
    expect(sim.outputs.tg7Bypass! * TPH).toBeLessThan(5);
  }, LONG);

  it('a safety valve fails open: steam lost to the pool at normal pressure', () => {
    const sim = plantAtFullPower();
    const before = { ...sim.outputs };
    sim.setFault('reliefStuck', true);
    const said = run(sim, 25);
    const o = sim.outputs;
    expect(said.some((t) => t.startsWith('Safety valve lifted'))).toBe(true);
    expect(o.drumPressure1!).toBeLessThan(STEAM.reliefOpens[0]![0]! - STEAM.reliefBlowdown);
    expect(o.steamLost! * TPH).toBeGreaterThan(500);
    expect(o.steamLost! * TPH).toBeLessThan(800);
    expect(o.relief1! * TPH).toBeGreaterThan(500);
    expect(o.relief2!).toBe(0);
    expect((o.drumPressure2! - o.drumPressure1!) / 1e6).toBeGreaterThan(0.08);
    expect((before.gross! - o.gross!) / MW).toBeGreaterThan(60);
    expect(o.makeup!).toBeGreaterThan(0);
    expect(o.steamLostTotal!).toBeGreaterThan(3000);
    expect(sim.protection.scram).toBe(false);
    // it reseats when it is freed, the pressure being far below its setting
    sim.setFault('reliefStuck', false);
    run(sim, 2);
    expect(sim.outputs.steamLost!).toBe(0);
  }, LONG);

  it('condenser 7 loses its cooling water: vacuum, turbine, run-back, and with half the bypass gone the pressure protection', () => {
    const sim = plantAtFullPower();
    const before = { ...sim.outputs };
    sim.setFault('vacuumLoss', true);
    let worst = 0;
    const said = run(sim, 40, (s) => (worst = Math.max(worst, s.outputs.tg7Vacuum!)));
    expect(worst).toBeGreaterThan(TURBINE.vacuumTrip);
    expect(worst).toBeGreaterThan(4 * before.tg7Vacuum!);
    expect(said.some((t) => t.includes('Turbine 7 tripped: loss of condenser vacuum'))).toBe(true);
    expect(said.some((t) => t.startsWith('AZ-2'))).toBe(true);
    expect(sim.outputs.tg7Bypass!).toBe(0);
    expect(sim.outputs.tg8Vacuum!).toBeLessThan(TURBINE.vacuumTrip);
    expect(sim.protection.scram).toBe(true);
    expect(sim.protection.cause).toContain('pressure');
  }, LONG);
});
