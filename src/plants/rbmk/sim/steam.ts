// The steam side: steam lines, two turbogenerators with their condensers, the bypass to the
// condensers, the safety valves.
//
// Steam from the drums of both halves of the circuit meets in the steam headers ahead of the
// turbines. Whatever is open there takes steam in proportion to the pressure: the turbines
// through their governor valves, the bypass valves (BRU-K) straight to the condensers, and the
// line that heats the feedwater in the deaerators. The pressure in the headers settles where
// what the drums send equals what is taken.
//
// In power operation the turbines hold the pressure: their governor valves open and close to
// keep the drums at the set pressure, so the turbines take whatever steam the reactor makes
// and the reactor's power is set by its own regulators. If the turbines cannot take it, the
// bypass valves open a little higher; above that, the safety valves blow to the pressure
// suppression pool, and that steam is lost to the circuit.

import { Pid } from '../../../physics/control/pid';
import { Condenser, TurbineGenerator, type TurbineSpec } from '../../../physics/steam/turbine';
import { isentropicEnthalpy, newSaturation, saturationAtP, saturationAtT, saturationPressure } from '../../../physics/thermal/water';
import { CIRCUIT, FEEDWATER, STEAM, TURBINE } from '../params';
import type { Loop } from './circuit';

const drumSteam = saturationAtP(CIRCUIT.drumPressure, newSaturation());
const inletSteam = saturationAtP(STEAM.turbineInlet, newSaturation());
const condensate = saturationAtP(TURBINE.condenserPressure, newSaturation());
const feed = saturationAtT(FEEDWATER.temperature, newSaturation());

/** Share of the feedwater that is steam condensed in the deaerators to heat the rest from condenser temperature. */
export const HEATING_SHARE = (feed.hf - condensate.hf) / (inletSteam.hg - condensate.hf);
/** Steam through one turbine at rated load, kg/s. */
export const TURBINE_STEAM = (CIRCUIT.steamFlow * (1 - HEATING_SHARE)) / 2;
/** Steam the deaerator heating takes at full power, kg/s. */
export const HEATING_STEAM = CIRCUIT.steamFlow * HEATING_SHARE;

const IDEAL_DROP = inletSteam.hg - isentropicEnthalpy(inletSteam.sg, TURBINE.condenserPressure);

export const TURBINE_SPEC: TurbineSpec = {
  speed: TURBINE.speed,
  flow: TURBINE_STEAM / TURBINE.ratedOpening,
  pressure: STEAM.turbineInlet,
  // what brings the rated output out of the rated steam flow: blade efficiency, moisture, and the steam a real machine bleeds off on the way
  efficiency: (TURBINE.power + TURBINE.losses) / (TURBINE_STEAM * IDEAL_DROP),
  power: TURBINE.power,
  kineticEnergy: TURBINE.kineticEnergy,
  losses: TURBINE.losses,
};

/** Steam line from one half's drums to the headers: kg/s per root of (density times pressure drop). */
const LINE = CIRCUIT.steamFlow / 2 / Math.sqrt(drumSteam.rhog * (CIRCUIT.drumPressure - STEAM.turbineInlet));

/** Governor valve stroke: fraction per second. Stop valves shut in a quarter of a second and reopen slowly. */
const VALVE_RATE = 0.25;
const STOP_CLOSE = 4;
const STOP_OPEN = 0.1;
/**
 * A turbine thrown off the grid at load speeds up by a tenth in a second. Its governor does not
 * wait for the speed controller: this far above the speed it is set to hold, it shuts the
 * valves as fast as they go, and hands back to the controller when the speed has come down.
 */
const REJECTION = 0.015;

export class TurbineUnit {
  readonly machine = new TurbineGenerator(TURBINE_SPEC);
  readonly condenser = new Condenser({ coolingFlow: TURBINE.coolingFlow, transferUnits: TURBINE.transferUnits, heatCapacity: TURBINE.condenserMass });

