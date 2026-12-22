// Where everything in the unit stands, and how large it is, in metres.
//
// Axes of the model: y is the height above the plant's zero mark (ground level), x runs across
// the main building from the reactor block (x = 0 on the reactor's axis) towards the turbine
// hall, z along the row of units (towards unit 3). The core's lattice lies in x and z: lattice x
// is x here, lattice y is z, so circulation loop 1 (the half of the core with x < 0) is the one
// away from the turbine hall.
//
// Where a figure comes from is noted beside it:
//   U86    USSR State Committee report to the IAEA, 1986, annex 2
//   I7     INSAG-7 (1992)
//   SM     operating documents of the sister plant at Smolensk (same second-generation design)
//   Sec    the cross-section of the main building in the 1986 Soviet presentation
//   N      NUREG-1250
//   WNN    World Nuclear News, 2013 (vent stack)
//   DE80   Dollezhal and Emelyanov, 1980 (first-generation units; used for the refuelling machine only)
//   [fig]  scaled off a drawing, good to half a metre or so
//   MODEL  chosen here so that the parts fit together; not a published figure

import { CORE } from '../params';

export const REACTOR = {
  /** Bottom and top of the fuel: the graphite stack stands on the lower plate, whose top is near +18.5 (slab +11.2, cross 5.3 m, plate 2 m), with half a metre of reflector under the fuel. [fig] */
  coreBottom: 19.0,
  coreTop: 19.0 + CORE.height,
  /** Graphite stack: reflector of 0.5 m under and over the fuel, and round it to about 7 m from the axis: 2,488 columns in all, the core's 1,884 among them (U86). */
  stackBottom: 18.5,
  stackTop: 26.5,
  stackRadius: 7.03,
  /** A graphite column: 250 mm square with a 114 mm bore. U86 */
  blockSize: 0.25,
  bore: 0.057,
  /** Lower plate (Scheme OR): 14.5 m across, 2 m high, filled with serpentinite. U86 */
  lowerPlate: { radius: 7.25, bottom: 16.5, top: 18.5 },
  /** Support cross under it (Scheme S): intersecting plates 5.3 m high. U86 */
  cross: { bottom: 11.2, top: 16.5, span: 14.5, thickness: 0.35 },
  /** Upper plate (Scheme E): 17 m across, 3 m high; it hangs the fuel channels and closes the reactor space. U86 */
  upperPlate: { radius: 8.5, bottom: 27.0, top: 30.0 },
  /** Shroud round the stack (Scheme KZh): 14.52 m across, 9.75 m high, 16 mm steel (drawn thicker). U86 */
  shroud: { radius: 7.26, bottom: 17.25, top: 27.0, wall: 0.06 },
  /** Annular water tank round it (Scheme L): 16.6 m inside, 19 m outside, about 11 m high. U86, height [fig] */
  tank: { inner: 8.3, outer: 9.5, bottom: 16.0, top: 27.0 },
  /** Upper side shield (Scheme D): 3.2 m high round the upper plate. I7 Table II-II, size [fig] */
  sideShield: { inner: 8.9, outer: 9.7, bottom: 27.0, top: 30.2 },
  /** The vault: 21.6 m square, 25.5 m deep under the hall floor, walls of 2 m of concrete. N; U86 Table 2.1 */
  vault: { half: 10.8, bottom: 10.0, wall: 2.0 },
  /** Central hall floor, and the plug blocks over the channels (890 mm). Sec; U86 */
  floor: 35.5,
  plug: 0.89,
  /** Channels: where the tubes end below the lower plate and under the floor, and where the steam-water pipe leaves a fuel channel. MODEL */
  channelBottom: 15.2,
  channelTop: 34.5,
  outlet: 31.4,
  /** Radii as drawn: pressure tube 88 mm (U86), the fuel inside it, and a rod or the water in its channel. */
  tube: 0.044,
  fuel: 0.036,
  rod: 0.04,
};

