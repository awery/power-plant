import { describe, expect, it } from 'vitest';
import { delayedGroups } from '../../src/physics/kinetics/delayed';
import { Diffusion } from '../../src/physics/kinetics/diffusion';
import { Lattice, layers } from '../../src/physics/kinetics/lattice';
import { PointKinetics } from '../../src/physics/kinetics/pointKinetics';
import { DiffusionSolver } from '../../src/physics/kinetics/solver';
import { SpaceKinetics } from '../../src/physics/kinetics/spaceKinetics';

const D = 0.01;
const SIG_A = 0.2;
const SPEED = 5000; // m/s: with nuSigF near 0.2/m the generation time is about 1 ms
const delayed = delayedGroups(0.0065);

/** A bare block of uniform material, made exactly critical. */
function block(nx: number, nz: number, height: number): SpaceKinetics {
  const lat = new Lattice({ nx, ny: nx, pitch: 0.25, dz: layers(height, nz), active: () => true });
  const diffusion = new Diffusion(lat, lat.field().fill(D), { side: 0.02, bottom: 0.02, top: 0.02 });
  const kin = new SpaceKinetics(diffusion, { delayed, speed: SPEED, coarsening: { across: 4, layers: 2 } });
  kin.sigA.fill(SIG_A);
  kin.nuSigF.fill(SIG_A * 1.05);
  const r = kin.solveCriticality();
  kin.productionScale = 1 / r.k;
  kin.solveCriticality();
  kin.makeCritical();
  kin.settle(1);
  return kin;
}

