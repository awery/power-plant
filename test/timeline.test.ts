import { describe, expect, it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist, PlantSim, SimEvent } from '../src/core/types';
import { moment, valueAt, type Course } from '../src/plants/rbmk/scenarios/timeline';

/** A plant that is only a clock and a set of inputs, with a record of what was set when. */
function clockwork(time = 0): PlantSim & { log: [number, string, number][] } {
  const sim = {
    inputs: { demand: 1, pump: 0 } as Record<string, number>,
    outputs: {} as Record<string, number>,
    faults: {},
    time,
    log: [] as [number, string, number][],
    setInput(id: string, value: number): void {
      sim.inputs[id] = value;
      sim.log.push([sim.time, id, value]);
    },
    trigger(): void {},
    setFault(): void {},
    step(dt: number): number {
      sim.time += dt;
      return dt;
    },
    drainEvents: (): SimEvent[] => [],
    reset(): void {},
  };
  return sim;
}

const COURSE: Course = [
  [0, 1],
  [100, 0.5],
  [200, 0.5],
  [300, 0.2],
];

const list = (said: string[]): Checklist => ({
  id: 'test',
  title: 'test',
  description: '',
  steps: [
    moment({ at: '', time: 0, text: 'start', detail: '', pace: 1 }, { demand: COURSE }),
    moment({ at: '', time: 50, text: 'half-way down', detail: '', pace: 10, act: (api) => void said.push(`50: ${api.sim.inputs.demand!.toFixed(3)}`) }, { demand: COURSE }),
    moment(
      { at: '', time: 150, text: 'pump', detail: '', pace: 10, done: (sim) => sim.inputs.pump === 1, act: (api) => api.set('pump', 1) },
      { demand: COURSE },
    ),
    moment({ at: '', time: 250, text: 'on the second slope', detail: '', pace: 10, act: (api) => void said.push(`250: ${api.sim.inputs.demand!.toFixed(3)}`) }, { demand: COURSE }),
    moment({ at: '', time: 300, text: 'end', detail: '', pace: 10, act: (api) => void said.push(`300: ${api.sim.inputs.demand!.toFixed(3)}`) }, { demand: COURSE }),
  ],
});

describe('historical sequences', () => {
  it('a course is straight lines between its corners, and flat beyond them', () => {
    expect(valueAt(COURSE, -5)).toBe(1);
    expect(valueAt(COURSE, 50)).toBeCloseTo(0.75, 12);
    expect(valueAt(COURSE, 100)).toBeCloseTo(0.5, 12);
    expect(valueAt(COURSE, 150)).toBeCloseTo(0.5, 12);
    expect(valueAt(COURSE, 250)).toBeCloseTo(0.35, 12);
    expect(valueAt(COURSE, 1000)).toBe(0.2);
  });

  it('steps act at their times while the inputs follow their courses', async () => {
    const sim = clockwork();
    const said: string[] = [];
    const failed = await runChecklistHeadless(sim, list(said), { dt: 0.1, maxDt: 1 });
    expect(failed).toBe(-1);
    expect(said).toEqual(['50: 0.750', '250: 0.350', '300: 0.200']);
    // the pump was started when its time came, not before
    const pump = sim.log.find(([, id]) => id === 'pump')!;
    expect(pump[0]).toBeGreaterThanOrEqual(150 - 1e-6);
    expect(pump[0]).toBeLessThan(152);
    // the flat stretch of the course was held: the setpoint did not start down again before its corner
    for (const [t, id, value] of sim.log) if (id === 'demand' && t > 101 && t < 199) expect(value).toBeCloseTo(0.5, 9);
    // and it never left the course by more than the moment a hand takes between one step and the next (here two seconds at most, at 0.005 a second)
    for (const [t, id, value] of sim.log) if (id === 'demand') expect(Math.abs(value - valueAt(COURSE, t))).toBeLessThan(0.015);
    expect(sim.time).toBeGreaterThanOrEqual(300);
    expect(sim.time).toBeLessThan(305);
  });

  it('picked up part-way: what is past is passed over, what was not done is done at once', async () => {
    const sim = clockwork(180);
    sim.inputs.demand = 0.5;
    const said: string[] = [];
    const steps = list(said).steps;
    // the steps that only mark a time are done once it has passed; the pump, not started, is not
    expect(steps[0]!.done(sim)).toBe(true);
    expect(steps[1]!.done(sim)).toBe(true);
    expect(steps[2]!.done(sim)).toBe(false);
    const failed = await runChecklistHeadless(sim, list(said), { dt: 0.1, maxDt: 1 });
    expect(failed).toBe(-1);
    const pump = sim.log.find(([, id]) => id === 'pump')!;
    expect(pump[0]).toBeLessThan(182);
    expect(said).toEqual(['250: 0.350', '300: 0.200']);
  });
});
