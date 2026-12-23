// One half of the main circulation circuit.
//
// The reactor has two of these, one for each half of the core, joined only on the steam side.
// Water goes round each like this:
//
//   two drum separators  ->  downcomers  ->  suction header  ->  four pumps (three running)
//   ->  pressure header  ->  22 group headers  ->  some 830 fuel channels, where part of it boils
//   ->  steam-water lines  ->  back to the drums
//
// In the drums the steam leaves for the turbines and the water goes round again. The feedwater
// that replaces the steam is put in at the mouths of the downcomers, so the water going down to
// the pumps is cooler than boiling by an amount that depends on how much steam is being made:
// 16 C at full power, almost nothing at low power. That margin is all that keeps the pumps and
// the bottom of the core away from boiling.
//
// The channels themselves (flow, boiling, pressure drop) are the core model's; this file gives
// them their inlet pressure, outlet pressure and inlet water, and takes what they send back.

import type { BoilingChannels } from '../../../physics/thermal/channels';
import { TransportPipe, TwoPhaseVessel } from '../../../physics/thermal/drum';
import { Pump, type MotorSpec, type PumpSpec } from '../../../physics/thermal/pump';
import { saturationPressure, waterDensityAtEnthalpy, waterTemperature } from '../../../physics/thermal/water';
import { CIRCUIT, DRUMS, PUMPS } from '../params';

const G0 = 9.80665;

export const PUMP_SPEC: PumpSpec = {
  speed: PUMPS.speed,
  flow: PUMPS.flow,
  head: PUMPS.head,
  efficiency: (PUMPS.density * G0 * PUMPS.flow * PUMPS.head) / PUMPS.shaftPower,
  shutoffHead: PUMPS.shutoffHead,
  shutoffTorque: PUMPS.shutoffTorque,
  coastHalfTime: PUMPS.coastHalfTime,
  density: PUMPS.density,
  npshRequired: PUMPS.npsh,
};

export const PUMP_MOTOR: MotorSpec = { synchronousSpeed: PUMPS.speed, frequency: 50, ratedSlip: 0.008, maxTorque: 2.2 };

/** Flow of one loop at full power, kg/s, and of one of its three running pumps, m3/s. */
const LOOP_FLOW = CIRCUIT.coreFlow / 2;
const PUMP_FLOW = LOOP_FLOW / (PUMPS.perLoop - 1) / PUMPS.density;
/** Head of water between the drum level and the pump, Pa, and what the downcomers lose at full flow so that the suction pressure is the design one. */
const SUCTION_HEAD = PUMPS.density * G0 * PUMPS.drumAbovePump;
const SUCTION_LOSS = Math.max(0, CIRCUIT.drumPressure + SUCTION_HEAD - PUMPS.suctionPressure) / (LOOP_FLOW * LOOP_FLOW);
/** Rated pressure rise, and the fall with flow of the pump curve, Pa per (m3/s) squared. */
const RATED_RISE = PUMPS.density * G0 * PUMPS.head;
const CURVE = (RATED_RISE * (PUMPS.shutoffHead - 1)) / (PUMPS.flow * PUMPS.flow);
/** Opening of a pump's throttle valve in normal running, and its loss coefficient there: what brings the design header pressure out of the design suction pressure. */
export const THROTTLE_NORMAL = 0.8;
const RISE_NORMAL = RATED_RISE * PUMPS.shutoffHead - CURVE * PUMP_FLOW * PUMP_FLOW;
const THROTTLE_LOSS = (PUMPS.suctionPressure + RISE_NORMAL - PUMPS.density * G0 * PUMPS.headersAbovePump - CIRCUIT.headerPressure) / (PUMP_FLOW * PUMP_FLOW);
const STOPPED_LOSS = (PUMPS.stoppedLoss * RATED_RISE) / (PUMPS.flow * PUMPS.flow);
const BYPASS_LOSS = (PUMPS.bypassLoss * RATED_RISE) / ((PUMPS.perLoop - 1) * PUMPS.flow) ** 2;

export interface Supply {
  /** Hz and voltage relative to rated at the motor terminals; zero for none. */
  frequency: number;
  voltage: number;
}

export class Loop {
  /** The two drum separators of this half, as one vessel. */
  readonly drum = new TwoPhaseVessel({ volume: DRUMS.perLoop * DRUMS.volume, radius: DRUMS.radius, bubbleTime: DRUMS.bubbleTime });
  readonly pumps: Pump[] = [];
  /** Throttle valve of each pump, 0 shut to 1 wide open (input). */
  readonly throttle = new Float64Array(PUMPS.perLoop).fill(THROTTLE_NORMAL);
  /** Flow through each pump, m3/s. */
  readonly pumpFlow = new Float64Array(PUMPS.perLoop);
  private readonly downcomer = new TransportPipe(PUMPS.downcomerWater);
  private readonly pressureSide = new TransportPipe(PUMPS.pressureSideWater);