export const CIRCUIT = {
  /** Drum separators: 30.98 m long, 2.6 m inside, 110 mm wall (U86); axis at +40.3 (SM). Two each side of the central hall, their axes along the row of units (Sec). */
  drum: { length: 31, radius: 1.3, wall: 0.11, y: 40.3, x: [16.8, 23.2] as const },
  /** Downcomers: twelve of 325 mm from each drum (U86), drawn six to a drum. */
  downcomer: { radius: 0.16, perDrum: 6 },
  /** Suction header: 900 mm inside, 21.2 m long, at +21.5 (U86, SM). Where it lies across the building is MODEL. */
  suction: { radius: 0.51, y: 21.5, x: 27.2, length: 21.2 },
  /** Pressure header: 900 mm inside, axis at +14.25 (U86, SM). */
  pressure: { radius: 0.52, y: 14.25, x: 22.4, length: 21.2 },
  /** Pumps: four in a row each side, motor above pump, motor hall floor at +12.5 (SM, Sec). Pump and motor sizes are MODEL (the set weighs 100 t). */
  pump: { x: 31.2, z: [-10.8, -3.6, 3.6, 10.8] as const, floor: 12.5, tankRadius: 1.5, tankBottom: 6.9, tankTop: 11.3, motorRadius: 1.35, motorTop: 19.2 },
  /** Pump pipes: 752 mm inside (U86); the discharge dips to +6.65 (SM). */
  pumpPipe: 0.42,
  dischargeLow: 6.65,
  /** Group distribution headers: 22 a loop, 325 mm, at +18.8 (U86, SM). */
  group: { count: 22, radius: 0.16, y: 18.8, from: 20.6, to: 11.6 },
  /** Lower water lines 57 mm and steam-water lines 76 mm, one to a channel (U86). */
  waterLine: 0.0285,
  steamWaterLine: 0.038,
  /** Steam lines: 630 mm, four to the turbines (U86). */
  steamLine: 0.315,
  /** Feed lines to the drums. MODEL */
  feedLine: 0.2,
};

export const HALL = {
  /** Reactor block: 72 m deep (Sec); its length for one unit is MODEL. Side-block roofs at +49.6, the high bay of the central hall to +71.2 (Sec, U86 Fig. 3). */
  block: { x0: -36, x1: 36, z0: -27, z1: 27, roof: 49.6 },
  /** Central hall: about 24 m wide [fig]; floor +35.5. */
  central: { x0: -12, x1: 12, z0: -27, z1: 27, floor: 35.5, roof: 71.2 },
  /** Floors of the drum compartments and the pump motor halls. SM, Sec */
  drumFloor: 30.9,
  motorFloor: 12.5,
  /** Room under the reactor, steam distribution corridor, and the two storeys of the pressure suppression pool (1.2 m of water in each). U86; levels from the section */
  underReactor: 9.0,
  corridor: 6.0,
  pool: [2.2, -0.5] as const,
  /** Refuelling machine: bridge of 21 m span on rails 11 m above the floor (DE80). The rest is MODEL. */
  crane: { rail: 46.5, span: 21 },
  /**
   * Shared auxiliary block between units 3 and 4 (reactor axes about 107 m apart, [fig]), with the
   * vent stack on its roof: 9 m across and 75.5 m tall, top at +150 (WNN), so it stands at +74.5.
   * Where on the roof it stands: [fig].
   */
  auxiliary: { z0: 27, z1: 80 },
  stack: { x: -8, z: 53.5, radius: 4.5, bottom: 74.5, top: 150 },
};

export const TURBINE_HALL = {
  /** Deaerator bay: 13 m wide after a 4 m insert; floors at 0, 5.8, 10, 16.4 and 24 (deaerators), roof +39.9. The control room is on +10. Sec */
  bay: { x0: 36, x1: 53, roof: 39.9, floors: [5.8, 10.0, 16.4, 24.0] as const },
  /** Turbine hall: 51 m wide, about 30 m high, operating floor +12, basement to -6.5; turbine axes along the hall, 28 m from the bay. Sec; N */
  hall: { x0: 53, x1: 104, roof: 31, floor: 12.0, basement: -6.5, axis: 81 },
  /** Along the row: the two machines of unit 4 each take about 100 m of hall, TG 7 opposite the reactor and TG 8 beyond it. [fig] */
  z0: -150,
  z1: 80,
  sets: [
    { name: 7, z: 2 },
    { name: 8, z: -96 },
  ] as const,
  /** Shaft height over the operating floor. MODEL */
  shaft: 14.2,
  /** K-500-65/3000: a high-pressure cylinder between two pairs of low-pressure ones, about 39 m; generator and exciter after it. Cylinder sizes MODEL. */
  lowPressure: { length: 7.4, radius: 3.1 },
  highPressure: { length: 6.6, radius: 1.7 },
  generator: { length: 11.5, radius: 2.0 },
  exciter: { length: 3.6, radius: 1.0 },
  /** Condensers: four to a turbine, one under each low-pressure cylinder. Sizes MODEL */
  condenser: { width: 9.5, height: 7.5, length: 6.6, top: 10.2 },
  /** Separator-reheaters SPP-500: four to a turbine, standing beside it. Sizes MODEL */
  reheater: { radius: 2.1, height: 10.5, offset: 9.5 },
  /** Deaerators: two to a turbine, on the +24 floor of the bay. Sizes MODEL */
  deaerator: { radius: 1.7, length: 15, x: 45.5, y: 26.2 },
  /** Feed pumps: five, on the ground floor of the bay. */
  feedPump: { x: 45.5, y: 1.2, spacing: 5 },
};

/** Lowest point of anything drawn, and the ground slab that is cut with the buildings. */
export const GROUND = { depth: 8, x0: -70, x1: 140, z0: -190, z1: 120 };

/** Centre and radius of the whole, for the stage. */
export const SITE = { centre: [34, 20, -35] as const, extent: 150 };
