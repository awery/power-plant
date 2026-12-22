import { clamp, clamp01 } from '../../core/mathx';
import type { MessageLevel, PlantSim, SimEvent } from '../../core/types';

/**
 * The smallest plant there is: an electric boiler on a stand. A vessel, a
 * heating element, a feed pump, a steam valve and a relief valve.
 *
 * It is here to try the bench out on (procedures, faults, time-lapse,
 * scenarios, snapshots) and as the shortest example of what a plant has to
 * supply; nothing in it is meant to teach thermodynamics.
 */

export const VESSEL_VOLUME = 0.4; // m3
export const VESSEL_HEIGHT = 1.6; // m
export const HEATER_POWER = 60e3; // W
export const RELIEF_PRESSURE = 10e5; // Pa
export const FEED_RATE = 0.4; // kg/s
const P_ATM = 101325;
const CP_WATER = 4186;
const H_FG = 2.1e6;
const C_STEEL = 300 * 480; // vessel shell, J/K
const UA_LOSS = 6; // W/K to the room
const ROOM = 20;
/** steam let out by the fully open valve at one bar of overpressure, kg/s */
const VALVE_K = 0.02;

/** Saturation pressure of water, Pa, from its temperature in deg C (Antoine). */
export function saturationPressure(tc: number): number {
  return 133.322 * Math.pow(10, 8.14019 - 1810.94 / (244.485 + tc));
}

export const INPUT_DEFAULTS = { heater: 0, feed: 0, valve: 0, room: ROOM };

interface Snapshot {
  time: number;
  water: number;
  temp: number;
  inputs: Record<string, number>;
  faults: Record<string, boolean>;
  dry: boolean;
}

export class TestRigSim implements PlantSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;
  epoch: number | undefined = undefined;
  initialCondition = 'cold';

  /** water in the vessel, kg */
  water = 0;
  /** temperature of the water and the shell, deg C */
  temp = ROOM;
  /** the element has burned out for want of water */
  dry = false;
  steamFlow = 0;
  reliefFlow = 0;
  private events: SimEvent[] = [];
  private said = new Map<string, number>();

  constructor() {
    this.setInitialCondition('cold');
  }

  setInput(id: string, value: number): void {
    if (id in this.inputs) this.inputs[id] = value;
  }

  trigger(id: string): void {
    if (id === 'drain') this.water = 0;
  }

  setFault(id: string, active: boolean): void {
    this.faults[id] = active;
  }

  setInitialCondition(id: string): void {
    this.initialCondition = id;
    this.time = 0;
    this.epoch = undefined;
    this.dry = false;
    this.events = [];
    this.said.clear();
    for (const k of Object.keys(this.faults)) this.faults[k] = false;
    Object.assign(this.inputs, INPUT_DEFAULTS);
    if (id === 'steaming') {
      this.water = 0.6 * VESSEL_VOLUME * 1000;
      this.temp = 152;
      this.inputs.heater = 0.5;
      this.inputs.valve = 0.25;
    } else {
      this.water = 0;
      this.temp = ROOM;
    }
    this.publish();
  }

  reset(): void {
    this.setInitialCondition(this.initialCondition);
  }

  save(): Snapshot {
    return { time: this.time, water: this.water, temp: this.temp, inputs: { ...this.inputs }, faults: { ...this.faults }, dry: this.dry };
  }

  load(snapshot: unknown): void {
    const s = snapshot as Snapshot;
    this.time = s.time;
    this.water = s.water;
    this.temp = s.temp;
    this.dry = s.dry;
    Object.assign(this.inputs, s.inputs);
    for (const k of Object.keys(this.faults)) this.faults[k] = false;
    Object.assign(this.faults, s.faults);
    this.publish();
  }

  step(dt: number, budgetMs?: number): number {
    const t0 = budgetMs === undefined ? 0 : performance.now();
    let left = dt;
    let n = 0;
    while (left > 1e-9) {
      // nothing here moves faster than a second, so that is the longest step
      const h = Math.min(left, 0.5);
      this.advance(h);
      left -= h;
      if (budgetMs !== undefined && (++n & 31) === 0 && performance.now() - t0 > budgetMs) break;
    }
    this.publish();
    return dt - left;
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private say(level: MessageLevel, text: string, key: string, every = 30): void {
    const last = this.said.get(key);
    if (last !== undefined && this.time - last < every) return;
    this.said.set(key, this.time);
    this.events.push({ kind: 'message', level, text, key });
  }

  private advance(dt: number): void {
    const i = this.inputs;
    const full = VESSEL_VOLUME * 1000;
    if (i.feed > 0.5 && !this.faults.feed && this.water < 0.98 * full) {
      const added = FEED_RATE * dt;
      // cold water mixes in
      this.temp = (this.temp * (this.water * CP_WATER + C_STEEL) + i.room * added * CP_WATER) / ((this.water + added) * CP_WATER + C_STEEL);
      this.water += added;
    }
    const covered = this.water > 0.08 * full;
    if (i.heater > 0.02 && !covered && !this.dry) {
      this.dry = true;
      this.say('alert', 'The heating element ran uncovered and has burned out.', 'dry', 1e9);
    }
    const heat = this.faults.heater || this.dry ? 0 : clamp01(i.heater) * HEATER_POWER;
    const loss = UA_LOSS * (this.temp - i.room);
    const capacity = this.water * CP_WATER + C_STEEL;
    this.temp += ((heat - loss) * dt) / capacity;

    const p = this.pressure;
    const over = Math.max(0, p - P_ATM);
    this.steamFlow = this.water > 0 ? VALVE_K * clamp01(i.valve) * Math.sqrt(over / 1e5) : 0;
    this.reliefFlow = p > RELIEF_PRESSURE && this.water > 0 ? 0.08 * ((p - RELIEF_PRESSURE) / 1e5 + 0.2) : 0;
    if (this.reliefFlow > 0) this.say('warn', 'The relief valve has lifted.', 'relief');
    const out = Math.min(this.water, (this.steamFlow + this.reliefFlow) * dt);
    // the steam that leaves takes its heat of evaporation with it
    this.water -= out;
    this.temp -= (out * H_FG) / Math.max(1, this.water * CP_WATER + C_STEEL);
    this.temp = clamp(this.temp, -20, 400);
    this.time += dt;
  }

  get pressure(): number {
    return this.water > 0 ? Math.max(P_ATM, saturationPressure(this.temp)) : P_ATM;
  }

  get level(): number {
    return clamp01(this.water / (VESSEL_VOLUME * 1000));
  }

  private publish(): void {
    const o = this.outputs;
    o.pressure = this.pressure - P_ATM;
    o.temp = this.temp;
    o.level = this.level;
    o.water = this.water;
    o.steamFlow = this.steamFlow + this.reliefFlow;
    o.heat = this.faults.heater || this.dry ? 0 : clamp01(this.inputs.heater) * HEATER_POWER;
    o.relief = this.reliefFlow > 0 ? 1 : 0;
    o.dry = this.dry ? 1 : 0;
    o.steaming = this.pressure > 1.5e5 ? 1 : 0;
  }
}
