import { describe, expect, it } from 'vitest';
import { BOILING, BoilingChannels, DRY, WETTED, type ChannelGeometry } from '../../src/physics/thermal/channels';
import { newSaturation, saturationAtP, waterEnthalpy } from '../../src/physics/thermal/water';

// A channel of about the size of a pressure-tube reactor's: 7 m heated, 18 rods in an 80 mm tube.
const geometry: ChannelGeometry = {
  height: 7,
  nodes: 14,
  flowArea: 2.235e-3,
  hydraulicDiameter: 8.37e-3,
  heatedPerimeter: 0.769,
  frictionFactor: 0.015,
  spacerLoss: 14,
  fuelHeatCapacity: 6200,
  fuelConductance: 880,
  htcWater: 31000,
  htcMassFlux: 2800,
  htcFilm: 2000,
  riserHeight: 12,
  inertance: 1.5e4,
};

/** Chopped cosine: more power in the middle than at the ends. */
function setPower(bank: BoilingChannels, channel: number, watts: number): void {
  const k = bank.nodes;
  let sum = 0;
  const shape: number[] = [];
  for (let i = 0; i < k; i++) {
    shape.push(Math.cos(((i + 0.5) / k - 0.5) * Math.PI * 0.85));
    sum += shape[i]!;
  }
  for (let i = 0; i < k; i++) bank.power[channel * k + i] = (watts * shape[i]!) / sum;
}

function make(count: number): BoilingChannels {
  const bank = new BoilingChannels(count, geometry);
  bank.pOut = 7e6;
  bank.pIn = 8.0e6;
  bank.fill(waterEnthalpy(270), 6);
  bank.inletLoss.fill(40);
  bank.outletLoss.fill(3);
  return bank;
}

