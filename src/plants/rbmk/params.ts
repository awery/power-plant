// RBMK-1000, second generation, as Chernobyl unit 4 stood in April 1986: the numbers.
//
// Two kinds of numbers live here and they are kept apart.
//
//   DESIGN figures are the plant's own: dimensions, counts, ratings, settings. Each carries its
//   source.
//
//   MODEL figures are the constants of this simulator's simplified physics (one neutron energy
//   group, homogenised lattice cells). They are not properties anyone measured; they are chosen so
//   that the model reproduces the plant's published behaviour, and each says what it was fitted to.
//   `npm run sim:report` prints what the model then gives, next to the published values.
//
// Sources, abbreviated in the comments:
//   I7      IAEA Safety Series 75-INSAG-7, "The Chernobyl Accident: Updating of INSAG-1" (1992),
//           with Annex I (Shteinberg commission) and Annex II (Abagyan working group)
//   U86     USSR State Committee on the Utilization of Atomic Energy, "The accident at the
//           Chernobyl nuclear power plant and its consequences" (August 1986): P1 = Part I,
//           A2 = Annex 2, "Design of the reactor plant"
//   DE80    Dollezhal, Emelyanov, "Kanalnyi yadernyi energeticheskii reaktor" (Atomizdat, 1980):
//           the first-generation RBMK-1000; used only where nothing later gives the figure
//   DOE     US DOE, DOE/NE-0076, analyses of the Chernobyl-4 accident sequence (1986)
//   AECL    AECL-9604 (Chan et al., 1988) and AECL-9424 (Gulshani et al., 1987)

/** PROVISIONAL figures await checking against the sources; a test fails while any remain. */
export const PROVISIONAL: string[] = [];
const provisional = <T>(what: string, value: T): T => {
  PROVISIONAL.push(what);
  return value;
};
void provisional;

// ---------------------------------------------------------------------------------------------
// DESIGN

export const CORE = {
  /** The graphite stack is 56 columns across on its widest rows: the disc of 1,884 positions. */
  gridSize: 56,
  /** Lattice pitch, m. U86 A2 2.1: "a square lattice with a 250 mm pitch". */
  pitch: 0.25,
  /** U86 A2 2.1: fuel channels "in 1661 cells"; "channels of the control and protection system number 211". */
  fuelChannels: 1661,
  rods: 211,
  /** Axial power-density detector channels. U86 P1 p. 6; I7 Annex II p. 104. */
  detectorChannels: 12,
  /** Height of the fuel, m; the core's equivalent diameter is 11.8 m. U86 A2 2.1. */
  height: 7.0,
  /** Thermal and gross electrical rating, W. U86 P1 1.3. */
  thermalPower: 3200e6,
  electricalPower: 1000e6,
  /** Graphite reflector, m: beside the core (mean of four blocks; U86 A2 2.1.6), and above and below it (U86 A2 2.1). */
  sideReflector: 0.88,
  endReflector: 0.5,
  /** Number added to grid indices to give plant-style coordinates. */
  labelOffset: 8,
};

export const RODS = {
  /**
   * 211 rods. U86 A2 2.8.3 and 2.8.4: 12 local automatic regulators, one per zone; three sets
   * of four automatic regulator rods; 24 emergency rods; 24 shortened rods from below (U86 P1
   * p. 6). The remaining 139 are the manual rods, 24 of which double as local emergency rods.
   */
  count: { manual: 139, automatic: 12, local: 12, emergency: 24, short: 24 },
  /** Drive speed, m/s. U86 P1 p. 6: "inserted into the core at a rate of 0.4 m/s". */
  speed: 0.4,
  /** Local regulator rods move at half speed, to limit how fast they add reactivity. U86 A2 2.8.3. */
  localSpeed: 0.2,
  /**
   * Geometry of the 1986 rod, m. I7 2.2 and its figures 1 and II-13: absorber 6.2 m; graphite
   * displacer 4.5 m, centred in the core when the rod is withdrawn, "with 1.25 m of water at
   * either end"; absorber tip parked 0.2 m above the core. The link between absorber and
   * displacer follows from those: 7.2 - 5.75 = 1.45 m (the figure shows 1.4 m). Sources differ:
   * the 5.12 m absorber and 1 m water columns of the Western reports are the first-generation
   * rod of DE80.
   */
  absorber: 6.2,
  displacer: 4.5,
  parked: 0.2,
  link: 1.45,
  /** Travel from fully withdrawn to the lower limit switch, m: the absorber tip goes from 0.2 m above the core to its bottom, in 18 s (I7 2.3). */
  travel: 7.2,
  /** Shortened rods, entering from below: absorber length, m (I7 Annex I p. 43; DE80 gives 3.05 m), and their travel, m: here, to mid-core. */
  shortAbsorber: 3.5,
  shortTravel: 3.5,
};