  /** Inputs for the step: feedwater arriving (kg/s, J/kg) and steam leaving the drums by every route (kg/s). */
  feedFlow = 0;
  feedEnthalpy = 0;
  steamFlow = 0;
  /** Steam escaping from the drums back down the pipes of burst pressure tubes, kg/s (input). */
  backflow = 0;

  /** Results. Flow into the channels kg/s; pressures Pa; drum level against the gauge zero, m. */
  flow = 0;
  suctionPressure: number = PUMPS.suctionPressure;
  headerPressure: number = CIRCUIT.headerPressure;
  level = 0;
  /** Temperature of the water reaching the pumps and the channels, C, and how far below boiling it is at the pump suction. */
  suctionTemperature = 270;
  inletTemperature = 270;
  subcooling = 15;
  /** Least cavitation margin over the running pumps, m. */
  cavitationMargin = 99;
  /** Heat the pumps put into the water, W. */
  pumpHeat = 0;
  /** Flow through the bypass round the pumps (natural circulation), m3/s. */
  bypassFlow = 0;

  constructor(
    readonly index: number,
    readonly bank: BoilingChannels,
  ) {
    for (let i = 0; i < PUMPS.perLoop; i++) this.pumps.push(new Pump(PUMP_SPEC, PUMP_MOTOR));
  }

