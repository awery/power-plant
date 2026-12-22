import { describe, expect, it } from 'vitest';
import { Criticality } from '../../src/physics/kinetics/criticality';
import { Diffusion } from '../../src/physics/kinetics/diffusion';
import { discLattice, Lattice, layers } from '../../src/physics/kinetics/lattice';
import { DiffusionSolver } from '../../src/physics/kinetics/solver';

// A bare homogeneous reactor has a textbook answer: k = k_inf / (1 + M2 B2), with M2 = D / Sigma_a
// the migration area and B2 the geometric buckling of the shape.
const D = 0.01; // m
const SIG_A = 0.2; // 1/m: M2 = 0.05 m2, M = 22 cm
const K_INF = 1.05;

function uniform(lat: Lattice): { sigA: Float64Array; nuSigF: Float64Array; d: Float64Array } {
  return { sigA: lat.field().fill(SIG_A), nuSigF: lat.field().fill(SIG_A * K_INF), d: lat.field().fill(D) };
}

describe('diffusion solver', () => {
  it('solves a system to the tolerance asked, from any start', () => {
    const lat = discLattice(3, 0.25, layers(4, 8));
    const m = uniform(lat);
    const diffusion = new Diffusion(lat, m.d, { side: 0.02, bottom: 0.02, top: 0.02 });
    const solver = new DiffusionSolver(diffusion);
    const a = lat.field();
    for (let i = 0; i < lat.n; i++) a[i] = lat.volume(i % lat.nz) * SIG_A * (0.02 + 0.3 * ((i * 7919) % 13 === 0 ? 1 : 0));
    expect(solver.prepare(a)).toBe(true);
    const truth = lat.field();
    for (let i = 0; i < lat.n; i++) truth[i] = Math.sin(i * 0.37) + 2;
    const b = lat.field();
    diffusion.apply(a, truth, b);
    const x = lat.field();
    const result = solver.solve(b, x, 1e-10, 300);
    expect(result.ok).toBe(true);
    expect(result.iterations).toBeLessThan(60);
    let worst = 0;
    for (let i = 0; i < lat.n; i++) worst = Math.max(worst, Math.abs(x[i]! - truth[i]!));
    expect(worst).toBeLessThan(1e-6);
    // starting from the answer costs nothing
    expect(solver.solve(b, x, 1e-8).iterations).toBe(0);
  });

  it('refuses a matrix that is not positive definite', () => {
    const lat = discLattice(3, 0.25, layers(4, 8));
    const m = uniform(lat);
    const diffusion = new Diffusion(lat, m.d, { side: 0, bottom: 0, top: 0 });
    const solver = new DiffusionSolver(diffusion);
    const a = lat.field();
    // far more production than loss: no steady solution exists
    for (let i = 0; i < lat.n; i++) a[i] = -lat.volume(i % lat.nz) * SIG_A * 0.5;
    const prepared = solver.prepare(a);
    const b = lat.field().fill(1);
    const x = lat.field();
    expect(prepared && solver.solve(b, x).ok).toBe(false);
  });
});