  // --- commands (inputs)
  /** Stop valves latched open; a trip unlatches them. */
  latched = false;
  /** 1: the governor holds the steam pressure. 0: it holds the valve where `demand` asks. */
  pressureMode = true;
  /** Governor valve demand, 0 to 1: the load setting, and the limit of what pressure control may open. */
  demand = TURBINE.ratedOpening;
  /** Speed the governor aims for while the generator is off the grid, rad/s. */
  speedSet: number = TURBINE.speed;
  /** Generator field on. Without it the machine cannot be synchronised or feed anything. */
  excited = true;
  /** Share of the cooling water flow the condenser gets (its pumps running). */
  cooling = 1;

  // --- state
  /** Opening of this turbine's two bypass valves, 0 to 1, and what they pass, kg/s. */
  bypass = 0;
  bypassFlow = 0;
  /** Fault: a bypass valve that will not close further than this. */
  bypassJammed = 0;
  /** Why the stop valves were last tripped shut; empty while latched. */
  tripCause = 'not yet latched';
  /** Seconds the generator has been driven by the grid instead of driving it. */
  private motoring = 0;
  private readonly speedControl = new Pid({ gain: 12, integralTime: 6, min: 0, max: 1 });

  constructor(readonly name: string) {}

  /** Trip: stop valves shut. */
  trip(cause: string): void {
    if (!this.latched) return;
    this.latched = false;
    this.tripCause = cause;
  }

  /** Latch the stop valves open again, if nothing forbids it. Returns why not, or ''. */
  latch(): string {
    if (this.condenser.pressure > TURBINE.vacuumTrip) return 'no vacuum in the condenser';
    if (this.machine.speed > TURBINE.overspeed * TURBINE.speed) return 'overspeed';
    this.latched = true;
    this.tripCause = '';
    this.speedControl.track(this.machine.valve);
    return '';
  }

  /** Close the generator breaker, if the machine is in step with the grid. Returns why not, or ''. */
  synchronise(gridSpeed: number): string {
    const m = this.machine;
    if (m.synchronised) return '';
    if (gridSpeed <= 0) return 'no voltage on the grid';
    if (!this.excited) return 'generator not excited';
    if (Math.abs(m.speed - gridSpeed) > 0.004 * gridSpeed) return `speed ${Math.round((m.speed * 30) / Math.PI)} rpm is not the grid's`;
    m.synchronised = true;
    m.speed = gridSpeed;
    this.motoring = 0;
    return '';
  }

  openBreaker(): void {
    if (!this.machine.synchronised) return;
    this.machine.synchronised = false;
    this.speedControl.track(this.machine.valve);
  }

  /** Move the valves for this step. `pressureDemand` is what the pressure controller asks of every turbine it commands. */
  govern(dt: number, pressureDemand: number): void {
    const m = this.machine;
    if (!this.latched) {
      m.stopValve = Math.max(0, m.stopValve - STOP_CLOSE * dt);
      m.valve = Math.max(0, m.valve - STOP_CLOSE * dt);
      return;
    }
    m.stopValve = Math.min(1, m.stopValve + STOP_OPEN * dt);
    let wanted: number;
    if (!m.synchronised) {
      if (m.speed > (1 + REJECTION) * this.speedSet) {
        m.valve = Math.max(0, m.valve - STOP_CLOSE * dt);
        this.speedControl.track(m.valve);
        return;
      }
      // off the grid the governor holds speed, whatever else is asked
      wanted = this.speedControl.step(dt, (this.speedSet - m.speed) / TURBINE.speed);
    } else if (this.pressureMode) wanted = Math.min(pressureDemand, Math.max(this.demand, 0));
    else wanted = this.demand;
    const step = VALVE_RATE * dt;
    // load limiter: over the machine's limit the valves come in, whatever else is asked (the surplus steam is the bypass's business)
    if (m.synchronised && m.electricalPower > TURBINE.overload * TURBINE.power) wanted = Math.min(wanted, m.valve - step);
    m.valve = Math.min(1, Math.max(0, m.valve + Math.min(step, Math.max(-step, wanted - m.valve))));
  }

