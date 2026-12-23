// The RBMK-1000 unit as the bench sees it: the core, the plant round it, the operator's inputs
// and the instruments' outputs.
//
// One step goes round the plant once: electrical supply, pumps and pressures, regulators and
// protection, the core with its channels, steam side, feedwater, drums. Everything keeps the same
// short time step (a twentieth of a second at most), so nothing here is told to be "in steady
// state": what holds steady does so because its regulators hold it.
//
// Time-lapse does not skip any of that. It speeds up only what is slow by nature: xenon and
// iodine, decay heat, the graphite's temperature. An hour of xenon then passes in a minute while
// regulators, valves and pumps work at their own pace; the clock on the wall follows the slow
// things. It holds as long as nothing quick is happening, so the plant drops out of time-lapse by
// itself when a protection acts or the power starts to run.

import { pack, unpack } from '../../core/pack';
import type { MessageLevel, PlantSim, SimEvent } from '../../core/types';
import { FAULTS, FAULT_AT } from './faults';
import { FEED_PUMP_IDS, INPUT_DEFAULTS, REGULATOR_MODES, STANDING_INPUTS } from './inputs';
import { AZ, RR, type CoreLayout } from './layout';
import { CIRCUIT, CORE, ELECTRICAL, MARGIN_PRINTOUT, NEUTRONICS, PUMPS, REGULATION, RODS, plantDigest } from './params';
import { PERIOD_LAG, PERIOD_STEADY } from './period';
import { CorePicture } from './picture';
import type { RbmkPlant } from './plant';
import { Loop, type Supply } from './sim/circuit';
import { GRAPHITE_WARP, RbmkCore } from './sim/core';
import { Damage, type DamageEvent } from './sim/damage';
import { Electrical } from './sim/electrical';
import { Feedwater, HEATING_CAPACITY } from './sim/feedwater';
import { RodAssist } from './sim/operator';
import { Protection } from './sim/protection';
import { Regulators } from './sim/regulators';
import type { Rods } from './sim/rods';
import { SteamSystem } from './sim/steam';

const NONE: Supply = { frequency: 0, voltage: 0 };
/** Longest step of the quick things, s. */
const STEP = 0.05;
/** Fuel enthalpy, cal/g, above which the steps are cut to FINE_STEP seconds (fuel at full power holds well under 100). */
const FINE_ENTHALPY = 150;
const FINE_STEP = 0.002;
/** Time-lapse is refused for this long after a protection has acted, s. */
const SETTLE = 40;
/** The graphite counts as settled within this of its steady temperature, K (mean over the core). */
const GRAPHITE_SETTLED = 2;
/**
 * Shortest time between two solutions of the flux's shape, s: while the power is on the move or
 * the protection is acting; in ordinary running; and in time-lapse. Finding the shape is most of
 * the cost of a step, and when nothing quick is happening it does not need finding twenty times
 * a second.
 */
/** The "AZ-5 at first" figure is worked out again this often, s of the plant's clock. */
const PREVIEW_EVERY = 0.2;
const SHAPE_QUICK = 0.02;
const SHAPE_RUNAWAY = 0.002;
const SHAPE_QUIET = 0.1;
const SHAPE_LAPSE = 0.25;

export interface LoadReport {
  /** k of the core as found (1 for a state saved critical) and the largest change of a node's power on reloading, as a fraction of the mean. */
  k: number;
  drift: number;
  /** Whether the state was saved with the figures now in params.ts. */
  current: boolean;
}

/** The figures that still mean something once the reactor is destroyed. */
const AFTERWARDS = new Set(['destroyed', 'destroyedAt', 'plateLifted', 'burstTubes', 'brokenFuel', 'scatteredFuel', 'fuelEnthalpy', 'spacePressure', 'peakPower', 'burstEnergy', 'warp']);

export class RbmkSim implements PlantSim, RbmkPlant {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;
  epoch: number | undefined = undefined;
  initialCondition = '';

  readonly core = new RbmkCore();
  readonly regulators = new Regulators(this.core);
  readonly assist = new RodAssist(this.core, this.regulators);
  readonly loops: [Loop, Loop] = [new Loop(0, this.core.banks[0]), new Loop(1, this.core.banks[1])];
  readonly steam = new SteamSystem();
  readonly feed = new Feedwater();
  readonly electrical = new Electrical();
  readonly protection = new Protection();
  /** the readings have been put out, the reactor being destroyed */
  private blanked = false;
  readonly damage = new Damage(this.core);
  private readonly damageEvents: DamageEvent[] = [];

  /** Time-lapse asked for when step() is not told a scale (headless runs), and the factor in force now. */
  timeLapse = 1;
  warp = 1;
  private asked = 1;
  /**
   * Take whole steps only: what step() is asked for beyond the last whole step is left for the
   * next call, which is told so by what this one returns. For the app, where the clock comes in
   * a frame at a time and a step costs the same whatever its length.
   */
  wholeSteps = false;
  private readonly snapshot = new CorePicture(this.core.fuelCount, this.core.rods.count);
  /** Counts whatever changes the core, so that its picture is taken again only when it is out of date. */
  private changes = 0;
  private pictured = -1;
  /** Rate of change of the power as its meter follows it, 1/s. */
  measuredRate = 0;
  /** What the last load found. */
  report: LoadReport = { k: 1, drift: 0, current: true };

