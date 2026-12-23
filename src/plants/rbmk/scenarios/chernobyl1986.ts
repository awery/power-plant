// Chernobyl unit 4, 25 and 26 April 1986, as a sequence of timed steps.
//
// The steps do what the shift did, at the times the records give: set a power, start a pump,
// turn a feed valve, press a button. What the plant makes of each action is the model's affair:
// nothing the reactor does is written here. Two things are imposed, and the steps say so: the
// fall of the regulator's setpoint at 00:28, whose cause was never established, and the
// feedwater flows of the last 23 minutes, which follow the unit's own record.
//
// Times, figures and the order of events are those of INSAG-7 (1992) and its two annexes; where
// the 1986 accounts differ, or where nothing is established, the text says so. Nobody is named:
// the reports give roles.

import type { EpilogueSection, PlantSim, Scenario, ScenarioChapter, ScriptApi } from '../../../core/types';
import { moment, type Course, type Moment } from './timeline';

/** The plant's clock starts when the reduction did: 01:06 on 25 April 1986 (read as plant-local time). */
export const EPOCH_1986 = Date.UTC(1986, 3, 25, 1, 6, 0);

/** A time of 25 or 26 April on the plant's clock, s. */
export function at(day: 25 | 26, hours: number, minutes = 0, seconds = 0): number {
  return (day - 25) * 86400 + hours * 3600 + minutes * 60 + seconds - (3600 + 6 * 60);
}

/** Saved plants the chapters open from, under public/rbmk, made by `npm run build:states`. */
export const CHAPTER_FILES = ['1986-1.bin', '1986-2.bin', '1986-3.bin', '1986-4.bin', '1986-5.bin', '1986-6.bin'];

/** Fetches one of those files. */
export type StateLoader = (file: string) => Promise<ArrayBuffer>;

/** Full power, MW thermal. */
const RATED = 3200;
const mw = (megawatts: number): number => megawatts / RATED;
/** kgf/cm2, the unit of the unit's own gauges, in Pa. */
const KGF = 98066.5;
/** t/h in kg/s */
const tonnes = (perHour: number): number => perHour / 3.6;

const out = (sim: PlantSim, id: string): number => sim.outputs[id] ?? 0;
const inp = (sim: PlantSim, id: string): number => sim.inputs[id] ?? 0;
const on = (sim: PlantSim, id: string): boolean => inp(sim, id) > 0.5;
const destroyed = (sim: PlantSim): boolean => out(sim, 'destroyed') > 0.5;

/** What the model has where the record has a figure: said, not asserted. */
const here = (api: ScriptApi, text: string): void => api.say(`In this simulation: ${text}`);
const margin = (sim: PlantSim): string => `${out(sim, 'margin').toFixed(1)} rods`;
/** The shift asks the unit's computer for the margin, as it did where the record has a figure: the console shows it minutes later. */
const printed = (api: ScriptApi, text: string): void => {
  api.trigger('printMargin');
  here(api, text);
};

// ---------------------------------------------------------------------------------------------
// Courses of the inputs that were moved steadily

/** The power setpoint, as a fraction of full power. */
const REDUCTION: Course = [
  [at(25, 1, 6), 1],
  [at(25, 3, 47), 0.5],
];
const SECOND_REDUCTION: Course = [
  [at(25, 23, 10), 0.5],
  [at(26, 0, 5), mw(720)],
  [at(26, 0, 28), mw(500)],
];
/** The regulator's setpoint as it ran away from the operators at 00:28, and the way back up. */
const FALL_AND_RAISE: Course = [
  [at(26, 0, 28), mw(500)],
  [at(26, 0, 28, 40), mw(200)],
  [at(26, 0, 30, 40), mw(30)],
  [at(26, 0, 33), mw(30)],
  [at(26, 0, 58), mw(200)],
];

/**
 * Feedwater to each half from 01:00, t/h (time, left, right): the printout of the unit's
 * diagnostic recorder (DREG) as a secondary source reproduces it. The operators were working
 * the valves by hand.
 */
const FEED_RECORD: [number, number, number][] = [
  [at(26, 1, 0, 11), 144, 112],
  [at(26, 1, 3, 0), 192, 392],
  [at(26, 1, 5, 30), 250, 400],
  [at(26, 1, 6, 14), 1232, 1152],
  [at(26, 1, 6, 53), 1392, 936],
  [at(26, 1, 8, 9), 1000, 464],
  [at(26, 1, 9, 3), 104, 104],
  [at(26, 1, 12, 0), 120, 90],
  [at(26, 1, 18, 49), 200, 120],
  [at(26, 1, 19, 21), 640, 560],
  [at(26, 1, 21, 3), 714, 576],
  [at(26, 1, 21, 27), 818, 720],
  [at(26, 1, 21, 50), 818, 720],
  [at(26, 1, 22, 24), 416, 320],
  [at(26, 1, 22, 34), 256, 144],
  [at(26, 1, 23, 4), 156, 73],
  [at(26, 1, 23, 30), 138, 105],
];
/** The flows a hand on each valve holds (the plant turns the valve until the meter reads them). */
const FEED_BY_HAND: Record<string, Course> = {
  feedHold1: FEED_RECORD.map(([t, left]) => [t, tonnes(left)]),
  feedHold2: FEED_RECORD.map(([t, , right]) => [t, tonnes(right)]),
};

// ---------------------------------------------------------------------------------------------
// Chapters

type Step = Omit<Moment, 'pace'> & { pace?: number };

function chapter(
  load: StateLoader,
  index: number,
  c: { id: string; title: string; opens: string; description: string; pace: number; courses?: Record<string, Course>; steps: Step[] },
): ScenarioChapter {
  return {
    id: `1986-${c.id}`,
    title: c.title,
    opens: c.opens,
    description: c.description,
    steps: c.steps.map((s) => moment({ ...s, pace: s.pace ?? c.pace }, c.courses)),
    enter: async (sim) => {
      const data = await load(CHAPTER_FILES[index]!);
      // the unit as it was built, and the margin as its computer gave it: on request, minutes late
      for (const id of ['modRods', 'modFast', 'modShort', 'liveMargin']) sim.setInput(id, 0);
      sim.load?.(data);
    },
  };
}

