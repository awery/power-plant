// Feedwater: deaerators, feed pumps, the feed valves of each half and their level regulators.
//
// Condensate from the turbines' condensers is pumped to the deaerators, where steam taken from
// the steam headers heats it to 165 C and drives the dissolved gases out. Five electric pumps
// (four running) take it from there and push it, through one regulating valve for each half of
// the circuit, into the drum separators.
//
// Each half has a level regulator that works the valve from three measurements: the drum level,
// the steam leaving and the feedwater arriving. Beside each main valve there is a small start-up
// valve for low flows. The main valves are coarse: they do not answer a small change of demand,
// so at a few per cent of full flow they hunt, and the operator who has not gone over to the
// start-up valves finds himself chasing the level by hand. That is where the staff of unit 4
// were in the last hour.

import { Pid } from '../../../physics/control/pid';
import { TwoPhaseVessel } from '../../../physics/thermal/drum';
import { Pump, type MotorSpec, type PumpSpec } from '../../../physics/thermal/pump';
import { waterDensity } from '../../../physics/thermal/water';
import { CIRCUIT, FEEDWATER, PUMPS } from '../params';
import type { Loop, Supply } from './circuit';
import { HEATING_STEAM } from './steam';

const G0 = 9.80665;
const RHO = waterDensity(FEEDWATER.temperature);

export const FEED_PUMP_SPEC: PumpSpec = {
  speed: 100 * Math.PI,
  flow: FEEDWATER.pumpFlow,
  head: FEEDWATER.pumpRise / (RHO * G0),
  efficiency: 0.8,
  shutoffHead: 1.25,
  shutoffTorque: 0.45,
  coastHalfTime: 3,
  density: RHO,
  npshRequired: 15,
};
const FEED_MOTOR: MotorSpec = { synchronousSpeed: 100 * Math.PI, frequency: 50, ratedSlip: 0.008, maxTorque: 2.2 };

/** Full-power feed flow to one half, kg/s. */
const HALF_FLOW = CIRCUIT.steamFlow / 2;
/** Pressure at the pump suction: the deaerators stand above the pumps. */
const SUCTION = FEEDWATER.deaeratorPressure + RHO * G0 * FEEDWATER.deaeratorHeight;
/** Water has to be lifted from the pumps to the drums. */
const LIFT = RHO * G0 * (PUMPS.drumAbovePump + 10);
const CURVE = (FEEDWATER.pumpRise * (FEED_PUMP_SPEC.shutoffHead - 1)) / (FEEDWATER.pumpFlow * FEEDWATER.pumpFlow);
/** Discharge pressure with four pumps at full power, and from it what a main valve passes wide open: kg/s per root of (density times pressure drop). */
const Q_NORMAL = CIRCUIT.steamFlow / RHO / (FEEDWATER.pumps - 1);
const DISCHARGE = SUCTION + FEEDWATER.pumpRise * FEED_PUMP_SPEC.shutoffHead - CURVE * Q_NORMAL * Q_NORMAL;
const VALVE = HALF_FLOW / (FEEDWATER.ratedOpening * Math.sqrt(RHO * (DISCHARGE - LIFT - CIRCUIT.drumPressure)));
/** The steam line that heats the deaerators passes this much wide open at rated pressure, kg/s. */
export const HEATING_CAPACITY = 1.5 * HEATING_STEAM;

export class Feedwater {
  /** The deaerators, as one vessel. */
  readonly deaerator = new TwoPhaseVessel({ volume: FEEDWATER.deaeratorVolume, height: 4 });
  readonly pumps: Pump[] = [];

  // --- commands (inputs), one of each for each half
  /** Level regulator on automatic. */
  readonly auto = [true, true];
  /** Level it holds, m against the gauge zero. */
  readonly levelSet = new Float64Array(2);
  /** The regulator (or the operator) works the start-up valve instead of the main one. */
  readonly onStartup = [false, false];
  /** Valve demand when on manual, 0 to 1, for the valve in use. */
  readonly manual = new Float64Array(2);

  /** Fault: the valves of a half no longer answer; they stay where they are. */
  readonly stuck = [false, false];

  // --- state and results
  /** Openings of the main and start-up valves. */
  readonly mainValve = new Float64Array(2);
  readonly startupValve = new Float64Array(2);
  /** Feedwater to each half, kg/s; the feed header pressure, Pa; flow through each pump, m3/s. */
  readonly flow = new Float64Array(2);
  headerPressure = DISCHARGE;
  readonly pumpFlow = new Float64Array(FEEDWATER.pumps);
  /** Feedwater temperature, C, and enthalpy, J/kg. */
  temperature: number = FEEDWATER.temperature;
  enthalpy = 0;
  /** Opening of the deaerator heating steam valve, and make-up water going in, kg/s. */
  heatingValve = 0;
  makeupFlow = 0;
  /** Deaerator water, as a fraction of the vessel's volume. */
  deaeratorLevel: number = FEEDWATER.deaeratorFill;