  /** Start from a steady state: drums at pressure p with the level at the gauge zero while `steam` kg/s bubbles up through them, water in the pipes as it reaches the channels now, running pumps at speed. */
  initialise(p: number, running: boolean[], steam: number): void {
    const drum = this.drum;
    // the share of the volume that puts the swollen level at the gauge zero
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      drum.set(p, mid, steam);
      if (drum.level < DRUMS.zeroLevel) lo = mid;
      else hi = mid;
    }
    drum.set(p, 0.5 * (lo + hi), steam);
    const h = this.bank.inletEnthalpy[0]!;
    this.downcomer.fill(h);
    this.pressureSide.fill(h);
    this.pumps.forEach((pump, i) => {
      pump.speed = running[i] ? PUMPS.speed * (1 - PUMP_MOTOR.ratedSlip) : 0;
    });
    this.flow = this.bank.totalFlowIn;
    this.level = drum.level - DRUMS.zeroLevel;
  }

  /**
   * First half of a step, before the channels move: pumps, pressures and the water arriving at
   * the channel inlets. `supply(i)` is what pump i's motor gets.
   */
  before(dt: number, supply: (pump: number) => Supply): void {
    const bank = this.bank;
    const drum = this.drum;
    const w = bank.totalFlowIn;
    this.flow = w;
    const hSuction = this.downcomer.outlet;
    const rho = waterDensityAtEnthalpy(hSuction);
    const q = w / rho;

    // suction: drum pressure plus the head of water in the downcomers, less their friction
    const empty = drum.waterMass < 2000 ? drum.waterMass / 2000 : 1;
    this.suctionPressure = drum.pressure + rho * G0 * PUMPS.drumAbovePump * empty - SUCTION_LOSS * w * w;
    this.suctionTemperature = waterTemperature(hSuction);
    const boilsAt = saturationPressure(this.suctionTemperature);
    this.subcooling = drum.temperature - this.suctionTemperature;
    const npsh = (this.suctionPressure - boilsAt) / (rho * G0);

    // pumps: speeds from their motors, then the pressure rise at which together they pass the flow
    let heat = 0;
    let margin = 99;
    this.pumps.forEach((pump, i) => {
      const s = supply(i);
      pump.setSuction(npsh, this.pumpFlow[i]!);
      pump.step(dt, s.frequency, s.voltage, this.pumpFlow[i]!, rho);
      heat += pump.hydraulicTorque * pump.speed;
      if (pump.speed > 0.2 * PUMPS.speed) margin = Math.min(margin, npsh);
    });
    this.cavitationMargin = margin;
    this.pumpHeat = heat;
    const rise = this.solvePumps(q, rho);
    this.headerPressure = this.suctionPressure + rise - rho * G0 * PUMPS.headersAbovePump;

    // the water moves on: drum to pump, pump to channels, taking the pumps' heat with it
    const fed = Math.min(this.feedFlow, w);
    const hDown = w > 1e-6 ? ((w - fed) * drum.sat.hf + fed * this.feedEnthalpy) / w : drum.sat.hf;
    this.downcomer.step(dt, w, hDown);
    this.pressureSide.step(dt, w, hSuction + (w > 1 ? heat / w : 0));
    const hIn = this.pressureSide.outlet;
    this.inletTemperature = waterTemperature(hIn);
    bank.inletEnthalpy.fill(hIn);
    bank.pIn = this.headerPressure;
    bank.pOut = drum.pressure;
  }

  /**
   * The pressure rise from suction header to pressure header at which the pumps (each behind
   * its throttle and check valve) and the bypass together pass volume flow q. Sets pumpFlow.
   */
  private solvePumps(q: number, rho: number): number {
    const scale = rho / PUMPS.density;
    const a = new Array<number>(PUMPS.perLoop);
    const b = new Array<number>(PUMPS.perLoop);
    let top = 0;
    this.pumps.forEach((pump, i) => {
      const n = pump.speed / PUMPS.speed;
      const open = this.throttle[i]!;
      a[i] = RATED_RISE * PUMPS.shutoffHead * n * n * pump.cavitation * scale;
      const stopped = n < 1 ? STOPPED_LOSS * (1 - n) * (1 - n) : 0;
      b[i] = open > 1e-3 ? (CURVE * pump.cavitation + stopped + THROTTLE_LOSS * (THROTTLE_NORMAL / open) ** 2) * scale : Infinity;
      if (a[i]! > top) top = a[i]!;
    });
    const bypass = BYPASS_LOSS * scale;
    const through = (dp: number): number => {
      let sum = dp < 0 ? Math.sqrt(-dp / bypass) : 0;
      for (let i = 0; i < PUMPS.perLoop; i++) if (a[i]! > dp && b[i]! < Infinity) sum += Math.sqrt((a[i]! - dp) / b[i]!);
      return sum;
    };
    // the flow passed falls steadily as the pressure rise asked for goes up: bisection
    let hi = top;
    let lo = -bypass * q * q - 1;
    for (let i = 0; i < 48; i++) {
      const mid = 0.5 * (lo + hi);
      if (through(mid) > q) lo = mid;
      else hi = mid;
    }
    const dp = 0.5 * (lo + hi);
    for (let i = 0; i < PUMPS.perLoop; i++) this.pumpFlow[i] = a[i]! > dp && b[i]! < Infinity ? Math.sqrt((a[i]! - dp) / b[i]!) : 0;
    this.bypassFlow = dp < 0 ? Math.sqrt(-dp / bypass) : 0;
    return dp;
  }

  /** Second half of a step, after the channels have moved: the drums take what comes up and give what goes down and out. */
  after(dt: number): void {
    const bank = this.bank;
    const drum = this.drum;
    drum.mixtureIn(bank.totalFlowOut, bank.mixtureEnthalpyOut);
    const w = bank.totalFlowIn;
    // feedwater joins the water going down; any more of it than that stays in the drum
    const fed = Math.min(this.feedFlow, w);
    drum.waterOut(Math.min(w - fed, drum.waterMass / Math.max(dt, 1e-3)));
    if (this.feedFlow > fed) drum.flow(this.feedFlow - fed, this.feedEnthalpy);
    drum.steamOut(Math.min(this.steamFlow + this.backflow, drum.steamMass / Math.max(dt, 1e-3)));
    drum.step(dt);
    this.level = drum.level - DRUMS.zeroLevel;
  }

  /** The loop's own state, for a saved plant. */
  save(): Record<string, number | number[]> {
    return {
      drumMass: this.drum.mass,
      drumEnergy: this.drum.energy,
      drumPressure: this.drum.pressure,
      bubbles: this.drum.bubbles,
      speeds: this.pumps.map((p) => p.speed),
      throttle: Array.from(this.throttle),
      pumpFlow: Array.from(this.pumpFlow),
      downcomer: Array.from(this.downcomer.enthalpy),
      pressureSide: Array.from(this.pressureSide.enthalpy),
      feedFlow: this.feedFlow,
      feedEnthalpy: this.feedEnthalpy,
      steamFlow: this.steamFlow,
    };
  }

  load(s: Record<string, number | number[]>): void {
    this.drum.mass = s.drumMass as number;
    this.drum.energy = s.drumEnergy as number;
    this.drum.pressure = s.drumPressure as number;
    this.drum.bubbles = (s.bubbles as number) ?? 0;
    this.drum.update();
    (s.speeds as number[]).forEach((v, i) => (this.pumps[i]!.speed = v));
    this.throttle.set(s.throttle as number[]);
    this.pumpFlow.set(s.pumpFlow as number[]);
    this.downcomer.enthalpy.set(s.downcomer as number[]);
    this.pressureSide.enthalpy.set(s.pressureSide as number[]);
    if (s.feedFlow !== undefined) {
      this.feedFlow = s.feedFlow as number;
      this.feedEnthalpy = s.feedEnthalpy as number;
      this.steamFlow = s.steamFlow as number;
    }
    this.flow = this.bank.totalFlowIn;
    this.level = this.drum.level - DRUMS.zeroLevel;
  }
}