describe('space-time kinetics', () => {
  it('stays put when critical', () => {
    const kin = block(16, 8, 4);
    expect(Math.abs(kin.reactivity)).toBeLessThan(1e-12);
    for (let i = 0; i < 600; i++) kin.step(0.1);
    expect(kin.production).toBeCloseTo(1, 5);
    expect(kin.shapeSolves).toBeGreaterThan(10);
    // left alone, the solver lengthens its own interval
    expect(kin.shapeInterval).toBeCloseTo(kin.maxShapeInterval, 6);
  });

  it('follows point kinetics when the whole core is perturbed alike', () => {
    const kin = block(16, 8, 4);
    const lift = 1.002; // production up 0.2 % everywhere: about 0.3 beta
    for (let i = 0; i < kin.nuSigF.length; i++) kin.nuSigF[i]! *= lift;
    kin.evaluate();
    const rho = kin.reactivity;
    expect(rho).toBeCloseTo(1 - 1 / lift, 9);
    const pk = new PointKinetics(delayed, kin.generation);
    pk.equilibrium(1);
    // the precursors on hand were made at the old production rate, which was lower by the lift
    for (let g = 0; g < pk.c.length; g++) pk.c[g]! /= lift;
    const marks = [0.1, 1, 5, 20];
    let t = 0;
    for (const mark of marks) {
      while (t < mark - 1e-9) {
        kin.step(0.02);
        pk.step(0.02, rho);
        t += 0.02;
      }
      // production rose with nuSigF at once (same flux, more fissions), then with the flux
      expect(kin.production / (pk.n * lift)).toBeCloseTo(1, 4);
    }
    expect(kin.production).toBeGreaterThan(3);
  });

  it('multiplies a source in a shut-down core by one over its distance from critical', () => {
    const lat = new Lattice({ nx: 12, ny: 12, pitch: 0.25, dz: layers(3, 6), active: () => true });
    const diffusion = new Diffusion(lat, lat.field().fill(D), { side: 0.02, bottom: 0.02, top: 0.02 });
    const kin = new SpaceKinetics(diffusion, { delayed, speed: SPEED, coarsening: { across: 4, layers: 2 } });
    kin.sigA.fill(SIG_A);
    kin.nuSigF.fill(SIG_A * 1.05);
    const k0 = kin.solveCriticality().k;
    const at = (k: number): number => {
      kin.productionScale = k / k0;
      expect(kin.solveSource()).toBe(true);
      return kin.production;
    };
    kin.source.fill(1000);
    const far = at(0.9);
    const near = at(0.99);
    const nearer = at(0.995);
    // the fundamental-mode part of the flux grows as 1/(1-k); the rest hardly changes
    expect(nearer / near).toBeGreaterThan(1.9);
    expect(nearer / near).toBeLessThan(2.05);
    expect(near / far).toBeGreaterThan(8);
    expect(near / far).toBeLessThan(11);
    // and it is a steady state: stepping leaves it alone
    for (let i = 0; i < 100; i++) kin.step(0.5);
    expect(kin.production / nearer).toBeCloseTo(1, 4);
    // with the source gone the flux dies away on the delayed neutrons
    kin.source.fill(0);
    for (let i = 0; i < 100; i++) kin.step(0.5);
    expect(kin.production / nearer).toBeLessThan(0.2);
  });

  // The real test: a local change, where the shape has to move. The reference is the same
  // equations integrated head-on with a step of a millisecond.
  it('matches a brute-force integration when an absorber leaves one corner', () => {
    const kin = block(12, 6, 3);
    const lat = kin.diffusion.lattice;
    const n = lat.n;
    const nz = lat.nz;
    // reference state: copies of everything
    const phi = Float64Array.from(kin.shape, (v) => v * kin.amplitude);
    const groups = delayed.lambda.length;
    const prec = Float64Array.from(kin.precursors);
    const sigA = Float64Array.from(kin.sigA);
    const nuSigF = Float64Array.from(kin.nuSigF, (v) => v * kin.productionScale);

    // perturbation: less absorption in a 3 x 3 patch of columns near one corner
    const patch: number[] = [];
    for (let ix = 1; ix <= 3; ix++) for (let iy = 1; iy <= 3; iy++) patch.push(lat.at(ix, iy));
    for (const c of patch) {
      for (let k = 0; k < nz; k++) {
        kin.sigA[c * nz + k]! *= 0.9;
        sigA[c * nz + k]! *= 0.9;
      }
    }

    const solver = new DiffusionSolver(kin.diffusion, { across: 4, layers: 2 });
    const a = lat.field();
    const b = lat.field();
    const dt = 0.001;
    let betaEff = 0;
    for (let g = 0; g < groups; g++) betaEff += (delayed.beta[g]! * delayed.lambda[g]! * dt) / (1 + delayed.lambda[g]! * dt);
    for (let i = 0; i < n; i++) {
      const v = lat.volume(i % nz);
      a[i] = v * (1 / (SPEED * dt) + sigA[i]! - (1 - delayed.total + betaEff) * nuSigF[i]!);
    }
    expect(solver.prepare(a)).toBe(true);
    const reference = (): void => {
      for (let i = 0; i < n; i++) {
        let s = phi[i]! / (SPEED * dt);
        for (let g = 0; g < groups; g++) s += (delayed.lambda[g]! * prec[g * n + i]!) / (1 + delayed.lambda[g]! * dt);
        b[i] = lat.volume(i % nz) * s;
      }
      solver.solve(b, phi, 1e-10, 400);
      for (let g = 0; g < groups; g++) {
        const f = 1 / (1 + delayed.lambda[g]! * dt);
        const gain = dt * delayed.beta[g]!;
        for (let i = 0; i < n; i++) prec[g * n + i] = (prec[g * n + i]! + gain * nuSigF[i]! * phi[i]!) * f;
      }
    };
    const total = (): number => {
      let s = 0;
      for (let i = 0; i < n; i++) s += lat.volume(i % nz) * nuSigF[i]! * phi[i]!;
      return s;
    };
    const nearNode = lat.at(2, 2) * nz + 3;
    const farNode = lat.at(9, 9) * nz + 3;
    const tilt0 = kin.shape[nearNode]! / kin.shape[farNode]!;

    kin.evaluate();
    const rho = kin.reactivity;
    expect(rho).toBeGreaterThan(0.2 * delayed.total);
    expect(rho).toBeLessThan(0.9 * delayed.total);

    let t = 0;
    let step = 0;
    for (const mark of [0.05, 0.3, 1, 2.5]) {
      while (t < mark - 1e-9) {
        reference();
        step++;
        t = step * dt;
        if (step % 5 === 0) kin.step(5 * dt);
      }
      const tiltRef = phi[nearNode]! / phi[farNode]!;
      const tilt = kin.shape[nearNode]! / kin.shape[farNode]!;
      expect(kin.production / total(), `power at ${mark} s`).toBeGreaterThan(0.985);
      expect(kin.production / total(), `power at ${mark} s`).toBeLessThan(1.015);
      expect(tilt / tiltRef, `tilt at ${mark} s`).toBeGreaterThan(0.98);
      expect(tilt / tiltRef, `tilt at ${mark} s`).toBeLessThan(1.02);
      if (mark === 2.5) {
        // the flux has leaned towards the corner, and is still leaning further as the precursors catch up
        expect(tiltRef).toBeGreaterThan(tilt0 * 1.05);
        expect(total()).toBeGreaterThan(1.5);
      }
    }
  });
});
