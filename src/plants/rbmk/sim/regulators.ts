// The automatic regulators: the rods that move by themselves.
//
// Two systems could hold this reactor's power, one at a time.
//
//   LAR, the local automatic regulators: twelve rods, one in each of twelve zones of the core,
//   each moved by the signal of in-core detectors standing beside it. Every zone is held at its
//   own share of the power. That holds the total too, and, more to the point, it holds the shape:
//   left alone, a region of this core that runs hot heats its graphite and runs hotter. This is
//   the regulator for power operation.
//
//   AR, the automatic regulator proper: a set of four rods moving together on the signal of the
//   ionisation chambers round the core, which see the total power only. There are three sets
//   (AR-1 and AR-2 for the working range, AR-3 for low power). The shape is then the operator's
//   business.
//
// MODEL. A regulator here is a servo: outside a dead band it drives its rods at a speed in
// proportion to the error, up to the drive's full speed, and it looks a little ahead by adding
// the power's rate of change to the error. A regulator at the end of its travel can do no more;
// the operator then has to move manual rods to bring it back to the middle. On 26 April 1986
// the transfer from LAR to AR at about 500 MW is where the power was lost.

import { AR, LAR } from '../layout';
import { CORE, REGULATION } from '../params';
import type { RbmkCore } from './core';

/** The regulators' error is relative to the setpoint: below this fraction of full power it is taken against this. */
const LEAST_SETPOINT = 0.005;

export type RegulatorMode = 'manual' | 'LAR' | 'AR-1' | 'AR-2' | 'AR-3';

export class Regulators {
  mode: RegulatorMode = 'manual';
  /** Power the operator has asked for, as a fraction of full power; the setpoint moves towards it at a limited rate. */
  demand = 1;
  setpoint = 1;
  /** Relative error of the total power, and of each zone, as the regulators see them. */
  error = 0;
  readonly zoneError = new Float64Array(12);
  /** True when the regulator in charge has a rod at the end of its travel in the direction it wants to go. */
  atLimit = false;
  /** Fastest the setpoint moves towards the demand, fraction of full power per second (the protection's run-backs go faster). */
  rate: number = REGULATION.setpointRate;

  /** Fault: the regulator in charge has lost its signal and believes the power to be too low: it withdraws its rods. */
  runaway = false;
  /** What each zone's detectors read of the truth (1 when they are sound). */
  readonly zoneReading = new Float64Array(12).fill(1);

  private readonly signals = new Float64Array(12);
  private readonly local: number[];
  private readonly sets: number[][];

  constructor(private readonly core: RbmkCore) {
    this.local = core.rods.ofKind(LAR);
    this.sets = [1, 2, 3].map((group) => core.rods.ofKind(AR, group));
  }

  /** Take over at the present power, so that switching a regulator in does not move anything. */
  engage(mode: RegulatorMode): void {
    this.release();
    this.mode = mode;
    this.demand = this.setpoint = this.core.fissionPower / CORE.thermalPower;
  }

  /** Stop every rod the regulators were driving. */
  private release(): void {
    for (const r of this.local) this.core.rods.drive[r] = 0;
    for (const set of this.sets) for (const r of set) this.core.rods.drive[r] = 0;
    this.atLimit = false;
  }

  /** Rods of the set in charge, for the panel. */
  activeRods(): number[] {
    if (this.mode === 'LAR') return this.local;
    if (this.mode === 'manual') return [];
    return this.sets[Number(this.mode.slice(3)) - 1]!;
  }

  step(dt: number): void {
    const core = this.core;
    const rods = core.rods;
    const g = REGULATION;
    // the setpoint follows the demand at the rate the setpoint adjuster allows
    const most = this.rate * dt;
    this.setpoint += Math.min(most, Math.max(-most, this.demand - this.setpoint));
    const relative = core.fissionPower / CORE.thermalPower;
    const rate = core.kinetics.rate; // (dn/dt)/n, 1/s
    // (a setpoint of nothing at all is taken as the least the adjuster can ask for)
    const asked = Math.max(this.setpoint, LEAST_SETPOINT);
    this.error = relative / asked - 1;
    core.zoneSignals(this.signals);
    for (let z = 0; z < 12; z++) this.zoneError[z] = (this.zoneReading[z]! * this.signals[z]!) / (core.zoneTargets[z]! * asked) - 1;
    if (this.mode === 'manual' || rods.scram) return;

    let limited = false;
    const command = (r: number, error: number, band: number): void => {
      const seen = error + g.anticipation * rate;
      // inside the dead band the rod stands still; once moving it carries on to half the band, so as not to chatter at the edge
      const moving = rods.drive[r]! !== 0;
      const size = Math.abs(seen);
      let drive = 0;
      if (size > band || (moving && size > 0.5 * band)) drive = Math.sign(seen) * Math.min(1, size / g.fullSpeedError);
      const p = rods.position[r]!;
      const travel = rods.travel(r);
      if ((drive > 0 && p >= g.upper * travel) || (drive < 0 && p <= g.lower * travel)) {
        drive = 0;
        limited = true;
      }
      rods.drive[r] = drive;
    };
    if (this.runaway) {
      // nothing stops it but the end of the rods' travel, or the protection
      for (const r of this.activeRods()) rods.drive[r] = rods.position[r]! > 0 ? -1 : 0;
      this.atLimit = false;
      return;
    }
    if (this.mode === 'LAR') {
      // Each zone answers for its own departure from the others, and all of them together for
      // the total, which the chambers round the core measure better than detectors standing
      // next to the very rods that are moving.
      let mean = 0;
      for (let z = 0; z < 12; z++) mean += this.zoneError[z]! / 12;
      this.local.forEach((r, z) => command(r, this.zoneError[z]! - mean + this.error, g.localBand));
    } else {
      // the four rods of a set move as one
      const set = this.activeRods();
      for (const r of set) command(r, this.error, g.band);
    }
    this.atLimit = limited;
  }
}