  private readonly level = [new Pid({ gain: 1, integralTime: 60, min: -0.35, max: 0.35 }), new Pid({ gain: 1, integralTime: 60, min: -0.35, max: 0.35 })];
  private readonly demand = new Float64Array(2);
  private readonly heating = new Pid({ gain: 8, integralTime: 20, min: 0, max: 1 });
  private readonly makeup = new Pid({ gain: 4, integralTime: 120, min: 0, max: 1 });

  constructor() {
    for (let i = 0; i < FEEDWATER.pumps; i++) this.pumps.push(new Pump(FEED_PUMP_SPEC, FEED_MOTOR));
    this.deaerator.set(FEEDWATER.deaeratorPressure, FEEDWATER.deaeratorFill);
    this.enthalpy = this.deaerator.sat.hf;
  }

  /** Start in step with a steady state: the pumps given running at speed, valves passing `steam` kg/s in all. */
  initialise(steam: number, running: boolean[]): void {
    this.deaerator.set(FEEDWATER.deaeratorPressure, FEEDWATER.deaeratorFill);
    this.enthalpy = this.deaerator.sat.hf;
    this.temperature = this.deaerator.temperature;
    this.pumps.forEach((pump, i) => {
      pump.speed = running[i] ? FEED_PUMP_SPEC.speed * (1 - FEED_MOTOR.ratedSlip) : 0;
    });
    const share = steam / CIRCUIT.steamFlow;
    for (let i = 0; i < 2; i++) {
      this.mainValve[i] = this.manual[i] = FEEDWATER.ratedOpening * share;
      this.startupValve[i] = 0;
      this.flow[i] = steam / 2;
      this.demand[i] = this.mainValve[i]!;
      this.level[i]!.track(0);
    }
    this.heatingValve = (share * HEATING_STEAM) / HEATING_CAPACITY;
    this.heating.track(this.heatingValve);
    this.makeup.track(0);
  }

  /**
   * One step. Steam for heating arrives as the steam system worked out for the valve opening
   * this object showed it; condensate comes from the condensers if their pumps run.
   */
  step(dt: number, loops: Loop[], supply: (pump: number) => Supply, heatingFlow: number, heatingEnthalpy: number, condensateFlow: number, condensateEnthalpy: number): void {
    const dea = this.deaerator;

    // --- level regulators and valves
    for (let i = 0; i < 2; i++) {
      const loop = loops[i]!;
      let wanted: number;
      if (this.auto[i]) {
        // three elements: steam leaving sets the feed wanted, the level error trims it, the measured feed closes the loop
        const trim = this.level[i]!.step(dt, (this.levelSet[i]! - loop.level) / 0.5);
        const flowWanted = Math.max(0, loop.steamFlow / HALF_FLOW + trim);
        this.demand[i] = Math.min(1, Math.max(0, this.demand[i]! + 0.25 * dt * (flowWanted - this.flow[i]! / HALF_FLOW)));
        wanted = this.demand[i]!;
        this.manual[i] = wanted;
      } else {
        wanted = this.manual[i]!;
        this.demand[i] = wanted;
        this.level[i]!.track(0);
      }
      const rate = this.stuck[i] ? 0 : 0.1 * dt;
      if (this.onStartup[i]) {
        this.startupValve[i]! += Math.min(rate, Math.max(-rate, wanted - this.startupValve[i]!));
      } else {
        // the main valve is coarse: it stays put until the demand has moved away from it
        const gap = wanted - this.mainValve[i]!;
        if (Math.abs(gap) > FEEDWATER.stiction) this.mainValve[i]! += Math.min(rate, Math.max(-rate, gap));
      }
    }

    // --- pumps and flows: the header pressure at which the valves pass what the pumps deliver
    const rho = waterDensityOf(dea.temperature);
    const suction = dea.pressure + rho * G0 * FEEDWATER.deaeratorHeight;
    const dry = dea.waterVolume < 0.03 * FEEDWATER.deaeratorVolume;
    const a = new Array<number>(FEEDWATER.pumps);
    let top = 0;
    this.pumps.forEach((pump, i) => {
      const s = supply(i);
      pump.cavitation = dry ? 0.05 : 1;
      pump.step(dt, s.frequency, s.voltage, this.pumpFlow[i]!, rho);
      const n = pump.speed / FEED_PUMP_SPEC.speed;
      a[i] = FEEDWATER.pumpRise * FEED_PUMP_SPEC.shutoffHead * n * n * pump.cavitation;
      if (a[i]! > top) top = a[i]!;
    });
    const back = [loops[0]!.drum.pressure + LIFT, loops[1]!.drum.pressure + LIFT];
    const pass = [0, 1].map((i) => VALVE * (this.mainValve[i]! + FEEDWATER.startupShare * this.startupValve[i]!));
    const taken = (ph: number): number => {
      let sum = 0;
      for (let i = 0; i < 2; i++) if (ph > back[i]!) sum += pass[i]! * Math.sqrt(rho * (ph - back[i]!));
      return sum / rho;
    };
    const delivered = (ph: number): number => {
      let sum = 0;
      for (let i = 0; i < FEEDWATER.pumps; i++) if (a[i]! > ph - suction) sum += Math.sqrt((a[i]! - (ph - suction)) / CURVE);
      return sum;
    };
    let lo = Math.min(back[0]!, back[1]!, suction);
    let hi = suction + top;
    if (hi > lo) {
      for (let i = 0; i < 40; i++) {
        const mid = 0.5 * (lo + hi);
        if (delivered(mid) > taken(mid)) lo = mid;
        else hi = mid;
      }
    } else hi = lo;
    const ph = 0.5 * (lo + hi);
    this.headerPressure = ph;
    for (let i = 0; i < FEEDWATER.pumps; i++) this.pumpFlow[i] = a[i]! > ph - suction ? Math.sqrt((a[i]! - (ph - suction)) / CURVE) : 0;
    let total = 0;
    for (let i = 0; i < 2; i++) {
      this.flow[i] = top > 0 && ph > back[i]! ? pass[i]! * Math.sqrt(rho * (ph - back[i]!)) : 0;
      total += this.flow[i]!;
      loops[i]!.feedFlow = this.flow[i]!;
      loops[i]!.feedEnthalpy = dea.sat.hf;
    }

    // --- deaerators: heating steam holds the pressure, make-up holds the water
    this.heatingValve = this.heating.step(dt, (FEEDWATER.deaeratorPressure - dea.pressure) / 1e6);
    this.deaeratorLevel = dea.waterVolume / FEEDWATER.deaeratorVolume;
    const full = this.deaeratorLevel > 0.9;
    this.makeupFlow = full ? 0 : FEEDWATER.makeup * this.makeup.step(dt, (FEEDWATER.deaeratorFill - this.deaeratorLevel) / 0.1);
    dea.flow(heatingFlow, heatingEnthalpy);
    dea.flow(full ? 0 : condensateFlow, condensateEnthalpy);
    dea.flow(this.makeupFlow, 84e3);
    dea.waterOut(Math.min(total, dea.waterMass / Math.max(dt, 1e-3)));
    dea.step(dt);
    this.temperature = dea.temperature;
    this.enthalpy = dea.sat.hf;
  }