export const FUEL_CHANNEL = {
  // MODEL: hydraulics and heat transfer of the bundle, fitted to the published flow, pressure drop and fuel temperature
  /** Darcy friction factor of the bundle, and the loss coefficients of all spacer grids together. */
  frictionFactor: 0.015,
  spacerLoss: 14,
  /** Loss coefficients of the inlet (pipe and throttle valve; trimmed per channel) and of the outlet pipe to the drum. */
  inletLoss: 40,
  outletLoss: 3,
  /** Conductance from mean fuel temperature to cladding surface, per metre of channel, W/(m K). */
  fuelConductance: 880,
  /** Inertia of the water in a channel and its pipes, 1/m. */
  inertance: 1.5e4,
  /** Channel flows are trimmed to floor + (1 - floor) * relative channel power, times the mean flow. */
  flowFloor: 0.4,
  // DESIGN. U86 A2 2.1.1 and 2.1.2.
  /** Pressure tube in the core: 88 mm outside, 4 mm wall. Inner diameter, m. */
  tubeBore: 0.08,
  /** Fuel rods per assembly cross-section and their outer diameter, m; central carrier rod diameter, m. */
  rods: 18,
  rodDiameter: 0.0136,
  carrierDiameter: 0.015,
  /** Fuel pellet diameter, m. */
  pelletDiameter: 0.0115,
  /** Uranium per assembly, kg. U86 P1 p. 7. */
  uranium: 114.7,
};

export const CIRCUIT = {
  /** Coolant through the core at full power, kg/s. U86 A2 p. 2: 37.6 thousand t/h. */
  coreFlow: 37600 / 3.6,
  /** Water temperature at the core inlet, C (outlet 284 C). U86 A2 p. 2. */
  inletTemperature: 270,
  /** Pressure in the drum separators, Pa: 70 kgf/cm2. U86 A2 p. 2. */
  drumPressure: 6.86e6,
  /** Pressure in the group distribution headers, Pa: 82.7 kgf/cm2. U86 A2 p. 2. */
  headerPressure: 8.11e6,
  /**
   * Steam to the turbines at full power, kg/s. U86 gives 5800 t/h (four drums of 1450 t/h), DE80
   * 5400 to 5470 t/h; 3200 MW into water arriving at 165 C makes about 5500 t/h, which is what a
   * model that conserves energy will give.
   */
  steamFlow: 5500 / 3.6,
  /** Mean steam quality at the core outlet, by mass; the highest channel has 20.1 %. U86 A2 p. 2. */
  exitQuality: 0.145,
  // MODEL
  /** Height from the top of the fuel to the drum separator water level, m. */
  riserHeight: 15,
};

// ---------------------------------------------------------------------------------------------
// MODEL

/** Axial nodes over the height of the fuel. Half a metre resolves the 1.25 m water columns under the rods. */
export const LAYERS = 14;