  /** Faults as they stood at the last step, and the rods and the channel two of them have picked. */
  private readonly faultWas: Record<string, boolean> = {};
  private stuckRods: number[] | null = null;
  blockedChannel = -1;
  /** Fuel channel whose pressure tube the fault has burst; -1 when none. */
  burstChannel = -1;
  /**
   * The margin as the unit's computer last gave it: the figure, the moment of the readings it
   * was worked out from, and when a calculation under way will be ready (-1: none asked for).
   */
  private readonly printout = { value: 0, taken: 0, asked: 0, due: -1, coming: 0 };

  /** Which way the xenon is going: its reactivity when last looked at, and the trend found, beta per hour. */
  /** The last "AZ-5 at first" figure, and when it was worked out. */
  private readonly preview = { time: -Infinity, value: 0 };

  private events: SimEvent[] = [];
  private readonly previous: Record<string, number> = {};
  private readonly states = new Map<string, ArrayBuffer>();

  /**
   * @param states saved states by initial-condition id. A state is either a whole plant, or a
   *   core alone (the reference core), round which the plant is then set up at full power.
   */
  constructor(states: Record<string, ArrayBuffer>, initial?: string) {
    for (const [id, buffer] of Object.entries(states)) this.states.set(id, buffer);
    const first = initial ?? Object.keys(states)[0];
    if (first) this.setInitialCondition(first);
  }

  // ---------------------------------------------------------------------------------------------
  // The bench's side

  setInput(id: string, value: number): void {
    if (!(id in this.inputs)) return;
    this.inputs[id] = value;
    // a feed valve moved by hand is no longer being held to a flow by the scripted hand
    if (id === 'feedValve1') this.inputs.feedHold1 = -1;
    else if (id === 'feedValve2') this.inputs.feedHold2 = -1;
  }

  trigger(id: string): void {
    const say = (text: string, level: MessageLevel = 'info'): void => this.say(text, level);
    if (id === 'az5') this.protection.press(this, say);
    else if (id === 'reset') {
      // a reset leaves every rod where it stands: not before they have arrived
      if (this.core.rods.scram && this.core.rods.moving) say('Protection cannot be reset: the rods are still going in', 'warn');
      else if (this.protection.reset(this)) say('Protection reset', 'good');
      else say('Protection cannot be reset: a signal is still present', 'warn');
    } else if (id === 'printMargin') {
      const p = this.printout;
      if (p.due >= 0) say('The margin is already being calculated', 'info');
      else {
        // the figure will be that of the readings taken now, whatever happens meanwhile
        this.core.updateBalance();
        p.coming = this.core.margin;
        p.asked = this.time;
        p.due = this.time + MARGIN_PRINTOUT;
        say(`Margin calculation started: about ${Math.round(MARGIN_PRINTOUT / 60)} minutes`, 'info');
      }
    }
  }

