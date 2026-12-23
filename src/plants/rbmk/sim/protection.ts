// The reactor's protection: what shuts it down, what runs it back, and the keys that defeat them.
//
// AZ-5 is the full emergency protection: every rod except the shortened ones drives in. It
// comes from the signals listed below, or from the button. Three lesser protections (AZ-1, AZ-2,
// AZ-3) run the power back to 60, 50 or 20 % through the regulator when part of the plant is
// lost and the rest can still carry a reduced load.
//
// MODEL: which loss calls for which run-back follows the general descriptions of the RBMK-1000
// (one circulation pump of a loop, or a low drum level at high power: AZ-1; one of two
// turbogenerators lost: AZ-2; both generators thrown off the grid with their turbines still
// running: AZ-3). INSAG-7 and the 1986 Soviet report name the three protections and their
// levels but do not list their causes one by one; the delays are estimates throughout.
//
// Most signals have a key that takes them out. The keys are here because they were there, and
// because what was switched out on 26 April 1986 is part of that night.

import { Trip } from '../../../physics/control/pid';
import { CORE, DRUMS, FEEDWATER, PROTECTION, REACTOR_SPACE, REGULATION } from '../params';
import type { RbmkSim } from '../sim';

export interface TripSpec {
  id: string;
  label: string;
  /** Input id of the key that takes it out, if it has one. */
  key?: string;
  delay: number;
  condition: (sim: RbmkSim) => boolean;
}

const relative = (sim: RbmkSim): number => sim.core.fissionPower / CORE.thermalPower;
const pumpsRunning = (sim: RbmkSim, loop: number): number => sim.loops[loop]!.pumps.reduce((n, p) => n + (p.speed > 0.7 * p.spec.speed ? 1 : 0), 0);

export const TRIPS: TripSpec[] = [
  {
    id: 'power',
    label: 'Power above setpoint',
    delay: 0,
    condition: (sim) => {
      const set = sim.regulators.setpoint;
      return relative(sim) > set + (set < PROTECTION.lowRange ? PROTECTION.overpowerLow : PROTECTION.overpower);
    },
  },
  // on the period as its meter gives it: the meter's own lag is the delay
  { id: 'period', label: 'Period shorter than 10 s', delay: 0, condition: (sim) => sim.measuredRate > 1 / PROTECTION.period && relative(sim) > 1e-5 },
  {
    id: 'levelLow',
    label: 'Drum level low (-600 mm)',
    key: 'bypassLevel',
    delay: 1,
    // switched in by its own key at low power; at high power the same signal only runs the reactor back
    condition: (sim) => sim.inputs.keyLowLevel! > 0 && relative(sim) <= PROTECTION.setback1 && Math.min(sim.loops[0].level, sim.loops[1].level) < DRUMS.lowLevelTrip,
  },
  { id: 'levelLow2', label: 'Drum level low (-1100 mm)', key: 'bypassLevel', delay: 1, condition: (sim) => Math.min(sim.loops[0].level, sim.loops[1].level) < DRUMS.lowLevelTrip2 },
  { id: 'levelHigh', label: 'Drum level high', key: 'bypassLevel', delay: 1, condition: (sim) => Math.max(sim.loops[0].level, sim.loops[1].level) > DRUMS.highLevelTrip },
  { id: 'pressureHigh', label: 'Drum pressure high', key: 'bypassPressure', delay: 0.5, condition: (sim) => Math.max(sim.loops[0].drum.pressure, sim.loops[1].drum.pressure) > DRUMS.highPressureTrip },
  {
    id: 'feedLow',
    label: 'Feedwater flow low',
    key: 'bypassFeed',
    delay: 8,
    condition: (sim) => relative(sim) > FEEDWATER.lowFlowAbove && sim.feed.flow[0]! + sim.feed.flow[1]! < FEEDWATER.lowFlowTrip * (sim.loops[0].steamFlow + sim.loops[1].steamFlow),
  },
  {
    id: 'pumps',
    label: 'Circulation pumps lost',
    key: 'bypassPumps',
    delay: 0.5,
    condition: (sim) => relative(sim) > 0.05 && (pumpsRunning(sim, 0) <= 3 - PROTECTION.pumpsLost || pumpsRunning(sim, 1) <= 3 - PROTECTION.pumpsLost),
  },
  {
    id: 'turbines',
    label: 'Both turbines tripped',
    key: 'bypassTurbines',
    delay: 0.2,
    condition: (sim) => relative(sim) > 0.03 && !sim.steam.units[0].latched && !sim.steam.units[1].latched,
  },
  { id: 'supply', label: 'House supply lost', delay: 0.5, condition: (sim) => sim.electrical.supply.every((s) => s.voltage < 0.1) },
  // steam where there should be helium and nitrogen: a pressure tube has burst
  { id: 'space', label: 'Pressure in the reactor space', delay: 0.2, condition: (sim) => sim.damage.spacePressure - 101325 > REACTOR_SPACE.trip },
];

export class Protection {
  readonly trips = TRIPS.map((t) => new Trip(t.id, t.label, t.delay));
  /** AZ-5 in force: rods driving in or held in. */
  scram = false;
  /** What first caused it. */
  cause = '';
  /** Run-back in force: 0 none, else 1 to 3; and the power it aims for. */
  setback = 0;
  setbackTarget = 1;
  /** Seconds since the protection last acted: time-lapse waits for things to settle. */
  quiet = 1e9;
  private setbackTime = 0;
  /** As of the last step: pumps running in each loop, turbines latched, generators on the grid; -1 when not yet looked at. */
  private readonly wasRunning = [-1, -1];
  private wasLatched = -1;
  private wasOnGrid = -1;

