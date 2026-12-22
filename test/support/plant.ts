// The saved plant at full power, for the tests that start from it, and a way to run it.
import { RbmkSim } from '../../src/plants/rbmk/sim';
import { fullPowerData, stateData } from './reference';

export const MW = 1e6;
/** kg/s to t/h. */
export const TPH = 3.6;
/** Time allowed for a test, ms: these are minutes of plant each, and run beside other long ones. */
export const LONG = 480_000;

/** The plant as the app opens it. */
export function plantAtFullPower(): RbmkSim {
  return new RbmkSim({ 'full-power': fullPowerData() });
}

/** The plant in one of its saved states. */
export function plantIn(id: string): RbmkSim {
  return new RbmkSim({ [id]: stateData(id) });
}

/** Run for a while, `every` seconds at a time; returns the messages the plant gave. */
export function run(sim: RbmkSim, seconds: number, each?: (sim: RbmkSim) => void, every = 1): string[] {
  const said: string[] = [];
  const until = sim.time + seconds;
  while (sim.time < until - 1e-6) {
    sim.step(Math.min(every, until - sim.time));
    for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(String(e.text));
    each?.(sim);
  }
  return said;
}