function chapters(load: StateLoader): ScenarioChapter[] {
  return [
    chapter(load, 0, {
      id: 'reduction',
      title: 'Coming down for the shutdown',
      opens: '25 April, 01:06',
      description:
        'Unit 4 is to be shut down for maintenance. On the way a test is planned on turbogenerator 8: whether, coasting down with its steam shut off, it can still supply the unit’s own pumps for the 40 to 50 seconds that count after a loss of all supply. The design relied on that, and the unit had been commissioned in December 1983 without the test. Its programme asks for 700 to 1,000 MW. The reduction starts from full power.',
      pace: 600,
      courses: { demand: REDUCTION },
      steps: [
        {
          at: '01:06',
          time: at(25, 1, 6),
          text: 'The reduction begins: the power setpoint is taken down steadily',
          detail:
            'From 3,200 MW towards 1,600 MW. The log has the margin at 31 rods as it starts. Xenon-135, which the neutrons at full power were destroying as fast as it formed, now builds up, because the iodine made at full power goes on decaying into it for hours. To hold the power, rods have to come out, and the margin is what is left of them in the core.',
          controls: ['demand'],
          act: (api) => here(api, `the margin is ${margin(api.sim)} (on record: 31).`),
        },
        {
          at: 'about 03:00',
          time: at(25, 3, 0),
          text: 'The margin falls below 26 rods',
          detail:
            'Near 2,000 MW. Below 26 rods the operating procedures asked for the chief engineer’s authorisation; at 15 the reactor was to be shut down. No instrument shows the margin: the unit’s computer works it out on request, and the answer comes minutes later (“Calculate margin” on the console).',
          controls: ['printMargin'],
          act: (api) => printed(api, `the margin is ${margin(api.sim)}.`),
        },
        {
          at: '03:47',
          time: at(25, 3, 47),
          text: '1,600 MW: half power',
          detail: 'The setpoint stops here. The xenon does not: it goes on building for some three hours more.',
          controls: ['demand'],
          done: (sim) => inp(sim, 'demand') < 0.505,
          act: async (api) => {
            if (inp(api.sim, 'demand') > 0.5) await api.set('demand', 0.5);
          },
        },
      ],
    }),

    chapter(load, 1, {
      id: 'half-power',
      title: 'Half power, and a postponement',
      opens: '25 April, 03:47',
      description:
        'Nineteen hours at 1,600 MW. The xenon passes its peak in the morning, with the margin under the figure at which the procedures said to shut down. In the afternoon the test is put off at the request of the grid controller, and the unit waits.',
      pace: 600,
      steps: [
        {
          at: '04:13 to 12:36',
          time: at(25, 4, 13),
          text: 'Vibration and control measurements on both turbogenerators',
          detail: 'At constant power: 1,500 MW in the log, 1,500 to 1,600 MW elsewhere in the same report. Nothing is changed on the reactor.',
        },
        {
          at: '07:10',
          time: at(25, 7, 10),
          text: 'The margin is 13.2 rods',
          detail:
            'The lowest figure of the day on record, under the 15 rods at which the reactor was to be shut down. The computer’s figure was not to be trusted just then either: its program left the twelve rods of the automatic regulators out of the count. The unit ran below 15 rods from about 07:00 to 13:30. INSAG-7 lists that as a violation which neither caused the accident nor affected its consequences.',
          controls: ['printMargin'],
          act: (api) => printed(api, `the margin is ${margin(api.sim)} (on record: 13.2).`),
        },
        {
          at: '13:05',
          time: at(25, 13, 5),
          text: 'Turbogenerator 7 is taken off the grid; the pumps are regrouped',
          detail:
            'Four circulation pumps (13, 14, 23 and 24) and two feed pumps now hang on the sections of generator 8, the ones the test is to run down; pumps 12 and 22 are stopped and stand by. All the steam goes to turbine 8.',
          controls: ['mcp14', 'mcp24', 'mcp12', 'mcp22', 'tg7Stop'],
          done: (sim) => !on(sim, 'tg7Stop') && on(sim, 'mcp14') && on(sim, 'mcp24') && !on(sim, 'mcp12') && !on(sim, 'mcp22'),
          act: async (api) => {
            api.pace(4);
            if (!on(api.sim, 'mcp14') || !on(api.sim, 'mcp24')) {
              await api.set('mcp14', 1);
              await api.set('mcp24', 1);
              await api.wait(60);
            }
            if (on(api.sim, 'mcp12') || on(api.sim, 'mcp22')) {
              await api.set('mcp12', 0);
              await api.set('mcp22', 0);
              await api.wait(120);
            }
            await api.set('tg7Stop', 0);
            await api.wait(300);
          },
        },
        {
          at: '14:00',
          time: at(25, 14, 0),
          text: 'The emergency core cooling system is isolated; the test is postponed',
          detail:
            'Its manual valves are closed, as the test programme asks, so that no water is injected during the test. Then the grid controller in Kiev asks for the unit to stay on the grid, and the test waits; the cooling system stays isolated through the hours that follow. INSAG-7: the isolation was authorised and made no difference to the accident, but leaving it so for so long shows “an absence of safety culture”. (This plant has no model of that system: nothing changes here.)',
        },
        {
          at: '15:20',
          time: at(25, 15, 20),
          text: 'The margin is 16.8 rods',
          detail: 'The xenon is past its peak and falling back; rods go in again to hold the power.',
          controls: ['printMargin'],
          act: (api) => printed(api, `the margin is ${margin(api.sim)} (on record: 16.8).`),
        },
        {
          at: '23:10',
          time: at(25, 23, 10),
          text: 'The unit is released: the reduction can resume',
          detail: 'Nine hours late. On record the margin has recovered to 26 rods.',
          act: (api) => printed(api, `the margin is ${margin(api.sim)} (on record: 26).`),
        },
      ],
    }),

    chapter(load, 2, {
      id: 'second-reduction',
      title: 'Down towards the test power',
      opens: '25 April, 23:10',
      description: 'The programme asks for 700 to 1,000 MW. The power is taken down from 1,600 MW, and the xenon, which had settled, starts to build again.',
      pace: 60,
      courses: { demand: SECOND_REDUCTION },
      steps: [
        {
          at: '23:10',
          time: at(25, 23, 10),
          text: 'The reduction resumes; the low-level protection is left as it was',
          detail:
            'The trip on low water level in the drum separators stays at -1,100 mm instead of being switched to -600 mm, as the procedure for reducing power asked. INSAG-7 counts that as a violation, and notes that the protection at -1,100 mm stayed in force to the end.',
          controls: ['demand', 'keyLowLevel'],
          done: (sim) => !on(sim, 'keyLowLevel'),
          act: (api) => api.set('keyLowLevel', 0),
        },
        {
          at: '00:05',
          time: at(26, 0, 5),
          text: '720 MW, and still going down',
          detail:
            'The log has the power passing 720 MW with the reduction continuing. Here two of the four feed pumps are stopped: the two on the sections of generator 8 are enough for what the drums now ask for. (The record does not say when that was done.)',
          controls: ['fp1', 'fp2'],
          done: (sim) => !on(sim, 'fp1') && !on(sim, 'fp2'),
          act: async (api) => {
            await api.set('fp1', 0);
            await api.set('fp2', 0);
          },
        },
        {
          at: '00:28',
          time: at(26, 0, 28),
          text: 'About 500 MW',
          detail:
            'Below this power the twelve local regulators are no longer to be used: control passes to one of the automatic regulators (AR), which holds the total power with four rods of its own.',
          controls: ['regulator'],
          act: (api) => here(api, `${(out(api.sim, 'neutronPower') * RATED).toFixed(0)} MW, margin ${margin(api.sim)}.`),
        },
      ],
    }),

    chapter(load, 3, {
      id: 'power-lost',
      title: 'The power is lost, and brought back',
      opens: '26 April, 00:28',
      description: 'At the change from the local regulators to the automatic one the power falls to some 30 MW. Instead of the 700 MW or more of the programme, the test will be run at what can be recovered.',
      pace: 4,
      courses: { demand: FALL_AND_RAISE },
      steps: [
        {
          at: '00:28',
          time: at(26, 0, 28),
          text: 'Change from the local regulators to automatic regulator AR-1: the power falls away',
          detail:
            'On record the thermal power fell from about 500 MW to 30 MW, and the neutron power to zero for some five minutes. Why was never established. The 1986 reports called it an operator’s error: no setpoint entered for the new regulator to hold. INSAG-7 found “no operator error as such”: the regulator took over out of balance with the power, for a reason unknown, possibly a disturbance in feedwater or steam pressure. Here it is imposed on the plant: the regulator’s setpoint runs down to 30 MW, and the rods follow it. Turbine 8 stays on the grid at a small load, and the steam it does not take goes to the condensers through the bypass (BRU-K), which holds the pressure from here on.',
          controls: ['regulator', 'demand', 'tg8Load', 'bypassSet'],
          done: (sim) => inp(sim, 'regulator') === 2 && !on(sim, 'tg8Pressure'),
          act: async (api) => {
            await api.set('regulator', 2);
            await api.set('tg8Pressure', 0);
            await api.set('tg8Load', 0.08);
            await api.set('bypassSet', 70 * KGF);
          },
        },
        {
          at: '00:30',
          time: at(26, 0, 30, 40),
          text: 'Some 30 MW',
          detail:
            'The reactor is all but shut down, with xenon building at its fastest: nothing is burning it, and the iodine of the day goes on decaying into it. There was a case for shutting down and waiting a day for the poison to decay. Whether the rules demanded it cannot be settled: INSAG-7 found the operating procedures contradictory on what a fall “to zero” meant.',
          done: (sim) => out(sim, 'neutronPower') < mw(100),
          timeout: 300,
        },
        {
          at: '00:31',
          time: at(26, 0, 31),
          text: 'The water in the drum separators runs low',
          detail:
            'And stays low: the record has six level alarms between 00:34 and 01:19, and -505 mm and -168 mm at 01:00. Here the level regulators are set to hold those two figures, so that the drums hold the water they held that night.',
          controls: ['levelSet1', 'levelSet2'],
          done: (sim) => inp(sim, 'levelSet1') < -0.4,
          act: async (api) => {
            await api.set('levelSet1', -0.5);
            await api.set('levelSet2', -0.17);
          },
        },
        {
          at: '00:33',
          time: at(26, 0, 33),
          text: 'The power is raised again',
          detail:
            'After a pause of four to five minutes. Against the xenon, which goes on building, the only way up is to pull rods out, and the manual rods come out one after another, nearly to the last. INSAG-7, Annex I: the change of conditions between 00:28 and 00:33 “gave rise to a new xenon reshaping of the power density fields which the personnel were unable to control”.',
          controls: ['demand'],
        },
        {
          at: '00:36:24',
          time: at(26, 0, 36, 24),
          text: 'The turbine’s trip on low drum pressure is reset from 55 to 50 kgf/cm²',
          detail:
            'So that the sagging steam pressure does not take the turbine off. The 1986 reports placed this at 01:19 and called it the blocking of a reactor protection. INSAG-7: it is a protection of the turbine, and the change was permitted.',
          controls: ['lowPressureTrip'],
          done: (sim) => inp(sim, 'lowPressureTrip') < 50.5 * KGF,
          act: (api) => api.set('lowPressureTrip', 50 * KGF),
        },
        {
          at: '00:41',
          time: at(26, 0, 41),
          text: 'Generator 8 is taken off the grid for vibration measurements',
          detail: 'It idles at full speed until 01:16, and all the steam now goes to the condensers. This was not in the test programme.',
          controls: ['tg8Breaker'],
          done: (sim) => !on(sim, 'tg8Breaker'),
          act: (api) => api.set('tg8Breaker', 0),
        },
        {
          at: '00:43:27',
          time: at(26, 0, 43, 27),
          text: 'The trip on the loss of both turbogenerators is taken out',
          detail:
            'As the procedures required below 100 MW electrical. The 1986 reports placed this at 01:23:04 and said the trip would have saved the reactor. INSAG-7: it was done now, it was allowed, and a trip at the start of the test “might well have caused the destruction of the reactor at the time of turbine trip rather than shortly afterwards”.',
          controls: ['bypassTurbines'],
          done: (sim) => on(sim, 'bypassTurbines'),
          act: (api) => api.set('bypassTurbines', 1),
        },
        {
          at: 'about 01:00',
          time: at(26, 1, 0),
          text: '200 MW',
          detail:
            'As far as it will go: a further rise “was hindered by the small excess reactivity available” (1986 report). No margin was worked out at this time. INSAG-7: the limit of 15 rods was certainly broken by now. The decision is taken to run the test here, at less than a third of the lowest power in its programme.',
          act: (api) => here(api, `${(out(api.sim, 'neutronPower') * RATED).toFixed(0)} MW, margin ${margin(api.sim)}.`),
        },
      ],
    }),

    chapter(load, 4, {
      id: 'eight-pumps',
      title: 'Eight pumps, and the feedwater by hand',
      opens: '26 April, 01:00',
      description:
        'The programme has all eight circulation pumps running for the test. At 200 MW that is far more water than the power can turn to steam: the core fills with water close to boiling, the drums make little steam, and the feedwater valves are worked by hand to keep the levels.',
      pace: 4,
      courses: FEED_BY_HAND,
      steps: [
        {
          at: '01:00',
          time: at(26, 1, 0),
          text: 'The feedwater valves are worked by hand',
          detail:
            'From here to the end the feedwater follows the flows on the record of the unit’s diagnostic recorder: the valves are turned until the meters read them. These flows are imposed; what they do to the levels, the pressure and the core is not.',
          controls: ['feedAuto1', 'feedAuto2', 'feedValve1', 'feedValve2'],
          done: (sim) => !on(sim, 'feedAuto1') && !on(sim, 'feedAuto2'),
          act: async (api) => {
            await api.set('feedAuto1', 0);
            await api.set('feedAuto2', 0);
          },
        },
        {
          at: '01:03',
          time: at(26, 1, 3),
          text: 'Seventh pump: circulation pump 12 is started',
          detail: 'As the test programme asks, so that four pumps stay on the grid when the other four run down with the generator.',
          controls: ['mcp12'],
          done: (sim) => on(sim, 'mcp12'),
          act: (api) => api.set('mcp12', 1),
        },
        {
          at: '01:06',
          time: at(26, 1, 6),
          text: 'Feedwater raised to 1,200 to 1,400 t/h a side to bring the levels up',
          detail:
            'Several times what leaves as steam. The cold water lowers the temperature at the core inlet and the pressure in the drums; with less steam in the core there is less reactivity, and rods have to come out to hold the power.',
          controls: ['feedValve1', 'feedValve2'],
        },
        {
          at: '01:07',
          time: at(26, 1, 7),
          text: 'Eighth pump: circulation pump 22 is started',
          detail:
            'Some 56,000 to 58,000 m³/h now pass through the core, with single pumps at 7,500 m³/h or more: beyond the 6,500 to 7,000 that the procedures allowed at low feedwater flow, for fear of cavitation. INSAG-7 counts that excess as a violation, and running eight pumps as such as none. So much flow comes back from the drums almost as hot as it went up.',
          controls: ['mcp22'],
          done: (sim) => on(sim, 'mcp22'),
          act: (api) => api.set('mcp22', 1),
        },
        {
          at: '01:09',
          time: at(26, 1, 9),
          text: 'Feedwater cut back sharply',
          detail:
            'To 90 t/h on the right side and 180 t/h on the left. On record the water at the pump inlets warmed to 280.8 °C (left) and 283.2 °C (right): a few degrees short of boiling.',
          controls: ['feedValve1', 'feedValve2'],
        },
        {
          at: '01:12',
          time: at(26, 1, 12),
          text: 'Close to boiling at the core inlet',
          detail: 'With the feedwater at the little that 200 MW evaporates, nothing cools the water coming down from the drums.',
          act: (api) =>
            here(api, `the water reaches the pumps at ${out(api.sim, 'inletT1').toFixed(1)} °C (left) and ${out(api.sim, 'inletT2').toFixed(1)} °C (right); ${((out(api.sim, 'flow1') + out(api.sim, 'flow2')) * 3.6e-3).toFixed(1)} thousand t/h through the core.`),
        },
        {
          at: '01:16',
          time: at(26, 1, 16),
          text: 'Generator 8 goes back on the grid at a small load',
          detail:
            'The vibration measurements are over. Sections 8RA and 8RB, with circulation pumps 13, 14, 23 and 24, are fed from the generator again: they are what it will carry as it runs down.',
          controls: ['tg8Breaker', 'tg8Load', 'src8RA', 'src8RB'],
          done: (sim) => on(sim, 'tg8Breaker') && inp(sim, 'src8RA') === 0 && inp(sim, 'src8RB') === 0,
          act: async (api) => {
            await api.set('tg8Breaker', 1);
            await api.set('tg8Pressure', 0);
            await api.set('tg8Load', 0.05);
            await api.wait(20);
            await api.set('src8RA', 0);
            await api.set('src8RB', 0);
          },
        },
        {
          at: '01:19',
          time: at(26, 1, 19),
          text: 'The drums are topped up a second time',
          detail:
            'Feedwater to more than three times what it was within half a minute, and four times within a minute. On record the drum pressure had been falling, by more than 0.5 MPa over this period. The automatic regulator’s rods are at the top of their travel: the last manual rods come out to help them (the 1986 analysis; it is not in the log).',
          controls: ['feedValve1', 'feedValve2'],
        },
        {
          at: '01:19:58',
          time: at(26, 1, 19, 58),
          text: 'The steam bypass to the condensers is closed',
          detail: 'To slow the fall of the pressure.',
          controls: ['bypassAuto', 'bypassManual'],
          done: (sim) => !on(sim, 'bypassAuto') && inp(sim, 'bypassManual') < 0.01,
          act: async (api) => {
            await api.set('bypassAuto', 0);
            await api.set('bypassManual', 0);
          },
        },
        {
          at: 'about 01:22',
          time: at(26, 1, 22, 10),
          text: 'Feedwater cut back to the balance',
          detail:
            'To about 120 t/h a side, what 200 MW evaporates. The inlet warms again: on record the water entered the core 3 °C short of boiling. Most of the height of the core holds water with no steam in it, and what steam there is, is at the top.',
          controls: ['feedValve1', 'feedValve2'],
        },
        {
          at: '01:22:30',
          time: at(26, 1, 22, 30),
          text: 'The unit’s computer records the state of the core on tape',
          detail:
            'Nobody sees it. Worked out after the accident, at another plant, it gave a margin of 6 to 8 rods, or of 1.9 counted with the standard curve for the power along the height: under half the figure at which the reactor was to be shut down. Nearly every rod is fully out. Along the height the power has two humps, the larger at the top, with the heavily poisoned middle between them: all but two reactors, one above the other. The 1986 reports had the operator reading a printout and carrying on; INSAG-7: the shift “did not know the calculated parameters”.',
          act: (api) =>
            here(
              api,
              `the margin is ${margin(api.sim)}; power ${(out(api.sim, 'neutronPower') * RATED).toFixed(0)} MW; the water enters the core ${Math.min(out(api.sim, 'subcooling1'), out(api.sim, 'subcooling2')).toFixed(1)} °C short of boiling. ` +
                `The model does not make the two humps of the record: its power is spread almost level along the height, ${(50 + 50 * out(api.sim, 'axialOffset')).toFixed(0)} % of it in the upper half. ` +
                `What the emergency protection would do first is worked out here all the time (Reactivity, in the overlay): at this moment the first 1.25 m of the rods’ travel would add ${out(api.sim, 'scramFirst').toFixed(2)} β.`,
            ),
        },
        {
          at: '01:23:00',
          time: at(26, 1, 23, 0),
          text: 'Ready for the test',
          detail:
            'The sections of generator 8 are set not to change over to the reserve supply when it leaves the grid: they are to stay on it while it coasts. “The reactor parameters were closer to stable than at any other time” (1986 report).',
          controls: ['transfer8'],
          done: (sim) => !on(sim, 'transfer8'),
          act: (api) => api.set('transfer8', 0),
        },
      ],
    }),

    chapter(load, 5, {
      id: 'test',
      title: 'The rundown test',
      opens: '26 April, 01:23:04',
      description: 'Thirty-six seconds of test, then the button. From here nothing is hurried: the clock runs at its true rate, and slower when the plant has to be worked out by the millisecond.',
      pace: 1,
      courses: FEED_BY_HAND,
      steps: [
        {
          at: '01:23:04',
          time: at(26, 1, 23, 4),
          text: 'The test begins: the stop valves of turbine 8 are closed',
          detail:
            'Generator 8, cut off from its steam and from the grid, coasts down carrying circulation pumps 13, 14, 23 and 24. As they slow, the flow through the core falls by 10 to 15 % over the next half minute, and with the steam going nowhere the pressure rises. On record nothing in these 36 seconds called for anyone to intervene: INSAG-7 found no rise of the power before the button.',
          controls: ['tg8Stop', 'tg8Breaker'],
          done: (sim) => !on(sim, 'tg8Stop') && !on(sim, 'tg8Breaker'),
          act: async (api) => {
            api.sim.setInput('tg8Stop', 0);
            await api.set('tg8Breaker', 0);
          },
        },
        {
          at: '01:23:10',
          time: at(26, 1, 23, 10),
          text: 'The “design-basis accident” button is pressed',
          detail: 'It stands for the emergency the test imitates: it starts a diesel generator and connects the rundown circuit under test. (One annex of INSAG-7 gives this time; the other says the time is not known.)',
        },
        {
          at: '01:23:40',
          time: at(26, 1, 23, 40),
          text: 'AZ-5 is pressed',
          detail:
            'The emergency protection: every rod that enters from above starts down at 0.4 m/s, 18 seconds for the full height. Why the button was pressed is not established: to shut down at the end of the test, as planned (the memoir of the deputy chief engineer in charge), or because of something seen (the 1986 reports). INSAG-7 could not say. With the rods at the top, the first thing each one does is push the water out of the lowest 1.25 m of its channel with graphite, which absorbs less: where the lower hump of the power stands, that adds reactivity. The absorber, entering at the top, takes reactivity from the upper hump. What happens next depends on which of the two wins.',
          controls: ['az5'],
          done: (sim) => out(sim, 'scram') > 0.5 || destroyed(sim),
          act: (api) => api.trigger('az5'),
        },
        {
          at: '01:23:43',
          time: at(26, 1, 23, 41),
          text: 'Alarms: power rising too fast, power too high',
          detail: 'On record three seconds after the button: period under 20 seconds, power above 530 MW. The protection these signals call for is the one already under way.',
          done: (sim) => out(sim, 'neutronPower') > mw(530) || destroyed(sim),
          timeout: 90,
        },
        {
          at: '01:23:47',
          time: at(26, 1, 23, 41),
          text: 'The flows collapse and the pressure jumps',
          detail:
            'On record: the four pumps still on the grid lose 40 % of their flow, and pressure and level in the drums rise sharply. Steam is being made in the core faster than it can leave. In the lower part of the core fuel is breaking up, and giving its heat to the water in thousandths of a second.',
          done: (sim) => out(sim, 'brokenFuel') > 0 || out(sim, 'burstTubes') > 0 || destroyed(sim),
          timeout: 90,
        },
        {
          at: '01:23:49',
          time: at(26, 1, 23, 41),
          text: 'Pressure in the reactor space',
          detail:
            'The last entries of the record: “Pressure increase in reactor space (rupture of a fuel channel)”, and no voltage on the rod drives. Pressure tubes have burst into the sealed space round the graphite, which is built to take the steam of one burst tube (the 1986 reports) or two (INSAG-7). More than that lifts the upper plate, 2,000 tonnes with all that stands on it (1,000 in the 1986 reports), which tears every remaining tube and jams the rods, about half-way in.',
          done: (sim) => out(sim, 'burstTubes') > 0 || out(sim, 'plateLifted') > 0.5 || destroyed(sim),
          timeout: 90,
        },
        {
          at: 'about 01:24',
          time: at(26, 1, 23, 41),
          text: 'Two explosions, two or three seconds apart',
          detail: 'Seen from outside: burning lumps and sparks thrown up above the building, some falling on the roof of the turbine hall. The reactor is destroyed.',
          done: destroyed,
          timeout: 90,
        },
      ],
    }),
  ];
}