export const NEUTRONICS = {
  /** Delayed neutron fraction of the core at 10.3 MWd/kg. DOE (WIMS): 0.0048; other sources 0.0045 to 0.0050. */
  beta: 0.0048,
  /** Prompt neutron generation time, s. DOE: lifetime 0.77 ms at 10.3 MWd/kg. */
  generation: 0.77e-3,
  /**
   * Diffusion coefficient, m, and migration area, m2, of the lattice. The migration area fixes
   * how loosely the far parts of this large core are tied to one another; with 0.05 m2 the first
   * axial mode comes out about 25 mk below critical, the figure of AECL-9424.
   */
  diffusion: 0.0095,
  migrationArea: 0.05,
  /** Energy per fission, J, and neutrons per fission. */
  fissionEnergy: 200e6 * 1.602176634e-19,
  neutronsPerFission: 2.43,

  /**
   * k-infinity of a fuel cell without xenon, at reference conditions, against burn-up b in
   * MWd/kg: k0 - k1 * b. The slope is that of 2 % fuel burnt to 20 MWd/kg (U86 P1 p. 7). The
   * level is fitted, to the fourth figure, on two things at once: that the reference core is
   * critical with an operating reactivity margin of about 30 rods (I7 Annex II p. 105: 26 to 30
   * at rated power; 31 on record for 01:06 on 25 April 1986), and that a day later, with the
   * xenon of that day in it, the same core is held at 200 MW with hardly any reactivity to
   * spare, as the record of 26 April has it (nearly every rod at the top, some 35 m of rod in
   * the core in all). The second decides the night: a rod standing more than 1.25 m in has
   * no water left under its displacer, and adds nothing when the protection acts. With half
   * a part in a thousand more (1.2503) some 47 m of rod are in at 01:23, the protection begins
   * by adding 0.8 to 0.9 of beta, and whether that destroys the reactor hangs on the last
   * movements of the operator's hand; with half a part less (1.2493) 26 m are in, and the
   * power is harder to hold level along the height through the day of the 25th.
   */
  kFresh: 1.2498,
  kSlope: 0.012,
  /** Mean burn-up of the core in April 1986, MWd/kg. U86 P1 2; I7 Annex II p. 107. */
  burnup: 10.3,

  /** Share of a fuel cell's absorption that is in the coolant at reference density. Fitted to the void coefficient: +2.0e-4 per % of steam at the working point, +4 to 5 beta in all (I7 2.1 and Table II-I). */
  waterShare: 0.028,
  /** Reference coolant density, kg/m3. */
  waterDensity: 740,
  /** Relative rise of an absorber's cross-section when the fuel channels round it lose their water. Fitted to how the void effect depends on the rods in the core (I7 Annex I pp. 48-49). */
  voidOnAbsorbers: 0.25,
  /** Fuel temperature: relative rise of absorption per unit of sqrt(T in K). Fitted to the fuel temperature coefficient, -1.2e-5 per C (U86 P1 p. 8). */
  doppler: 8.4e-4,
  /** Graphite temperature: relative rise of production per kelvin: +6e-5 per C (U86 P1 p. 8). */
  graphite: 6e-5,
  /** Reference temperatures of the cross-sections, C. */
  fuelReference: 600,
  graphiteReference: 550,

  /**
   * Absorption of a control channel cell, 1/m, by what stands in it. The absorber is fitted to
   * the worth of the rods: 7.5 % for all the manual rods, at least 10.5 % for all (U86 P1 p. 8).
   * The water column is fitted to what losing the water from every control channel is worth:
   * 4 to 5 beta in the RBMK-1500 (Ignalina Source Book, ch. 11); the displacer is graphite.
   */
  displacerAbsorption: 0.03,
  waterColumnAbsorption: 0.12,
  absorberAbsorption: 0.9,
  /** An axial detector channel, and an additional absorber in a fuel position. */
  detectorAbsorption: 0.05,
  additionalAbsorber: 0.3,

  /** A control channel with neither rod nor water in it. */
  emptyChannelAbsorption: 0.015,
  /** The graphite reflector, as seen by the one-group model, 1/m. */
  reflectorAbsorption: 0.02,

  /** Synthetic burn-up map: spread of channel burn-ups about the mean (0.85: from 0.15 to 1.85 of it; discharge at 20 MWd/kg, U86 P1 p. 7), */
  burnupSpread: 0.85,
  /** and the first guess of its shape along the height (a sine to this power, extrapolated this far beyond the ends, m). */
  burnupPower: 0.8,
  burnupEnds: 0.9,

  /** Design of the reference core: the flux is level out to this fraction of the radius, and falls from there to the edge. */
  plateau: 0.62,
  /** The shape is held region by region: width of the bell-shaped weight a region is averaged with, m. */
  designRegion: 1.0,
  /** Design search: share of the calculated burn-up correction applied per pass, a small term in the error itself (MWd/kg per unit of relative error), and the share of the way the axial burn-up shape moves to the axial power shape per pass. */
  designStep: 0.5,
  designGain: 0.03,
  designAxialStep: 0.15,
  /** The search is done when no region is further than this from the shape. */
  designTolerance: 0.015,

  /** Graphite temperature above the coolant at mean full power, K. Fitted to the hottest graphite: "not exceeding 700 C" (U86 A2 2.1.5). */
  graphiteRise: 175,
  /** Share of the heat released in the graphite. U86 P1 p. 5: "about 5 %". */
  graphiteHeat: 0.05,
  /**
   * MODEL. Share released in the cooling water itself, at once and without passing through the
   * fuel, when the channels are full of water (it falls with the water's density): fast neutrons
   * slowing down on its hydrogen, and a little of the gamma radiation. An estimate from the
   * amounts of water and graphite in a cell; no published figure found. It hardly matters in
   * ordinary running; in a power excursion it is the part of the heat that makes steam with no
   * delay at all.
   */
  coolantHeat: 0.01,
  /** How much of the heat released in a graphite column comes from its own channel; the rest comes from the four channels round it (gamma rays and fast neutrons travel that far). */
  graphiteOwnShare: 0.5,

  /**
   * Xenon: reactivity held at full power in equilibrium (DE80: 2.98 % for 1.8 % fuel; AECL:
   * 21 mk), and the burn-out rate at mean full-power flux, 1/s, fitted to how the equilibrium
   * varies with power in DE80 table 2.16 (1.15, 1.74, 2.53, 2.98 % at 10, 20, 50, 100 %); the
   * same figure gives the peak after a shutdown, 2.13 times equilibrium at about 10 h.
   */
  xenonWorth: 0.027,
  xenonBurnout: 9.7e-5,
};

