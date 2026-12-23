// What a power excursion does to the fuel, the channels and the reactor itself.
//
// Nothing here makes the power run away: that is for the core model, and it either happens or it
// does not. This file only watches the fuel's heat content and says what follows when it passes
// the points at which uranium dioxide stops being a stack of pellets in a tube:
//
//   220 cal/g   the fuel breaks up: its fragments lie in the water and give it their heat in a
//               fraction of a second instead of over ten seconds. No water can enter against
//               the steam that makes, and no pressure tube stands it for long: the tube bursts,
//               and the channel empties into the reactor space from both ends
//   285 cal/g   the fuel elements rupture (the tube bursts at once if it had not)
//   320 cal/g   the fuel is scattered in small pieces: it is no longer where the chain reaction
//               needs it
//
// Fuel in fragments does not stay in a burst tube either: the steam rushing out carries it off.
//
// The reactor space is the sealed vessel round the graphite. Its relief pipes carry away the
// steam of two burst tubes; with more, the pressure under the upper plate, on which every channel
// and every rod hangs, exceeds the plate's weight. When it lifts, the tubes that were still whole
// are torn, the rods are held where they are, and all the water left in the core turns to steam
// at once: in this reactor, the largest addition of reactivity there is. The chain reaction ends
// when enough of the fuel has been scattered.
//
// What this does not model, and the app says so: the mechanics of the explosion, the second
// explosion heard two or three seconds after the first (whose nature is still argued over), the
// fire, and the release.

import type { BoilingChannels } from '../../../physics/thermal/channels';
import { CIRCUIT, CORE, DAMAGE, LAYERS, REACTOR_SPACE } from '../params';
import type { RbmkCore } from './core';

const NZ = LAYERS;
const ATMOSPHERE = 101325;
/** Joules per kilogram for one calorie per gram. */
const CAL_PER_G = 4186.8;
/** Steam in the reactor space, as a gas: J/(kg K), and its temperature, K (saturated at about two atmospheres). */
const STEAM_GAS = 461.5;
const STEAM_T = 390;
/** Latent heat and saturated water enthalpy near atmospheric pressure, J/kg: what part of the escaping water flashes to steam. */
const HF_SPACE = 4.6e5;
const HFG_SPACE = 2.2e6;
/** Steam left in the space with the relief shut condenses on the metalwork with this time constant, s. */
const CONDENSING = 30;
/**
 * Steam one burst tube lets into the reactor space at working pressure, kg/s: what the relief
 * pipes are taken to have been sized by. From below some 40 kg/s of water at 270 C through the
 * channel's throttle valve, of which a third flashes; from above the back flow from the drum.
 */
const TUBE_STEAM = 16 + DAMAGE.backflow;
/** Pressure under the plate at which it lifts, Pa above atmospheric: its weight over its area. */
export const LIFT_PRESSURE = (REACTOR_SPACE.plateMass * 9.80665) / ((Math.PI / 4) * REACTOR_SPACE.plateDiameter ** 2);

export interface DamageEvent {
  text: string;
  level: 'warn' | 'alert';
}

export class Damage {
  /** Highest fuel enthalpy anywhere in the core, cal/g, now and since the state was loaded. */
  enthalpy = 0;
  peakEnthalpy = 0;
  /** Fuel nodes that have broken up, and those whose fuel has been scattered (wholly or partly). */
  brokenNodes = 0;
  scatteredNodes = 0;
  /** The part of all the fuel that is no longer in its place, 0..1. */
  fuelLost = 0;
  /** Pressure tubes burst. */
  burstTubes = 0;
  /** Pressure in the reactor space, Pa absolute, and the steam in it, kg. */
  spacePressure = ATMOSPHERE;
  private spaceSteam = 0;
  /** The upper plate has lifted; and when, on the plant's clock, s (-1: it has not). */
  lifted = false;
  liftedAt = -1;
  /** The reactor is destroyed: nothing in the core is followed any further. */
  destroyed = false;
  destroyedAt = -1;
  /** Highest fission power reached, W, and the energy released by fission while the power was above full power, J. */
  peakPower = 0;
  burstEnergy = 0;
  /** Steam drawn back out of each half's drums through burst tubes, kg/s: for the circuit model. */
  readonly backflow = [0, 0];
  /** Per fuel node: broken up; being scattered. */
  private readonly broken: Uint8Array;
  private readonly scattered: Uint8Array;
  /** Per fuel channel: seconds since fuel first broke up in it; -1 while it is sound. */
  private readonly brokenFor: Float32Array;
  private saidBroken = false;
  private saidBurst = false;
  private saidScattered = false;