// ---------------------------------------------------------------------------------------------
// What followed

const EPILOGUE: EpilogueSection[] = [
  {
    heading: 'The explosions',
    text:
      'Every official report takes the first explosion to have been steam: fuel broken into fragments in the lower part of the core gave its heat to the water at once, a few pressure tubes burst, and the pressure in the reactor space lifted the upper plate. The plate came to rest on its edge in the shaft, about 15° from upright. The roof of the central hall was gone; the crane and the refuelling machine fell. About a quarter of the graphite was thrown out, and some of the fuel: 3 to 4 % by the 1986 estimate, 1.5 ± 0.5 % by that of 2006.\n\n' +
      'The second explosion, two to three seconds later, is still argued over: hydrogen and carbon monoxide burning in air (the Soviet report, 1986); hydrogen, or a second surge of power (INSAG-1, 1986); a second surge ended by the fuel itself turning to vapour (UNSCEAR, 2000). A study of 2018 puts a nuclear explosion in a few channels first and the steam explosion second.',
  },
  {
    heading: 'That night',
    text:
      'Fire broke out in more than 30 places. The first firemen were there within minutes; the largest fires on the roofs of the turbine hall and the reactor building were under control by 02:10 and 02:30, and the fires were out by 05:00. Unit 3, in the same building, was shut down at 05:00; units 1 and 2 the following night.\n\n' +
      'Two men died at the unit that night of injuries not due to radiation. Of some 600 workers and firemen on the site, 134 were confirmed to have acute radiation sickness; 28 of them died within four months. Nineteen more had died by 2006, of various causes.',
  },
  {
    heading: 'The release',
    text:
      'Radioactive material left the ruin for ten days: a first burst thrown out mechanically, a decline, a second rise as the debris heated, and an abrupt fall on 5 and 6 May. From 27 April to 2 May about 5,000 tonnes of boron carbide, lead, sand, clay and dolomite were dropped from helicopters; much of it landed on the hall and not in the shaft.\n\n' +
      'The total is put at about 14 EBq, half of it noble gases, with about 1,760 PBq of iodine-131 and 85 PBq of caesium-137 (estimates of 2000 to 2006, as of 26 April). The Soviet figure of 1986, 50 million curies or about 2 EBq, left out the noble gases and was reckoned as of 6 May, after the short-lived part had decayed: the two are not measures of the same thing.',
  },
  {
    heading: 'The people moved',
    text:
      'The town of Pripyat was evacuated on the afternoon of 27 April, 36 hours after the accident: 49,360 people in some 1,200 buses. By the autumn about 116,000 people had been moved from 187 settlements (the figure of 135,000 given in 1986 was, in UNSCEAR’s words, “not substantiated”), and about 220,000 more were resettled in the years after. An exclusion zone of some 4,000 km² remains.\n\n' +
      'About 600,000 people were given the status of “liquidator” for work on the site and in the zone from 1986 to 1990, some 240,000 of them in 1986 and 1987. Their recorded doses average about 100 to 120 mSv.',
  },
  {
    heading: 'Health',
    text:
      'The effect that has been measured in the population is thyroid cancer in those who were children in 1986 and drank milk carrying iodine-131, against which nothing was done in time: more than 6,000 cases by 2005, of which 15 had been fatal, and 19,233 registered from 1991 to 2015, of which perhaps a quarter are attributable to the radiation (UNSCEAR, 2008 and 2018). Among the workers with the highest doses there are signs of more leukaemia and cataracts.\n\n' +
      'How many will die in the end is a matter of calculation, not of counting, and the answers differ with the population covered, the years covered, and whether very small doses to very many people are counted: up to 4,000 among the 600,000 most exposed, and up to 5,000 more among the residents of contaminated regions (WHO, 2006); about 16,000 over Europe by 2065 (IARC, 2006); 30,000 to 60,000 worldwide (TORCH, 2006); 93,000 (Greenpeace, 2006). UNSCEAR declines to give a number, “because of unacceptable uncertainties in the predictions”.',
  },
  {
    heading: 'The site',
    text:
      'A concrete and steel shelter was built over the ruin between May and November 1986. Units 1, 2 and 3 were started again in 1986 and 1987; unit 2 was stopped after a fire in October 1991, unit 1 in November 1996, and unit 3 on 15 December 2000. Units 5 and 6, under construction, were never finished.\n\n' +
      'The New Safe Confinement, an arch 257 m in span and 108 m high, was slid over the old shelter in November 2016 and handed over in July 2019. On 14 February 2025 a drone strike breached its cladding; the International Atomic Energy Agency reported that its confinement function had been compromised.',
  },
  {
    heading: 'Whose fault',
    text:
      'In 1986 the Soviet report, and INSAG-1 after it, put the accident down to the operators: a string of violations of the rules by people who had lost their sense of danger. In 1992 INSAG-7 revised that with the documents then available. Running below 700 MW was forbidden by no rule; nor were eight pumps; taking out the two-turbine trip was required at that load; the emergency cooling had been isolated with authorisation. The margin of rods was in the procedures, but not as a limit on which the safety of the reactor depended, and no instrument showed it.\n\n' +
      'What INSAG-7 put first was the reactor: steam that added reactivity, most of all at low power; a protection that took 18 seconds and, from the state the core was in, began by adding reactivity, an effect measured on this very unit in 1983 and not put right; and nothing in the instructions to tell the operators any of it. It kept its view that “critical actions of the operators were most ill judged”, the test above all, altered on the spot and run at a power it was never meant for. On the cause: “It is not known for certain what started the power excursion”; the insertion of the rods “was probably a decisive contributory factor”. Its first annex, the report of a Soviet commission of 1991, is plainer: the initiating event was the pressing of the button with the reactor at low power and more rods withdrawn than was permitted.',
  },
  {
    heading: 'What was changed',
    text:
      'On the other RBMKs: 80 to 90 fixed absorbers in each core and fuel of 2.4 % enrichment instead of 2.0 %, which brought the effect of full voiding from about 5 β down to between 0.5 and 1 β as measured in 1990 and 1991; a working margin of 43 to 48 rods, with shutdown at 30; rods rebuilt without the column of water under the displacer; the insertion time cut from 18 to 12 seconds, and 24 fast rods that are in within 2.5 seconds; the margin worked out every five minutes and shown at the operator’s desk; two keys to take out a protection; no steady running below 700 MW. The first of these measures were announced within six weeks of the accident.',
  },
  {
    heading: 'What this simulation shows, and what it does not',
    text:
      'The mechanism is the one the reconstructions give: a core burnt and poisoned until its two halves ran almost on their own, nearly every rod at the top, water close to boiling at the inlet, and a shutdown that began by adding reactivity at the bottom. The figures are this model’s own. It is a one-group model with fitted feedbacks on a synthetic core, not a licensing code, and its course of the last seconds is one possible course: the published reconstructions themselves range from 3.5 to 80 times the starting power within the first seconds for the three-dimensional models of 1989 to 1991, to 100 times full power for the Soviet model of 1986, and none claims to reproduce the record.\n\n' +
      'Two figures of the model were fitted to this night: how unevenly the fuel is burnt along the height of the core, and how much reactivity the core has in hand. On the second the outcome hangs by little. In the model’s core of 01:23 the rods that enter from above stand some 40 m into the core, all of them together (about 35 m on record), and the protection begins by adding 1.2 β. With one part in two thousand more reactivity in the fuel a few more rods stand part-way in, the protection adds 0.8 to 0.9 β, and the same button then either destroys the reactor two seconds later than here or, according to where the last rods happened to stand, sends the power to four or five times full power for a moment and shuts the reactor down intact.\n\n' +
      'The model is also quicker than the record. It passes 530 MW a little over two seconds after the button, where the record has three; its pressure tubes burst after four seconds, where the last entries of the record come seven to nine seconds after the button. And its core of 01:23 does not have the two humps of power the record shows: the power stands nearly level along the height.\n\n' +
      'The damage model ends where the upper plate lifts. The ruin shown afterwards is a sketch of what was found, not something worked out.',
  },
];

