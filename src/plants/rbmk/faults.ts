// What can be broken on the RBMK-1000, and where each fault sits.
//
// A fault changes the plant, not the instruments' story: what follows (a run-back, a trip, a
// level drifting away) is whatever the plant model makes of it. sim.ts carries each one to the
// equipment (applyFaults).

import type { FaultSpec } from '../../core/types';

/** The piece of equipment each fault is on. Pumps by their number (loop digit, pump digit); the rest by index. */
export const FAULT_AT = {
  pumpTripped: 12,
  pumpSeized: 21,
  feedPump: 2,
  /** Half of the circuit whose main feedwater valve sticks: 0 the left (loop 1). */
  feedValve: 0,
  /** Turbine that trips: 1 is turbogenerator 8. */
  turbine: 1,
  /** Turbine whose bypass valve hangs open, and by how much of the pair: one valve of its two. */
  bypass: 0,
  bypassOpening: 0.5,
  /** Half whose first safety valve fails open. */
  reliefHalf: 0,
  /** Turbine whose condenser loses its cooling water. */
  condenser: 0,
  /** Where the rods that stick stand, m from the reactor's axis, and how many of them. */
  stuckAt: [2.9, -2.9] as [number, number],
  stuckCount: 8,
  /** Local regulator zone whose detectors fail, and what they then read of the truth. */
  zone: 4,
  zoneReads: 0.65,
  /** How many times its normal loss the inlet of the blocked channel has. */
  blockage: 60,
};

