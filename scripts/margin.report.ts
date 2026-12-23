// `npm run sim:report -- scripts/margin.report.ts`: what the operating reactivity margin is worth.
// For each saved state: the margin as counted, and k with rods pulled out, everything else held.
import { existsSync, readFileSync } from 'node:fs';
import { it } from 'vitest';
import { AR, AZ, LAR, RR, USP } from '../src/plants/rbmk/layout';
import { NEUTRONICS } from '../src/plants/rbmk/params';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { scramWorth, stateData } from '../test/support/reference';

const keep = process.env.KEEP ?? '';
const beta = NEUTRONICS.beta;

function look(name: string, data: ArrayBuffer, more: boolean): void {
  const sim = new RbmkSim({ start: data });
  const core = sim.core;
  core.updateBalance();
  const margin = core.margin;
  const rods = core.rods;
  const was = Float64Array.from(rods.position);
  const k0 = core.multiplication();
  const kinds: [string, number[]][] = [
    ['manual', [RR]],
    ['regulators', [AR, LAR]],
    ['all', [RR, AZ, AR, LAR, USP]],
  ];
  let text = `${name.padEnd(12)} margin ${margin.toFixed(1)}  rods (first order) ${(core.balance.rods / beta).toFixed(2)} beta  in: ${rods.equivalentInserted().toFixed(1)} whole rods of absorber;`;
  for (const [label, list] of kinds) {
    for (let r = 0; r < rods.count; r++) if (list.includes(rods.kind[r]!)) rods.position[r] = 0;
    const k = core.multiplication();
    text += `  ${label} out: ${((k - k0) / beta).toFixed(2)} beta`;
    rods.position.set(was);
  }
  console.log(text);
  // power along the height (bottom to top, mean 1), and how deep the rods stand
  const nz = core.fission.length / core.fuelCount;
  const layer = new Float64Array(nz);
  for (let f = 0; f < core.fuelCount; f++) for (let k = 0; k < nz; k++) layer[k]! += core.fission[f * nz + k]!;
  const mean = layer.reduce((a, b) => a + b, 0) / nz;
  console.log(`   power, bottom to top: ${Array.from(layer, (v) => (v / mean).toFixed(2)).join(' ')}`);
  const depths = new Array(8).fill(0);
  for (const r of rods.ofKind(RR)) if (was[r]! > 0.01) depths[Math.min(7, Math.floor(was[r]!))]++;
  console.log(`   manual rods in, by depth (0-1 m, 1-2 m, ...): ${depths.join(' ')};  local regulators ${rods.ofKind(LAR).map((r) => was[r]!.toFixed(1)).join(' ')};  automatic ${rods.ofKind(AR).map((r) => was[r]!.toFixed(1)).join(' ')}`);
  console.log(`   shortened rods: ${rods.ofKind(USP).map((r) => was[r]!.toFixed(1)).join(' ')}`);
  console.log(`   manual rods in: ${rods.ofKind(RR).filter((r) => was[r]! > 0.01).map((r) => was[r]!.toFixed(1)).join(' ')}`);
  {
    // what an emergency insertion is worth over its first metres, everything else held
    const saved = core.save();
    let line = '   AZ-5, exact, by travel:';
    for (const travel of [0.5, 1.25, 2, 3, 4]) line += `  ${travel} m ${(scramWorth(core, saved, travel) / beta).toFixed(2)}`;
    console.log(`${line}   (foreseen for 1.25 m: ${(core.scramPreview(1.25) / beta).toFixed(2)})`);
  }
  if (!more) return;
  // how many of each kind are in, and how far
  for (const [label, kind] of [['RR', RR], ['AZ', AZ], ['AR', AR], ['LAR', LAR], ['USP', USP]] as [string, number][]) {
    const list = rods.ofKind(kind);
    const inn = list.filter((r) => rods.position[r]! > 0.01);
    const mean = inn.reduce((s, r) => s + rods.inserted(r), 0) / Math.max(1, inn.length);
    console.log(`   ${label}: ${list.length}, of which ${inn.length} in, mean ${(mean * 100).toFixed(0)} % of travel`);
  }
  // one withdrawn manual rod put fully in: near the middle, and at the edge
  const lat = core.layout.lattice;
  const out = rods.ofKind(RR).filter((r) => was[r]! < 0.01);
  const radius = (r: number): number => Math.hypot(lat.x(rods.column[r]!), lat.y(rods.column[r]!));
  out.sort((p, q) => radius(p) - radius(q));
  for (const r of [out[0]!, out[Math.floor(out.length / 2)]!, out[out.length - 1]!]) {
    rods.position[r] = rods.travel(r);
    const k = core.multiplication();
    console.log(`   one manual rod fully in at ${radius(r).toFixed(1)} m from the axis: ${((k - k0) / beta).toFixed(3)} beta (${((k - k0) * 100).toFixed(3)} %)`);
    rods.position.set(was);
  }
  // everything out, then all manual rods in, then all rods in
  rods.position.fill(0);
  const kOut = core.multiplication();
  for (const r of rods.ofKind(RR)) rods.position[r] = rods.travel(r);
  const kManual = core.multiplication();
  for (let r = 0; r < rods.count; r++) rods.position[r] = rods.travel(r);
  const kAll = core.multiplication();
  console.log(`   from all out (k ${kOut.toFixed(4)}): all manual rods in ${((kManual - kOut) * 100).toFixed(2)} %, every rod in ${((kAll - kOut) * 100).toFixed(2)} %`);
  rods.position.set(was);
}

it('margin', () => {
  const list = (process.env.STATES ?? 'full-power,half-power,h86-a,h86-b').split(',');
  for (const id of list) {
    const file = `${keep}/${id}.bin`;
    if (id.startsWith('h86')) {
      if (keep && existsSync(file)) look(id, readFileSync(file).buffer as ArrayBuffer, false);
    } else look(id, stateData(id), id === 'full-power' && !process.env.STATES);
  }
}, 600_000);