const SOURCES = [
  'INSAG-7, The Chernobyl Accident: Updating of INSAG-1. IAEA Safety Series 75-INSAG-7, 1992, with Annex I (report of a commission to the USSR State Committee for the Supervision of Safety in Industry and Nuclear Power, 1991) and Annex II (report of a working group of Soviet experts, 1991): chronology, state of the core, causes, measures taken.',
  'USSR State Committee on the Utilization of Atomic Energy, The Accident at the Chernobyl Nuclear Power Plant and its Consequences. Vienna, August 1986.',
  'INSAG-1, Summary Report on the Post-Accident Review Meeting on the Chernobyl Accident. IAEA Safety Series 75-INSAG-1, 1986.',
  'UNSCEAR 2000 Report, Annex J; UNSCEAR 2008 Report, Annex D; UNSCEAR white paper on thyroid cancer, 2018: release, doses, evacuation, health.',
  'Chernobyl Forum, Chernobyl’s Legacy, 2nd revised version, IAEA 2006, and its expert group reports on environment (IAEA) and health (WHO), 2006.',
  'OECD Nuclear Energy Agency, Chernobyl: Assessment of Radiological and Health Impacts, 2002.',
  'Cardis et al., International Journal of Cancer 119 (2006), and the IARC briefing of April 2006; Fairlie and Sumner, The Other Report on Chernobyl, 2006; Greenpeace, The Chernobyl Catastrophe, 2006: projections.',
  'De Geer, Persson and Rodhe, Nuclear Technology 201 (2018): the order and nature of the two explosions.',
  'Chornobyl NPP and European Bank for Reconstruction and Development: the shelter, the New Safe Confinement, the closing of the units. IAEA statements of February and March 2025.',
  'The feedwater flows of the last 23 minutes and the count of rods at 01:22 are from the printout of the unit’s diagnostic recorder as reproduced by a secondary source; they are not official figures.',
];