describe('criticality', () => {
  it('finds k of a bare slab-sided block', () => {
    // 6 m x 6 m x 7 m, zero flux on the faces
    const lat = new Lattice({ nx: 24, ny: 24, pitch: 0.25, dz: layers(7, 28), active: () => true });
    const m = uniform(lat);
    const diffusion = new Diffusion(lat, m.d, { side: 0, bottom: 0, top: 0 });
    const crit = new Criticality(diffusion, new DiffusionSolver(diffusion));
    const shape = lat.field();
    const r = crit.solve(m.sigA, m.nuSigF, shape);
    expect(r.converged).toBe(true);
    const b2 = 2 * (Math.PI / 6) ** 2 + (Math.PI / 7) ** 2;
    const exact = K_INF / (1 + (D / SIG_A) * b2);
    // the mesh is as coarse as the migration length, yet the fundamental mode is smooth enough
    expect(Math.abs(r.k - exact)).toBeLessThan(2e-4);
    // the shape is the product of three half-cosines
    const centre = lat.at(12, 12) * lat.nz + 14;
    const edge = lat.at(0, 12) * lat.nz + 14;
    expect(shape[edge]! / shape[centre]!).toBeCloseTo(Math.sin((Math.PI * 0.125) / 6) / Math.sin((Math.PI * 3.125) / 6), 2);
  });

  it('finds k of a bare cylinder the size of a large graphite core', () => {
    const radius = 5.9;
    const height = 7;
    const lat = discLattice(radius, 0.25, layers(height, 14));
    const m = uniform(lat);
    const diffusion = new Diffusion(lat, m.d, { side: 0, bottom: 0, top: 0 });
    const solver = new DiffusionSolver(diffusion);
    const crit = new Criticality(diffusion, solver);
    const shape = lat.field();
    const t0 = performance.now();
    const r = crit.solve(m.sigA, m.nuSigF, shape);
    const ms = performance.now() - t0;
    expect(r.converged).toBe(true);
    // the staircase edge of the lattice encloses the same area as a circle of this radius
    const equivalent = Math.sqrt((lat.columns * 0.25 * 0.25) / Math.PI);
    const b2 = (2.4048 / equivalent) ** 2 + (Math.PI / height) ** 2;
    const exact = K_INF / (1 + (D / SIG_A) * b2);
    expect(Math.abs(r.k - exact)).toBeLessThan(3e-4);
    // radial shape: Bessel J0, here checked at half radius against the centre (J0(1.2024) = 0.6711)
    const mid = Math.floor(lat.nx / 2);
    const centre = lat.at(mid, mid) * lat.nz + 7;
    const half = lat.at(mid + Math.round(equivalent / 2 / 0.25), mid) * lat.nz + 7;
    const rHalf = Math.hypot(lat.x(lat.at(mid + Math.round(equivalent / 2 / 0.25), mid)), lat.y(lat.at(mid, mid)));
    const x = (2.4048 * rHalf) / equivalent;
    const j0 = 1 - x ** 2 / 4 + x ** 4 / 64 - x ** 6 / 2304 + x ** 8 / 147456;
    const rc = Math.hypot(lat.x(lat.at(mid, mid)), lat.y(lat.at(mid, mid)));
    const xc = (2.4048 * rc) / equivalent;
    const j0c = 1 - xc ** 2 / 4 + xc ** 4 / 64;
    expect(shape[half]! / shape[centre]! / (j0 / j0c)).toBeCloseTo(1, 2);
    console.log(
      `bare cylinder: ${lat.columns} columns, ${lat.n} nodes, k ${r.k.toFixed(6)} (exact ${exact.toFixed(6)}), ` +
        `${r.passes} passes, ${r.iterations} iterations, ${ms.toFixed(0)} ms`,
    );
  });

  it('starts from a previous shape in a few passes', () => {
    const lat = discLattice(5.9, 0.25, layers(7, 14));
    const m = uniform(lat);
    const diffusion = new Diffusion(lat, m.d, { side: 0.02, bottom: 0.02, top: 0.02 });
    const crit = new Criticality(diffusion, new DiffusionSolver(diffusion));
    const shape = lat.field();
    const first = crit.solve(m.sigA, m.nuSigF, shape);
    // an absorber goes into one column near the edge
    const c = lat.at(Math.floor(lat.nx / 2) + 14, Math.floor(lat.ny / 2));
    for (let k = 0; k < lat.nz; k++) m.sigA[c * lat.nz + k] = SIG_A * 6;
    const second = crit.solve(m.sigA, m.nuSigF, shape);
    expect(second.converged).toBe(true);
    expect(second.k).toBeLessThan(first.k);
    expect(first.k - second.k).toBeLessThan(0.002);
    expect(second.iterations).toBeLessThan(first.iterations);
    // the flux dips at the absorber and the whole shape leans away from it
    const near = lat.at(Math.floor(lat.nx / 2) + 12, Math.floor(lat.ny / 2)) * lat.nz + 7;
    const far = lat.at(Math.floor(lat.nx / 2) - 12, Math.floor(lat.ny / 2)) * lat.nz + 7;
    expect(shape[near]!).toBeLessThan(shape[far]!);
  });
});
