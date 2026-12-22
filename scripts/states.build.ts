// `npm run build:states`: find the states the app and the tests start from, which take too long to find at
// page load, and save them under public/rbmk.
//  - reference.bin: the reference core (full power, xenon and graphite in balance, fuel arranged to suit)
//  - full-power.bin: the whole plant round that core, run until it has settled
// Takes a few minutes. Needed again whenever params.ts or the models change; tests say so.
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { RbmkCore } from '../src/plants/rbmk/sim/core';

it('reference core', () => {
  const core = new RbmkCore();
  core.setRegulatorsNominal();
  const t0 = performance.now();
  let line = 0;
  const r = core.designReference({ trace: (l) => { if (line++ % 10 === 0) console.log(l.slice(0, 150)); } });
  console.log(`reference core in ${((performance.now() - t0) / 1000).toFixed(0)} s: ${r.passes} passes, converged ${r.converged}, k ${r.k.toFixed(6)}, manual rods in ${r.rodsIn.toFixed(1)}`);
  if (!r.converged) throw new Error('the reference core did not settle');
  const data = core.save();
  writeFileSync(new URL('../public/rbmk/reference.bin', import.meta.url), new Uint8Array(data));
  console.log(`saved public/rbmk/reference.bin, ${(data.byteLength / 1024).toFixed(0)} kB`);
});

/** Seconds the plant is run to settle round the reference core. */
const SETTLE = 600;

it('plant at full power', () => {
  const bytes = readFileSync(new URL('../public/rbmk/reference.bin', import.meta.url));
  const reference = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const sim = new RbmkSim({ reference });
  const said: string[] = [];
  const t0 = performance.now();
  while (sim.time < SETTLE - 1e-6) {
    sim.step(1);
    for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(`${sim.time.toFixed(0)} s: ${e.text}`);
  }
  const o = sim.outputs;
  console.log(
    `plant settled in ${((performance.now() - t0) / 1000).toFixed(0)} s: ${(o.power! / 1e6).toFixed(0)} MW, steam ${(o.steamFlow! * 3.6).toFixed(0)} t/h, feed ${(o.feedFlow! * 3.6).toFixed(0)} t/h, ` +
      `gross ${(o.gross! / 1e6).toFixed(0)} MW, drums ${(o.drumPressure1! / 1e6).toFixed(2)} MPa, level ${(o.level1! * 1000).toFixed(0)} mm, margin ${o.margin!.toFixed(1)} rods`,
  );
  if (said.length) throw new Error(`the plant did not settle quietly:\n${said.join('\n')}`);
  if (o.scram || Math.abs(o.neutronPower! - 1) > 0.01) throw new Error('the plant is not at full power');
  // the app's clock starts from here
  sim.time = 0;
  const data = sim.save();
  writeFileSync(new URL('../public/rbmk/full-power.bin', import.meta.url), new Uint8Array(data));
  console.log(`saved public/rbmk/full-power.bin, ${(data.byteLength / 1024).toFixed(0)} kB`);
});
