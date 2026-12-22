import { describe, expect, it } from 'vitest';
import { Pid, Trip } from '../../src/physics/control/pid';
import { Condenser, TurbineGenerator } from '../../src/physics/steam/turbine';
import { TransportPipe, TwoPhaseVessel } from '../../src/physics/thermal/drum';
import { flowThrough, Pump } from '../../src/physics/thermal/pump';
import { newSaturation, saturationAtP, saturationTemperature, waterEnthalpy } from '../../src/physics/thermal/water';

describe('two-phase vessel', () => {
  const drum = (): TwoPhaseVessel => new TwoPhaseVessel({ volume: 160, radius: 1.3, bubbleTime: 3 });

  it('recovers the pressure it was set at, and sits half full at the centreline', () => {
    const v = drum();
    v.set(7e6, 0.5);
    expect(v.pressure / 7e6).toBeCloseTo(1, 5);
    expect(v.temperature).toBeCloseTo(saturationTemperature(7e6), 2);
    expect(v.level).toBeCloseTo(1.3, 3);
    expect(v.waterMass).toBeGreaterThan(55000);
    expect(v.steamMass).toBeGreaterThan(2500);
    expect(v.levelOf(160)).toBeCloseTo(2.6, 3);
  });

  it('holds its pressure when steam made equals steam taken', () => {
    const v = drum();
    v.set(7e6, 0.5);
    const m0 = v.mass;
    for (let i = 0; i < 2000; i++) {
      // 1,500 kg/s of mixture with 15 % steam in; the steam out at the top, the water back down
      const h = v.sat.hf + 0.15 * (v.sat.hg - v.sat.hf);
      v.mixtureIn(1500, h);
      v.steamOut(225);
      v.waterOut(1275);
      v.step(0.05);
    }
    expect(v.pressure / 7e6).toBeCloseTo(1, 3);
    expect(v.mass / m0).toBeCloseTo(1, 6);
    // the bubbles in transit lift the surface a little
    expect(v.level).toBeGreaterThan(1.3);
    expect(v.level).toBeLessThan(1.6);
  });

  it('loses pressure when more steam is drawn, and the water flashes to follow', () => {
    const v = drum();
    v.set(7e6, 0.5);
    const water0 = v.waterMass;
    for (let i = 0; i < 400; i++) {
      v.steamOut(100);
      v.step(0.05);
    }
    // 2 t of steam drawn in 20 s from a vessel that held 2.9 t of it. Flashing 2 t of water takes
    // 3 GJ, which 59 t of water gives up by cooling 9 K: from 7.0 MPa to about 6.1.
    expect(v.pressure).toBeLessThan(6.3e6);
    expect(v.pressure).toBeGreaterThan(5.9e6);
    expect(v.steamMass).toBeGreaterThan(2000); // most of what left was replaced by flashing
    expect(v.waterMass).toBeLessThan(water0 - 1000);
  });

  it('is pressurised by heat and by cold water alike in the ways one expects', () => {
    const heated = drum();
    heated.set(7e6, 0.5);
    for (let i = 0; i < 200; i++) {
      heated.heat(100e6);
      heated.step(0.05);
    }
    expect(heated.pressure).toBeGreaterThan(7.05e6);
    const cooled = drum();
    cooled.set(7e6, 0.5);
    for (let i = 0; i < 200; i++) {
      cooled.flow(300, waterEnthalpy(165));
      cooled.step(0.05);
    }
    // cold feedwater condenses steam: pressure falls although mass is being added
    expect(cooled.pressure).toBeLessThan(6.95e6);
    expect(cooled.mass).toBeGreaterThan(heated.mass);
  });
});

describe('transport pipe', () => {
  it('delays a change by its transit time', () => {
    const pipe = new TransportPipe(60000, 24);
    pipe.fill(1.0e6);
    expect(pipe.delay(1000)).toBe(60);
    let half = 0;
    for (let i = 0; i < 2400; i++) {
      pipe.step(0.05, 1000, 1.2e6);
      if (!half && pipe.outlet > 1.1e6) half = (i + 1) * 0.05;
    }
    expect(half).toBeGreaterThan(52);
    expect(half).toBeLessThan(68);
    expect(pipe.outlet).toBeGreaterThan(1.19e6);
  });
});