/** How the rods are held in power operation, as fractions of travel. MODEL: operating practice, in round figures. */
export const OPERATION = {
  /** Depth to which the manual rods that are in the core are inserted, before any goes deeper. */
  shimDepth: 0.6,
  /** Local regulator rods and the working group of the automatic regulator: mid-travel, with room both ways. */
  localRegulators: 0.45,
  automaticRegulator: 0.5,
  /** Shortened rods, from below. */
  shortRods: 0.4,
  /**
   * MODEL. How far the burn-up along the height is evened out between top and bottom, 0..1. At 0
   * it follows the power of the reference state alone, whose rods shade the top: the top would
   * then hold fuel much less burnt than the bottom. At 1 the two ends are burnt alike.
   */
  burnupSymmetry: 0,
  /**
   * MODEL, fitted. How much more uneven the burn-up along the height is, between the middle
   * and the two ends, than the reference state would make it by itself: that part of the shape
   * the reference state settles to is raised to this power (at 1 it is left as it is). Fuel
   * that has spent years in a core has been burnt by every state the core was in, most of them
   * with the power more to the middle than the last one, and its middle is left the poorer for
   * it; one state cannot tell how much. Fitted to the record of the night of 25 to 26 April
   * 1986: a core at 01:22:30 in which "the chain reactions in the upper and lower halves of the
   * reactor were proceeding almost independently" (I7 2.6), and an emergency protection that
   * for its first seconds added reactivity. At 1.5 the protection adds about half of beta from
   * that state and the reactor is shut down; from about 1.7 it adds more than beta. (The model's
   * core of that minute does not show the two humps of the record for all that: its power
   * stands nearly level along the height, which is as loosely held together.)
   */
  burnupContrast: 1.7,
};