  /** The machine's own protections. Returns a message when one acts. */
  protect(dt: number, drumPressure: number, lowPressureTrip: number): string {
    const m = this.machine;
    if (this.latched) {
      if (m.speed > TURBINE.overspeed * TURBINE.speed) this.trip('overspeed');
      else if (this.condenser.pressure > TURBINE.vacuumTrip) this.trip('loss of condenser vacuum');
      else if (drumPressure < lowPressureTrip && m.stopValve > 0.5) this.trip('low steam pressure');
      if (!this.latched) return `Turbine ${this.name} tripped: ${this.tripCause}`;
    }
    if (m.synchronised) {
      this.motoring = m.electricalPower < -0.005 * TURBINE.power ? this.motoring + dt : 0;
      if (this.motoring > 8) {
        this.openBreaker();
        return `Generator ${this.name} off the grid: reverse power`;
      }
    }
    return '';
  }

  save(): Record<string, number | boolean | string> {
    const m = this.machine;
    return {
      speed: m.speed,
      valve: m.valve,
      stopValve: m.stopValve,
      synchronised: m.synchronised,
      latched: this.latched,
      pressureMode: this.pressureMode,
      demand: this.demand,
      speedSet: this.speedSet,
      excited: this.excited,
      bypass: this.bypass,
      tripCause: this.tripCause,
      condenserT: this.condenser.temperature,
      air: this.condenser.airPressure,
    };
  }

  load(s: Record<string, number | boolean | string>): void {
    const m = this.machine;
    m.speed = Number(s.speed);
    m.valve = Number(s.valve);
    m.stopValve = Number(s.stopValve);
    m.synchronised = Boolean(s.synchronised);
    this.latched = Boolean(s.latched);
    this.pressureMode = Boolean(s.pressureMode);
    this.demand = Number(s.demand);
    this.speedSet = Number(s.speedSet);
    this.excited = Boolean(s.excited);
    this.bypass = Number(s.bypass);
    this.tripCause = String(s.tripCause);
    this.condenser.temperature = Number(s.condenserT);
    this.condenser.airPressure = Number(s.air);
    this.speedControl.track(m.valve);
    this.motoring = 0;
  }
}

export class SteamSystem {
  readonly units: [TurbineUnit, TurbineUnit] = [new TurbineUnit('7'), new TurbineUnit('8')];

  // --- commands (inputs)
  /** Pressure the turbines hold in the drums, Pa. */
  pressureSet: number = CIRCUIT.drumPressure;
  /** Bypass valves on automatic, opening above `bypassSet` (Pa); or held at `bypassManual`. */
  bypassAuto = true;
  bypassManual = 0;
  bypassSet: number = STEAM.bypassOpens;
  /** Pressure below which a turbine trips, Pa (the staff could change it, and did). */
  lowPressureTrip: number = STEAM.lowPressureTrip;
  /** Cooling water temperature, C. */
  coolingWater: number = TURBINE.coolingWater;
  /** How many times faster than this system's own clock the plant's is running (time-lapse). */
  warp = 1;

  // --- results
  /** Pressure in the steam headers, Pa. */
  headerPressure: number = STEAM.turbineInlet;
  /** Steam leaving each half's drums to the headers, and through its safety valves, kg/s. */
  readonly lineFlow = new Float64Array(2);
  readonly reliefFlow = new Float64Array(2);
  /** Safety valves open, by half. */
  readonly reliefOpen = [new Uint8Array(4), new Uint8Array(4)];
  /** Fault: safety valves that have lifted and will not reseat. */
  readonly reliefJammed = [new Uint8Array(4), new Uint8Array(4)];
  /** Steam taken for heating the feedwater, kg/s, and its enthalpy. */
  heatingFlow = 0;
  heatingEnthalpy: number = inletSteam.hg;
  /** Condensate coming back from both condensers, kg/s, and its enthalpy, J/kg. */
  condensateFlow = 0;
  condensateEnthalpy: number = condensate.hf;
  /** Steam lost to the pressure suppression pool since the start, kg. */
  steamLost = 0;

