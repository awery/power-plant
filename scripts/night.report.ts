// The last chapters of April 1986 played again from their saved plants, with other steps than the
// ones the plants were made with: how far the outcome hangs on the path the operator's hand took.
//   FROM=<chapter, 1 to 6>   the chapter to start from (default 6: the test itself)
//   DT=<s>                   the step at the true rate (default 0.02; the states are made with 0.1)
//   STATES_DIR=<dir>, TUNE   a candidate's states and figures (see states.build.ts and tune.ts)
import './tune';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import { AR } from '../src/plants/rbmk/layout';
import { at, chernobyl1986 } from '../src/plants/rbmk/scenarios/chernobyl1986';
import { RbmkSim } from '../src/plants/rbmk/sim';

const DIR = process.env.STATES_DIR ? pathToFileURL(resolve(process.env.STATES_DIR) + '/') : new URL('../public/rbmk/', import.meta.url);
const read = (name: string): ArrayBuffer => {
  const bytes = readFileSync(new URL(name, DIR));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const FROM = Number(process.env.FROM ?? 6);
const DT = Number(process.env.DT ?? 0.02);
const MW = 3200;

/** The core as it stands: margin, rods, the regulator, the power along the height, and what AZ-5 would begin with. */
function core(sim: RbmkSim): string {
  const o = sim.outputs;
  const rods = sim.core.rods;
  let top = 0;
  let deep = 0;
  let metres = 0;
  let count = 0;
  for (let r = 0; r < rods.count; r++) {
    if (rods.travel(r) < 6) continue;
    count++;
    if (rods.position[r]! < 0.01) top++;
    if (rods.position[r]! >= 1) deep++;
    metres += rods.position[r]!;
  }
  const mean = (kind: number, group: number): number => {
    const v = rods.ofKind(kind, group).map((r) => rods.position[r]!);
    return v.reduce((x, y) => x + y, 0) / v.length;
  };
  const nz = sim.core.fission.length / sim.core.fuelCount;
  const layer = new Array<number>(nz).fill(0);
  for (let f = 0; f < sim.core.fuelCount; f++) for (let k = 0; k < nz; k++) layer[k]! += sim.core.fission[f * nz + k]!;
  const all = layer.reduce((x, y) => x + y, 0) / nz;
  return (
    `${(o.neutronPower! * MW).toFixed(0)} MW, margin ${o.margin!.toFixed(1)} rods; of ${count} rods from above ${top} at the top, ${deep} a metre or more in, ${metres.toFixed(1)} m in altogether; ` +
    `AR-1 ${mean(AR, 1).toFixed(2)} m, AR-2 ${mean(AR, 2).toFixed(2)} m; subcooling ${o.subcooling1!.toFixed(1)}/${o.subcooling2!.toFixed(1)} C; first 1.25 m of AZ-5 ${o.scramFirst!.toFixed(2)} beta; ` +
    `power by layer from the bottom ${layer.map((x) => (x / all).toFixed(2)).join(' ')}`
  );
}

it(
  'the night, again',
  async () => {
    const scenario = chernobyl1986(async (file) => read(file));
    const sim = new RbmkSim({ start: read('full-power.bin') });
    await scenario.chapters[FROM - 1]!.enter(sim);
    console.log(`from chapter ${FROM}, steps of ${DT} s; the states ${sim.report.current ? 'are' : 'ARE NOT'} of these figures\nopens: ${core(sim)}`);
    const pressed = at(26, 1, 23, 40);
    let said = false;
    let at3 = 0;
    let crossed = 0;
    let peak = 0;
    for (let k = FROM - 1; k < scenario.chapters.length; k++) {
      const failed = await runChecklistHeadless(sim, scenario.chapters[k]!, {
        dt: DT,
        maxDt: 60,
        each: (_, events) => {
          for (const e of events) if (e.kind === 'message' && /AZ-|Fuel|tube|plate|destroyed/.test(String(e.text))) console.log(`  ${(sim.time - pressed).toFixed(2)} s: ${e.text}`);
          if (!said && sim.time >= pressed - 0.5) {
            said = true;
            console.log(`at the button: ${core(sim)}`);
          }
          if (sim.time >= pressed && !sim.outputs.destroyed) {
            peak = Math.max(peak, sim.outputs.neutronPower! * MW);
            if (sim.time <= pressed + 3) at3 = sim.outputs.neutronPower! * MW;
            if (!crossed && sim.outputs.neutronPower! * MW > 530) crossed = sim.time - pressed;
          }
        },
      });
      if (failed >= 0) console.log(`chapter ${k + 1} stopped at step ${failed + 1}: ${scenario.chapters[k]!.steps[failed]!.text}`);
      if (k < scenario.chapters.length - 1 && sim.protection.scram) console.log(`AZ-5 in chapter ${k + 1}: ${sim.protection.cause}`);
    }
    const d = sim.damage;
    console.log(
      sim.outputs.destroyed
        ? `DESTROYED: past 530 MW ${crossed.toFixed(2)} s after the button, ${at3.toFixed(0)} MW after three seconds; plate lifted after ${(d.liftedAt - pressed).toFixed(2)} s, destroyed after ${(d.destroyedAt - pressed).toFixed(2)} s; peak ${(d.peakPower / 1e9).toFixed(0)} GW, hottest fuel ${d.peakEnthalpy.toFixed(0)} cal/g`
        : `NOT destroyed: past 530 MW ${crossed.toFixed(2)} s after the button, ${at3.toFixed(0)} MW after three seconds, peak ${peak.toFixed(0)} MW, hottest fuel ${d.peakEnthalpy.toFixed(0)} cal/g, ${sim.outputs.burstTubes} tubes burst; now ${(sim.outputs.neutronPower! * MW).toFixed(0)} MW`,
    );
  },
  7_200_000,
);