/** The automatic regulators. MODEL, in round figures, except where a source is given. */
export const REGULATION = {
  /** Dead band of the automatic regulator on total power, and of a local regulator on its zone, as fractions of the setpoint. */
  band: 0.004,
  localBand: 0.006,
  /** Error at which a regulator drives its rods at full speed; nearer the setpoint the speed falls in proportion. */
  fullSpeedError: 0.05,
  /** Seconds of the power's rate of change added to the error: a regulator starts earlier when the power is already on its way. */
  anticipation: 2,
  /** A regulator rod is not driven beyond these fractions of its travel. */
  lower: 0.03,
  upper: 0.97,
  /** Fastest the power setpoint moves, fraction of full power per second. */
  setpointRate: 0.005,
  /** A zone's signal comes from in-core detectors beside its rod (U86 A2 2.8.1: two per zone, 0.63 m from the rod); here, the fuel channels within this distance of it, m. */
  detectorReach: 0.8,
};

// ---------------------------------------------------------------------------------------------
// THE PLANT ROUND THE CORE

/** Main circulation pumps, TsVN-8. DESIGN: U86 A2 2.7 pp. 52-53 unless noted. */
export const PUMPS = {
  /** Four in each loop, three running and one in reserve. */
  perLoop: 4,
  /** Rated flow, m3/s (8000 m3/h), and head, m of water at 270 C. */
  flow: 8000 / 3600,
  head: 200,
  /** Shaft speed, rad/s: a six-pole motor, 1000 rpm synchronous. */
  speed: (2 * Math.PI * 1000) / 60,
  /** Power at the shaft at the rated point, W; the motor is rated 5500 kW. */
  shaftPower: 4.3e6,
  /** Least permitted cavitation margin, m. */
  npsh: 23,
  /** Density the rating refers to, kg/m3 (water at 270 C). */
  density: 768,
  /**
   * MODEL. Seconds for a pump cut off from its supply to fall to half speed. The inertia figures
   * found for pump, motor and flywheel (3 741 and 13 150 kg m2) give 10 s and 34 s; the design
   * counts on the coast-down for 30 to 35 s of useful circulation (U86 A2 2.12.2).
   */
  coastHalfTime: 20,
  /** MODEL. Head at no flow over rated head; torque at no flow over rated torque. Usual for pumps of this shape. */
  shutoffHead: 1.3,
  shutoffTorque: 0.45,
  /** Heights, m (from the level marks of a sister plant): drum water level above the pump, and group headers above the pump. */
  drumAbovePump: 30,
  headersAbovePump: 8,
  /** Pressure at the pump suction at full flow, Pa: 72 kgf/cm2. */
  suctionPressure: 7.06e6,
  /** MODEL. Water between drum and pump, and between pump and channel inlets, kg in each loop: sets how long a change of feedwater takes to reach the core (about 20 s). Circuit water 650 m3 in all for a sister plant. */
  downcomerWater: 45e3,
  pressureSideWater: 60e3,
  /** MODEL. Loss coefficient of a stopped pump and of the 750 mm bypass with its check valve, referred to the rated flow: pressure drop at rated flow over rated pump head. */
  stoppedLoss: 0.25,
  bypassLoss: 0.08,
};

/** Drum separators. DESIGN: U86 A2 2.7 p. 51; volume from a sister plant. */
export const DRUMS = {
  /** Two for each loop, horizontal: inner radius m, volume of one m3 (31 m long). */
  perLoop: 2,
  radius: 1.3,
  volume: 159,
  /** The level gauge reads from -1200 mm to +400 mm (I7 Annex I p. 75): its zero is taken 1.2 m above the bottom. */
  zeroLevel: 1.2,
  /** MODEL. Seconds a steam bubble spends under the surface: sets how much the level swells with load (about 0.15 m from no load to full). */
  bubbleTime: 1,
  /** Emergency protection on low level, m: -600 mm when switched in at low power, -1100 mm always (I7 Annex I pp. 74-75). High level: +300 mm at a sister plant. */
  lowLevelTrip: -0.6,
  lowLevelTrip2: -1.1,
  highLevelTrip: 0.3,
  /** Emergency protection on high pressure, Pa: 74 kgf/cm2 at a sister plant; not found for 1986. */
  highPressureTrip: 7.26e6,
};

