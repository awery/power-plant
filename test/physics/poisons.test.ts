import { describe, expect, it } from 'vitest';
import { DECAY_HEAT_SHARE, DecayHeat, decayHeatFraction } from '../../src/physics/kinetics/decayHeat';
import { XENON_U235, XenonField } from '../../src/physics/kinetics/xenon';

describe('iodine and xenon', () => {
  const f = 1e19; // fissions/(m3 s)
  const b = 1e-4; // burn-out, 1/s: a high-flux reactor

  it('settles at the equilibrium the balance gives, whatever the step', () => {
    const quick = new XenonField(1);
    const slow = new XenonField(1);
    // ten days: iodine, the slower of the two to settle, needs a dozen half-lives
    for (let i = 0; i < 14400; i++) quick.step(60, [f], [b]);
    for (let i = 0; i < 20; i++) slow.step(43200, [f], [b]);
    const expected = ((XENON_U235.yieldIodine + XENON_U235.yieldXenon) * f) / (XENON_U235.lambdaXenon + b);
    expect(quick.xenon[0]! / expected).toBeCloseTo(1, 6);
    expect(slow.xenon[0]! / expected).toBeCloseTo(1, 6);
    expect(quick.iodine[0]! / ((XENON_U235.yieldIodine * f) / XENON_U235.lambdaIodine)).toBeCloseTo(1, 6);
  });

  it('peaks some ten hours after shutdown, then decays away', () => {
    const shutdown = (burnout: number): { peakAt: number; rise: number; left: number } => {
      const x = new XenonField(1);
      x.equilibrium([f], [burnout]);
      const start = x.xenon[0]!;
      let peak = start;
      let peakAt = 0;
      for (let minute = 1; minute <= 72 * 60; minute++) {
        x.step(60, [0], [0]);
        if (x.xenon[0]! > peak) {
          peak = x.xenon[0]!;
          peakAt = minute / 60;
        }
      }
      return { peakAt, rise: peak / start, left: x.xenon[0]! / start };
    };
    // The higher the flux before shutdown, the less xenon there was to start with compared with the
    // iodine in store, and the later and higher the peak. The limit for very high flux is
    // ln(lI/lX)/(lI - lX) = 11.1 h.
    const power = shutdown(1e-4);
    expect(power.peakAt).toBeGreaterThan(8);
    expect(power.peakAt).toBeLessThan(10);
    expect(power.rise).toBeGreaterThan(1.8);
    expect(power.rise).toBeLessThan(3);
    expect(power.left).toBeLessThan(0.3);
    const extreme = shutdown(3e-3);
    expect(extreme.peakAt).toBeGreaterThan(10.6);
    expect(extreme.peakAt).toBeLessThan(11.2);
    const low = shutdown(1e-5);
    expect(low.peakAt).toBeLessThan(power.peakAt);
    expect(low.rise).toBeLessThan(1.3);
  });

  it('rises less, and sooner, after a cut to half power', () => {
    const x = new XenonField(1);
    x.equilibrium([f], [b]);
    const start = x.xenon[0]!;
    let peak = start;
    let peakAt = 0;
    for (let minute = 1; minute <= 120 * 60; minute++) {
      x.step(60, [f / 2], [b / 2]);
      if (x.xenon[0]! > peak) {
        peak = x.xenon[0]!;
        peakAt = minute / 60;
      }
    }
    expect(peak / start).toBeGreaterThan(1.1);
    expect(peak / start).toBeLessThan(1.6);
    expect(peakAt).toBeGreaterThan(3);
    expect(peakAt).toBeLessThan(8);
    // and ends at the new, somewhat lower equilibrium
    expect(x.xenon[0]! / x.equilibriumXenon(f / 2, b / 2)).toBeCloseTo(1, 4);
    expect(x.equilibriumXenon(f / 2, b / 2)).toBeLessThan(start);
  });

  it('agrees with small steps when stepped by the hour', () => {
    const fine = new XenonField(1);
    const coarse = new XenonField(1);
    fine.equilibrium([f], [b]);
    coarse.equilibrium([f], [b]);
    for (let i = 0; i < 6 * 3600; i++) fine.step(1, [f * 0.1], [b * 0.1]);
    for (let i = 0; i < 6; i++) coarse.step(3600, [f * 0.1], [b * 0.1]);
    expect(coarse.xenon[0]! / fine.xenon[0]!).toBeCloseTo(1, 8);
  });
});

describe('decay heat', () => {
  it('follows the standard curve', () => {
    expect(DECAY_HEAT_SHARE).toBeGreaterThan(0.06);
    expect(DECAY_HEAT_SHARE).toBeLessThan(0.072);
    expect(decayHeatFraction(1)).toBeCloseTo(12.31 / 200, 4);
    expect(decayHeatFraction(3600)).toBeGreaterThan(0.012);
    expect(decayHeatFraction(3600)).toBeLessThan(0.016);
    expect(decayHeatFraction(86400)).toBeGreaterThan(0.004);
    expect(decayHeatFraction(86400)).toBeLessThan(0.006);
    // falls steadily
    let last = 1;
    for (let e = -1; e <= 8; e += 0.25) {
      const v = decayHeatFraction(10 ** e);
      expect(v).toBeLessThan(last);
      last = v;
    }
  });

  it('builds up with operation and drains after shutdown', () => {
    const d = new DecayHeat(2);
    d.equilibrium([1000, 500]);
    expect(d.at(0) / 1000).toBeCloseTo(DECAY_HEAT_SHARE, 10);
    expect(d.total() / 1500).toBeCloseTo(DECAY_HEAT_SHARE, 10);
    for (let i = 0; i < 100; i++) d.step(1, [0, 0]);
    expect(d.at(0) / 1000).toBeCloseTo(decayHeatFraction(100), 10);
    // a reactor that has run one day has less decay heat an hour after shutdown than one that ran for years
    const young = new DecayHeat(1);
    young.afterOperation([1000], 86400);
    const old = new DecayHeat(1);
    old.equilibrium([1000]);
    young.step(3600, [0]);
    old.step(3600, [0]);
    expect(young.at(0)).toBeLessThan(old.at(0) * 0.85);
    expect(young.at(0)).toBeGreaterThan(old.at(0) * 0.4);
    // stepping in one go or in many is the same
    const a = new DecayHeat(1);
    const b2 = new DecayHeat(1);
    for (let i = 0; i < 1000; i++) a.step(1, [700]);
    b2.step(1000, [700]);
    expect(a.at(0) / b2.at(0)).toBeCloseTo(1, 10);
  });
});