  private readonly pressureControl = new Pid({ gain: 6, integralTime: 12, min: 0, max: 1 });
  private readonly sat = newSaturation();

  /** Start in step with a steady state: turbines on the grid holding pressure, taking the steam being made. */
  initialise(steam: number, gridSpeed: number): void {
    const each = (steam * (1 - HEATING_SHARE)) / 2;
    const opening = Math.min(1, each / TURBINE_SPEC.flow);
    for (const unit of this.units) {
      const m = unit.machine;
      unit.latched = true;
      unit.tripCause = '';
      m.stopValve = 1;
      m.valve = opening;
      m.speed = gridSpeed;
      m.synchronised = true;
      unit.demand = 1;
      unit.pressureMode = true;
      unit.condenser.temperature = saturationAtP(TURBINE.condenserPressure, this.sat).t;
      unit.condenser.pressure = TURBINE.condenserPressure;
    }
    this.pressureControl.track(opening);
    this.headerPressure = STEAM.turbineInlet;
  }

  /**
   * One step. `heatingValve` is the opening of the line that heats the feedwater, with
   * `heatingCapacity` kg/s through it wide open at rated pressure. `islandLoad[i]` is what
   * generator i feeds when it is off the grid.
   */
  step(dt: number, loops: Loop[], gridSpeed: number, islandLoad: number[], heatingValve: number, heatingCapacity: number, say: (text: string) => void): void {
    const pDrum = Math.max(loops[0]!.drum.pressure, loops[1]!.drum.pressure);

    // pressure control: one controller, every turbine that is on the grid in pressure mode follows it
    let following = 0;
    for (const unit of this.units) if (unit.latched && unit.machine.synchronised && unit.pressureMode) following++;
    const demand = this.pressureControl.step(dt, (pDrum - this.pressureSet) / 1e6);
    if (!following) this.pressureControl.track(Math.max(this.units[0].machine.valve, this.units[1].machine.valve));
    for (const unit of this.units) unit.govern(dt, demand);

    // bypass to the condensers: opens above its set pressure, if the condenser can take it
    for (const unit of this.units) {
      const usable = unit.condenser.pressure < TURBINE.vacuumTrip && unit.cooling > 0.1;
      const asked = !usable ? 0 : this.bypassAuto ? Math.min(1, Math.max(0, (pDrum - this.bypassSet) / STEAM.bypassSpan)) : this.bypassManual;
      const wanted = Math.max(asked, unit.bypassJammed);
      const step = 0.5 * dt;
      unit.bypass += Math.min(step, Math.max(-step, wanted - unit.bypass));
    }

    // header pressure: where what the drums send equals what is taken
    const rhog = [loops[0]!.drum.sat.rhog, loops[1]!.drum.sat.rhog];
    const p = [loops[0]!.drum.pressure, loops[1]!.drum.pressure];
    const perBypass = (STEAM.bypassCount / 2) * STEAM.bypassFlow;
    const taken = (ph: number): number => {
      let sum = (heatingValve * heatingCapacity * ph) / STEAM.turbineInlet;
      for (const unit of this.units) sum += unit.machine.steamFlowAt(ph, unit.condenser.pressure) + (unit.bypass * perBypass * ph) / STEAM.bypassOpens;
      return sum;
    };
    const sent = (ph: number, i: number): number => (p[i]! > ph ? LINE * Math.sqrt(rhog[i]! * (p[i]! - ph)) : 0);
    let lo = 0;
    let hi = Math.max(p[0]!, p[1]!);
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      if (sent(mid, 0) + sent(mid, 1) > taken(mid)) lo = mid;
      else hi = mid;
    }
    const ph = 0.5 * (lo + hi);
    this.headerPressure = ph;
    const header = saturationAtP(Math.max(ph, 2e3), this.sat);
    this.heatingFlow = (heatingValve * heatingCapacity * ph) / STEAM.turbineInlet;
    this.heatingEnthalpy = header.hg;