  setFault(id: string, active: boolean): void {
    this.faults[id] = active;
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  reset(): void {
    if (this.initialCondition) this.setInitialCondition(this.initialCondition);
  }

  setInitialCondition(id: string): void {
    const buffer = this.states.get(id);
    if (!buffer) throw new Error(`RBMK: no saved state called ${id}`);
    this.initialCondition = id;
    this.load(buffer);
  }

  /** Start the plant's clock again from zero, with the margin's figure fresh: for a state that others will start from. */
  restartClock(): void {
    this.time = 0;
    this.core.updateBalance();
    Object.assign(this.printout, { value: this.core.margin, taken: 0, asked: 0, due: -1, coming: 0 });
    this.preview.time = -Infinity;
  }

  /** Add or replace a saved state. */
  addState(id: string, buffer: ArrayBuffer): void {
    this.states.set(id, buffer);
  }

  say(text: string, level: MessageLevel = 'info', key?: string): void {
    this.events.push(key ? { kind: 'message', level, text, key } : { kind: 'message', level, text });
  }

  /**
   * Advance by dt seconds on the plant's clock. `scale` is the time scale the bench is running
   * at: above 4 the slow processes are speeded up instead of everything being computed faster.
   */
  step(dt: number, budgetMs?: number, scale?: number): number {
    if (this.damage.destroyed) {
      // nothing left to follow: only the clock goes on
      this.time += dt;
      this.publish();
      return dt;
    }
    const started = budgetMs ? performance.now() : 0;
    const asked = scale === undefined ? this.timeLapse : scale > 4 ? scale : 1;
    this.asked = asked;
    // in slow motion the steps shrink with the clock, so that what is shown still moves smoothly
    const longest = STEP * Math.min(1, scale ?? 1);
    let covered = 0;
    let stepped = false;
    while (covered < dt - 1e-9) {
      this.warp = this.chooseWarp(asked);
      let h = Math.min(longest, this.core.kinetics.suggestedStep(0.05, STEP));
      // While fuel is breaking up the damage goes by timers of hundredths of a second and the
      // steam it makes feeds straight back: steps short enough for the outcome not to hang on them.
      const d = this.damage;
      if (!d.destroyed && (d.enthalpy > FINE_ENTHALPY || (d.brokenNodes > 0 && this.core.thermalPower > CORE.thermalPower))) h = Math.min(h, FINE_STEP);
      const left = (dt - covered) / this.warp;
      if (left < h - 1e-9) {
        if (this.wholeSteps) break;
        h = left;
      }
      this.advance(h);
      stepped = true;
      covered += h * this.warp;
      if (this.damage.destroyed) break;
      if (budgetMs && performance.now() - started > budgetMs) break;
    }
    if (stepped || !this.wholeSteps) this.publish();
    return covered;
  }

  // ---------------------------------------------------------------------------------------------
  // For the plant's own displays

  get layout(): CoreLayout {
    return this.core.layout;
  }

  get rods(): Rods {
    return this.core.rods;
  }

  /** The core as the displays draw it, as it stands now. */
  get picture(): CorePicture {
    if (this.pictured !== this.changes) {
      this.snapshot.capture(this.core);
      this.pictured = this.changes;
    }
    return this.snapshot;
  }

  takePicture(): Float32Array {
    return this.picture.pack();
  }

  /**
   * What the displays may ask beyond inputs and actions:
   *  - pickRod r more: pick rod r alone, or with `more` add it to those picked (or take it out of them)
   *  - pickRods r1 r2 ...: pick exactly these
   *  - clearPicked
   *  - driveSelected d: -1 out, 0 stop, +1 in
   */
  command(name: string, args: number[] = []): void {
    const rods = this.core.rods;
    const clear = (): void => {
      for (let r = 0; r < rods.count; r++) {
        if (rods.selected[r]) rods.drive[r] = 0;
        rods.selected[r] = 0;
      }
    };
    // a rod joining the picked ones moves as they are moving; one leaving them stops
    const moving = Math.sign(this.inputs.rodDrive ?? 0);
    if (name === 'pickRod') {
      const r = Math.round(args[0] ?? -1);
      if (r < 0 || r >= rods.count) return;
      const more = (args[1] ?? 0) > 0;
      const was = rods.selected[r]!;
      if (!more) clear();
      rods.selected[r] = more ? (was ? 0 : 1) : 1;
      rods.drive[r] = rods.selected[r] ? moving : 0;
    } else if (name === 'pickRods') {
      clear();
      for (const a of args) {
        const r = Math.round(a);
        if (r < 0 || r >= rods.count) continue;
        rods.selected[r] = 1;
        rods.drive[r] = moving;
      }
    } else if (name === 'clearPicked') clear();
    else if (name === 'driveSelected') rods.driveSelected(Math.sign(args[0] ?? 0));
    else return;
    this.changes++;
  }

  // ---------------------------------------------------------------------------------------------
  // One step

  /** How much time-lapse the plant can take just now. */
  private chooseWarp(asked: number): number {
    if (asked <= 1) return 1;
    const core = this.core;
    if (core.rods.scram || this.protection.quiet < SETTLE || this.protection.setback || this.damage.burstTubes > 0) return 1;
    if (Math.abs(core.kinetics.rate) > 0.02) return 1;
    let most = asked;
    // the graphite is only ever hurried so far (it feeds the quick instabilities of the power's shape): beyond that it must already be where it belongs
    if (most > GRAPHITE_WARP && core.graphiteLag > GRAPHITE_SETTLED) most = GRAPHITE_WARP;
    // without the local regulators the shape of the power at high load moves on the quick things' clock: no hurrying it
    if (core.fissionPower > 0.3 * CORE.thermalPower && this.regulators.mode !== 'LAR') most = Math.min(most, 10);
    // nor while the power is being taken to a new level
    if (Math.abs(this.regulators.setpoint - this.regulators.demand) > 1e-3) most = Math.min(most, 10);
    // slow down as a regulator rod runs out of travel, or the power drifts towards one end of the core: the hand on the manual rods has to keep up
    most *= Math.min(1, Math.max(0.02, this.assist.regulatorRoom() / 0.2));
    most *= Math.min(1, Math.max(0.05, 1 - (this.assist.axialExcess() - 0.04) / 0.08));
    return Math.max(1, most);
  }

  private advance(h: number): void {
    const say = (text: string, level: MessageLevel = 'warn'): void => this.say(text, level);
    this.applyFaults();
    this.applyInputs();
    const { core, loops, steam, feed, electrical } = this;
    // a hand on a feed valve, turning it until the flow is the one wanted (wide open the valve passes some 1,100 kg/s)
    for (let i = 0; i < 2; i++) {
      const wanted = this.inputs[`feedHold${i + 1}`]!;
      if (wanted < 0 || feed.auto[i]) continue;
      const id = `feedValve${i + 1}`;
      const turned = this.inputs[id]! + (0.5 * Math.min(2, h * this.warp) * (wanted - feed.flow[i]!)) / 1100;
      this.inputs[id] = feed.manual[i] = Math.min(1, Math.max(0, turned));
    }

    electrical.step(steam.units, (text) => say(text, 'warn'));
    loops.forEach((loop, l) => loop.before(h, (i) => (this.inputs[`mcp${l + 1}${i + 1}`]! > 0 ? electrical.supply[ELECTRICAL.pumpBus[(l + 1) * 10 + i + 1]!]! : NONE)));

    this.regulators.step(h);
    this.assist.step(h, this.warp > 30);
    core.warp = this.warp;
    steam.warp = this.warp;
    // quick while the power is on the move or the protection is driving the rods in; once they are in, the shape has all the time it wants
    const rate = Math.abs(core.kinetics.rate);
    const quick = rate > 0.02 || (core.rods.scram && core.rods.moving);
    // (and when the power is running away, as often as it takes for the shape to keep up with it)
    core.kinetics.minShapeInterval = quick ? Math.max(SHAPE_RUNAWAY, Math.min(SHAPE_QUICK, 0.1 / rate)) : this.warp > 4 ? SHAPE_LAPSE : SHAPE_QUIET;
    if (this.blockedChannel >= 0) {
      // the blockage is put in for the step and taken out again, so that a state saved meanwhile is that of a sound core
      const sound = core.inletLoss(this.blockedChannel);
      core.setInletLoss(this.blockedChannel, sound * FAULT_AT.blockage);
      core.step(h);
      core.setInletLoss(this.blockedChannel, sound);
    } else core.step(h);

    // what the heat has done to the fuel and the tubes, if anything
    const damage = this.damage;
    damage.step(h, this.time + h * this.warp, [loops[0].drum.pressure, loops[1].drum.pressure], this.damageEvents);
    for (const e of this.damageEvents) this.say(e.text, e.level);
    this.damageEvents.length = 0;
    loops[0].backflow = damage.backflow[0]!;
    loops[1].backflow = damage.backflow[1]!;

    // condensers are cooled, and their condensate returned, while a section of that turbine's has supply
    steam.units.forEach((unit, g) => {
      unit.cooling = electrical.supply[2 * g]!.voltage > 0.5 || electrical.supply[2 * g + 1]!.voltage > 0.5 ? 1 : 0.02;
    });
    if (this.faults.vacuumLoss) steam.units[FAULT_AT.condenser]!.cooling = Math.min(steam.units[FAULT_AT.condenser]!.cooling, 0.03);
    steam.step(h, loops, electrical.gridSpeed, electrical.islandLoad, feed.heatingValve, HEATING_CAPACITY, (text) => say(text, 'alert'));
    const returned = steam.units[0].cooling > 0.5 || steam.units[1].cooling > 0.5 ? steam.condensateFlow : 0;
    feed.step(h, loops, (i) => (this.inputs[`fp${i + 1}`]! > 0 ? electrical.supply[ELECTRICAL.feedPumpBus[i]!]! : NONE), steam.heatingFlow, steam.heatingEnthalpy, returned, steam.condensateEnthalpy);
    for (const loop of loops) loop.after(h);

    // what each section carried, for the next step
    electrical.load.fill(0);
    for (let b = 0; b < electrical.load.length; b++) if (electrical.supply[b]!.voltage > 0.5) electrical.load[b] = ELECTRICAL.otherLoad;
    loops.forEach((loop, l) => loop.pumps.forEach((pump, i) => (electrical.load[ELECTRICAL.pumpBus[(l + 1) * 10 + i + 1]!]! += pump.electricalPower)));
    feed.pumps.forEach((pump, i) => (electrical.load[ELECTRICAL.feedPumpBus[i]!]! += pump.electricalPower));

    this.protection.step(h, this, say);
    this.reflect();
    this.measuredRate += (core.kinetics.rate - this.measuredRate) * Math.min(1, h / PERIOD_LAG);
    this.time += h * this.warp;
    this.changes++;

    const p = this.printout;
    if (p.due >= 0 && this.time >= p.due) {
      p.value = p.coming;
      p.taken = p.asked;
      p.due = -1;
      this.say(`Margin as calculated: ${p.value.toFixed(1)} rods, from readings ${Math.round((this.time - p.taken) / 60)} minutes old`, p.value < 15 ? 'alert' : p.value < 26 ? 'warn' : 'info');
    }
  }

  /**
   * Carry the faults that are switched on to the equipment. What a fault holds it holds for as
   * long as it is on; cleared, the equipment answers again and is left as the fault left it.
   */
  private applyFaults(): void {
    const f = this.faults;
    const { inputs, loops, steam, feed, regulators, core } = this;
    const began: Record<string, boolean> = {};
    for (const spec of FAULTS) {
      const on = !!f[spec.id];
      began[spec.id] = on && !this.faultWas[spec.id];
      this.faultWas[spec.id] = on;
    }

    // circulation pumps: one whose motor protection has opened its breaker, one whose shaft has seized
    const tripped = `mcp${FAULT_AT.pumpTripped}`;
    if (f.mcpTrip) {
      if (began.mcpTrip && inputs[tripped]! > 0) this.say(`MCP ${FAULT_AT.pumpTripped} tripped: motor protection`, 'alert');
      inputs[tripped] = 0;
    }
    const seized = `mcp${FAULT_AT.pumpSeized}`;
    if (f.mcpSeize) {
      if (began.mcpSeize && inputs[seized]! > 0) this.say(`MCP ${FAULT_AT.pumpSeized} tripped: motor overload`, 'alert');
      inputs[seized] = 0;
      loops[Math.floor(FAULT_AT.pumpSeized / 10) - 1]!.pumps[(FAULT_AT.pumpSeized % 10) - 1]!.speed = 0;
    }

    // feedwater
    const feedPump = `fp${FAULT_AT.feedPump}`;
    if (f.feedPumpTrip) {
      if (began.feedPumpTrip && inputs[feedPump]! > 0) this.say(`Feed pump ${FAULT_AT.feedPump} tripped: motor protection`, 'alert');
      inputs[feedPump] = 0;
    }
    feed.stuck[FAULT_AT.feedValve] = !!f.feedValveStuck;

    // steam side
    const unit = steam.units[FAULT_AT.turbine]!;
    if (f.turbineTrip && unit.latched) {
      unit.trip('its own protection');
      this.say(`Turbine ${unit.name} tripped: its own protection`, 'alert');
    }
    steam.units[FAULT_AT.bypass]!.bypassJammed = f.bypassStuck ? FAULT_AT.bypassOpening : 0;
    steam.reliefJammed[FAULT_AT.reliefHalf]![0] = f.reliefStuck ? 1 : 0;

    // rods and regulators
    if (began.rodsStuck || (f.rodsStuck && !this.stuckRods)) this.stuckRods = this.rodsNear(FAULT_AT.stuckAt[0], FAULT_AT.stuckAt[1], FAULT_AT.stuckCount);
    if (this.stuckRods) {
      for (const r of this.stuckRods) core.rods.stuck[r] = f.rodsStuck ? 1 : 0;
      if (!f.rodsStuck) this.stuckRods = null;
    }
    regulators.runaway = !!f.regulatorRunaway;
    regulators.zoneReading[FAULT_AT.zone] = f.detectorsFailed ? FAULT_AT.zoneReads : 1;

    // one fuel channel: the one that is carrying most when the fault comes
    if (!f.channelBlocked) this.blockedChannel = -1;
    else if (this.blockedChannel < 0) this.blockedChannel = core.peakChannel;
    // a pressure tube: it bursts where the power is highest, and is whole again when the fault is taken back
    if (f.tubeRupture) {
      if (this.burstChannel < 0) {
        this.burstChannel = core.peakChannel;
        this.damage.burst(this.burstChannel);
      }
    } else if (this.burstChannel >= 0) {
      this.damage.mend(this.burstChannel);
      this.burstChannel = -1;
    }
  }

  /** The `count` manual and emergency rods standing nearest a point of the core (metres from its axis). */
  private rodsNear(x: number, y: number, count: number): number[] {
    const { rods, layout } = this.core;
    const lat = layout.lattice;
    const list: { r: number; d: number }[] = [];
    for (let r = 0; r < rods.count; r++) {
      if (rods.kind[r] !== RR && rods.kind[r] !== AZ) continue;
      const c = rods.column[r]!;
      list.push({ r, d: Math.hypot(lat.x(c) - x, lat.y(c) - y) });
    }
    list.sort((a, b) => a.d - b.d);
    return list.slice(0, count).map((e) => e.r);
  }

  /** Whether an input has changed since the last step, with its new value. */
  private changed(id: string): boolean {
    return this.inputs[id] !== this.previous[id];
  }

  /** Carry the operator's inputs to the equipment. */
  private applyInputs(): void {
    const { inputs, steam, feed, electrical, loops } = this;
    const say = (text: string): void => this.say(text, 'warn');

    if (this.changed('regulator')) {
      const mode = REGULATOR_MODES[Math.round(inputs.regulator!)] ?? 'manual';
      if (this.protection.scram && mode !== 'manual') {
        say('Regulators cannot be engaged while the emergency protection is in force');
        inputs.regulator = 0;
      } else if (mode !== this.regulators.mode) {
        this.regulators.engage(mode);
        // the setpoint adjuster starts from the power as it is; the demand follows it unless the operator had asked for something else
        if (mode !== 'manual' && !this.changed('demand')) inputs.demand = this.regulators.demand;
      }
    }
    this.regulators.demand = inputs.demand!;
    this.applyDesign();
    this.assist.enabled = inputs.assist! > 0;
    if (this.changed('rodDrive')) this.core.rods.driveSelected(Math.sign(inputs.rodDrive!));

    loops.forEach((loop, l) => {
      for (let i = 0; i < PUMPS.perLoop; i++) loop.throttle[i] = inputs[`throttle${l + 1}${i + 1}`]!;
    });

    for (let i = 0; i < 2; i++) {
      const n = i + 1;
      feed.auto[i] = inputs[`feedAuto${n}`]! > 0;
      feed.levelSet[i] = inputs[`levelSet${n}`]!;
      feed.onStartup[i] = inputs[`feedStartup${n}`]! > 0;
      if (!feed.auto[i]) feed.manual[i] = inputs[`feedValve${n}`]!;
    }

    steam.units.forEach((unit, g) => {
      const tg = `tg${unit.name}`;
      if (this.changed(`${tg}Stop`)) {
        if (inputs[`${tg}Stop`]! > 0) {
          const refused = unit.latch();
          if (refused) {
            say(`Turbine ${unit.name} will not latch: ${refused}`);
            inputs[`${tg}Stop`] = 0;
          }
        } else if (unit.latched) {
          unit.trip('tripped by hand');
          this.say(`Turbine ${unit.name} tripped by hand`, 'info');
        }
      }
      if (this.changed(`${tg}Breaker`)) {
        if (inputs[`${tg}Breaker`]! > 0) {
          const refused = unit.synchronise(electrical.gridSpeed);
          if (refused) {
            say(`Generator ${unit.name} breaker did not close: ${refused}`);
            inputs[`${tg}Breaker`] = 0;
          } else this.say(`Generator ${unit.name} on the grid`, 'good');
        } else unit.openBreaker();
      }
      unit.pressureMode = inputs[`${tg}Pressure`]! > 0;
      unit.demand = inputs[`${tg}Load`]!;
      unit.speedSet = inputs[`${tg}Speed`]!;
      unit.excited = inputs[`${tg}Field`]! > 0;
      for (const b of [2 * g, 2 * g + 1]) electrical.autoTransfer[b] = inputs[`transfer${unit.name}`]! > 0;
    });
    steam.pressureSet = inputs.pressureSet!;
    steam.bypassAuto = inputs.bypassAuto! > 0;
    steam.bypassManual = inputs.bypassManual!;
    steam.bypassSet = inputs.bypassSet!;
    steam.lowPressureTrip = inputs.lowPressureTrip!;
    steam.coolingWater = inputs.coolingWater!;

    electrical.gridAvailable = inputs.grid! > 0 && !this.faults.gridLoss;
    ELECTRICAL.buses.forEach((name, b) => {
      if (this.changed(`src${name}`)) electrical.source[b] = inputs[`src${name}`]! > 0 ? 1 : 0;
    });
    if (!electrical.gridAvailable) for (const unit of steam.units) unit.openBreaker();

    Object.assign(this.previous, inputs);
  }

  /** The rods as built in 1986 or as changed afterwards, from the switches. */
  private applyDesign(): void {
    const { inputs, core } = this;
    const design = core.rods.design;
    const redesigned = inputs.modRods! > 0;
    if (redesigned !== design.noWaterColumn) {
      core.refitRods(redesigned);
      this.say(redesigned ? 'Rods refitted: no water column is left under the displacers' : 'Rods as built in 1986: 1.25 m of water under each withdrawn displacer', 'info');
    }
    design.fastScram = inputs.modFast! > 0;
    design.shortRodsScram = inputs.modShort! > 0;
  }

  /** Show on the operator's switches what the plant has done by itself. */
  private reflect(): void {
    const { inputs, steam, electrical, feed } = this;
    steam.units.forEach((unit) => {
      const tg = `tg${unit.name}`;
      if (!unit.latched) inputs[`${tg}Stop`] = 0;
      if (!unit.machine.synchronised) inputs[`${tg}Breaker`] = 0;
    });
    ELECTRICAL.buses.forEach((name, b) => (inputs[`src${name}`] = electrical.source[b]!));
    for (let i = 0; i < 2; i++) if (feed.auto[i]) inputs[`feedValve${i + 1}`] = feed.manual[i]!;
    if (this.regulators.mode === 'manual') inputs.regulator = 0;
    for (const id of Object.keys(inputs)) this.previous[id] = inputs[id]!;
  }

  // ---------------------------------------------------------------------------------------------
  // Instruments

  private publish(): void {
    const o = this.outputs;
    const { core, loops, steam, feed, electrical, protection, regulators, damage } = this;
    o.destroyed = damage.destroyed ? 1 : 0;
    o.plateLifted = damage.lifted ? 1 : 0;
    o.burstTubes = damage.burstTubes;
    o.brokenFuel = damage.brokenNodes / core.fission.length;
    o.scatteredFuel = damage.fuelLost;
    o.fuelEnthalpy = damage.enthalpy;
    o.spacePressure = damage.spacePressure;
    o.peakPower = damage.peakPower;
    o.burstEnergy = damage.burstEnergy;
    o.destroyedAt = damage.destroyedAt;
    // with the reactor gone there is nothing left to read: every other figure falls to nothing, and stays there
    if (damage.destroyed) {
      if (!this.blanked) {
        this.blanked = true;
        for (const key in o) if (!AFTERWARDS.has(key)) o[key] = 0;
        o.fuelEnthalpy = damage.peakEnthalpy;
      }
      return;
    }
    this.blanked = false;
    core.updateBalance();
    const beta = NEUTRONICS.beta;
    o.power = core.thermalPower;
    o.fissionPower = core.fissionPower;
    o.decayPower = core.decayPower;
    o.neutronPower = core.fissionPower / CORE.thermalPower;
    o.setpoint = regulators.setpoint;
    o.reactivity = core.reactivityBeta;
    // as a period meter gives it: from the rate the power has kept up over the last seconds, and off scale when that is next to nothing
    o.period = Math.abs(this.measuredRate) < 1 / PERIOD_STEADY ? PERIOD_STEADY : 1 / this.measuredRate;
    o.margin = core.margin;
    // what the operator is shown of it: the thing itself, or the computer's last figure
    const live = this.inputs.liveMargin! > 0;
    o.marginShown = live ? core.margin : this.printout.value;
    o.marginAge = live ? 0 : this.time - this.printout.taken;
    o.marginPending = this.printout.due >= 0 ? 1 : 0;
    // what the first 1.25 m of an emergency insertion would do now: the travel that brings a withdrawn rod's displacer to the bottom of the core
    // (worked out a few times a second: it is a small calculation, but not one to repeat on every frame)
    const preview = this.preview;
    if (Math.abs(this.time - preview.time) >= PREVIEW_EVERY) {
      preview.value = core.scramPreview((CORE.height - RODS.displacer) / 2) / beta;
      preview.time = this.time;
    }
    o.scramFirst = preview.value;
    o.manualRods = core.manualRodsIn;
    o.rhoRods = core.balance.rods / beta;
    o.rhoXenon = core.balance.xenon / beta;
    // how much of it there is, against a core settled at full power, and which way that is going, per hour
    // (its worth above also shifts with the flux's shape; the amount only as xenon is made and lost)
    o.xenon = core.xenonInventory;
    o.xenonTrend = core.xenonTrend;
    o.rhoSteam = core.balance.steam / beta;
    o.rhoFuel = core.balance.fuel / beta;
    o.rhoGraphite = core.balance.graphite / beta;
    o.peaking = core.thermalPower > 0 ? core.peakChannelPower / (core.thermalPower / core.fuelCount) : 0;
    o.voidSeen = core.meanVoid;
    o.regulatorAt = this.assist.regulatorPosition();
    o.axialOffset = this.assist.axialOffset;
    o.regulatorLimit = regulators.atLimit ? 1 : 0;
    let worst = 0;
    for (const e of regulators.zoneError) worst = Math.max(worst, Math.abs(e));
    o.zoneError = worst;
    o.coreFlow = core.coreFlow;
    o.steamFlow = loops[0].steamFlow + loops[1].steamFlow;
    o.feedFlow = feed.flow[0]! + feed.flow[1]!;
    loops.forEach((loop, l) => {
      const n = l + 1;
      o[`flow${n}`] = loop.flow;
      o[`drumPressure${n}`] = loop.drum.pressure;
      o[`level${n}`] = loop.level;
      o[`inletT${n}`] = loop.inletTemperature;
      o[`subcooling${n}`] = loop.subcooling;
      o[`headerPressure${n}`] = loop.headerPressure;
      o[`suctionPressure${n}`] = loop.suctionPressure;
      o[`cavitationMargin${n}`] = loop.cavitationMargin;
      o[`steam${n}`] = loop.steamFlow;
      o[`feed${n}`] = feed.flow[l]!;
      o[`feedMain${n}`] = feed.mainValve[l]!;
      o[`feedStart${n}`] = feed.startupValve[l]!;
      o[`relief${n}`] = steam.reliefFlow[l]!;
      o[`exitQuality${n}`] = loop.bank.totalFlowOut > 0 ? loop.bank.steamOut / loop.bank.totalFlowOut : 0;
      loop.pumps.forEach((pump, i) => {
        o[`mcpFlow${n}${i + 1}`] = loop.pumpFlow[i]!;
        o[`mcpSpeed${n}${i + 1}`] = pump.speed;
        o[`mcpPower${n}${i + 1}`] = pump.electricalPower;
      });
    });
    o.steamHeader = steam.headerPressure;
    o.bypassFlow = steam.units[0].bypassFlow + steam.units[1].bypassFlow;
    o.steamLost = steam.reliefFlow[0]! + steam.reliefFlow[1]!;
    o.steamLostTotal = steam.steamLost;
    steam.units.forEach((unit) => {
      const tg = `tg${unit.name}`;
      const m = unit.machine;
      o[`${tg}Rpm`] = (m.speed * 30) / Math.PI;
      o[`${tg}Output`] = m.synchronised ? m.electricalPower : 0;
      o[`${tg}Steam`] = m.steamFlow;
      o[`${tg}Valve`] = m.valve;
      o[`${tg}StopValve`] = m.stopValve;
      o[`${tg}Bypass`] = unit.bypassFlow;
      o[`${tg}Vacuum`] = unit.condenser.pressure;
      o[`${tg}Frequency`] = m.frequency;
    });
    o.gross = (steam.units[0].machine.synchronised ? steam.units[0].machine.electricalPower : 0) + (steam.units[1].machine.synchronised ? steam.units[1].machine.electricalPower : 0);
    o.net = electrical.netOutput;
    o.houseLoad = electrical.houseLoad;
    ELECTRICAL.buses.forEach((name, b) => {
      o[`bus${name}`] = electrical.supply[b]!.frequency * (electrical.supply[b]!.voltage > 0.5 ? 1 : 0);
    });
    o.feedTemperature = feed.temperature;
    o.feedHeader = feed.headerPressure;
    o.deaeratorPressure = feed.deaerator.pressure;
    o.deaeratorLevel = feed.deaeratorLevel;
    o.makeup = feed.makeupFlow;
    feed.pumps.forEach((pump, i) => (o[`fpFlow${i + 1}`] = feed.pumpFlow[i]!));
    o.scram = protection.scram ? 1 : 0;
    o.setback = protection.setback;
    protection.trips.forEach((trip) => (o[`trip.${trip.id}`] = trip.tripped ? 2 : trip.present ? 1 : 0));
    o.warp = this.warp;
    o.lapseHeld = this.asked > 4 && this.warp < 0.5 * this.asked ? 1 : 0;
  }

  // ---------------------------------------------------------------------------------------------
  // Saved states

  /** Everything needed to come back to this moment (the quick things as far as they follow from the slow ones). */
  save(): ArrayBuffer {
    const { meta, sections } = this.core.collect(false);
    const plant = {
      digest: plantDigest(),
      time: this.time,
      epoch: this.epoch ?? null,
      inputs: this.inputs,
      regulator: { mode: this.regulators.mode, demand: this.regulators.demand, setpoint: this.regulators.setpoint },
      axialTarget: this.assist.axialTarget,
      rodDepth: this.assist.depth,
      usualDepth: this.assist.usualDepth,
      loops: this.loops.map((l) => l.save()),
      steam: this.steam.save(),
      feed: this.feed.save(),
      electrical: this.electrical.save(),
      protection: this.protection.save(),
      printout: this.printout,
      // the instruments as they read: some of what they show (flows, loads) is only worked out as a step is taken
      outputs: this.outputs,
    };
    return pack('rbmk-plant', { ...meta, plant: JSON.stringify(plant) }, sections);
  }

  load(buffer: ArrayBuffer): void {
    const { kind, meta, sections } = unpack(buffer);
    let readings: Record<string, number> | null = null;
    this.events = [];
    this.warp = 1;
    this.damage.reset();
    this.burstChannel = -1;
    this.loops.forEach((l) => (l.backflow = 0));
    for (const id of Object.keys(this.faults)) this.faults[id] = false;
    this.applyFaults();
    // the plant keeps the rods it has been given: the state is taken up with them
    const standing = STANDING_INPUTS.map((id) => this.inputs[id]!);
    const design = this.core.rods.design;
    if (design.noWaterColumn !== this.inputs.modRods! > 0) {
      design.noWaterColumn = this.inputs.modRods! > 0;
      this.core.rods.composeWithdrawn();
    }
    let printed: Partial<RbmkSim['printout']> | null = null;
    if (kind === 'rbmk-core') {
      const r = this.core.restore(meta, sections);
      this.report = { k: r.k, drift: r.drift, current: r.sameParams };
      this.arrangeFullPower();
    } else if (kind === 'rbmk-plant') {
      const r = this.core.restore(meta, sections);
      const plant = JSON.parse(String(meta.plant));
      this.report = { k: r.k, drift: r.drift, current: r.sameParams && plant.digest === plantDigest() };
      this.time = plant.time;
      this.epoch = plant.epoch ?? undefined;
      Object.assign(this.inputs, INPUT_DEFAULTS, plant.inputs);
      this.loops.forEach((l, i) => l.load(plant.loops[i]));
      this.steam.load(plant.steam);
      this.feed.load(plant.feed);
      this.electrical.load_(plant.electrical);
      this.protection.load(plant.protection);
      this.core.rods.scram = this.protection.scram;
      this.regulators.engage(plant.regulator.mode);
      this.regulators.demand = plant.regulator.demand;
      this.regulators.setpoint = plant.regulator.setpoint;
      this.assist.adopt();
      this.assist.axialTarget = plant.axialTarget ?? this.assist.axialTarget;
      this.assist.depth = plant.rodDepth ?? this.assist.depth;
      this.assist.usualDepth = plant.usualDepth ?? this.assist.usualDepth;
      readings = plant.outputs ?? null;
      printed = plant.printout ?? null;
    } else throw new Error(`RBMK: not a saved state: ${kind}`);
    STANDING_INPUTS.forEach((id, i) => (this.inputs[id] = standing[i]!));
    this.protection.look(this);
    Object.assign(this.previous, this.inputs);
    this.measuredRate = 0;
    this.changes++;
    // a state that says nothing of the margin's calculation has it fresh
    Object.assign(this.printout, { value: this.core.margin, taken: this.time, asked: this.time, due: -1, coming: 0 }, printed ?? {});
    this.preview.time = -Infinity;
    this.publish();
    if (readings) {
      const own = new Set(['time', 'margin', 'marginShown', 'marginAge', 'marginPending', 'scramFirst', 'rhoRods', 'xenon', 'xenonTrend']);
      for (const key of Object.keys(readings)) if (key in this.outputs && !own.has(key)) this.outputs[key] = readings[key]!;
    }
  }

  /** Set the plant up round a core that is at full power: both loops on three pumps, both turbines on the grid holding pressure, feedwater matching steam. */
  private arrangeFullPower(): void {
    const { core, loops, steam, feed, electrical } = this;
    this.time = 0;
    this.epoch = undefined;
    Object.assign(this.inputs, INPUT_DEFAULTS);
    electrical.gridAvailable = true;
    electrical.source.fill(0);
    const made = core.steamFlow;
    loops.forEach((loop, l) => {
      loop.initialise(
        CIRCUIT.drumPressure,
        [0, 1, 2, 3].map((i) => this.inputs[`mcp${l + 1}${i + 1}`]! > 0),
        loop.bank.steamOut,
      );
      loop.throttle.fill(this.inputs.throttle11!);
      loop.steamFlow = made / 2;
      loop.feedFlow = made / 2;
      loop.feedEnthalpy = feed.enthalpy;
    });
    steam.initialise(made, electrical.gridSpeed);
    feed.initialise(
      made,
      FEED_PUMP_IDS.map((n) => this.inputs[`fp${n}`]! > 0),
    );
    this.protection.load({ scram: false, cause: '', tripped: [] });
    this.regulators.engage(REGULATOR_MODES[this.inputs.regulator!] ?? 'manual');
    this.inputs.demand = this.regulators.demand;
    this.assist.adopt();
  }
}