export const FAULTS: FaultSpec[] = [
  {
    id: 'mcpTrip',
    label: 'Circulation pump 12 trips',
    description: 'The motor protection of main circulation pump 12 opens its breaker. The pump runs down over some tens of seconds on its flywheel; it cannot be started again while the fault is on.',
    symptoms:
      'Flow of pump 12 falling to nothing, the other two pumps of loop 1 giving more, CIRCULATION PUMP OFF. With two pumps left in a loop the protection AZ-1 runs the reactor back to 60 %. The standby pump 14 can take over.',
  },
  {
    id: 'mcpSeize',
    label: 'Circulation pump 21 seizes',
    description:
      'The shaft of pump 21 locks. Unlike a trip there is no run-down on the flywheel: a fifth of the flow of loop 2 is gone at once.',
    symptoms:
      'Flow of loop 2 falling in a step instead of sagging. The channels of that half make more steam at once, the steam adds reactivity, and the power jumps: within a second AZ-5 on power above the setpoint, before the run-back that a pump trip gets can do anything. Compare with the trip of pump 12.',
  },
  {
    id: 'feedPumpTrip',
    label: 'Feed pump 2 trips',
    description: 'One of the four running feed pumps is lost. The three that remain cannot quite carry full power.',
    symptoms:
      'Feedwater 500 t/h short of the steam, both feed valves going wide open, drum levels sinking some 40 mm a minute and the deaerator filling. Left alone, the levels reach -600 mm in a quarter of an hour and AZ-1 runs the reactor back to 60 %, where three pumps are enough. Starting the standby pump 5 saves that.',
  },
  {
    id: 'feedValveStuck',
    label: 'Feed valve of loop 1 sticks',
    description: 'The main feedwater valve of the left half stays where it is, whatever its regulator asks.',
    symptoms:
      'Next to nothing while the plant stands still: the left drums’ level creeps away from its setpoint where the right one holds. When the steam flow changes (a power reduction, a run-back) it drifts in earnest, and the opening the regulator asks for runs away from the valve’s position. The small start-up valve still answers, but can only add.',
  },
  {
    id: 'turbineTrip',
    label: 'Turbine 8 trips',
    description: 'A protection of turbogenerator 8 shuts its stop valves. It will not latch again while the fault is on.',
    symptoms: 'Generator 8 at zero and off the grid, its sections going over to the reserve supply, steam bypass opening on rising pressure, and AZ-2 running the reactor back to 50 %.',
  },
  {
    id: 'gridLoss',
    label: 'Loss of the grid',
    description:
      'The lines out are lost: both generators are thrown off, and the reserve transformer is dead with them. This model has no diesel generators and no emergency core cooling.',
    symptoms:
      'Both generators at no load; their governors catch the speed near 3,060 rpm and the turbines go on feeding the unit’s own sections. AZ-3 starts to run the reactor back to 20 %, but the bypass can take only half the steam: within seconds the drum pressure reaches its protection setting and AZ-5 follows. From then on the turbines live on what steam the hot circuit still gives. When they stop, the unit is dark: pumps coast down, and the decay heat leaves through the safety valves.',
  },
  {
    id: 'rodsStuck',
    label: 'Eight rods stuck',
    description: 'The drives of eight neighbouring manual and emergency rods no longer answer: the rods stay where they are, also on AZ-5.',
    symptoms:
      'Nothing while the rods stand still. When rods are moved, eight in one corner of the core map do not follow; after AZ-5 they are still where they were, some of them fully out. The shutdown is that much shallower (about 3 β of 24), and the flux lingers round them.',
  },
  {
    id: 'regulatorRunaway',
    label: 'Regulator runs away',
    description: 'The regulator in charge loses its signal and takes the power to be too low: it withdraws its rods without stopping.',
    symptoms:
      'The regulator’s rods all driving out together with the power above its setpoint and rising: 10 % over within two seconds, and AZ-5 on power above the setpoint. Too quick for a hand on the switch; this is what that protection is for.',
  },
  {
    id: 'bypassStuck',
    label: 'Bypass valve stuck open',
    description: 'One of turbine 7’s two bypass valves (BRU-K) hangs half open: steam goes straight to the condenser.',
    symptoms:
      'STEAM BYPASS OPEN at normal pressure: 650 t/h going straight to the condenser, generated power down by about 150 MW while the reactor’s is unchanged, condenser 7 a little warmer, and the turbines’ valves closing to hold the pressure.',
  },
  {
    id: 'reliefStuck',
    label: 'Safety valve stuck open',
    description: 'A main safety valve on the left drums lifts and does not reseat. Its steam goes to the pressure suppression pool and is lost to the circuit.',
    symptoms:
      'SAFETY VALVES OPEN with the pressure at its normal value: 650 t/h to the pool, the left drums 0.15 MPa below the right ones, generated power down by 130 MW, make-up water at its limit and the deaerator level sinking slowly, because the make-up cannot quite replace what is lost.',
  },
  {
    id: 'vacuumLoss',
    label: 'Condenser 7 loses cooling water',
    description: 'The circulating water to the condenser of turbine 7 stops. The steam no longer condenses, and the vacuum goes.',
    symptoms:
      'Condenser 7 pressure climbing from 5 to 30 kPa in a quarter of a minute and the output of generator 7 falling with it, then the turbine tripping on loss of vacuum and AZ-2. Its bypass valves cannot be used either, so the surplus steam has only half the bypass to go to: the drum pressure reaches its protection setting and AZ-5 follows.',
  },
  {
    id: 'channelBlocked',
    label: 'Fuel channel blocked',
    description: 'Something lodges in the inlet of one fuel channel, the one carrying the most power at that moment, and chokes its flow.',
    symptoms:
      'Nothing on the main instruments: it is one channel in 1,661. On the core map, one channel with a quarter of its neighbours’ flow and nothing but steam at its outlet; in the steam and temperature views it stands out. Its cladding dries out and the fuel overheats. This is how the channel failures at Leningrad (1975) and Chernobyl unit 1 (1982) began.',
  },
  {
    id: 'tubeRupture',
    label: 'Pressure tube bursts',
    description: 'The pressure tube of one fuel channel, the one carrying the most power at that moment, gives way inside the graphite. Water and steam at seventy atmospheres pour into the reactor space, the sealed vessel round the stack.',
    symptoms:
      'PRESSURE IN REACTOR SPACE and AZ-5 within a third of a second. The space settles at about 0.3 atmospheres above the air outside: the relief pipes to the pressure suppression pool are carrying the steam away (they were sized for two tubes at once; with a third the upper plate would lift). That half of the circuit loses some 60 kg/s, water from below and steam back from its drums: its drum levels sag by 140 mm in the first twenty seconds, until the feedwater has caught up. On the core map the channel has nothing but steam in it.',
  },
  {
    id: 'detectorsFailed',
    label: 'In-core detectors fail',
    description:
      'The detectors of one local regulator zone read a third low. Its regulator believes them.',
    symptoms:
      'POWER TILT for some seconds, then quiet again: the regulator has pulled its rod out, and the rod operator (on AUTO) has pulled manual rods of that zone after it to give the regulator its travel back, until the faulty detectors read what the regulator wants. What stays is the peak channel power well up, and on the core map a region making more power than its neighbours, with fewer rods in it than they have. With the rod operator on YOU, the regulator’s rod runs out to its limit by itself (REGULATOR AT LIMIT).',
  },
];
