import { describe, expect, it } from 'vitest';
import {
  isentropicEnthalpy,
  newSaturation,
  saturationAtP,
  saturationAtT,
  saturationExact,
  saturationPressure,
  saturationTemperature,
  steamDensity,
  steamEnthalpy,
  surfaceTension,
  waterDensityAtEnthalpy,
  waterEnthalpy,
  waterSpecificHeat,
  waterTemperature,
  waterViscosity,
} from '../../src/physics/thermal/water';

const near = (got: number, want: number, rel: number): void => {
  expect(Math.abs(got - want) / Math.abs(want), `${got} against ${want}`).toBeLessThan(rel);
};

describe('saturation line', () => {
  // The check values printed in the IAPWS supplementary release itself.
  it('reproduces the IAPWS check values', () => {
    const s = newSaturation();
    saturationExact(273.16, s);
    near(s.p, 611.657, 1e-5);
    near(s.rhof, 999.789, 1e-5);
    near(s.rhog, 0.00485426, 1e-5);
    expect(Math.abs(s.hf)).toBeLessThan(5); // 0.6 J/kg at the triple point
    near(s.hg, 2500.5e3, 1e-4);
    expect(Math.abs(s.sf)).toBeLessThan(0.02);
    near(s.sg, 9.154e3, 1e-4);

    saturationExact(373.1243, s);
    near(s.p, 101325, 1e-5);
    near(s.rhof, 958.365, 1e-5);
    near(s.rhog, 0.597586, 1e-5);
    near(s.hf, 419.05e3, 1e-4);
    near(s.hg, 2675.7e3, 1e-4);
    near(s.sf, 1.307e3, 5e-4);
    near(s.sg, 7.355e3, 1e-4);
  });

  // Steam tables (IAPWS-95) at pressures a boiling reactor and its condenser work at.
  it('agrees with the steam tables at plant pressures', () => {
    const s = newSaturation();
    saturationAtP(7e6, s);
    near(s.t, 285.83, 2e-4);
    near(s.hf, 1267.7e3, 5e-4);
    near(s.hg, 2772.6e3, 5e-4);
    near(s.rhof, 739.72, 5e-4);
    near(s.rhog, 36.525, 1e-3);
    near(s.sf, 3.1220e3, 1e-3);
    near(s.sg, 5.8148e3, 1e-3);

    saturationAtP(5000, s);
    near(s.t, 32.875, 5e-4);
    near(s.hf, 137.75e3, 1e-3);
    near(s.hg, 2560.7e3, 5e-4);

    saturationAtP(15e6, s);
    near(s.t, 342.16, 2e-4);
    near(s.hf, 1610.2e3, 1e-3);
    near(s.hg, 2610.7e3, 1e-3);
  });

  it('reads the same state by temperature and by pressure', () => {
    const a = newSaturation();
    const b = newSaturation();
    for (const t of [20, 60, 100, 165, 270, 284, 300, 340]) {
      saturationAtT(t, a);
      saturationAtP(a.p, b);
      near(b.t, t, 1e-5);
      near(b.hf, a.hf, 1e-5);
      near(b.rhog, a.rhog, 1e-4);
      near(saturationTemperature(saturationPressure(t)), t, 1e-5);
    }
  });

  it('stays at the ends of the tables outside them', () => {
    const s = newSaturation();
    saturationAtP(40e6, s);
    expect(s.t).toBeCloseTo(370, 3);
    saturationAtP(10, s);
    expect(s.t).toBeCloseTo(0.01, 3);
    expect(Number.isFinite(saturationAtP(0, s).hf)).toBe(true);
  });
});

describe('water and steam off the saturation line', () => {
  it('turns enthalpy back into temperature', () => {
    for (const t of [5, 40, 165, 270, 300]) expect(waterTemperature(waterEnthalpy(t))).toBeCloseTo(t, 4);
    near(waterDensityAtEnthalpy(waterEnthalpy(270)), 767.5, 2e-3);
  });

  it('gives sensible transport properties', () => {
    near(waterSpecificHeat(20), 4183, 5e-3);
    near(waterSpecificHeat(270), 4990, 4e-2);
    near(waterViscosity(20), 1.002e-3, 0.03);
    near(waterViscosity(100), 0.282e-3, 0.06);
    near(waterViscosity(285), 0.094e-3, 0.06);
    near(surfaceTension(100), 0.05891, 5e-3);
    near(surfaceTension(285), 0.0177, 2e-2);
  });

  it('approximates superheated steam within a few per cent', () => {
    near(steamEnthalpy(7e6, 400), 3159e3, 0.02);
    near(steamEnthalpy(7e6, 300), 2839e3, 0.01);
    near(steamEnthalpy(0.3e6, 260), 2988e3, 0.01);
    near(steamDensity(7e6, 400), 25.03, 0.04);
    near(steamDensity(0.1e6, 200), 0.4603, 0.02);
  });

  // 7 MPa dry saturated steam to 5 kPa at constant entropy ends at about 67.7 % quality.
  it('expands wet steam at constant entropy', () => {
    const s = newSaturation();
    saturationAtP(7e6, s);
    const h2 = isentropicEnthalpy(s.sg, 5000);
    saturationAtP(5000, s);
    const x = (h2 - s.hf) / (s.hg - s.hf);
    expect(x).toBeGreaterThan(0.66);
    expect(x).toBeLessThan(0.69);
  });
});