/** Steam lines, dump and relief. DESIGN: U86 A2 2.6 p. 35 and 2.10.1.2 pp. 119-120. */
export const STEAM = {
  /** Pressure ahead of the turbine stop valves at full load, Pa: 65.9 kgf/cm2 (U86 A2 2.7 p. 50). The difference from the drums is the loss in the steam lines. */
  turbineInlet: 6.46e6,
  /** Turbine bypass valves to the condensers (BRU-K): four of 725 t/h, two to each turbine; kg/s each. */
  bypassCount: 4,
  bypassFlow: 725 / 3.6,
  /** Pressure at which the bypass starts to open, Pa: 72.5 kgf/cm2 at a sister plant; and the rise over which it opens fully (MODEL). */
  bypassOpens: 7.11e6,
  bypassSpan: 0.2e6,
  /** Main safety valves, eight of 725 t/h into the pressure suppression pool: opening pressures, Pa, four on each half of the circuit (76, 77, 77, 78 and four at 81 kgf/cm2). */
  reliefFlow: 725 / 3.6,
  reliefOpens: [
    [7.45e6, 7.55e6, 7.94e6, 7.94e6],
    [7.55e6, 7.65e6, 7.94e6, 7.94e6],
  ],
  /** MODEL. A safety valve closes again this far below its opening pressure, Pa. */
  reliefBlowdown: 0.35e6,
  /** Turbine tripped on low drum pressure, Pa: 55 kgf/cm2 (I7 Table I-I; reset to 50 on 26 April 1986). */
  lowPressureTrip: 5.39e6,
};

/** Turbogenerators: K-500-65/3000 turbines, TVV-500-2 generators. DESIGN: U86 A2 2.7 pp. 49-50. */
export const TURBINE = {
  /** Rated output of one, W; speed, rad/s. */
  power: 500e6,
  speed: 100 * Math.PI,
  /** Condenser pressure at rated load, Pa (0.05 kgf/cm2) with cooling water at 18 C. */
  condenserPressure: 4.9e3,
  coolingWater: 18,
  /** MODEL. Governor valve opening at rated load: room above it for 550 MW. */
  ratedOpening: 0.88,
  /**
   * MODEL. Kinetic energy of the rotors at 3000 rpm, J. Fitted to the rundown of 26 April 1986:
   * carrying four circulation pumps the set slowed enough in 36 s for the total flow to fall by
   * 10 to 15 % (I7 Annex I p. 65).
   */
  kineticEnergy: 2.3e9,
  /** MODEL. Friction, windage and excitation at full speed, W. */
  losses: 4e6,
  /** MODEL. Overspeed trip, fraction of rated speed; and the worst condenser pressure it will run at, Pa. */
  overspeed: 1.1,
  /** MODEL: the load limiter lets a machine go this far over its rating and no further, whatever the pressure regulator asks. */
  overload: 1.08,
  vacuumTrip: 30e3,
  /** MODEL. Condenser: cooling water flow kg/s (about 85 000 m3/h for one turbine: 10 C of warming at full load), transfer units, and thermal mass J/K. */
  coolingFlow: 23.5e3,
  transferUnits: 1.25,
  condenserMass: 4e8,
};