  save(): Record<string, unknown> {
    return {
      mass: this.deaerator.mass,
      energy: this.deaerator.energy,
      pressure: this.deaerator.pressure,
      speeds: this.pumps.map((p) => p.speed),
      pumpFlow: Array.from(this.pumpFlow),
      auto: [...this.auto],
      levelSet: Array.from(this.levelSet),
      onStartup: [...this.onStartup],
      manual: Array.from(this.manual),
      mainValve: Array.from(this.mainValve),
      startupValve: Array.from(this.startupValve),
      flow: Array.from(this.flow),
      demand: Array.from(this.demand),
      trim: this.level.map((c) => c.output),
      heating: this.heating.output,
      makeup: this.makeup.output,
    };
  }

  load(s: Record<string, unknown>): void {
    const dea = this.deaerator;
    dea.mass = Number(s.mass);
    dea.energy = Number(s.energy);
    dea.pressure = Number(s.pressure);
    dea.update();
    (s.speeds as number[]).forEach((v, i) => (this.pumps[i]!.speed = v));
    this.pumpFlow.set(s.pumpFlow as number[]);
    (s.auto as boolean[]).forEach((v, i) => (this.auto[i] = v));
    this.levelSet.set(s.levelSet as number[]);
    (s.onStartup as boolean[]).forEach((v, i) => (this.onStartup[i] = v));
    this.manual.set(s.manual as number[]);
    this.mainValve.set(s.mainValve as number[]);
    this.startupValve.set(s.startupValve as number[]);
    this.flow.set(s.flow as number[]);
    this.demand.set(s.demand as number[]);
    (s.trim as number[]).forEach((v, i) => this.level[i]!.track(v));
    this.heating.track(Number(s.heating));
    this.heatingValve = Number(s.heating);
    this.makeup.track(Number(s.makeup));
    this.temperature = dea.temperature;
    this.enthalpy = dea.sat.hf;
    this.deaeratorLevel = dea.waterVolume / FEEDWATER.deaeratorVolume;
  }
}

/** Density of water at a temperature, kept from going wild outside the table. */
function waterDensityOf(t: number): number {
  return waterDensity(Math.min(300, Math.max(5, t)));
}
