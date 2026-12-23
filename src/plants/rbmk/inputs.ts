// Everything the operator can set, by id, with the values of normal full-power running.
// The simulation reads these; the console (spec.ts) puts a control on each.

import { CIRCUIT, STEAM, TURBINE } from './params';

/** Regulator selector positions. */
export const REGULATOR_MODES = ['manual', 'LAR', 'AR-1', 'AR-2', 'AR-3'] as const;

/** Circulation pumps: loop digit, pump digit. */
export const MCP_IDS = [11, 12, 13, 14, 21, 22, 23, 24];
export const FEED_PUMP_IDS = [1, 2, 3, 4, 5];

export const INPUT_DEFAULTS: Record<string, number> = {
  // --- reactor
  /** 0 manual, 1 LAR, 2 AR-1, 3 AR-2, 4 AR-3 */
  regulator: 1,
  /** power asked for, fraction of full power */
  demand: 1,
  /** the operator's hand on the manual rods: keeps the regulator's rods in the middle of their travel */
  assist: 1,
  /** drive of the selected rods: -1 out, 0 stop, +1 in */
  rodDrive: 0,

  // --- protection keys (1 = that protection taken out)
  /** the -600 mm drum level protection switched in (1) or not (0): a key for low-power running */
  keyLowLevel: 1,
  bypassLevel: 0,
  bypassPressure: 0,
  bypassFeed: 0,
  bypassPumps: 0,
  bypassTurbines: 0,

  // --- circulation pumps: running (1) and throttle valve opening
  mcp11: 1,
  mcp12: 1,
  mcp13: 1,
  mcp14: 0,
  mcp21: 1,
  mcp22: 1,
  mcp23: 1,
  mcp24: 0,
  throttle11: 0.8,
  throttle12: 0.8,
  throttle13: 0.8,
  throttle14: 0.8,
  throttle21: 0.8,
  throttle22: 0.8,
  throttle23: 0.8,
  throttle24: 0.8,

  // --- feedwater
  fp1: 1,
  fp2: 1,
  fp3: 1,
  fp4: 1,
  fp5: 0,
  feedAuto1: 1,
  feedAuto2: 1,
  /** level each regulator holds, m against the gauge zero */
  levelSet1: 0,
  levelSet2: 0,
  /** 1: the start-up valve is in use instead of the main one */
  feedStartup1: 0,
  feedStartup2: 0,
  /** valve demand on manual, 0 to 1 */
  feedValve1: 0.7,
  feedValve2: 0.7,
  /**
   * A flow for a hand on the valve to hold, kg/s, when its regulator is off: the valve is turned
   * until the flow meter reads it. Below zero: nobody is doing that. (Not on the console: it is
   * how a scripted operator works the valve, and it lets go as soon as the valve is moved by hand.)
   */
  feedHold1: -1,
  feedHold2: -1,

  // --- turbines 7 and 8
  /** stop valves latched open */
  tg7Stop: 1,
  tg8Stop: 1,
  /** generator breaker closed */
  tg7Breaker: 1,
  tg8Breaker: 1,
  /** 1: the governor holds steam pressure; 0: it holds the valve at the load setting */
  tg7Pressure: 1,
  tg8Pressure: 1,
  /** load setting: governor valve opening, and the limit for pressure control */
  tg7Load: 1,
  tg8Load: 1,
  /** speed the governor holds off the grid, rad/s */
  tg7Speed: TURBINE.speed,
  tg8Speed: TURBINE.speed,
  /** generator field */
  tg7Field: 1,
  tg8Field: 1,

  // --- steam
  /** pressure the turbines hold in the drums, Pa */
  pressureSet: CIRCUIT.drumPressure,
  bypassAuto: 1,
  bypassManual: 0,
  /** pressure above which the bypass opens on automatic, Pa */
  bypassSet: STEAM.bypassOpens,
  /** drum pressure below which a turbine trips, Pa */
  lowPressureTrip: STEAM.lowPressureTrip,

  // --- electrical
  grid: 1,
  /** supply of each 6 kV section: 0 its generator's side, 1 the reserve transformer */
  src7RA: 0,
  src7RB: 0,
  src8RA: 0,
  src8RB: 0,
  /** sections go over to the reserve by themselves when their generator leaves the grid */
  transfer7: 1,
  transfer8: 1,

  // --- surroundings
  /** cooling water temperature, C */
  coolingWater: TURBINE.coolingWater,

  // --- the plant as built, or as changed after 1986 (these stay as set when a state is loaded)
  /** rods without the water column under the displacer */
  modRods: 0,
  /** every rod in within 12 s, and 24 fast ones within 2.5 s */
  modFast: 0,
  /** the shortened rods go in on an emergency signal too */
  modShort: 0,
  /** the margin shown as it is (1), or as the unit's computer gave it in 1986: on request, minutes late (0) */
  liveMargin: 1,
};

/** Inputs that describe the plant and not its state: loading a state leaves them as they are. */
export const STANDING_INPUTS = ['modRods', 'modFast', 'modShort', 'liveMargin'];
