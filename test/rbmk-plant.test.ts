// The RBMK-1000 as a whole plant: heat balance at full power, what the protection does when part
// of the plant is lost, the generator rundown, saved states, and hours of xenon in time-lapse.
import { beforeAll, describe, expect, it } from 'vitest';
import { CORE, PUMPS, STEAM } from '../src/plants/rbmk/params';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { referenceData } from './support/reference';

const MW = 1e6;
/** Time allowed for a test, ms: these are minutes of plant each, and run beside other long ones. */
const LONG = 480_000;
const TPH = 3.6; // kg/s to t/h

/** Run for a while; returns the messages the plant gave. */
function run(sim: RbmkSim, seconds: number, each?: (sim: RbmkSim) => void, every = 1): string[] {
  const said: string[] = [];
  const until = sim.time + seconds;
  while (sim.time < until - 1e-6) {
    sim.step(Math.min(every, until - sim.time));
    for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(String(e.text));
    each?.(sim);
  }
  return said;
}

/** The plant two minutes after being set up at full power: what the other tests start from. */
let settled: ArrayBuffer;
let first: RbmkSim;
let firstSaid: string[];

beforeAll(() => {
  first = new RbmkSim({ reference: referenceData() });
  firstSaid = run(first, 120);
  settled = first.save();
}, LONG);

const fresh = (): RbmkSim => new RbmkSim({ settled });

describe('RBMK plant at full power', () => {
  it('stands at its design figures', () => {
    const o = first.outputs;
    expect(first.protection.scram).toBe(false);
    expect(firstSaid.filter((t) => t.startsWith('AZ-'))).toEqual([]);
    expect(o.power! / MW).toBeGreaterThan(3200 * 0.98);
    expect(o.power! / MW).toBeLessThan(3200 * 1.02);
    // INSAG-7 Annex I and the 1986 report: 37,500 t/h through the core, 5,400 to 5,800 t/h of steam at 6.9 MPa in the drums, water back at about 270 C
    expect(o.coreFlow! * TPH).toBeGreaterThan(37_500 * 0.97);
    expect(o.coreFlow! * TPH).toBeLessThan(37_500 * 1.03);
    expect(o.steamFlow! * TPH).toBeGreaterThan(5300);
    expect(o.steamFlow! * TPH).toBeLessThan(5900);
    for (const n of [1, 2]) {
      expect(o[`drumPressure${n}`]! / 1e6).toBeGreaterThan(6.8);
      expect(o[`drumPressure${n}`]! / 1e6).toBeLessThan(6.97);
      expect(Math.abs(o[`level${n}`]!)).toBeLessThan(0.05);
      expect(o[`inletT${n}`]!).toBeGreaterThan(265);
      expect(o[`inletT${n}`]!).toBeLessThan(272);
      expect(o[`cavitationMargin${n}`]!).toBeGreaterThan(0);
    }
    // two 500 MW machines; the unit's own needs take 7 to 8 %
    expect(o.gross! / MW).toBeGreaterThan(950);
    expect(o.gross! / MW).toBeLessThan(1050);
    expect(o.net! / o.gross!).toBeGreaterThan(0.9);
    expect(o.net! / o.gross!).toBeLessThan(0.95);
    expect(o.tg7Rpm!).toBeCloseTo(3000, 0);
    // no steam past the turbines or out of the reliefs
    expect(o.tg7Bypass! + o.tg8Bypass!).toBeLessThan(1);
    expect(o.steamLost!).toBeLessThan(1);
  });

  it('keeps its water: feed follows steam, levels and pressure hold', () => {
    const sim = fresh();
    const level: number[] = [];
    const pressure: number[] = [];
    const power: number[] = [];
    let fed = 0;
    let boiled = 0;
    run(sim, 90, (s) => {
      level.push(s.outputs.level1!, s.outputs.level2!);
      pressure.push(s.outputs.drumPressure1!);
      power.push(s.outputs.power!);
      fed += s.outputs.feedFlow!;
      boiled += s.outputs.steamFlow!;
    });
    expect(Math.max(...level) - Math.min(...level)).toBeLessThan(0.04);
    expect((Math.max(...pressure) - Math.min(...pressure)) / 1e6).toBeLessThan(0.05);
    expect((Math.max(...power) - Math.min(...power)) / CORE.thermalPower).toBeLessThan(0.02);
    expect(fed / boiled).toBeGreaterThan(0.98);
    expect(fed / boiled).toBeLessThan(1.02);
    // feedwater at 165 C: all of it through the deaerators
    expect(sim.outputs.feedTemperature!).toBeGreaterThan(160);
    expect(sim.outputs.feedTemperature!).toBeLessThan(170);
  }, LONG);

  it('comes back from a saved state as it was', () => {
    const a = fresh();
    const b = new RbmkSim({ again: a.save() });
    expect(b.report.current).toBe(true);
    expect(b.time).toBe(a.time);
    const apart = (): number => a.core.rods.position.reduce((most, at, r) => Math.max(most, Math.abs(at - b.core.rods.position[r]!)), 0);
    expect(apart()).toBeLessThan(1e-5);
    run(a, 10);
    run(b, 10);
    for (const id of ['power', 'coreFlow', 'steamFlow', 'feedFlow', 'drumPressure1', 'drumPressure2', 'gross', 'net', 'steamHeader', 'deaeratorPressure']) {
      expect(Math.abs(b.outputs[id]! / a.outputs[id]! - 1), id).toBeLessThan(0.005);
    }
    for (const id of ['level1', 'level2', 'deaeratorLevel', 'margin']) expect(Math.abs(b.outputs[id]! - a.outputs[id]!), id).toBeLessThan(0.01 * Math.max(1, Math.abs(a.outputs[id]!)));
    // the quick things are found again, not stored: the regulators' rods may stand a few centimetres differently
    expect(apart()).toBeLessThan(0.1);
  }, LONG);
});