  constructor(private readonly core: RbmkCore) {
    const nodes = core.fuelCount * NZ;
    this.broken = new Uint8Array(nodes);
    this.scattered = new Uint8Array(nodes);
    this.brokenFor = new Float32Array(core.fuelCount).fill(-1);
  }

  /** As at the start: a sound core. */
  reset(): void {
    this.enthalpy = this.peakEnthalpy = 0;
    this.brokenNodes = this.scatteredNodes = this.burstTubes = 0;
    this.fuelLost = 0;
    this.spacePressure = ATMOSPHERE;
    this.spaceSteam = 0;
    this.lifted = this.destroyed = false;
    this.liftedAt = this.destroyedAt = -1;
    this.peakPower = this.burstEnergy = 0;
    this.backflow[0] = this.backflow[1] = 0;
    this.broken.fill(0);
    this.scattered.fill(0);
    this.brokenFor.fill(-1);
    this.saidBroken = this.saidBurst = this.saidScattered = false;
  }

  /** Burst the pressure tube of fuel channel f. Returns false if it had burst already. */
  burst(f: number): boolean {
    const core = this.core;
    const bank = core.banks[core.bankOf[f]!]!;
    const j = core.layout.bankIndex[f]!;
    if (bank.breached[j]) return false;
    bank.breached[j] = 1;
    this.burstTubes++;
    return true;
  }

  /** Make the pressure tube of fuel channel f whole again (a fault taken back). Returns false if it was whole. */
  mend(f: number): boolean {
    const core = this.core;
    const bank = core.banks[core.bankOf[f]!]!;
    const j = core.layout.bankIndex[f]!;
    if (!bank.breached[j] || this.lifted) return false;
    bank.breached[j] = 0;
    this.burstTubes--;
    if (this.burstTubes === 0) this.saidBurst = false;
    return true;
  }