/** Feedwater. DESIGN: U86 A2 2.6 p. 35 and 2.7 pp. 52-53. */
export const FEEDWATER = {
  /** Electric feed pumps: five, four running; each 1650 m3/h (m3/s) against 84 kgf/cm2 (Pa), 5000 kW motor. */
  pumps: 5,
  pumpFlow: 1650 / 3600,
  pumpRise: 8.24e6,
  /** Feedwater temperature, C, and the deaerator pressure that goes with it, Pa. */
  temperature: 165,
  deaeratorPressure: 0.70e6,
  /** MODEL. Deaerators, lumped: volume m3 and the share of it filled with water in normal running. Height of the deaerators above the feed pumps, m (level marks +24 and 0). */
  deaeratorVolume: 480,
  deaeratorFill: 0.6,
  deaeratorHeight: 24,
  /** MODEL. Main feed valve opening at full power; the start-up valve passes this fraction of what the main valve does. */
  ratedOpening: 0.7,
  startupShare: 0.12,
  /** MODEL. A main feed valve does not answer a change of demand smaller than this fraction of its stroke: why it cannot hold a small flow steadily. */
  stiction: 0.012,
  /** MODEL. Most make-up water that can be sent to the deaerators, kg/s. */
  makeup: 150,
  /** Emergency protection: feedwater flow less than this fraction of the steam flow, above the power fraction given (U86 P1 p. 7: "by more than a factor of two"). */
  lowFlowTrip: 0.5,
  lowFlowAbove: 0.3,
};

/** Electrical. DESIGN where a source is given; the rest MODEL in round figures. */
export const ELECTRICAL = {
  /** Sections of the 6 kV house supply and the generator each normally hangs on. I7 Annex I Table I-I names sections 8RA and 8RB with their pumps. */
  buses: ['7RA', '7RB', '8RA', '8RB'],
  /** Main circulation pumps on each section: first digit the loop, second the pump. On 26 April 1986 pumps 13, 23 (8RA) and 14, 24 (8RB) ran from the coasting generator. */
  pumpBus: { 11: 0, 21: 0, 12: 1, 22: 1, 13: 2, 23: 2, 14: 3, 24: 3 } as Record<number, number>,
  /** Feed pumps 1 to 5 on the sections. */
  feedPumpBus: [0, 1, 2, 3, 1],
  /** MODEL. Other house load on each section, W: condensate and cooling water pumps, everything else. */
  otherLoad: 6e6,
  /** MODEL. Below this frequency, Hz, a generator feeding its own sections is taken off them. */
  minFrequency: 30,
  /** MODEL. Diesel generators: seconds from the signal to taking load. */
  dieselStart: 15,
};

/** Protection settings not given with the equipment above. U86 A2 2.8.4 pp. 67-69. */
export const PROTECTION = {
  /** Emergency protection when the power exceeds its setpoint by this fraction of full power. */
  overpower: 0.1,
  /** ... and at low power, by this (0.5 % of full power), below the fraction given. */
  overpowerLow: 0.005,
  lowRange: 0.05,
  /** Emergency protection on a period shorter than this, s. */
  period: 10,
  /** Power the three run-backs bring the reactor to, and how fast (fraction of full power per second). */
  setback1: 0.6,
  setback2: 0.5,
  setback3: 0.2,
  setbackRate: 0.02,
  /** Emergency protection when this many of the running pumps of one loop trip. */
  pumpsLost: 2,
};

/**
 * What was changed on the RBMKs after the accident, as far as this model can switch it on. Not
 * part of the plant of April 1986, so not part of the digests below.
 *
 * INSAG-7, appendix on the measures taken (pp. 27-28) and Annex II section II-3 (p. 125): rods
 * "of an improved design which would not leave water columns towards the bottom"; "reducing the
 * time required to insert the rods fully into the core from 18 to 12 s"; "24 fast acting EPS
 * rods in less than 2.5 s"; shortened rods driven in on an emergency signal (Annex I pp. 46,
 * 49: only partly carried out by 1991); a numerical indication of the margin on the operator's
 * panel, recalculated every 5 minutes. The additional fixed absorbers (80 to 90) and the 2.4 %
 * fuel, which between them brought the steam effect down to under one beta, would make another
 * core of this one and are not among the switches.
 */
