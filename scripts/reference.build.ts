// `npm run build:states`: settle the reference core (full power, xenon and graphite in balance, fuel arranged
// to suit) and save it. Takes a minute or two. Needed again whenever params.ts or the core model changes;
// a test says so.
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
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
