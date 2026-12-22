import { describe, expect, it } from 'vitest';
import { delayedFrom, delayedGroups, inhourReactivity, stablePeriod } from '../../src/physics/kinetics/delayed';
import { PointKinetics } from '../../src/physics/kinetics/pointKinetics';

// The thermal reactor benchmark used throughout the point-kinetics literature (Ganapol, "A highly
// accurate algorithm for the solution of the point kinetics equations", Ann. Nucl. Energy 53, 2013,
// and many before him): generation time 20 microseconds, beta 0.007.
const benchmark = delayedFrom([0.0127, 0.0317, 0.115, 0.311, 1.4, 3.87], [0.000266, 0.001491, 0.001316, 0.002849, 0.000896, 0.000182]);

function run(rho: number, until: number, dt: number): number {
  const pk = new PointKinetics(benchmark, 2e-5);
  const steps = Math.round(until / dt);
  for (let i = 0; i < steps; i++) pk.step(dt, rho);
  return pk.n;
}

describe('point kinetics', () => {
  it('matches the published step-reactivity benchmark', () => {
    expect(run(0.003, 1, 0.1) / 2.2098).toBeCloseTo(1, 4);
    expect(run(0.003, 10, 0.5) / 8.0192).toBeCloseTo(1, 4);
    expect(run(0.003, 20, 1) / 28.297).toBeCloseTo(1, 4);
    // prompt critical
    expect(run(0.007, 0.01, 0.001) / 4.5088).toBeCloseTo(1, 4);
    expect(run(0.007, 0.5, 0.05) / 5.3459e3).toBeCloseTo(1, 4);
    expect(run(0.007, 2, 0.1) / 2.0591e11).toBeCloseTo(1, 4);
  });

  // The second standard problem (same reference, "thermal reactor I"): beta 0.0075, generation
  // time 0.5 ms, steps of minus one dollar and plus half a dollar.
  it('matches the published benchmark for a slower reactor', () => {
    const data = delayedFrom([0.0127, 0.0317, 0.115, 0.311, 1.4, 3.87], [0.000285, 0.0015975, 0.00141, 0.0030525, 0.00096, 0.000195]);
    const at = (rho: number, until: number): number => {
      const pk = new PointKinetics(data, 5e-4);
      for (let i = 0; i < 20; i++) pk.step(until / 20, rho);
      return pk.n;
    };
    expect(at(-0.0075, 0.1) / 0.5205643).toBeCloseTo(1, 5);
    expect(at(-0.0075, 1) / 0.4333335).toBeCloseTo(1, 5);
    expect(at(-0.0075, 10) / 0.2361107).toBeCloseTo(1, 5);
    expect(at(0.00375, 0.1) / 1.533113).toBeCloseTo(1, 5);
    expect(at(0.00375, 1) / 2.511494).toBeCloseTo(1, 5);
    expect(at(0.00375, 10) / 14.21503).toBeCloseTo(1, 5);
  });

  it('does not depend on the step for constant reactivity', () => {
    const coarse = run(0.002, 30, 5);
    const fine = run(0.002, 30, 0.01);
    expect(coarse / fine).toBeCloseTo(1, 9);
  });

  it('settles on the period the inhour equation gives', () => {
    const d = delayedGroups(0.0065);
    const generation = 1e-3;
    for (const rho of [0.0005, 0.002, 0.005, -0.003]) {
      const pk = new PointKinetics(d, generation);
      const wait = rho > 0 ? 400 : 1500; // falling, the slowest group takes a long time to stand alone
      for (let i = 0; i < wait; i++) pk.step(1, rho);
      const rate = pk.step(1, rho);
      const period = stablePeriod(rho, d, generation);
      expect((1 / rate) / period).toBeCloseTo(1, 3);
      expect(inhourReactivity(period, d, generation)).toBeCloseTo(rho, 10);
    }
    expect(stablePeriod(0, d, generation)).toBe(Infinity);
    // however deep the shutdown, power cannot fall faster than the longest-lived precursors decay
    expect(stablePeriod(-0.2, d, generation)).toBeLessThan(-1 / 0.0124);
    expect(stablePeriod(-0.2, d, generation)).toBeGreaterThan(-85);
  });

  it('shows the prompt jump and the prompt drop', () => {
    const d = delayedGroups(0.0065);
    const up = new PointKinetics(d, 1e-4);
    for (let i = 0; i < 30; i++) up.step(0.01, 0.0013); // 0.2 beta: jumps by 1/(1 - 0.2), before the precursors answer
    expect(up.n).toBeGreaterThan(1.24);
    expect(up.n).toBeLessThan(1.3);
    const down = new PointKinetics(d, 1e-4);
    for (let i = 0; i < 30; i++) down.step(0.01, -0.065); // minus 10 beta: drops to about 1/11 at once
    expect(down.n).toBeGreaterThan(0.08);
    expect(down.n).toBeLessThan(0.1);
  });

  it('multiplies a source when subcritical', () => {
    const d = delayedGroups(0.0065);
    const pk = new PointKinetics(d, 1e-3);
    pk.n = 0;
    pk.c.fill(0);
    const q = 1000;
    const rho = -0.01;
    for (let i = 0; i < 4000; i++) pk.step(1, rho, q);
    // n = q L / (-rho)
    expect(pk.n).toBeCloseTo((q * 1e-3) / 0.01, 6);
  });
});