// ---------------------------------------------------------------------------------------------
// The same night, done otherwise

/** Shut down for good: the protection in force, the chain reaction out, and the plant still there a while later. */
const shutDown = (after: number) => (sim: PlantSim): boolean => sim.time >= after && out(sim, 'scram') > 0.5 && out(sim, 'neutronPower') < 0.01 && !destroyed(sim);

/**
 * A chapter of the night taken another way: it opens from one of the scenario's saved plants.
 * @param mods switches of the plant as changed after 1986 that are on (the others are off)
 */
function otherwise(load: StateLoader, from: number, mods: string[], c: { id: string; title: string; opens: string; description: string; steps: ScenarioChapter['steps'] }): ScenarioChapter {
  return {
    ...c,
    enter: async (sim) => {
      const data = await load(CHAPTER_FILES[from]!);
      for (const id of ['modRods', 'modFast', 'modShort']) sim.setInput(id, mods.includes(id) ? 1 : 0);
      sim.setInput('liveMargin', 0);
      sim.load?.(data);
    },
  };
}

/** What-ifs: the decision points of the night, each taken the other way. */
export function whatIfs1986(load: StateLoader): Scenario[] {
  const night = chapters(load);
  const fall = night[3]!.steps.slice(0, 2);
  const test = night[5]!.steps.slice(0, 2);
  const button = night[5]!.steps[2]!;
  return [
    {
      id: 'whatif-shutdown',
      title: 'What if: shut down after the power was lost',
      description:
        'At 00:28 the power falls to 30 MW, as it did. This time nobody tries to bring it back: the reactor is shut down, and the test is put off once more.',
      chapters: [
        otherwise(load, 3, [], {
          id: 'whatif-shutdown-1',
          title: 'The power is lost, and left',
          opens: '26 April, 00:28',
          description: 'The fall is the one of the record. What follows it is not.',
          steps: [
            ...fall,
            moment({
              at: '00:33',
              time: at(26, 0, 33),
              text: 'AZ-5 is pressed',
              detail:
                'With the rods where the fall has left them: part of the way in, the margin still well above the limit. From there every rod starts by putting absorber into the part of the core where the power is, and the reactivity only falls.',
              controls: ['az5'],
              pace: 4,
              done: (sim) => out(sim, 'scram') > 0.5,
              act: (api) => {
                here(api, `the margin is ${margin(api.sim)}; the first 1.25 m of the rods’ travel is worth ${out(api.sim, 'scramFirst').toFixed(2)} β.`);
                api.trigger('az5');
              },
            }),
            moment({
              at: '00:35',
              time: at(26, 0, 35),
              text: 'The reactor is shut down',
              detail: 'The rods are in. Decay heat goes on being carried off by the pumps to the drums, and from there as steam to the condensers.',
              pace: 4,
              done: shutDown(at(26, 0, 35)),
              timeout: 120,
            }),
          ],
        }),
      ],
      ended: shutDown(at(26, 0, 35)),
      epilogue: [
        {
          heading: 'What it would have cost',
          text:
            'About a day. The xenon goes on building for some hours after a shutdown, beyond what the rods can outweigh, and then decays away slowly: the reactor could not have been restarted until it had. The test would have missed this shutdown, as it had missed its earlier attempts, and waited for the next.\n\n' +
            'The operating procedures did not plainly ask for this. INSAG-7 found them contradictory on what counted as a fall of power to zero, and the decision to go on was taken in the control room, at night, by people who did not know what the reactor would do with nearly all its rods out. Nothing they had been given told them.',
        },
      ],
      sources: ['INSAG-7 (1992), Annex I, sections I-4.7.3 and I-4.7.6: the fall of the power at 00:28 and the raising of it.'],
    },
    {
      id: 'whatif-rods',
      title: 'What if: the rods as rebuilt after 1986',
      description:
        'The same core at 01:23, the same test, the same button. One thing is changed: the rods are those fitted to every RBMK after the accident, with no column of water left under the displacer.',
      chapters: [
        otherwise(load, 5, ['modRods'], {
          id: 'whatif-rods-1',
          title: 'The rundown test, with rebuilt rods',
          opens: '26 April, 01:23:04',
          description:
            'The core is as the night has made it: poisoned, burnt, nearly every rod out, its water close to boiling. Only the rods differ: when one is fully out, its displacer now reaches to the bottom of the core, so that going in it has no water to push out.',
          steps: [
            ...test,
            button,
            moment({
              at: '01:24',
              time: at(26, 1, 24, 10),
              text: 'The reactor is shut down',
              detail: 'With nothing added at the bottom, what the absorber takes away at the top is all there is: the reactivity falls from the first moment, slowly at first, as an 18-second protection does.',
              pace: 1,
              done: shutDown(at(26, 1, 24, 10)),
              timeout: 120,
            }),
          ],
        }),
      ],
      ended: (sim) => destroyed(sim) || shutDown(at(26, 1, 24, 10))(sim),
      epilogue: [
        {
          heading: 'What it shows',
          text:
            'In the state of 01:23 the reactor could be shut down by its own protection or destroyed by it, and the difference was 1.25 m of water under each rod. The effect had been measured in 1983, at the start-up of this unit and of Ignalina 1. The rods were rebuilt after April 1986.\n\n' +
            'This is not to say that the rest did not matter. The core was still one in which steam added reactivity, held at a power where that effect was at its strongest, with a margin under half the permitted one. With these rods the button would have been safe that night; the reactor would not have been.',
        },
      ],
      sources: ['INSAG-7 (1992), section 2.2, Annex I (p. 43) and the appendix on measures taken: the positive scram effect, its discovery in 1983, and the rebuilding of the rods.'],
    },
    {
      id: 'whatif-trip',
      title: 'What if: the turbine trip left in',
      description:
        'The protection that shuts the reactor down when both turbines are lost had been taken out at 00:43, as the procedures required at that load. The 1986 reports held that it would have saved the reactor. Here it is switched back in before the test begins.',
      chapters: [
        otherwise(load, 5, [], {
          id: 'whatif-trip-1',
          title: 'The rundown test, with the turbine trip in',
          opens: '26 April, 01:23:04',
          description: 'The same core, the same test. The button is not left to a hand: the protection presses it, at the moment the test begins.',
          steps: [
            moment({
              at: '01:23:02',
              time: at(26, 1, 23, 2),
              text: 'The trip on the loss of both turbines is switched back in',
              detail: 'Turbine 7 has been shut down since the afternoon. With this protection in force, the loss of turbine 8 is the loss of both, and calls for AZ-5.',
              controls: ['bypassTurbines'],
              pace: 1,
              done: (sim) => !on(sim, 'bypassTurbines'),
              act: (api) => api.set('bypassTurbines', 0),
            }),
            test[0]!,
            moment({
              at: '01:23:04',
              time: at(26, 1, 23, 4),
              text: 'The protection acts by itself',
              detail:
                'The stop valves of turbine 8 close, and within a fraction of a second the protection sends the rods in: 36 seconds before the hand did. They are the same rods, and the core they enter is the same core, with nearly every rod at the top and water close to boiling at the inlet.',
              pace: 1,
              done: (sim) => out(sim, 'scram') > 0.5 || destroyed(sim),
              act: (api) => here(api, `the first 1.25 m of the rods’ travel is worth ${out(api.sim, 'scramFirst').toFixed(2)} β.`),
              timeout: 30,
            }),
            moment({
              at: '01:23:10',
              time: at(26, 1, 23, 5),
              text: 'What the protection does to this core',
              detail: 'It does not depend on who called for it, or on the test: the generator has barely begun to slow down, and the pumps it carries are still at full flow.',
              pace: 1,
              done: (sim) => destroyed(sim) || shutDown(at(26, 1, 24, 10))(sim),
              timeout: 120,
            }),
          ],
        }),
      ],
      ended: (sim) => destroyed(sim) || shutDown(at(26, 1, 24, 10))(sim),
      epilogue: [
        {
          heading: 'What it shows',
          text:
            'In this model the reactor is destroyed half a minute sooner. The rundown of the generator, which the test was about, has had no time to do anything: what destroys the reactor is the state of the core and the way its rods were built, and both were there before the test began.\n\n' +
            'That is the conclusion INSAG-7 came to in 1992 against the reports of 1986, which had counted the taking out of this protection among the operators’ violations: it had been taken out as the procedures required, and had it been in force it “might well have caused the destruction of the reactor at the time of turbine trip rather than shortly afterwards”.',
        },
      ],
      sources: ['INSAG-7 (1992), sections 3 and 5.2.1, and Annex I (p. 76): the trip on the loss of both turbogenerators, when it was taken out, and what it would have done.'],
    },
  ];
}

/** The scenario, given a way to fetch the saved plants its chapters open from. */
export function chernobyl1986(load: StateLoader): Scenario {
  return {
    id: 'chernobyl-1986',
    title: 'Chernobyl unit 4, 25 and 26 April 1986',
    description:
      'The last twenty-four hours of unit 4. Each step is something the shift did, at the time the records give: a power setpoint, a pump, a feed valve, a button. What the reactor does in answer is not written anywhere: it is worked out by the same model as everything else on this bench, so its figures come near the record’s without being the record’s. Play it through, jump to any chapter, or stop at any point and take the controls. The margin of rods is shown as the unit’s computer gave it, on request and minutes late.',
    chapters: chapters(load),
    ended: destroyed,
    epilogue: EPILOGUE,
    sources: SOURCES,
  };
}