describe('pump', () => {
  const spec = {
    speed: 104.7, // 1,000 rpm
    flow: 2.2, // about 8,000 m3/h
    head: 200,
    efficiency: 0.8,
    shutoffHead: 1.3,
    shutoffTorque: 0.45,
    coastHalfTime: 30,
    density: 760,
    npshRequired: 25,
  };
  const motor = { synchronousSpeed: 104.7 / 0.99, frequency: 50, ratedSlip: 0.01, maxTorque: 2.2 };
  // a system that takes rated flow at rated head
  const k = (2 * 760 * 9.80665 * 200) / (760 * 2.2 * 2.2);

  function run(pump: Pump, seconds: number, frequency: number, dt = 0.02): number {
    let q = 0;
    for (let t = 0; t < seconds; t += dt) {
      // operating point: pump curve against system curve
      const n = pump.speed / spec.speed;
      q = spec.flow * n; // on a pure friction system the flow follows the speed
      pump.step(dt, frequency, frequency > 0 ? 1 : 0, q, 760);
    }
    return q;
  }

  it('runs up to its rated point on a system of rated resistance', () => {
    const pump = new Pump(spec, motor);
    const q = run(pump, 60, 50);
    expect(pump.speed / spec.speed).toBeCloseTo(1, 2);
    expect(pump.pressureRise(q, 760) / (760 * 9.80665 * 200)).toBeCloseTo(1, 1);
    expect(flowThrough(pump.pressureRise(q, 760), k, 760) / spec.flow).toBeCloseTo(1, 1);
    // shaft power rho g Q H / efficiency = 4.1 MW
    expect(pump.electricalPower).toBeGreaterThan(3.9e6);
    expect(pump.electricalPower).toBeLessThan(4.6e6);
    expect(pump.flowAt(pump.pressureRise(1.5, 760), 760)).toBeCloseTo(1.5, 6);
  });

  it('coasts down as 1/(1 + t/T) when the supply goes', () => {
    const pump = new Pump(spec, motor);
    run(pump, 60, 50);
    const n0 = pump.speed;
    run(pump, 30, 0);
    expect(pump.speed / n0).toBeGreaterThan(0.46);
    expect(pump.speed / n0).toBeLessThan(0.54);
    run(pump, 30, 0);
    expect(pump.speed / n0).toBeGreaterThan(0.3);
    expect(pump.speed / n0).toBeLessThan(0.37);
  });

  it('follows a falling supply frequency, as when fed by a generator running down', () => {
    const pump = new Pump(spec, motor);
    run(pump, 60, 50);
    let f = 50;
    for (let t = 0; t < 20; t += 0.02) {
      f -= 0.02 * 0.5; // half a hertz a second
      pump.step(0.02, f, f / 50, (spec.flow * pump.speed) / spec.speed, 760);
    }
    expect(f).toBeCloseTo(40, 1);
    // the pump's own coast-down would have left it at 60 %; held by the supply it is at 80 % and slightly above
    // synchronous speed, feeding its kinetic energy back
    expect(pump.speed / spec.speed).toBeGreaterThan(0.79);
    expect(pump.speed / spec.speed).toBeLessThan(0.86);
  });

  it('loses head when starved at the suction', () => {
    const pump = new Pump(spec, motor);
    run(pump, 60, 50);
    const full = pump.pressureRise(2.2, 760);
    pump.setSuction(40, 2.2);
    expect(pump.cavitation).toBe(1);
    pump.setSuction(15, 2.2);
    expect(pump.pressureRise(2.2, 760)).toBeLessThan(full * 0.6);
    pump.seized = true;
    pump.step(0.02, 50, 1, 2.2, 760);
    expect(pump.speed).toBe(0);
  });
});