  /** Look at the plant; act on the regulators and rods. Messages go through `say`. */
  step(dt: number, sim: RbmkSim, say: (text: string, level: 'warn' | 'alert') => void): void {
    this.quiet += dt;
    TRIPS.forEach((spec, i) => {
      const trip = this.trips[i]!;
      trip.bypassed = spec.key ? sim.inputs[spec.key]! > 0 : false;
      if (trip.update(dt, spec.condition(sim)) && !this.scram) this.fire(sim, spec.label, say);
    });

    // --- run-backs
    const power = relative(sim);
    let wanted = 0;
    for (let loop = 0; loop < 2; loop++) {
      const running = pumpsRunning(sim, loop);
      if (running < this.wasRunning[loop]! && running === 2 && power > PROTECTION.setback1) wanted = Math.max(wanted, 1);
      this.wasRunning[loop] = running;
    }
    if (Math.min(sim.loops[0].level, sim.loops[1].level) < DRUMS.lowLevelTrip && power > PROTECTION.setback1 + 0.02 && sim.inputs.bypassLevel! <= 0) wanted = Math.max(wanted, 1);
    let latched = 0;
    let onGrid = 0;
    for (const unit of sim.steam.units) {
      if (unit.latched) latched++;
      if (unit.machine.synchronised) onGrid++;
    }
    // one of two turbogenerators lost, by its turbine tripping or its generator leaving the grid
    if (((this.wasLatched === 2 && latched === 1) || (this.wasOnGrid === 2 && onGrid === 1)) && power > PROTECTION.setback2) wanted = Math.max(wanted, 2);
    // all load thrown off, with a turbine still running to carry the unit's own needs
    if (this.wasOnGrid > 0 && onGrid === 0 && latched > 0 && power > PROTECTION.setback3) wanted = Math.max(wanted, 3);
    this.wasLatched = latched;
    this.wasOnGrid = onGrid;
    if (wanted > this.setback && !this.scram) {
      this.setback = wanted;
      this.setbackTarget = [1, PROTECTION.setback1, PROTECTION.setback2, PROTECTION.setback3][wanted]!;
      this.setbackTime = 0;
      this.quiet = 0;
      say(`AZ-${wanted}: power run back to ${Math.round(this.setbackTarget * 100)} %`, 'warn');
    }
    if (this.setback) {
      this.setbackTime += dt;
      sim.inputs.demand = Math.min(sim.inputs.demand!, this.setbackTarget);
      sim.regulators.rate = PROTECTION.setbackRate;
      if (power <= this.setbackTarget + 0.03) {
        this.setback = 0;
        sim.regulators.rate = REGULATION.setpointRate;
      } else if (this.setbackTime > 20 + (1 - this.setbackTarget) / PROTECTION.setbackRate && !this.scram) {
        // nothing is carrying the run-back out (no regulator in charge): the full protection takes over
        this.fire(sim, `AZ-${this.setback} not carried out`, say);
      }
    }
  }

  /**
   * Take note of the plant as it stands (pumps running, turbines latched, generators on the
   * grid), so that what is lost from the very next moment on is seen as a loss. For a plant that
   * has just been set up or loaded.
   */
  look(sim: RbmkSim): void {
    for (let loop = 0; loop < 2; loop++) this.wasRunning[loop] = pumpsRunning(sim, loop);
    this.wasLatched = sim.steam.units.filter((u) => u.latched).length;
    this.wasOnGrid = sim.steam.units.filter((u) => u.machine.synchronised).length;
  }

  /** The button. */
  press(sim: RbmkSim, say: (text: string, level: 'warn' | 'alert') => void): void {
    if (!this.scram) this.fire(sim, 'AZ-5 button', say);
  }

  private fire(sim: RbmkSim, cause: string, say: (text: string, level: 'warn' | 'alert') => void): void {
    this.scram = true;
    this.cause = cause;
    this.setback = 0;
    this.quiet = 0;
    sim.regulators.rate = REGULATION.setpointRate;
    sim.core.rods.scram = true;
    sim.regulators.engage('manual');
    sim.inputs.regulator = 0;
    say(`AZ-5: ${cause}`, 'alert');
  }

  /** Reset: clears what has gone; the rods stay where they are. Returns false if a signal is still present. */
  reset(sim: RbmkSim): boolean {
    for (const trip of this.trips) trip.reset();
    if (this.trips.some((t) => t.tripped)) return false;
    this.scram = false;
    this.cause = '';
    sim.core.rods.scram = false;
    return true;
  }

  save(): Record<string, unknown> {
    return { scram: this.scram, cause: this.cause, tripped: this.trips.map((t) => t.tripped) };
  }

  load(s: Record<string, unknown>): void {
    this.scram = Boolean(s.scram);
    this.cause = String(s.cause ?? '');
    (s.tripped as boolean[]).forEach((v, i) => {
      const trip = this.trips[i];
      if (trip) {
        trip.tripped = v;
        trip.held = 0;
        trip.present = false;
      }
    });
    this.setback = 0;
    this.quiet = 1e9;
    this.wasRunning.fill(-1);
    this.wasLatched = this.wasOnGrid = -1;
  }
}