describe('boiling channels', () => {
  it('balances energy and gives a plausible operating point', () => {
    const bank = make(1);
    setPower(bank, 0, 2.0e6);
    bank.settle();
    const w = bank.flowIn[0]!;
    expect(bank.flowOut[0]! / w).toBeCloseTo(1, 6);
    // heat in = enthalpy rise of the flow
    expect((w * (bank.exitEnthalpy[0]! - bank.inletEnthalpy[0]!)) / 2.0e6).toBeCloseTo(1, 5);
    expect(bank.heatToCoolant / 2.0e6).toBeCloseTo(1, 6);
    // a few kilograms a second, a seventh or so of it leaving as steam, most of the exit volume steam
    expect(w).toBeGreaterThan(4);
    expect(w).toBeLessThan(9);
    const sat = saturationAtP(7e6, newSaturation());
    const xExpected = (bank.exitEnthalpy[0]! - sat.hf) / (sat.hg - sat.hf);
    expect(bank.exitQuality[0]!).toBeCloseTo(xExpected, 2); // the top node sits a little below the outlet, at slightly higher pressure
    expect(bank.exitQuality[0]!).toBeGreaterThan(0.08);
    expect(bank.exitQuality[0]!).toBeLessThan(0.3);
    const k = bank.nodes;
    expect(bank.void[k - 1]!).toBeGreaterThan(0.55);
    expect(bank.void[k - 1]!).toBeLessThan(0.85);
    expect(bank.void[0]!).toBe(0);
    // wetted at the bottom, boiling higher up; cladding a few degrees above saturation; fuel some hundreds hotter
    expect(bank.regime[0]).toBe(WETTED);
    expect(bank.regime[k - 3]).toBe(BOILING);
    expect(bank.claddingT[k / 2]! - sat.t).toBeGreaterThan(1);
    expect(bank.claddingT[k / 2]! - sat.t).toBeLessThan(15);
    expect(bank.fuelT[k / 2]!).toBeGreaterThan(450);
    expect(bank.fuelT[k / 2]!).toBeLessThan(900);
    expect(bank.dryoutMargin[0]!).toBeGreaterThan(1.3);
    expect(bank.pBottom).toBeGreaterThan(7.1e6);
    expect(bank.pBottom).toBeLessThan(7.9e6);
  });

  it('gives the void fractions of the drift-flux correlation', () => {
    // one node, fed with a mixture of known quality: 7 MPa, 2800 kg/(m2 s)
    const one: ChannelGeometry = { ...geometry, nodes: 1, height: 0.5, riserHeight: 0 };
    const sat = saturationAtP(7e6, newSaturation());
    const at = (x: number): number => {
      const bank = new BoilingChannels(1, one);
      bank.pOut = 7e6;
      bank.pBottom = 7e6;
      const h = sat.hf + x * (sat.hg - sat.hf);
      bank.fill(h, 2800 * one.flowArea);
      // hold the flow whatever the pressures say
      bank.step(1e9, 0);
      return bank.void[0]!;
    };
    // homogeneous flow would give 0.17, 0.52, 0.69, 0.84; steam slipping ahead leaves less of it in the channel
    expect(at(0.01)).toBeGreaterThan(0.1);
    expect(at(0.01)).toBeLessThan(0.17);
    expect(at(0.05)).toBeGreaterThan(0.38);
    expect(at(0.05)).toBeLessThan(0.5);
    expect(at(0.1)).toBeGreaterThan(0.53);
    expect(at(0.1)).toBeLessThan(0.66);
    expect(at(0.2)).toBeGreaterThan(0.68);
    expect(at(0.2)).toBeLessThan(0.8);
    expect(at(1)).toBe(1);
  });

  it('shares flow between parallel channels according to their power', () => {
    const bank = make(3);
    setPower(bank, 0, 1.0e6);
    setPower(bank, 1, 2.0e6);
    setPower(bank, 2, 3.0e6);
    bank.settle();
    // same pressure difference, more steam, more friction: the hot channel gets less water
    expect(bank.flowIn[0]!).toBeGreaterThan(bank.flowIn[1]!);
    expect(bank.flowIn[1]!).toBeGreaterThan(bank.flowIn[2]!);
    expect(bank.exitQuality[2]!).toBeGreaterThan(bank.exitQuality[0]! * 2.5);
    // opening the hot channel's inlet throttle gives it more, as an operator trimming channel flows does
    const before = bank.flowIn[2]!;
    bank.inletLoss[2] = 15;
    bank.settle();
    expect(bank.flowIn[2]!).toBeGreaterThan(before * 1.1);
    expect(bank.totalFlowIn).toBeCloseTo(bank.flowIn[0]! + bank.flowIn[1]! + bank.flowIn[2]!, 9);
    expect(bank.steamOut).toBeGreaterThan(0);
  });

  it('reaches the same state by stepping in time as by settling', () => {
    const steady = make(1);
    setPower(steady, 0, 2.4e6);
    steady.settle();
    const bank = make(1);
    setPower(bank, 0, 1.2e6);
    bank.settle();
    const x0 = bank.exitQuality[0]!;
    setPower(bank, 0, 2.4e6);
    // the fuel takes seconds to heat up, so the steam follows the power with a lag
    for (let i = 0; i < 50; i++) bank.step(0.02);
    const x1 = bank.exitQuality[0]!;
    expect(x1).toBeGreaterThan(x0);
    expect(x1).toBeLessThan(x0 + 0.5 * (steady.exitQuality[0]! - x0));
    for (let i = 0; i < 6000; i++) bank.step(0.02);
    expect(bank.exitQuality[0]!).toBeCloseTo(steady.exitQuality[0]!, 3);
    expect(bank.flowIn[0]!).toBeCloseTo(steady.flowIn[0]!, 2);
    expect(bank.fuelT[7]!).toBeCloseTo(steady.fuelT[7]!, 0);
    expect(bank.mass).toBeCloseTo(steady.mass, 1);
  });

  it('pushes water out as steam forms, and makes more steam when the flow falls', () => {
    const bank = make(1);
    setPower(bank, 0, 2.0e6);
    bank.settle();
    const void0 = bank.meanVoid;
    const flow0 = bank.flowIn[0]!;
    // the pump head goes: inlet pressure drops towards the outlet pressure plus the column weight
    bank.pIn = 7.25e6;
    let surge = 0;
    for (let i = 0; i < 500; i++) {
      bank.step(0.01);
      surge = Math.max(surge, bank.flowOut[0]! - bank.flowIn[0]!);
    }
    expect(bank.flowIn[0]!).toBeLessThan(flow0 * 0.75);
    expect(bank.meanVoid).toBeGreaterThan(void0 + 0.05);
    expect(surge).toBeGreaterThan(0.05); // more leaves at the top than enters at the bottom while the void grows
  });

  it('dries out when overpowered, and the cladding then runs hot', () => {
    const bank = make(1);
    bank.inletLoss[0] = 250; // a throttled channel
    setPower(bank, 0, 2.0e6);
    bank.settle();
    expect(bank.dryoutMargin[0]!).toBeGreaterThan(1);
    const k = bank.nodes;
    let hottest = 0;
    for (let i = 0; i < k; i++) hottest = Math.max(hottest, bank.claddingT[i]!);
    expect(hottest).toBeLessThan(310);
    setPower(bank, 0, 5.5e6);
    for (let i = 0; i < 4000; i++) bank.step(0.02);
    expect(bank.dryoutMargin[0]!).toBeLessThan(1);
    let dry = 0;
    hottest = 0;
    for (let i = 0; i < k; i++) {
      if (bank.regime[i] === DRY) dry++;
      hottest = Math.max(hottest, bank.claddingT[i]!);
    }
    expect(dry).toBeGreaterThan(0);
    expect(hottest).toBeGreaterThan(600);
  });
});
