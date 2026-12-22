import { describe, expect, test } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { convert, formatClock, formatClockTime, formatValue } from '../src/core/units';
import { testRig } from '../src/plants/testrig';
import { TestRigSim, saturationPressure } from '../src/plants/testrig/sim';

/**
 * The bench's own machinery, tried on the test rig: automatic runs of a
 * procedure with a clock that changes pace, steps that take hours, faults,
 * initial conditions, snapshots and scenarios.
 */

const list = (id: string): Checklist => testRig.checklists!.find((c) => c.id === id)!;

describe('units and the plant clock', () => {
  test('plant quantities', () => {
    expect(formatValue(3.2e9, 'megawatt', 'metric')).toBe('3,200 MW');
    expect(formatValue(6.9e6, 'pressure', 'metric')).toBe('6.90 MPa');
    expect(formatValue(10416.7, 'tonneFlow', 'metric')).toBe('37,500 t/h');
    expect(formatValue(2.222, 'volumeFlow', 'metric')).toBe('7,999 m³/h');
    expect(formatValue(-0.05, 'level', 'metric')).toBe('-50 mm');
    expect(formatValue(0.0048, 'reactivity', 'metric')).toBe('480 pcm');
    expect(convert(284, 'temperature', 'imperial')).toBeCloseTo(543.2, 1);
  });

  test('elapsed time without an epoch, date and time with one', () => {
    expect(formatClock(75)).toBe('00:01:15');
    expect(formatClock(86400 + 2 * 3600 + 13 * 60 + 5)).toBe('1 d 02:13:05');
    const epoch = Date.UTC(1986, 3, 25, 1, 6, 0);
    expect(formatClock(0, epoch)).toBe('25 Apr 1986 01:06:00');
    expect(formatClock(24 * 3600 + 17 * 60 + 40, epoch)).toBe('26 Apr 1986 01:23:40');
    expect(formatClockTime(24 * 3600 + 17 * 60 + 40, epoch)).toBe('01:23:40');
  });
});

describe('test rig', () => {
  test('water boils at one atmosphere at 100 °C', () => {
    expect(saturationPressure(100)).toBeGreaterThan(1.0e5);
    expect(saturationPressure(100)).toBeLessThan(1.03e5);
    expect(saturationPressure(152)).toBeGreaterThan(4.8e5);
    expect(saturationPressure(152)).toBeLessThan(5.3e5);
  });

  test('a step covers what was asked, or less when the budget runs out', () => {
    const sim = new TestRigSim();
    expect(sim.step(10)).toBeCloseTo(10, 9);
    expect(sim.time).toBeCloseTo(10, 9);
    const covered = sim.step(1e7, 2);
    expect(covered).toBeGreaterThan(0);
    expect(covered).toBeLessThan(1e7);
    expect(sim.time).toBeCloseTo(10 + covered, 6);
  });

  test('raising steam takes its hour, in a few thousand steps', async () => {
    const sim = new TestRigSim();
    const failed = await runChecklistHeadless(sim, list('raise'));
    expect(failed).toBe(-1);
    expect(sim.outputs.pressure).toBeGreaterThan(4.5e5);
    expect(sim.inputs.valve).toBeCloseTo(0.25, 2);
    // 200 litres from 20 °C to about 160 °C with 60 kW: about three quarters of an hour
    expect(sim.time).toBeGreaterThan(1800);
    expect(sim.time).toBeLessThan(2 * 3600);
  });

  test('shutting down lets the pressure out', async () => {
    const sim = new TestRigSim();
    sim.setInitialCondition('steaming');
    expect(sim.outputs.pressure).toBeGreaterThan(3e5);
    expect(await runChecklistHeadless(sim, list('shutdown'))).toBe(-1);
    expect(sim.outputs.pressure).toBeLessThan(0.2e5);
  });

  test('a procedure that cannot complete reports the step it stopped at', async () => {
    const sim = new TestRigSim();
    sim.setFault('feed', true);
    const failed = await runChecklistHeadless(sim, list('raise'));
    expect(failed).toBe(0);
    expect(sim.outputs.level).toBeLessThan(0.01);
  });

  test('a failed heater gives no heat', () => {
    const sim = new TestRigSim();
    sim.setInitialCondition('steaming');
    sim.setFault('heater', true);
    sim.setInput('heater', 1);
    const before = sim.temp;
    sim.step(600);
    expect(sim.outputs.heat).toBe(0);
    expect(sim.temp).toBeLessThan(before);
  });

  test('the relief valve holds the pressure near its setting', () => {
    const sim = new TestRigSim();
    sim.setInitialCondition('steaming');
    sim.setInput('valve', 0);
    sim.setInput('heater', 1);
    let lifted = false;
    for (let k = 0; k < 400; k++) {
      sim.step(10);
      if (sim.outputs.relief > 0.5) lifted = true;
      expect(sim.outputs.pressure).toBeLessThan(11.5e5);
    }
    expect(lifted).toBe(true);
  });

  test('a snapshot brings back the same moment', () => {
    const sim = new TestRigSim();
    sim.setInitialCondition('steaming');
    sim.step(120);
    const snap = sim.save();
    const then = { ...sim.outputs };
    sim.setInput('heater', 1);
    sim.setFault('feed', true);
    sim.step(900);
    expect(sim.outputs.temp).not.toBeCloseTo(then.temp, 1);
    sim.load(snap);
    expect(sim.outputs.temp).toBeCloseTo(then.temp, 9);
    expect(sim.outputs.level).toBeCloseTo(then.level, 9);
    expect(sim.faults.feed).toBe(false);
    expect(sim.time).toBeCloseTo(120, 9);
  });

  test('reset returns to the state the rig was last put in', () => {
    const sim = new TestRigSim();
    sim.setInitialCondition('steaming');
    sim.step(300);
    sim.reset();
    expect(sim.time).toBe(0);
    expect(sim.initialCondition).toBe('steaming');
    expect(sim.outputs.level).toBeCloseTo(0.6, 6);
  });
});

describe('scenarios', () => {
  const scenario = testRig.scenarios![0];

  test('chapters play one after the other from where the plant stands, to the end', async () => {
    const sim = new TestRigSim();
    await scenario.chapters[0].enter(sim);
    expect(formatClock(sim.time, sim.epoch)).toBe('1 Jan 1975 09:00:00');
    expect(scenario.ended!(sim)).toBe(false);
    for (const chapter of scenario.chapters) expect(await runChecklistHeadless(sim, chapter)).toBe(-1);
    expect(scenario.ended!(sim)).toBe(true);
    // boiling 240 kg dry with 60 kW takes hours
    expect(sim.time).toBeGreaterThan(3600);
  });

  test('a chapter can be entered directly', async () => {
    const sim = new TestRigSim();
    await scenario.chapters[1].enter(sim);
    expect(sim.water).toBe(60);
    expect(await runChecklistHeadless(sim, scenario.chapters[1])).toBe(-1);
    expect(sim.outputs.dry).toBe(1);
  });
});
