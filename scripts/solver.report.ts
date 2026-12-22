// `npm run sim:report -- scripts/solver.report.ts`: what the flux solver costs on a core-sized mesh.
import { it } from 'vitest';
import { Criticality } from '../src/physics/kinetics/criticality';
import { Diffusion } from '../src/physics/kinetics/diffusion';
import { discLattice, layers } from '../src/physics/kinetics/lattice';
import { DiffusionSolver } from '../src/physics/kinetics/solver';

function time(label: string, runs: number, f: () => void): void {
  for (let i = 0; i < 3; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) f();
  console.log(`  ${label.padEnd(34)} ${((performance.now() - t0) / runs).toFixed(3)} ms`);
}

it('solver cost', () => {
  for (const [radius, nz, across, lay] of [
    [6.9, 16, 4, 4],
    [6.9, 16, 4, 2],
    [6.9, 16, 3, 4],
    [6.9, 16, 6, 4],
    [6.9, 16, 4, 8],
  ] as const) {
    const lat = discLattice(radius, 0.25, layers(8, nz));
    const d = lat.field().fill(0.01);
    const sigA = lat.field().fill(0.2);
    const nuSigF = lat.field();
    // a core of radius 5.9 m inside a reflector, with an absorber in one column in eight
    for (let c = 0; c < lat.columns; c++) {
      const r = Math.hypot(lat.x(c), lat.y(c));
      for (let k = 0; k < nz; k++) {
        const i = c * nz + k;
        const inCore = r < 5.9 && lat.zc[k]! > 0.5 && lat.zc[k]! < 7.5;
        sigA[i] = inCore ? 0.2 : 0.03;
        nuSigF[i] = inCore ? 0.2 * 1.06 : 0;
        if (inCore && (lat.colX[c]! % 4 === 1 && lat.colY[c]! % 4 === 1) && (c % 3 === 0)) {
          sigA[i] = 0.9;
          nuSigF[i] = 0;
        }
      }
    }
    const diffusion = new Diffusion(lat, d, { side: 0.02, bottom: 0.02, top: 0.02 });
    const solver = new DiffusionSolver(diffusion, { across, layers: lay });
    const crit = new Criticality(diffusion, solver);
    const shape = lat.field();
    const size = solver.coarseSize;
    console.log(`${lat.columns} columns x ${nz} layers = ${lat.n} nodes; coarse mesh every ${across} columns and ${lay} layers: ${size.unknowns} unknowns, band ${size.band}`);
    let t0 = performance.now();
    let r = crit.solve(sigA, nuSigF, shape);
    console.log(`  cold criticality: k ${r.k.toFixed(6)}, ${r.passes} passes, ${r.iterations} iterations, ${(performance.now() - t0).toFixed(0)} ms`);
    shape.fill(0);
    t0 = performance.now();
    r = crit.solve(sigA, nuSigF, shape);
    console.log(`  again, warmed up:  k ${r.k.toFixed(6)}, ${r.passes} passes, ${r.iterations} iterations, ${(performance.now() - t0).toFixed(0)} ms`);

    const a = lat.field();
    for (let i = 0; i < lat.n; i++) a[i] = lat.volume(i % nz) * (sigA[i]! - (1 - 0.005) * nuSigF[i]! / r.k + 0.2 * 0.005);
    const x = lat.field();
    const y = lat.field();
    for (let i = 0; i < lat.n; i++) x[i] = Math.sin(i);
    time('apply', 200, () => diffusion.apply(a, x, y));
    time('prepare (factorise blocks)', 20, () => solver.prepare(a));
    // a transient-like solve: the shape after a small change of absorption, starting from the old shape
    const b = lat.field();
    diffusion.apply(a, shape, b);
    for (let c = 0; c < lat.columns; c += 97) for (let k = 0; k < nz; k++) a[c * nz + k]! *= 1.5;
    solver.prepare(a);
    const guess = lat.field();
    let its = 0;
    time('solve to 1e-6 from the old shape', 10, () => {
      guess.set(shape);
      its = solver.solve(b, guess, 1e-6).iterations;
    });
    console.log(`    (${its} iterations)`);
    time('solve to 1e-4 from the old shape', 10, () => {
      guess.set(shape);
      its = solver.solve(b, guess, 1e-4).iterations;
    });
    console.log(`    (${its} iterations)`);
  }
});
