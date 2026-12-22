// A steam turbine with its generator, and the condenser it exhausts into.
//
// Steam flow through a turbine is set by its inlet: the nozzles are near sonic, so the mass flow is
// proportional to the pressure ahead of them times the opening of the governor valves. The work
// extracted is a fixed share of the ideal (constant-entropy) enthalpy drop from inlet to condenser;
// that share lumps blade efficiency, the moisture removed between cylinders and the steam bled off
// to heat the feedwater.
//
// The rotor is one inertia. Tied to the grid its speed is the grid's, and the difference between
// what the steam gives and what the losses take goes out as electricity. Cut loose, it speeds up
// or coasts down according to the same balance, and a generator feeding only the plant's own
// motors slows as it gives up its kinetic energy to them.

import { isentropicEnthalpy, newSaturation, saturationAtP, saturationPressure, saturationAtT } from '../thermal/water';

export interface TurbineSpec {
  /** Rated speed, rad/s (314.16 for 3000 rpm). */
  speed: number;
  /** Steam flow at rated inlet pressure with the valves wide open, kg/s, and that pressure, Pa. */
  flow: number;
  pressure: number;
  /** Share of the ideal enthalpy drop that reaches the shaft. */
  efficiency: number;
  /** Rated electrical output, W. */
  power: number;
  /** Kinetic energy of the whole rotor at rated speed, J (inertia constant H times rating). */
  kineticEnergy: number;
  /** Friction, windage and generator losses at rated speed, W; they fall as speed cubed. */
  losses: number;
}

export class TurbineGenerator {
  /** Rotor speed, rad/s. */
  speed = 0;
  /** Governor valve opening 0..1 and stop valve 0..1 (inputs; the stop valve is moved by trips). */
  valve = 0;
  stopValve = 0;
  /** Whether the generator breaker to the grid is closed. */
  synchronised = false;
  /** Steam taken, kg/s; shaft power from the steam, W; electrical output, W (negative: motoring off the grid). */
  steamFlow = 0;
  shaftPower = 0;
  electricalPower = 0;
  /** Enthalpy of the exhaust going to the condenser, J/kg. */
  exhaustEnthalpy = 0;

  readonly inertia: number;
  private readonly sat = newSaturation();

  constructor(readonly spec: TurbineSpec) {
    this.inertia = (2 * spec.kineticEnergy) / (spec.speed * spec.speed);
  }

  /** Generator frequency, Hz, for a two-pole machine at 3000 rpm rated. */
  get frequency(): number {
    return (50 * this.speed) / this.spec.speed;
  }

  /** Steam the turbine would take with its valves as they are, kg/s, at a steam pressure and a condenser pressure. */
  steamFlowAt(pSteam: number, pCondenser: number): number {
    const s = this.spec;
    const opening = Math.min(this.valve, 1) * (this.stopValve > 0.02 ? 1 : 0) * Math.min(1, this.stopValve * 5);
    // choked inlet: flow proportional to upstream pressure; falls away when the back pressure approaches it
    const ratio = Math.min(1, pCondenser / Math.max(pSteam, 1));
    return s.flow * opening * (pSteam / s.pressure) * Math.sqrt(Math.max(0, 1 - ratio * ratio));
  }

  /**
   * Advance by dt.
   * @param pSteam steam pressure ahead of the stop valves, Pa (saturated steam)
   * @param pCondenser condenser pressure, Pa
   * @param gridSpeed grid frequency as a rotor speed, rad/s (used when synchronised)
   * @param islandLoad electrical load the generator feeds when not on the grid, W
   */
  step(dt: number, pSteam: number, pCondenser: number, gridSpeed: number, islandLoad: number): void {
    const s = this.spec;
    this.steamFlow = this.steamFlowAt(pSteam, pCondenser);
    const inlet = saturationAtP(pSteam, this.sat);
    const hIn = inlet.hg;
    const hIdeal = isentropicEnthalpy(inlet.sg, pCondenser);
    const drop = Math.max(0, hIn - hIdeal);
    // off-speed the blades work badly: parabolic in speed ratio around the rated speed
    const n = this.speed / s.speed;
    const speedFactor = Math.max(0, n * (2 - n));
    this.shaftPower = this.steamFlow * drop * s.efficiency * speedFactor;
    this.exhaustEnthalpy = hIn - drop * s.efficiency * speedFactor;
    const losses = s.losses * n * n * n;

    if (this.synchronised) {
      this.speed = gridSpeed;
      this.electricalPower = this.shaftPower - losses;
    } else {
      // free rotor: d(1/2 I w2)/dt = shaft - losses - load
      const net = this.shaftPower - losses - islandLoad;
      const energy = Math.max(0, 0.5 * this.inertia * this.speed * this.speed + net * dt);
      this.speed = Math.sqrt((2 * energy) / this.inertia);
      this.electricalPower = islandLoad;
    }
  }
}

export interface CondenserSpec {
  /** Cooling water flow, kg/s, at full circulation. */
  coolingFlow: number;
  /** Number of transfer units at full flow (UA / (m cp)); 1 to 1.5 for power plant condensers. */
  transferUnits: number;
  /** Heat capacity of the shell, tubes and hotwell water, J/K: how slowly the vacuum follows the load. */
  heatCapacity: number;
}

export class Condenser {
  /** Steam-side temperature, C, and pressure, Pa. */
  temperature = 30;
  pressure = 4000;
  /** Air leaking in raises the pressure above what the temperature gives, Pa. */
  airPressure = 0;
  /** Heat rejected to the cooling water at the last step, W, and its outlet temperature, C. */
  heatRejected = 0;
  coolingOutlet = 20;
  private readonly sat = newSaturation();

  constructor(readonly spec: CondenserSpec) {}

  /**
   * Advance by dt with `steam` kg/s arriving at enthalpy h, cooling water entering at tCooling (C)
   * with the given fraction of full flow. Returns the condensate flow, kg/s (all the steam, at
   * saturation temperature).
   */
  step(dt: number, steam: number, h: number, tCooling: number, coolingFraction: number): number {
    const s = this.spec;
    const cp = 4186;
    const flow = Math.max(1e-3, s.coolingFlow * coolingFraction);
    const effectiveness = 1 - Math.exp((-s.transferUnits * s.coolingFlow) / flow / Math.max(1, Math.pow(s.coolingFlow / flow, 0.2)));
    const sat = saturationAtT(this.temperature, this.sat);
    const heatIn = steam * Math.max(0, h - sat.hf);
    const conductance = effectiveness * flow * cp;
    // implicit: the shell temperature relaxes towards the value at which the cooling water takes all the heat
    this.temperature = (s.heatCapacity * this.temperature + dt * (heatIn + conductance * tCooling)) / (s.heatCapacity + dt * conductance);
    this.heatRejected = conductance * (this.temperature - tCooling);
    this.coolingOutlet = tCooling + this.heatRejected / (flow * cp);
    this.pressure = saturationPressure(this.temperature) + this.airPressure;
    return steam;
  }
}