describe('turbine, generator and condenser', () => {
  const spec = {
    speed: 100 * Math.PI,
    flow: 750, // kg/s at 6.5 MPa
    pressure: 6.5e6,
    efficiency: 0.66,
    power: 500e6,
    kineticEnergy: 1.8e9,
    losses: 6e6,
  };

  it('makes about its rating from its rated steam', () => {
    const t = new TurbineGenerator(spec);
    t.speed = spec.speed;
    t.valve = 1;
    t.stopValve = 1;
    t.synchronised = true;
    t.step(0.1, 6.5e6, 4000, spec.speed, 0);
    expect(t.steamFlow).toBeCloseTo(750, 0);
    expect(t.electricalPower).toBeGreaterThan(470e6);
    expect(t.electricalPower).toBeLessThan(530e6);
    // a poorer vacuum costs output
    const before = t.electricalPower;
    t.step(0.1, 6.5e6, 12000, spec.speed, 0);
    expect(t.electricalPower).toBeLessThan(before * 0.95);
    // the exhaust is wet steam
    const sat = saturationAtP(12000, newSaturation());
    expect(t.exhaustEnthalpy).toBeGreaterThan(sat.hf);
    expect(t.exhaustEnthalpy).toBeLessThan(sat.hg);
  });

  it('runs down under load when the steam is shut off', () => {
    const t = new TurbineGenerator(spec);
    t.speed = spec.speed;
    t.stopValve = 0;
    t.valve = 1;
    // four pumps of 5 MW hang on it; their demand falls as the cube of the frequency
    let seconds = 0;
    while (t.frequency > 35 && seconds < 600) {
      t.step(0.05, 6.5e6, 4000, spec.speed, 20e6 * (t.frequency / 50) ** 3);
      seconds += 0.05;
    }
    // 1.8 GJ, of which half is gone at 35 Hz, into about 26 MW falling: of the order of a minute
    expect(seconds).toBeGreaterThan(40);
    expect(seconds).toBeLessThan(120);
    expect(t.steamFlow).toBe(0);
  });

  it('overspeeds if it loses its load with the steam still on', () => {
    const t = new TurbineGenerator(spec);
    t.speed = spec.speed;
    t.valve = 1;
    t.stopValve = 1;
    for (let i = 0; i < 20; i++) t.step(0.05, 6.5e6, 4000, spec.speed, 0);
    expect(t.frequency).toBeGreaterThan(55); // one second: this is why load rejection trips the stop valves
  });

  it('holds a vacuum set by the cooling water', () => {
    const c = new Condenser({ coolingFlow: 25000, transferUnits: 1.2, heatCapacity: 4e8 });
    const sat = newSaturation();
    for (let i = 0; i < 5000; i++) c.step(1, 420, 2250e3, 15, 1);
    saturationAtP(c.pressure, sat);
    // 420 kg/s giving up about 2.1 MJ/kg into 25 t/s of water at 15 C
    expect(c.temperature).toBeGreaterThan(24);
    expect(c.temperature).toBeLessThan(36);
    expect(c.pressure).toBeGreaterThan(3000);
    expect(c.pressure).toBeLessThan(6000);
    expect(c.coolingOutlet - 15).toBeCloseTo(c.heatRejected / (25000 * 4186), 6);
    const cold = c.pressure;
    for (let i = 0; i < 5000; i++) c.step(1, 420, 2250e3, 28, 1);
    expect(c.pressure).toBeGreaterThan(cold * 1.6);
    const full = c.pressure;
    for (let i = 0; i < 5000; i++) c.step(1, 420, 2250e3, 28, 0.5);
    expect(c.pressure).toBeGreaterThan(full * 1.3);
  });
});

describe('controller and trips', () => {
  it('brings a lagging process to its setpoint without overshooting its limits', () => {
    const pid = new Pid({ gain: 2, integralTime: 8, min: 0, max: 1 });
    let level = 0;
    let peak = 0;
    for (let i = 0; i < 4000; i++) {
      const u = pid.step(0.05, 0.6 - level);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
      level += (0.05 * (u * 1.2 - level)) / 5; // first-order process, gain 1.2, 5 s
      peak = Math.max(peak, level);
    }
    expect(level).toBeCloseTo(0.6, 3);
    expect(peak).toBeLessThan(0.75);
    // bumpless start from a given output
    pid.track(0.3);
    expect(pid.step(0.05, 0)).toBeCloseTo(0.3, 6);
  });

  it('limits how fast its output moves', () => {
    const pid = new Pid({ gain: 10, integralTime: 0, min: -1, max: 1, rate: 0.1 });
    pid.step(1, 5);
    expect(pid.output).toBeCloseTo(0.1, 9);
    pid.step(1, 5);
    expect(pid.output).toBeCloseTo(0.2, 9);
  });

  it('latches a trip after its delay, unless bypassed', () => {
    const trip = new Trip('low-level', 'Drum level low', 2);
    expect(trip.update(1, true)).toBe(false);
    expect(trip.update(1, false)).toBe(false); // gone again before the delay ran out
    expect(trip.update(1, true)).toBe(false);
    expect(trip.update(1, true)).toBe(true);
    expect(trip.tripped).toBe(true);
    expect(trip.update(1, true)).toBe(false); // fires once
    trip.reset();
    expect(trip.tripped).toBe(true); // cannot be reset while the cause is there
    trip.update(1, false);
    trip.reset();
    expect(trip.tripped).toBe(false);
    trip.bypassed = true;
    for (let i = 0; i < 10; i++) expect(trip.update(1, true)).toBe(false);
    expect(trip.present).toBe(true);
    expect(trip.tripped).toBe(false);
  });
});
