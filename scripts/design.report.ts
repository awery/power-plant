// `TUNE="..." OUT=<file> npm run sim:report -- scripts/design.report.ts`: design the reference
// core with figures other than those of params.ts, and say what it is like.
import './tune';
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { AR, AZ, LAR, RR, USP } from '../src/plants/rbmk/layout';
import { LAYERS, NEUTRONICS } from '../src/plants/rbmk/params';
import { RbmkCore } from '../src/plants/rbmk/sim/core';

const beta = NEUTRONICS.beta;
const NZ = LAYERS;

it('design', () => {
  const core = new RbmkCore();
  core.setRegulatorsNominal();
  const t0 = performance.now();
  let n = 0;
  const r = core.designReference({ trace: (l) => { if (n++ % (process.env.TRACE ? 1 : 15) === 0) console.log(l.slice(0, 170)); } });
  console.log(`designed in ${((performance.now() - t0) / 1000).toFixed(0)} s: ${r.passes} passes, converged ${r.converged}, k ${r.k.toFixed(6)}, manual rods in ${r.rodsIn.toFixed(1)}`);
  const data = core.save();
  if (process.env.OUT) writeFileSync(process.env.OUT, new Uint8Array(data));
  const b = core.balance;
  const layer = new Float64Array(NZ);
  for (let f = 0; f < core.fuelCount; f++) for (let k = 0; k < NZ; k++) layer[k]! += core.fission[f * NZ + k]!;
  const mean = layer.reduce((a, c) => a + c, 0) / NZ;
  console.log(`margin ${core.margin.toFixed(1)} rods; absorber in ${core.rods.equivalentInserted().toFixed(1)} rod-lengths; peak channel x${(core.peakChannelPower / (core.thermalPower / core.fuelCount)).toFixed(2)}; top less bottom ${(core.axialOffset() * 100).toFixed(1)} %`);
  console.log(`power, bottom to top: ${Array.from(layer, (v) => (v / mean).toFixed(2)).join(' ')}`);
  console.log(`burn-up shape, bottom to top: ${Array.from(core.burnupAxial, (v) => v.toFixed(2)).join(' ')}`);
  console.log(`held (beta, first order): rods ${(b.rods / beta).toFixed(2)}, xenon ${(b.xenon / beta).toFixed(2)}, steam ${(b.steam / beta).toFixed(2)}, fuel ${(b.fuel / beta).toFixed(2)}, graphite ${(b.graphite / beta).toFixed(2)}`);
  const probe = (change: () => void): number => {
    change();
    const k = core.multiplication();
    core.load(data);
    return (k - 1) / beta;
  };
  console.log(`exact, in beta: all rods out ${probe(() => core.rods.setAll(-1, 0)).toFixed(2)}; manual out ${probe(() => core.setManualRods(0)).toFixed(2)}; regulators out ${probe(() => { core.rods.setAll(AR, 0); core.rods.setAll(LAR, 0); }).toFixed(2)}; shortened out ${probe(() => core.rods.setAll(USP, 0)).toFixed(2)}`);
  console.log(`all manual rods in ${probe(() => core.setManualRods(139)).toFixed(2)}; AZ-5 (all but the shortened) ${probe(() => { for (const kind of [RR, AR, LAR, AZ]) core.rods.setAll(kind, 99); }).toFixed(2)}`);
  const scram = (travel: number): number => probe(() => { for (let q = 0; q < core.rods.count; q++) if (core.rods.scrams(q)) core.rods.position[q] = Math.min(core.rods.travel(q), core.rods.position[q]! + travel); });
  console.log(`AZ-5 by travel: 0.5 m ${scram(0.5).toFixed(2)}, 1.25 m ${scram(1.25).toFixed(2)}, 2 m ${scram(2).toFixed(2)}, 4 m ${scram(4).toFixed(2)}`);
  console.log(`steam: all channels voided ${probe(() => { core.coolantDensity.fill(36); core.void.fill(1); }).toFixed(2)}; none ${probe(() => { core.coolantDensity.fill(770); core.void.fill(0); }).toFixed(2)}`);
}, 1_800_000);