    // safety valves on each half's drums
    for (let i = 0; i < 2; i++) {
      let flow = 0;
      STEAM.reliefOpens[i]!.forEach((opens, v) => {
        const open = this.reliefOpen[i]!;
        if (p[i]! > opens || this.reliefJammed[i]![v]) {
          if (!open[v]) say(`Safety valve lifted, ${i ? 'right' : 'left'} half, at ${(p[i]! / 1e6).toFixed(2)} MPa`);
          open[v] = 1;
        } else if (p[i]! < opens - STEAM.reliefBlowdown) open[v] = 0;
        if (this.reliefJammed[i]![v]) open[v] = 1;
        if (open[v]) flow += (STEAM.reliefFlow * p[i]!) / opens;
      });
      this.reliefFlow[i] = flow;
      this.lineFlow[i] = sent(ph, i);
      loops[i]!.steamFlow = this.lineFlow[i]! + flow;
      this.steamLost += flow * dt;
    }

    // machines and condensers
    let back = 0;
    let energy = 0;
    this.units.forEach((unit, i) => {
      const m = unit.machine;
      // a rotor left to itself, steam shut off and breaker open, coasts down by the plant's clock: nothing is holding it for time-lapse to wait on
      const coasting = !unit.latched && !m.synchronised && m.stopValve <= 0;
      m.step(coasting ? dt * this.warp : dt, ph, unit.condenser.pressure, gridSpeed > 0 ? gridSpeed : m.speed, islandLoad[i]!);
      unit.bypassFlow = (unit.bypass * perBypass * ph) / STEAM.bypassOpens;
      const steam = m.steamFlow + unit.bypassFlow;
      const h = steam > 1e-9 ? (m.steamFlow * m.exhaustEnthalpy + unit.bypassFlow * header.hg) / steam : header.hg;
      const made = unit.condenser.step(dt, steam, h, this.coolingWater, unit.cooling);
      const hf = saturationAtT(unit.condenser.temperature, this.sat).hf;
      back += made;
      energy += made * hf;
      const message = unit.protect(dt, pDrum, this.lowPressureTrip);
      if (message) say(message);
    });
    this.condensateFlow = back;
    if (back > 1e-9) this.condensateEnthalpy = energy / back;
  }

  save(): Record<string, unknown> {
    return {
      units: this.units.map((u) => u.save()),
      pressureSet: this.pressureSet,
      bypassAuto: this.bypassAuto,
      bypassManual: this.bypassManual,
      bypassSet: this.bypassSet,
      lowPressureTrip: this.lowPressureTrip,
      coolingWater: this.coolingWater,
      headerPressure: this.headerPressure,
      pressureControl: this.pressureControl.output,
      steamLost: this.steamLost,
    };
  }

  load(s: Record<string, unknown>): void {
    (s.units as Record<string, number | boolean | string>[]).forEach((u, i) => this.units[i]!.load(u));
    this.pressureSet = Number(s.pressureSet);
    this.bypassAuto = Boolean(s.bypassAuto);
    this.bypassManual = Number(s.bypassManual);
    this.bypassSet = Number(s.bypassSet ?? STEAM.bypassOpens);
    this.lowPressureTrip = Number(s.lowPressureTrip);
    this.coolingWater = Number(s.coolingWater);
    this.headerPressure = Number(s.headerPressure);
    this.pressureControl.track(Number(s.pressureControl));
    this.steamLost = Number(s.steamLost);
    for (const open of this.reliefOpen) open.fill(0);
    for (const unit of this.units) unit.condenser.pressure = saturationPressure(unit.condenser.temperature) + unit.condenser.airPressure;
  }
}