export const MODIFICATIONS = {
  /** Full insertion of an ordinary rod on an emergency signal, s. */
  scramTime: 12,
  /** Full insertion of the 24 fast-acting rods, s. */
  fastScramTime: 2.5,
};

/**
 * What destroys the fuel, the channels and the reactor. Outside the digests: none of it is in
 * play in a saved state.
 */
export const DAMAGE = {
  /**
   * Fuel enthalpy, cal per gram of UO2, at which "the fuel elements begin to disintegrate" (220),
   * "rupture" (285), and "explode and disperse in small pieces" (320). INSAG-7 Annex I p. 67.
   * (The 1986 Soviet analysis took 300 cal/g for the destruction of the fuel.)
   */
  disintegrate: 220,
  rupture: 285,
  disperse: 320,
  /** Enthalpy is counted from this temperature, C, with the specific heat of the fuel model, J/(kg K). */
  enthalpyZero: 25,
  specificHeat: 310,
  /** MODEL. Fuel that has broken up gives its heat to the water it lies in within this time, s: fragments of a millimetre or so. */
  contactTime: 0.05,
  /** MODEL. Fuel past the last threshold leaves its place in this time, s; and the share of a cell's absorption that stays behind when its fuel has gone (graphite and tube). */
  disperseTime: 0.03,
  absorptionLeft: 0.12,
  /** MODEL. Fuel in fragments is carried out of a burst tube by the escaping steam in this time, s: seven metres at some tens of metres a second. */
  sweepTime: 0.3,
  /**
   * MODEL. Steam let into the reactor space through the upper end of a burst tube, from the
   * drum it leads to, kg/s at working pressure: critical flow of steam through a pipe of 68 mm
   * bore. (What comes in at the lower end is worked out from the channel's inlet throttle.)
   */
  backflow: 30,
};

/**
 * The reactor space: the sealed vessel round the graphite stack, filled with helium and
 * nitrogen, closed at the top by the upper plate on which the whole core hangs.
 */
export const REACTOR_SPACE = {
  /** MODEL. Free volume, m3: gaps in and round the stack. An estimate; it only sets how fast the pressure answers. */
  volume: 150,
  /** Relief to the bubbler pool: the hydroseal "opens at 1.2 kgf/cm2 abs", the space is rated for 1.8 (U86 A2 2.10.1.3 p. 121), Pa. */
  reliefOpens: 1.2 * 98066.5,
  ratedPressure: 1.8 * 98066.5,
  /** ... which is reached with the steam of this many burst tubes: "a simultaneous rupture of two channels" (INSAG-7 p. 9; the 1986 report says one). */
  ratedTubes: 2,
  /** Emergency protection on pressure in the reactor space, Pa above atmospheric. The 1986 setting was not found; this is the RBMK-1500's. */
  trip: 7.5e3,
  /** The upper plate: diameter m (U86 A2 2.1.4) and mass kg. INSAG-7 p. 9: "a 2000 tonne cover plate"; INSAG-1 has 1000. */
  plateDiameter: 17,
  plateMass: 2.0e6,
};

/**
 * The margin (ORM) as the staff of 1986 could get it: a calculation by the unit's computer, on
 * request, from rod positions and flux readings it took some minutes to go through. INSAG-7
 * p. 6: the system "required about 10-15 min to cycle through all measurements and to calculate
 * the ORM" (Annex I p. 49: every 15 min; Annex II p. 115: about every 5).
 */
export const MARGIN_PRINTOUT = 600;

/** A short digest of every figure in this file: a saved state carries the one it was made with. */
export function paramsDigest(): string {
  const text = JSON.stringify({ CORE, RODS, FUEL_CHANNEL, CIRCUIT, LAYERS, NEUTRONICS, OPERATION, REGULATION });
  return fnv(text);
}

/** The same for the plant round the core: a saved plant state carries both. */
export function plantDigest(): string {
  return fnv(JSON.stringify({ PUMPS, DRUMS, STEAM, TURBINE, FEEDWATER, ELECTRICAL, PROTECTION }));
}

function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