  /**
   * Look at the core after a step of dt seconds ending at `time`; `drumPressure` is that of each
   * half's drums. What has happened that the operator would be told of, or see, is added to `events`.
   */
  step(dt: number, time: number, drumPressure: [number, number], events: DamageEvent[]): void {
    if (this.destroyed) return;
    const core = this.core;
    const banks = core.banks;
    const perDegree = DAMAGE.specificHeat / CAL_PER_G;

    // --- the fuel, node by node
    let hottest = 0;
    let lost = 0;
    for (let f = 0; f < core.fuelCount; f++) {
      const bank = banks[core.bankOf[f]!]!;
      const b = core.bankNode[f]!;
      const o = f * NZ;
      const open = bank.breached[core.layout.bankIndex[f]!]! > 0;
      let bursts = false;
      for (let k = 0; k < NZ; k++) {
        const m = o + k;
        const e = perDegree * (bank.fuelT[b + k]! - DAMAGE.enthalpyZero);
        if (e > hottest) hottest = e;
        if (e >= DAMAGE.disintegrate && !this.broken[m]) {
          this.broken[m] = 1;
          this.brokenNodes++;
          bank.contact[b + k] = DAMAGE.contactTime;
          if (this.brokenFor[f]! < 0) {
            this.brokenFor[f] = 0;
            bank.choked[core.layout.bankIndex[f]!] = 1;
          }
        }
        if (e >= DAMAGE.rupture) bursts = true;
        // Fuel leaves its place in two ways: thrown out by its own heat, or, once in fragments,
        // carried off by the steam rushing out of a burst tube.
        const left = core.fuelLeft[m]!;
        if (left > 0) {
          const rate = (e >= DAMAGE.disperse ? 1 / DAMAGE.disperseTime : 0) + (open && this.broken[m] ? 1 / DAMAGE.sweepTime : 0);
          if (rate > 0) {
            if (!this.scattered[m]) {
              this.scattered[m] = 1;
              this.scatteredNodes++;
            }
            const now = Math.max(0, left - rate * dt);
            core.fuelLeft[m] = now;
            lost += left - now;
          }
        }
      }
      // the tube gives way once the fragments have had the time to pass their heat to the water
      if (this.brokenFor[f]! >= 0) {
        this.brokenFor[f]! += dt;
        if (this.brokenFor[f]! >= DAMAGE.contactTime) bursts = true;
      }
      if (bursts) this.burst(f);
    }
    this.fuelLost += lost / (core.fuelCount * NZ);
    this.enthalpy = hottest;
    if (hottest > this.peakEnthalpy) this.peakEnthalpy = hottest;
    if (this.brokenNodes > 0 && !this.saidBroken) {
      this.saidBroken = true;
      events.push({ text: 'Fuel is breaking up in the hottest channels', level: 'alert' });
    }
    if (this.burstTubes > 0 && !this.saidBurst) {
      this.saidBurst = true;
      events.push({ text: 'A pressure tube has burst: steam in the reactor space', level: 'alert' });
    }
    if (this.scatteredNodes > 0 && !this.saidScattered) {
      this.saidScattered = true;
      events.push({ text: 'Fuel is being scattered out of its channels', level: 'alert' });
    }

    const power = core.fissionPower;
    if (power > this.peakPower) this.peakPower = power;
    if (power > CORE.thermalPower) this.burstEnergy += power * dt;

    // --- the reactor space: steam in from the burst tubes, out through the relief pipes
    if (this.lifted) {
      // open to the hall above: there is no pressure to speak of any more
      this.spacePressure = ATMOSPHERE;
      this.spaceSteam = 0;
    } else if (this.burstTubes > 0 || this.spaceSteam > 0) {
      let steamIn = 0;
      for (let l = 0; l < 2; l++) {
        const bank: BoilingChannels = banks[l]!;
        // from below: what the pumps push into the open tubes, part of which flashes, plus what their fuel boils off
        if (bank.leak > 0) {
          const flash = Math.min(1, Math.max(0, (bank.leakEnergy / bank.leak - HF_SPACE) / HFG_SPACE));
          steamIn += bank.leak * flash + Math.min(bank.leak * (1 - flash), bank.leakHeat / HFG_SPACE);
        }
        // from above: steam back down the pipes that led to the drums, while there is pressure there
        const back = bank.breaches * DAMAGE.backflow * Math.max(0, (drumPressure[l]! - this.spacePressure) / CIRCUIT.drumPressure);
        this.backflow[l] = back;
        steamIn += back;
      }
      const rated = REACTOR_SPACE.ratedTubes * TUBE_STEAM;
      const span = REACTOR_SPACE.ratedPressure - REACTOR_SPACE.reliefOpens;
      const perPascal = REACTOR_SPACE.volume / (STEAM_GAS * STEAM_T);
      // The relief flow goes with the square root of the pressure above the hydroseal's. The
      // space is small, so the pressure at the end of the step is found together with the flow
      // it drives (by bisection: the balance falls steadily as the pressure rises).
      const balance = (p: number): number => {
        const over = Math.max(0, p - REACTOR_SPACE.reliefOpens);
        const out = rated * Math.sqrt(over / span) + ((p - ATMOSPHERE) * perPascal) / CONDENSING;
        return this.spaceSteam + (steamIn - out) * dt - (p - ATMOSPHERE) * perPascal;
      };
      let lo = ATMOSPHERE;
      let hi = ATMOSPHERE + (this.spaceSteam + steamIn * dt) / perPascal + 1;
      for (let pass = 0; pass < 40; pass++) {
        const mid = 0.5 * (lo + hi);
        if (balance(mid) > 0) lo = mid;
        else hi = mid;
      }
      this.spacePressure = 0.5 * (lo + hi);
      this.spaceSteam = Math.max(0, (this.spacePressure - ATMOSPHERE) * perPascal);
      for (const bank of banks) bank.pSpace = this.spacePressure;

      if (this.spacePressure - ATMOSPHERE > LIFT_PRESSURE) {
        // the plate lifts: every tube still whole is torn where it passes through, and the rods are held where they stand
        this.lifted = true;
        this.liftedAt = time;
        for (let f = 0; f < core.fuelCount; f++) this.burst(f);
        core.rods.frozen = true;
        this.backflow[0] = this.backflow[1] = 0;
        for (const bank of banks) bank.pSpace = ATMOSPHERE;
        events.push({ text: 'The upper plate of the reactor has lifted: every pressure tube is torn open', level: 'alert' });
      }
    }

    // --- the end: with the plate off and the fuel scattered, there is no reactor left to follow
    if (this.lifted && (power < 0.01 * CORE.thermalPower || time - this.liftedAt > 2)) {
      this.destroyed = true;
      this.destroyedAt = time;
      events.push({ text: 'The reactor is destroyed', level: 'alert' });
    }
  }
}
