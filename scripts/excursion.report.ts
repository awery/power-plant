// `npm run sim:report -- scripts/excursion.report.ts`: the damage model on a made-up excursion.
// The plant at full power (or STATE=<file>) is given KICK beta of reactivity at once, with the
// rods held, and followed until the reactor is destroyed or SECONDS have passed.
import './tune';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { stateData } from '../test/support/reference';

const f = (v: number | undefined, d = 1): string => (v ?? NaN).toFixed(d);

it('excursion', () => {
  const read = (path: string): ArrayBuffer => {
    const bytes = readFileSync(path);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  };
  const sim = new RbmkSim({ start: process.env.STATE ? read(process.env.STATE) : stateData('full-power') });
  const kick = Number(process.env.KICK ?? 1.5);
  const seconds = Number(process.env.SECONDS ?? 10);
  sim.core.kinetics.productionScale *= 1 + kick * 0.0048;
  if (!process.env.RODS) sim.core.rods.frozen = true;
  const t0 = performance.now();
  let next = 0;
  let steps = 0;
  const solves0 = sim.core.kinetics.shapeSolves;
  while (sim.time < seconds && !sim.outputs.destroyed) {
    sim.step(0.01);
    steps++;
    for (const e of sim.drainEvents()) if (e.kind === 'message') console.log(`${sim.time.toFixed(3)} s  ** ${e.text}`);
    if (sim.time >= next) {
      const o = sim.outputs;
      let hottest = 0;
      for (const bank of sim.core.banks) for (let i = 0; i < bank.fuelT.length; i++) if (bank.fuelT[i]! > hottest) hottest = bank.fuelT[i]!;
      console.log(
        `${sim.time.toFixed(3)} s ${f(o.neutronPower! * 3200, 0).padStart(9)} MW rho ${f(o.reactivity, 3)} rate ${f(sim.core.kinetics.rate, 2)}/s steam ${f(o.rhoSteam, 2)} fuel ${f(o.rhoFuel, 2)} void ${f(o.voidSeen! * 100, 1)}% ` +
          `hottest ${f(hottest, 0)} C ${f(o.fuelEnthalpy, 0)} cal/g broken ${f(o.brokenFuel! * 100, 1)}% scattered ${f(o.scatteredFuel! * 100, 1)}% tubes ${f(o.burstTubes, 0)} space ${f(o.spacePressure! / 98066.5, 2)} ` +
          `drums ${f(o.drumPressure1! / 98066.5, 1)} flow ${f(((o.flow1! + o.flow2!) * 3.6) / 1000, 1)} kt/h steam ${f(o.steamFlow! * 3.6, 0)} t/h${o.plateLifted ? ' LIFTED' : ''}`,
      );
      next = sim.time + (Math.abs(sim.core.kinetics.rate) > 3 ? 0.02 : 0.25);
    }
  }
  const d = sim.damage;
  console.log(`${d.destroyed ? `destroyed at ${d.destroyedAt.toFixed(2)} s (plate lifted at ${d.liftedAt.toFixed(2)} s)` : 'not destroyed'}: peak power ${(d.peakPower / 1e9).toFixed(1)} GW, ${(d.burstEnergy / 1e9).toFixed(1)} GJ above full power, peak fuel enthalpy ${d.peakEnthalpy.toFixed(0)} cal/g, ${d.burstTubes} tubes burst`);
  console.log(`${steps} calls, ${sim.core.kinetics.shapeSolves - solves0} shape solves, ${((performance.now() - t0) / 1000).toFixed(1)} s of computing`);
}, 1_800_000);
