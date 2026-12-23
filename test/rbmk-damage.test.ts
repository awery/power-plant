// What an excursion does to the fuel, the pressure tubes and the reactor space: the damage model
// on its own, away from the night of April 1986.
import { describe, expect, it } from 'vitest';
import { CORE, DAMAGE, FUEL_CHANNEL, NEUTRONICS, REACTOR_SPACE } from '../src/plants/rbmk/params';
import { LIFT_PRESSURE } from '../src/plants/rbmk/sim/damage';
import { LONG, plantAtFullPower, run } from './support/plant';

const ATMOSPHERE = 101325;

describe('RBMK damage: fuel, pressure tubes and the reactor space', () => {
  it('nothing is damaged in a plant at full power, and the space round the graphite is at the pressure of the air', () => {
    const sim = plantAtFullPower();
    run(sim, 5);
    const o = sim.outputs;
    expect(o.destroyed).toBe(0);
    expect(o.burstTubes).toBe(0);
    expect(o.brokenFuel).toBe(0);
    expect(o.spacePressure).toBeCloseTo(ATMOSPHERE, 0);
    // fuel at full power holds a third of what breaks it up
    expect(o.fuelEnthalpy!).toBeGreaterThan(50);
    expect(o.fuelEnthalpy!).toBeLessThan(0.5 * DAMAGE.disintegrate);
    // the plate lifts at its own weight over its area: most of an atmosphere
    expect(LIFT_PRESSURE).toBeGreaterThan(REACTOR_SPACE.ratedPressure - ATMOSPHERE);
    expect(LIFT_PRESSURE).toBeLessThan(1.2e5);
  }, LONG);

  it('one pressure tube bursts: the relief pipes carry the steam away and the protection shuts the reactor down', () => {
    const sim = plantAtFullPower();
    sim.setFault('tubeRupture', true);
    let peak = 0;
    const said = run(sim, 15, (s) => (peak = Math.max(peak, s.outputs.spacePressure! - ATMOSPHERE)), 0.1);
    expect(said).toContain('A pressure tube has burst: steam in the reactor space');
    expect(said).toContain('AZ-5: Pressure in the reactor space');
    const o = sim.outputs;
    expect(o.burstTubes).toBe(1);
    expect(o.plateLifted).toBe(0);
    expect(o.neutronPower!).toBeLessThan(0.03);
    // above the protection's setting and the water seal of the relief pipes, far below what lifts the plate
    expect(peak).toBeGreaterThan(REACTOR_SPACE.reliefOpens - ATMOSPHERE);
    expect(peak).toBeLessThan(0.5 * LIFT_PRESSURE);
    // the half of the circuit it belongs to is losing water into the space, from below and from its drums
    const half = sim.core.bankOf[sim.burstChannel]!;
    expect(sim.core.banks[half]!.leak).toBeGreaterThan(15);
    expect(sim.core.banks[1 - half]!.leak).toBe(0);
    expect(sim.damage.backflow[half]!).toBeGreaterThan(15);
    // no fuel has come to harm
    expect(o.brokenFuel).toBe(0);

    // the fault taken back: the tube is whole, and the space empties
    sim.setFault('tubeRupture', false);
    run(sim, 90);
    expect(sim.outputs.burstTubes).toBe(0);
    expect(sim.outputs.spacePressure! - ATMOSPHERE).toBeLessThan(0.25 * (REACTOR_SPACE.reliefOpens - ATMOSPHERE));
  }, LONG);

  it('the relief pipes carry two burst tubes; a third lifts the upper plate', () => {
    const two = plantAtFullPower();
    two.setFault('tubeRupture', true);
    run(two, 0.5, undefined, 0.1);
    two.damage.burst(two.burstChannel === 40 ? 80 : 40);
    let peak = 0;
    run(two, 20, (s) => (peak = Math.max(peak, s.outputs.spacePressure! - ATMOSPHERE)), 0.1);
    expect(two.outputs.burstTubes).toBe(2);
    expect(two.outputs.plateLifted).toBe(0);
    expect(peak).toBeGreaterThan(0.4 * LIFT_PRESSURE);
    expect(peak).toBeLessThan(LIFT_PRESSURE);

    const three = plantAtFullPower();
    three.setFault('tubeRupture', true);
    run(three, 0.5, undefined, 0.1);
    for (const f of [40, 80, 120]) if (three.damage.burstTubes < 3 && f !== three.burstChannel) three.damage.burst(f);
    const said = run(three, 10, undefined, 0.1);
    expect(said).toContain('The upper plate of the reactor has lifted: every pressure tube is torn open');
    expect(three.outputs.plateLifted).toBe(1);
    expect(three.outputs.burstTubes).toBe(CORE.fuelChannels);
    // with the plate gone the rods stay where they were
    expect(three.core.rods.frozen).toBe(true);
  }, LONG);

  it('a runaway from full power: the fuel breaks up, tubes burst, the plate lifts and the chain reaction ends with the fuel scattered', () => {
    const sim = plantAtFullPower();
    // one and a half times the delayed neutrons' share, at once, and nothing to answer it
    sim.core.kinetics.productionScale *= 1 + 1.5 * NEUTRONICS.beta;
    sim.core.rods.frozen = true;
    const said: string[] = [];
    let lostAt = -1;
    while (sim.time < 8 && !sim.outputs.destroyed) {
      sim.step(0.01);
      for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(String(e.text));
      if (lostAt < 0 && sim.outputs.plateLifted) lostAt = sim.time;
    }
    const order = ['Fuel is breaking up in the hottest channels', 'A pressure tube has burst: steam in the reactor space', 'The upper plate of the reactor has lifted: every pressure tube is torn open', 'The reactor is destroyed'];
    const at = order.map((text) => said.indexOf(text));
    for (const i of at) expect(i).toBeGreaterThanOrEqual(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const d = sim.damage;
    expect(sim.outputs.destroyed).toBe(1);
    expect(lostAt).toBeGreaterThan(0.5);
    expect(lostAt).toBeLessThan(3);
    // hundreds of times full power for a moment, and an energy of the order of what the fuel can hold: not more
    expect(d.peakPower).toBeGreaterThan(50 * CORE.thermalPower);
    expect(d.peakPower).toBeLessThan(1000 * CORE.thermalPower);
    // (uranium dioxide in all the channels, kg, times the heat at which it is scattered)
    const fuelHolds = ((CORE.fuelChannels * FUEL_CHANNEL.uranium * 270) / 238) * DAMAGE.disperse * 4186.8;
    expect(d.burstEnergy).toBeGreaterThan(0.2 * fuelHolds);
    expect(d.burstEnergy).toBeLessThan(2 * fuelHolds);
    // the hottest fuel breaks up; it is carried off before it can be heated much further
    expect(d.peakEnthalpy).toBeGreaterThan(DAMAGE.disintegrate);
    expect(d.peakEnthalpy).toBeLessThan(1.5 * DAMAGE.disperse);
    // part of the fuel has gone from its place, not all of it
    expect(d.fuelLost).toBeGreaterThan(0.05);
    expect(d.fuelLost).toBeLessThan(0.8);
    // and with the reactor gone, every reading is out and nothing answers any more
    expect(sim.outputs.power).toBe(0);
    expect(sim.outputs.neutronPower).toBe(0);
    const t = sim.time;
    sim.trigger('az5');
    sim.step(1);
    expect(sim.time).toBeCloseTo(t + 1, 6);
    expect(sim.outputs.destroyed).toBe(1);
  }, LONG);
});