describe('RBMK plant: losing part of it', () => {
  it('one turbine trips: AZ-2 runs the reactor back to half power and the other carries on', () => {
    const sim = fresh();
    sim.setInput('tg8Stop', 0);
    let highest = 0;
    const said = run(sim, 100, (s) => (highest = Math.max(highest, s.outputs.drumPressure1!)));
    expect(said.some((t) => t.startsWith('AZ-2'))).toBe(true);
    expect(sim.protection.scram).toBe(false);
    expect(sim.outputs.neutronPower!).toBeGreaterThan(0.45);
    expect(sim.outputs.neutronPower!).toBeLessThan(0.55);
    // the surplus steam went to the condensers through the bypass, not out through the reliefs
    expect(highest).toBeLessThan(STEAM.reliefOpens[0]![0]!);
    expect(sim.outputs.tg8Output!).toBe(0);
    expect(sim.outputs.tg7Output! / MW).toBeGreaterThan(400);
    expect(Math.abs(sim.outputs.level1!)).toBeLessThan(0.3);
  }, LONG);

  it('one circulation pump trips: AZ-1 runs the reactor back to 60 %', () => {
    const sim = fresh();
    const before = sim.outputs.flow1!;
    sim.setInput('mcp11', 0);
    const said = run(sim, 80);
    expect(said.some((t) => t.startsWith('AZ-1'))).toBe(true);
    expect(sim.protection.scram).toBe(false);
    expect(sim.outputs.neutronPower!).toBeGreaterThan(0.55);
    expect(sim.outputs.neutronPower!).toBeLessThan(0.65);
    // two pumps give more each than three did: the loop keeps well over two thirds of its flow, and nothing flows back through the stopped one
    expect(sim.outputs.flow1! / before).toBeGreaterThan(0.7);
    expect(sim.outputs.flow1! / before).toBeLessThan(0.9);
    expect(sim.outputs.mcpFlow11!).toBeGreaterThanOrEqual(0);
    expect(sim.outputs.mcpFlow11!).toBeLessThan(0.02 * PUMPS.flow);
    expect(sim.outputs.mcpFlow12!).toBeGreaterThan(1.05 * PUMPS.flow);
    expect(sim.outputs.flow2! / before).toBeGreaterThan(0.97);
  }, LONG);

  it('two pumps of one loop trip: AZ-5', () => {
    const sim = fresh();
    sim.setInput('mcp11', 0);
    sim.setInput('mcp12', 0);
    const said = run(sim, 20);
    expect(sim.protection.scram).toBe(true);
    expect(said.some((t) => t.startsWith('AZ-5') && t.includes('pumps'))).toBe(true);
  }, LONG);

  it('AZ-5: the chain reaction stops, decay heat goes on, pressure is held', () => {
    const sim = fresh();
    sim.trigger('az5');
    let lowest = Infinity;
    let highest = 0;
    run(sim, 150, (s) => {
      lowest = Math.min(lowest, s.outputs.drumPressure1!);
      highest = Math.max(highest, s.outputs.drumPressure1!);
    });
    const o = sim.outputs;
    expect(o.fissionPower! / CORE.thermalPower).toBeLessThan(0.01);
    // decay heat two minutes after shutdown from long running: 3 to 4 % of full power
    expect(o.decayPower! / CORE.thermalPower).toBeGreaterThan(0.025);
    expect(o.decayPower! / CORE.thermalPower).toBeLessThan(0.045);
    expect(highest).toBeLessThan(STEAM.reliefOpens[0]![0]!);
    expect(lowest).toBeGreaterThan(STEAM.lowPressureTrip);
    // water still goes round: all six pumps running on the grid's supply
    expect(o.coreFlow! * TPH).toBeGreaterThan(30_000);
    expect(o.reactivity!).toBeLessThan(-5);
  }, LONG);

  it('a generator running down carries four pumps for half a minute (the 1986 test, at full flow)', () => {
    const sim = fresh();
    // all eight pumps, as on 26 April
    sim.setInput('mcp14', 1);
    sim.setInput('mcp24', 1);
    run(sim, 40);
    expect(sim.outputs.mcpSpeed14! / PUMPS.speed).toBeGreaterThan(0.97);
    const before = sim.outputs.coreFlow!;
    // generator 8 keeps its own sections when it leaves the grid, and is cut off with its steam
    sim.setInput('transfer8', 0);
    sim.setInput('tg8Stop', 0);
    sim.setInput('tg8Breaker', 0);
    run(sim, 35);
    const at35 = sim.outputs.coreFlow! / before;
    const hz35 = sim.outputs.tg8Frequency!;
    // INSAG-7 Annex I: the flow fell by 10 to 15 % over the 35 s or so of the rundown
    expect(at35).toBeGreaterThan(0.82);
    expect(at35).toBeLessThan(0.93);
    expect(hz35).toBeGreaterThan(30);
    expect(hz35).toBeLessThan(45);
    expect(sim.outputs.bus8RA!).toBeGreaterThan(0);
    expect(sim.outputs.mcpSpeed13! / PUMPS.speed).toBeLessThan(0.92);
    expect(sim.outputs.mcpSpeed11! / PUMPS.speed).toBeGreaterThan(0.98);
  }, LONG);
});
