// What the operator is told about a part of the unit when pointing at it.

import type { PartText } from '../shared/rigkit';

export const PARTS: Record<string, PartText> = {
  // --- reactor
  core: {
    name: 'Reactor core',
    system: 'Reactor',
    description:
      'A stack of 2,488 graphite columns, 14 m across and 8 m high, standing in helium and nitrogen. 1,884 of the columns have a channel through them: 1,661 hold fuel in zirconium pressure tubes with boiling water rising through them, 211 hold control and protection rods, 12 hold detectors. The graphite slows the neutrons; the water only cools, and absorbs some of them.',
  },
  lowerPlate: {
    name: 'Lower plate (scheme OR)',
    system: 'Reactor',
    description: 'A steel drum 14.5 m across and 2 m deep, filled with serpentinite, that carries the graphite. Every channel passes through it in a welded tube. On 26 April 1986 it was driven four metres down, crushing the cross beneath it.',
  },
  cross: {
    name: 'Support cross (scheme S)',
    system: 'Reactor',
    description: 'Steel plates 5.3 m high, crossed under the middle of the lower plate, which carry the weight of the reactor down to the floor of the vault. The lower water lines find their way between them.',
  },
  upperPlate: {
    name: 'Upper plate (scheme E)',
    system: 'Reactor',
    description:
      'A steel drum 17 m across and 3 m deep, filled with serpentinite: the lid of the reactor space and the upper shield. The fuel channels hang from it. With its channels and pipes it weighs some 2,000 tonnes; the explosion threw it up and left it standing nearly on edge.',
  },
  sideShield: {
    name: 'Upper side shield (scheme D)',
    system: 'Reactor',
    description: 'A ring of water-filled steel boxes round the upper plate, which rests on rollers on the water tank below and closes the gap between the reactor and the walls of its vault.',
  },
  shroud: {
    name: 'Reactor shroud (scheme KZh)',
    system: 'Reactor',
    description:
      'A welded cylinder of 16 mm steel round the graphite, 14.5 m across. With the two plates it closes the reactor space, which is filled with helium and nitrogen at a little over atmospheric pressure. It is built to withstand the rupture of one or two pressure tubes inside it, not of many.',
  },
  tank: {
    name: 'Annular water tank (scheme L)',
    system: 'Reactor',
    description: 'A ring-shaped tank of water 1.2 m thick and 11 m high round the reactor: the side shield. Sand fills the space between it and the concrete.',
  },
  vault: {
    name: 'Reactor vault',
    system: 'Buildings',
    description: 'A concrete pit 21.6 m square and 25.5 m deep, with walls 2 m thick. It is not a pressure containment: only the rooms of the pumps and headers below are built to hold pressure. There is no building round the top of the reactor that could hold an explosion.',
  },

  // --- circulation
  drum: {
    name: 'Drum separator',
    system: 'Circulation',
    description:
      'A horizontal steel vessel 31 m long and 2.6 m across inside, with walls of 110 mm. The mixture from some 415 channels enters along its length; steam leaves at the top for the turbines, water falls to the bottom, meets the feedwater and goes down to the pumps. The water level in it is the hardest thing in the plant to hold at low power.',
  },
  drumWater: {
    name: 'Water in the drum separator',
    system: 'Circulation',
    description: 'At the boiling point for the pressure in the drum, about 284 °C. Too low a level and the pumps draw steam; too high and water is carried over to the turbines. Either trips the reactor, unless the protection has been switched out.',
  },
  downcomers: {
    name: 'Downcomers',
    system: 'Circulation',
    description: 'Twelve pipes of 325 mm from the bottom of each drum separator down to the suction header (six a drum are drawn). The water in them is only a few degrees below boiling: the feedwater mixed into it is all that keeps the pumps from cavitating.',
  },
  suctionHeader: { name: 'Suction header', system: 'Circulation', description: 'A pipe 900 mm across and 21 m long that gathers the water from the two drum separators of a loop and shares it among the four pumps.' },
  pressureHeader: { name: 'Pressure header', system: 'Circulation', description: 'The four pumps of a loop deliver into this pipe of 900 mm, at about 8.1 MPa. From it the water goes to the 22 group headers of the loop. Its complete break was the accident the emergency cooling was designed for.' },
  pump: {
    name: 'Main circulation pump',
    system: 'Circulation',
    description:
      'A vertical centrifugal pump, type TsVN-8: 8,000 m3/h against 200 m of head, with a 5.5 MW motor above it and a flywheel on the shaft. Three of the four in a loop run at power; the fourth stands by. In the test of 26 April 1986 all eight were running, four of them fed from the generator that was coasting down.',
  },
  pumpPipes: { name: 'Pump suction and discharge pipes', system: 'Circulation', description: 'Pipes of 752 mm bore. Each pump has a gate valve on either side, and after it a check valve and a throttling valve by which the flow of the loop is set.' },
  groupHeaders: {
    name: 'Group distribution headers',
    system: 'Circulation',
    description: 'Twenty-two pipes of 325 mm to a loop, each fed from the pressure header through a check valve and each serving some forty channels.',
  },
  waterLines: {
    name: 'Lower water lines',
    system: 'Circulation',
    description: 'A pipe of 57 mm from a group header to the bottom of each fuel channel, 1,661 in all, each with an isolating and regulating valve and a flow meter: the flow through every channel is set by hand to suit its power.',
  },
  steamWaterLines: {
    name: 'Steam-water lines',
    system: 'Circulation',
    description: 'A pipe of 76 mm from the top of each fuel channel to a drum separator, carrying the mixture of water and steam. Their runs here are tidier than the real ones.',
  },

  // --- steam and turbines
  steamCollector: { name: 'Steam collectors', system: 'Steam', description: 'Steam leaves the top of each drum separator through a row of pipes into a collector above it. The collectors of a loop are joined, and those of the two loops meet at the turbines, so that either turbine can take steam from both halves of the reactor.' },
  steamLine: {
    name: 'Main steam line',
    system: 'Steam',
    description: 'Four lines of 630 mm carry saturated steam at about 6.5 MPa and 280 °C to the two turbines: 5,800 t/h at full power. It is steam that has been through the reactor itself and is slightly radioactive, as in any plant that sends the steam of its reactor straight to the turbine.',
  },
  highPressure: {
    name: 'Turbine, high-pressure cylinder',
    system: 'Steam',
    description: 'The K-500-65/3000 is one machine on one shaft at 3,000 rpm: a double-flow high-pressure cylinder in the middle and two double-flow low-pressure cylinders either side of it. Steam enters here saturated at 6.5 MPa and 280 °C and leaves at a few tenths of a megapascal, wet.',
  },
  lowPressure: {
    name: 'Turbine, low-pressure cylinders',
    system: 'Steam',
    description: 'Four double-flow cylinders take the dried and reheated steam down to the vacuum of the condensers beneath them. Most of the 500 MW of a set is made here.',
  },
  stopValves: { name: 'Stop and control valves', system: 'Steam', description: 'The control valves set the steam flow, and with it the load; the stop valves shut it off in a fraction of a second on a trip. Closing the stop valves of turbine 8 was the start of the test on 26 April 1986.' },
  rotor: {
    name: 'Turbine and generator rotor',
    system: 'Steam',
    description: 'One shaft some 55 m long turning at 50 revolutions a second. Cut off from steam it takes many minutes to stop, and while it slows the generator can still give power: the test of 26 April 1986 was to show that the coasting rotor of turbogenerator 8 could drive four circulation pumps until the diesels took over.',
  },
  generator: { name: 'Generator', system: 'Electrical', description: 'A TVV-500-2: 500 MW at 20 kV and 50 Hz, with water flowing through the conductors of its stator and hydrogen cooling its rotor.' },
  exciter: { name: 'Exciter', system: 'Electrical', description: 'A small generator on the end of the shaft that supplies the current for the magnetic field of the main generator’s rotor. How its regulator behaves as the set slows down decides how long a coasting generator stays useful.' },
  reheater: {
    name: 'Separator-reheaters',
    system: 'Steam',
    description: 'Four standing vessels to a turbine. The steam from the high-pressure cylinder is too wet for the long blades of the low-pressure ones: here the water is separated out of it and it is then superheated to about 263 °C by live steam in tube bundles.',
  },
  reheatPipes: { name: 'Crossover pipes', system: 'Steam', description: 'From the exhaust of the high-pressure cylinder to the separator-reheaters, and from their tops to the low-pressure cylinders.' },
  bypass: {
    name: 'Turbine bypass (BRU-K)',
    system: 'Steam',
    description: 'Fast valves that let steam past the turbine into the condensers when it makes more than the turbine takes: on a trip, at start-up, at shutdown. Four in all, two to a turbine, each good for 725 t/h.',
  },
  condenser: {
    name: 'Condensers',
    system: 'Steam',
    description: 'One under each low-pressure cylinder. The steam condenses on tubes cooled by water from the pond, at a pressure of some 5 kPa, a twentieth of an atmosphere. Lose that vacuum and the turbine must be tripped.',
  },
  condenserTubes: { name: 'Condenser tubes', system: 'Steam', description: 'Thousands of thin-walled tubes with cooling water inside and steam outside. A leak here lets pond water into the cleanest water in the plant.' },
  waterBoxes: { name: 'Condenser water boxes', system: 'Cooling water', description: 'Where the cooling water is shared out among the tubes at one end and gathered at the other.' },
  coolingWater: {
    name: 'Cooling water mains',
    system: 'Cooling water',
    description: 'Water from the cooling pond, a lake of 22 km2 beside the plant: of the order of 25 m3 a second for each turbine, warmed by about ten degrees on its way through. Two thirds of the reactor’s heat leaves the plant this way.',
  },
  condensate: { name: 'Condensate lines', system: 'Feedwater', description: 'From the hotwells under the condensers, by way of the condensate pumps, the cleaning filters and the low-pressure heaters (not drawn), to the deaerators.' },
  condensatePumps: { name: 'Condensate pumps', system: 'Feedwater', description: 'They lift the condensate from the vacuum of the condensers up to the deaerators on the top floor of the bay.' },
  deaerator: {
    name: 'Deaerators',
    system: 'Feedwater',
    description: 'Tanks at about 0.7 MPa in which the condensate is heated to about 165 °C by steam and gives up its dissolved gases. They are also the store of water the feed pumps draw on, and stand high in the building to give the pumps the pressure at their inlets that they need.',
  },
  feedSuction: { name: 'Feed pump suction', system: 'Feedwater', description: 'From the deaerators down to the header the feed pumps draw from.' },
  feedPump: {
    name: 'Feed pumps',
    system: 'Feedwater',
    description: 'Five electric pumps of 1,650 m3/h with 5 MW motors; four run at full power and the fifth stands by. They raise the water from the deaerators to above the pressure of the drum separators.',
  },
  feedLine: {
    name: 'Feedwater lines',
    system: 'Feedwater',
    description: 'To the drum separators of each loop, where the feedwater at 165 °C mixes with the boiling water on its way down to the circulation pumps. That mixing sets the temperature of the water entering the core: little feedwater, and it is nearly at boiling point.',
  },
  busDuct: { name: 'Generator bus duct', system: 'Electrical', description: 'Enclosed conductors that carry the generator’s output, some 17,000 A at 20 kV, out of the hall to the transformers. A branch feeds the unit’s own 6 kV supply.' },
  transformer: { name: 'Unit transformer', system: 'Electrical', description: 'Steps the 20 kV of the generator up to the voltage of the grid.' },

  // --- buildings
  ground: { name: 'Ground', system: 'Buildings', description: 'The plant’s zero mark. Heights in the plant are given from it: the floor of the central hall is at +35.5, the control room at +10.' },
  reactorBlock: {
    name: 'Reactor block',
    system: 'Buildings',
    description:
      'A concrete building 72 m deep. Either side of the reactor, from the bottom up: the pump compartments and the rooms of the headers, built to hold some pressure, then the halls of the pump motors, then the compartments of the drum separators. Only the lower rooms are a containment of a kind; the reactor’s own space is not inside one.',
  },
  blockFloors: { name: 'Floors and inner walls', system: 'Buildings', description: 'The drum separators’ compartments have their floor at +30.9 and the pump motors stand on +12.5. Where the inner walls are drawn is a guess that leaves the plant room.' },
  centralHall: {
    name: 'Central hall',
    system: 'Buildings',
    description: 'The high bay over the reactor, rising to +71 m, in which the refuelling machine travels. Its walls and roof are an ordinary industrial building: on 26 April 1986 the explosions blew them away and left the reactor open to the sky.',
  },
  hallFloor: { name: 'Floor of the central hall', system: 'Buildings', description: 'At +35.5 m. The round patch of blocks in it is the top of the reactor; beside it, in the real plant, are the pools where spent fuel is kept under water (not drawn).' },
  pool: {
    name: 'Pressure suppression pool',
    system: 'Buildings',
    description:
      'Two storeys of shallow pools under the reactor. Steam from a broken pipe in the pump or header rooms is led down through the corridor above and bubbled through the water to condense it. In the days after the accident the water was drained, by men who went in to open the valves, for fear of what the molten core would do if it reached it.',
  },
  poolWater: { name: 'Water of the suppression pool', system: 'Buildings', description: 'About 1.2 m deep on each storey.' },
  refuellingMachine: {
    name: 'Refuelling machine',
    system: 'Reactor',
    description:
      'An RBMK is refuelled at power, a channel or two a day. The machine travels over the floor on a bridge of 21 m span, sets its shielded container on the head of a channel, takes the pressure of the circuit, draws the spent assembly up into itself and lowers a fresh one. It is why the hall above the reactor has to be so high.',
  },
  deaeratorBay: { name: 'Deaerator bay', system: 'Buildings', description: 'A building 13 m wide between the reactor block and the turbine hall, running the length of the plant. The deaerators are on its top floor, the control rooms on the floor at +10, the feed pumps at the bottom, and the steam and feed lines pass through it.' },
  bayFloors: { name: 'Floors of the deaerator bay', system: 'Buildings', description: 'At 0, +5.8, +10, +16.4 and +24 m.' },
  controlRoom: {
    name: 'Control room of unit 4',
    system: 'Buildings',
    description: 'Where the unit is run from: the reactor operator’s desk on the left, the unit operator’s in the middle, the turbine operator’s on the right, facing a wall of instruments. What the console of this workbench stands for.',
  },
  turbineHall: {
    name: 'Turbine hall',
    system: 'Buildings',
    description: 'One hall 51 m wide for the turbines of all four units, about 800 m long: 100 m of it to each machine. Burning debris set its roof alight on 26 April 1986; putting that fire out kept the accident from reaching unit 3.',
  },
  turbineFloor: { name: 'Turbine operating floor', system: 'Buildings', description: 'At +12 m. The cylinders of each turbine sit in an opening in it, on a foundation of their own, with the condensers in the basement beneath.' },
  foundations: { name: 'Turbine foundations', system: 'Buildings', description: 'A concrete table standing free of the building, so that the floor does not shake with the machine.' },
  auxiliary: { name: 'Auxiliary block', system: 'Buildings', description: 'Shared by units 3 and 4, whose reactors stand about 107 m apart either side of it: water treatment, gas systems, ventilation. Unit 3, beyond it, is not drawn.' },
  stack: {
    name: 'Vent stack',
    system: 'Buildings',
    description: 'The ventilation stack of units 3 and 4, its top 150 m above the ground. It came through the accident and stood until it was taken down in 2013 and 2014 to make room for the new confinement.',
  },
  figure: { name: 'A person, for scale', system: 'Buildings', description: '1.75 m tall.' },

  // --- the unit after the explosions
  wreckPlate: {
    name: 'Upper plate, where it came to rest',
    system: 'After the accident',
    description:
      'The pressure in the reactor space threw the upper plate up with everything that hung from it: 17 m across, and with its channels and pipes some 2,000 tonnes. It came down on its edge in the mouth of the reactor well, about 15 degrees from the vertical, the stubs of the channels still on it. It stands so today inside the shelter.',
  },
  wreckCore: {
    name: 'Reactor well',
    system: 'After the accident',
    description:
      'Where the core stood. About a quarter of the graphite and a few per cent of the fuel were thrown out of the building (the 1986 estimate for the fuel was 3 to 4 %; later work puts it nearer 1.5 %). Most of what stayed did not stay in place: in the days that followed, fuel melted with the materials round it and ran down into the rooms beneath. What is drawn here is an outline, not a survey.',
  },
  wreckHall: {
    name: 'Central hall',
    system: 'After the accident',
    description: 'The roof of the central hall and much of its walls were destroyed, most of all on the side away from the turbine hall. How much of each wall is drawn standing is a guess.',
  },
  wreckMachine: {
    name: 'Refuelling machine',
    system: 'After the accident',
    description: 'The refuelling machine and the crane of the hall fell.',
  },
  wreckDebris: {
    name: 'Graphite and fuel thrown out',
    system: 'After the accident',
    description:
      'Blocks of graphite and fragments of fuel were found on the roofs round the reactor and on the ground beside the building. They set the roofs alight; the largest fires on the roof of the turbine hall were out by about 02:10 and those on the reactor building under control by about 02:30. Where each block lies here is drawn, not known.',
  },
};
