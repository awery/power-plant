// Procedures, exercises and experiments for the RBMK-1000.
//
// Each step says what to do and why, can tell whether it has been done, and can do it itself:
// by hand you work down the list with the console; on an automatic run the bench carries the
// steps out in the plant's own time. Exercises begin by breaking something (their first step
// switches a fault on), so that the recovery can be practised from a known start.
//
// Nothing here reaches into the plant except through its inputs, its actions and its faults.

import type { Checklist, PlantSim, ScriptApi } from '../../core/types';
import { CIRCUIT, FEEDWATER, PUMPS } from './params';

const MW = 1e6;
const HOUR = 3600;
/** The xenon has turned when the amount of it moves the other way by this much of the full-power amount an hour. */
const XENON_TURNED = 0.003;
const out = (sim: PlantSim, id: string): number => sim.outputs[id] ?? 0;
const inp = (sim: PlantSim, id: string): number => sim.inputs[id] ?? 0;
const on = (sim: PlantSim, id: string): boolean => inp(sim, id) > 0.5;
const rpm = (sim: PlantSim, n: 7 | 8): number => out(sim, `tg${n}Rpm`);
const pumpRuns = (sim: PlantSim, n: number): boolean => out(sim, `mcpSpeed${n}`) > 0.97 * PUMPS.speed;
const level = (sim: PlantSim): number => Math.min(out(sim, 'level1'), out(sim, 'level2'));
/** The power is where the setpoint is, to within `band` of full power, and the setpoint where it was asked to be. */
const steady = (sim: PlantSim, band: number): boolean => Math.abs(out(sim, 'neutronPower') - out(sim, 'setpoint')) < band && Math.abs(out(sim, 'setpoint') - inp(sim, 'demand')) < 1e-3;

/** The local regulators in charge and the rod operator on AUTO: how every procedure at power begins. */
const regulatorsInCharge = {
  text: 'Check that the local regulators (LAR) are in charge and the rod operator is on AUTO',
  detail:
    'Twelve local regulators, one rod each, hold the power of their own zones. They have little travel: whenever the reactivity drifts, manual rods must be moved to bring them back to the middle of it. On AUTO that is done for you, the way the reactor operator did it by hand.',
  controls: ['regulator', 'assist'],
  done: (sim: PlantSim): boolean => inp(sim, 'regulator') === 1 && on(sim, 'assist'),
  auto: async (api: ScriptApi): Promise<void> => {
    if (inp(api.sim, 'regulator') !== 1) await api.set('regulator', 1);
    await api.set('assist', 1);
  },
};

const raiseToFull = (text: string, detail: string) => ({
  text,
  detail,
  controls: ['demand'],
  done: (sim: PlantSim): boolean => inp(sim, 'demand') > 0.995 && out(sim, 'neutronPower') > 0.985,
  auto: async (api: ScriptApi): Promise<void> => {
    await api.set('demand', 1);
  },
  timeout: 900,
});

export const CHECKLISTS: Checklist[] = [
  // ---------------------------------------------------------------------------------------------
  {
    id: 'half-power',
    title: 'Reduce to half power',
    description:
      'From full power down to 1,600 MW, and then the hours that follow: xenon builds up after every reduction, rods have to come out to hold the power, and the margin shrinks. This is how the night of 25 April 1986 began.',
    steps: [
      regulatorsInCharge,
      {
        text: 'Set the power setpoint to 50 %',
        detail: 'The setpoint moves towards what you ask at half a percent a second, and the regulators follow it with their rods. The turbines, which hold the drum pressure, take less steam as less is made.',
        controls: ['demand'],
        done: (sim) => inp(sim, 'demand') <= 0.505 && inp(sim, 'demand') >= 0.45,
        auto: async (api) => {
          await api.set('demand', 0.5);
        },
      },
      {
        text: 'Wait for the power to come down to 1,600 MW',
        detail: 'Watch the reactivity balance (overlay, Reactivity) on the way: less steam and cooler fuel as the power falls, each worth some reactivity, and the rods moving to cancel the sum.',
        done: (sim) => out(sim, 'neutronPower') < 0.515 && out(sim, 'setpoint') < 0.505,
        timeout: 600,
      },
      {
        text: 'Speed the clock up and watch the xenon build: the margin falls under 26 rods',
        detail:
          'Xenon-135 is made mostly from iodine-135, which the reactor made hours ago at full power, and it is burnt by the neutrons of now, of which there are half as many. So it piles up. Each bit of it has to be paid for by pulling absorber out of the core: the operating margin falls, one or two rods every ten minutes.',
        done: (sim) => out(sim, 'margin') < 26,
        auto: (api) => api.pace(600),
        timeout: 6 * HOUR,
      },
      {
        text: 'Hold the power until the xenon has passed its peak',
        detail:
          'The reactivity balance (overlay, Reactivity) shows how much xenon there is and which way it is going. It climbs for five or six hours, ever more slowly, while the iodine made at full power runs down; then it falls back over a day towards the lesser amount that belongs to half power. The margin is at its lowest two or three hours in. Under the rules of 1986 it took the chief engineer’s permission to run on below 26 rods, and below 15 the reactor was to be shut down: on 25 April it went down to 13. From the turn on, the xenon goes on falling for a day and the rods go back in: the state “Half power” (Conditions) is this plant a day and a half after the reduction.',
        done: (sim) => out(sim, 'xenonTrend') < -XENON_TURNED,
        timeout: 10 * HOUR,
      },
    ],
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'full-power',
    title: 'Raise to full power',
    description: 'From 1,600 MW back to 3,200 MW (start from the state “Half power”). The xenon now does the opposite: more neutrons burn it faster than the iodine can replace it, and for some hours rods have to go in.',
    steps: [
      regulatorsInCharge,
      {
        text: 'Check both turbines are on the grid with their governors holding pressure',
        detail: 'The reactor leads and the turbines follow: they take whatever steam keeps the drums at 6.9 MPa. A turbine on LOAD would hold its valves still, and the pressure would rise with the power until the bypass opened.',
        controls: ['tg7Breaker', 'tg8Breaker', 'tg7Pressure', 'tg8Pressure'],
        done: (sim) => on(sim, 'tg7Breaker') && on(sim, 'tg8Breaker') && on(sim, 'tg7Pressure') && on(sim, 'tg8Pressure'),
        auto: async (api) => {
          await api.set('tg7Pressure', 1);
          await api.set('tg8Pressure', 1);
        },
      },
      {
        text: 'Check three circulation pumps a loop and four feed pumps are running',
        detail: 'Full power needs 37,500 t/h through the core and 5,600 t/h of feedwater. Two pumps a loop are enough for 60 %, three feed pumps for a little under 100 %.',
        controls: ['mcp11', 'mcp12', 'mcp13', 'mcp21', 'mcp22', 'mcp23', 'fp1', 'fp2', 'fp3', 'fp4'],
        done: (sim) => [1, 2].every((l) => [1, 2, 3, 4].filter((i) => pumpRuns(sim, l * 10 + i)).length >= 3) && [1, 2, 3, 4, 5].filter((i) => out(sim, `fpFlow${i}`) > 0.2 * FEEDWATER.pumpFlow).length >= 4,
        auto: async (api) => {
          for (const l of [1, 2]) {
            const running = [1, 2, 3, 4].filter((i) => on(api.sim, `mcp${l}${i}`));
            for (const i of [1, 2, 3, 4]) if (running.length < 3 && !running.includes(i)) (running.push(i), await api.set(`mcp${l}${i}`, 1));
          }
          const feeding = [1, 2, 3, 4, 5].filter((i) => on(api.sim, `fp${i}`));
          for (const i of [1, 2, 3, 4, 5]) if (feeding.length < 4 && !feeding.includes(i)) (feeding.push(i), await api.set(`fp${i}`, 1));
        },
        timeout: 120,
      },
      raiseToFull(
        'Set the power setpoint to 100 % and wait for 3,200 MW',
        'On the way up the steam and the fuel temperature each take their share of reactivity again. At full power the two nearly cancel: more power makes more steam (which adds reactivity) and hotter fuel (which takes it away), with a little left on the safe side. Lower down, the steam wins.',
      ),
      {
        text: 'Speed the clock up and watch the xenon burn off, until it turns',
        detail: 'Twice the neutrons burn the xenon twice as fast, while the iodine it comes from is still that of half power. For some hours the xenon falls and rods go in to make up for it: the margin rises. Then the iodine catches up, and the xenon climbs for a day to the amount that belongs to full power.',
        done: (sim) => out(sim, 'neutronPower') > 0.985 && out(sim, 'xenonTrend') > XENON_TURNED,
        auto: (api) => api.pace(600),
        timeout: 10 * HOUR,
      },
    ],
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'shutdown',
    title: 'Emergency shutdown',
    description: 'AZ-5 from power, and what has to be looked after once the chain reaction has stopped: the heat that goes on being made, the steam it raises, and the water that has to replace it.',
    steps: [
      {
        text: 'Read “AZ-5 at first” on the Reactor panel before you press',
        detail:
          'It shows what the first 1.25 m of the rods’ travel will do to the reactivity as they stand. At full power, with thirty rods’ worth of absorber in the upper core, it is well below zero: the protection takes reactivity out from its first instant. Remember the figure when you meet this reactor at low power with nearly every rod withdrawn.',
        done: (sim) => out(sim, 'scramFirst') < 0 || out(sim, 'scram') > 0.5,
      },
      {
        text: 'Press AZ-5',
        detail: 'Every rod except the 24 shortened ones drives in at 0.4 m/s. Full insertion takes 18 seconds.',
        controls: ['az5'],
        done: (sim) => out(sim, 'scram') > 0.5,
        auto: (api) => api.trigger('az5'),
      },
      {
        text: 'Watch the fission power fall below 1 %',
        detail: 'It drops at once to the few percent that the delayed neutrons sustain and then dies away with them, the last group with a half-life of nearly a minute.',
        done: (sim) => out(sim, 'neutronPower') < 0.01,
        timeout: 120,
      },
      {
        text: 'Trip both turbines',
        detail: 'With no steam to drive them the generators would be turned by the grid. Their own protection takes them off after some seconds of that; a hand on the stop valves is quicker and kinder.',
        controls: ['tg7Stop', 'tg8Stop'],
        done: (sim) => !on(sim, 'tg7Stop') && !on(sim, 'tg8Stop'),
        auto: async (api) => {
          await api.set('tg7Stop', 0);
          await api.set('tg8Stop', 0);
        },
      },
      {
        text: 'Check the steam bypass is on AUTO and the drum pressure is held',
        detail:
          'The fuel goes on giving heat: nearly 7 % of full power at the moment of shutdown, 3 % after two minutes, 1.5 % after three quarters of an hour, from the decay of what fission left behind. It still boils water. With the turbines shut, the bypass valves (BRU-K) pass that steam to the condensers and hold the pressure a little above its normal value.',
        controls: ['bypassAuto'],
        done: (sim) => on(sim, 'bypassAuto') && out(sim, 'drumPressure1') > 6.2e6 && out(sim, 'drumPressure1') < 7.35e6,
        auto: async (api) => {
          await api.set('bypassAuto', 1);
        },
        timeout: 120,
      },
      {
        text: 'Go over to the start-up feed valves: main valves shut, regulators on the small ones',
        detail:
          'The feedwater wanted is now a few percent of what the main valves are made for, and they cannot regulate it: they stick, then overshoot. Each half has a small valve beside the main one for this. Take the regulator to MANUAL, shut the main valve, select START-UP and give the regulator back the level.',
        controls: ['feedAuto1', 'feedValve1', 'feedStartup1', 'feedAuto2', 'feedValve2', 'feedStartup2'],
        done: (sim) => [1, 2].every((n) => on(sim, `feedStartup${n}`) && on(sim, `feedAuto${n}`) && out(sim, `feedMain${n}`) < 0.02),
        auto: async (api) => {
          for (const n of [1, 2]) {
            await api.set(`feedAuto${n}`, 0);
            await api.set(`feedStartup${n}`, 0);
            await api.set(`feedValve${n}`, 0);
          }
          await api.until(() => [1, 2].every((n) => out(api.sim, `feedMain${n}`) < 0.02), 60);
          for (const n of [1, 2]) {
            await api.set(`feedStartup${n}`, 1);
            await api.set(`feedAuto${n}`, 1);
          }
        },
        timeout: 120,
      },
      {
        text: 'Wait for the regulators to bring the drum levels back to within 50 mm of normal',
        detail: 'The level fell when the boiling stopped: steam bubbles under the surface had been holding it up. The regulators now bring it back with the small valves, in a few minutes.',
        done: (sim) => Math.abs(out(sim, 'level1')) < 0.05 && Math.abs(out(sim, 'level2')) < 0.05,
        timeout: 1200,
      },
      {
        text: 'Reset the protection',
        detail: 'Its cause has gone and every rod is in, where a reset leaves them: nothing moves. What changes is that the protection is ready to act again, and on this bench that the clock can be hurried, which it never is while a protection is acting.',
        controls: ['reset'],
        done: (sim) => out(sim, 'scram') < 0.5,
        auto: (api) => api.trigger('reset'),
      },
      {
        text: 'Speed the clock up until the decay heat is under 1.5 % of full power: some three quarters of an hour',
        detail:
          'That is still close to 50 MW, and it falls ever more slowly: after a day about 0.5 %. It has to be carried away without a break, which is why the circulation pumps and the feedwater stay in service. Meanwhile the xenon is building up in the dark: in a few hours the reactor could not be started again for want of rods to pull, and would stay so for a day.',
        done: (sim) => out(sim, 'decayPower') < 0.015 * 3200 * MW,
        auto: (api) => api.pace(60),
        timeout: 3 * HOUR,
      },
    ],
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'pump-trip',
    title: 'Exercise: a circulation pump trips',
    description: 'Pump 12 is lost at full power. The protection runs the reactor back; you bring in the standby pump and take the power up again.',
    steps: [
      {
        text: 'The fault: circulation pump 12 trips',
        detail: 'Its motor protection opens the breaker. The pump does not stop at once: a flywheel of several tonnes keeps it turning for half a minute, so the flow sags instead of dropping.',
        done: (sim) => !on(sim, 'mcp12') || !!sim.faults.mcpTrip,
        auto: async (api) => {
          api.sim.setFault('mcpTrip', true);
          await api.wait(1);
        },
      },
      {
        text: 'Watch AZ-1 run the reactor back to 60 %',
        detail: 'Two pumps cannot cool a half of the core at full power. AZ-1 takes the setpoint down at 2 % a second; the regulators follow. Meanwhile the two pumps left each give more than before, through their own throttle valves and at less head.',
        done: (sim) => out(sim, 'neutronPower') < 0.63 && out(sim, 'setback') < 0.5,
        timeout: 180,
      },
      {
        text: 'Start the standby pump 14',
        detail: 'Three of a loop’s four pumps run; the fourth is there for this. It comes up to speed in some twenty seconds and takes its share when its check valve opens.',
        controls: ['mcp14'],
        done: (sim) => pumpRuns(sim, 14),
        auto: async (api) => {
          await api.set('mcp14', 1);
        },
        timeout: 120,
      },
      raiseToFull('Set the power setpoint back to 100 % and wait for 3,200 MW', 'With three pumps in each loop again, the reactor can go back to full power.'),
    ],
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'feed-pump-trip',
    title: 'Exercise: a feed pump trips',
    description: 'One of four running feed pumps is lost at full power. Nothing trips, but less water arrives than leaves as steam: you have some minutes.',
    steps: [
      {
        text: 'The fault: feed pump 2 trips',
        done: (sim) => !on(sim, 'fp2') || !!sim.faults.feedPumpTrip,
        auto: async (api) => {
          api.sim.setFault('feedPumpTrip', true);
          await api.wait(1);
        },
      },
      {
        text: 'See the feed valves go wide open and the drum levels start down',
        detail:
          'The regulators ask for more and get what three pumps can give: about 5,200 t/h against 5,700 t/h of steam. The difference comes out of the drums, some 40 mm of level a minute. At -600 mm the protection would run the reactor back to 60 %, where three pumps are enough.',
        done: (sim) => level(sim) < -0.02 && out(sim, 'feedMain1') > 0.9,
        timeout: 180,
      },
      {
        text: 'Start the standby feed pump 5',
        controls: ['fp5'],
        done: (sim) => out(sim, 'fpFlow5') > 0.3 * FEEDWATER.pumpFlow,
        auto: async (api) => {
          await api.set('fp5', 1);
        },
        timeout: 60,
      },
      {
        text: 'Watch the levels come back to within 30 mm of normal',
        detail: 'The regulators had wound their valves wide open; they now close them again as the levels recover, with some overshoot.',
        done: (sim) => Math.abs(out(sim, 'level1')) < 0.03 && Math.abs(out(sim, 'level2')) < 0.03 && out(sim, 'feedMain1') < 0.9,
        timeout: 900,
      },
    ],
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'turbine-back',
    title: 'Exercise: a turbine trips, and is brought back',
    description: 'Turbine 8 trips at full power. The reactor is run back to half power on the one machine left. Then: latch, run up, synchronise, and load again.',
    steps: [
      {
        text: 'The fault: turbine 8 trips',
        detail: 'Its stop valves shut in a quarter of a second. Half the steam the reactor is making has nowhere to go.',
        done: (sim) => !on(sim, 'tg8Stop'),
        auto: async (api) => {
          api.sim.setFault('turbineTrip', true);
          await api.wait(1);
        },
      },
      {
        text: 'Watch AZ-2 run the reactor back to 50 %, and the bypass take the surplus steam meanwhile',
        detail: 'The drum pressure rises until the bypass valves (BRU-K) open to the condensers, at 7.1 MPa. As the power comes down they close again, and turbine 7 is left with all the steam: full load.',
        done: (sim) => out(sim, 'neutronPower') < 0.53 && out(sim, 'setback') < 0.5,
        timeout: 180,
      },
      {
        text: 'Check generator 8 is off the grid and its sections are on the reserve supply',
        detail: 'A generator without steam is a motor: its reverse-power protection opens the breaker after eight seconds. Its two 6 kV sections, with a circulation pump of each loop on them, went over to the reserve transformer by themselves.',
        done: (sim) => !on(sim, 'tg8Breaker') && on(sim, 'src8RA') && on(sim, 'src8RB'),
        timeout: 60,
      },
      {
        text: 'Find and clear the cause of the trip',
        detail: 'On the bench: switch the fault off (Conditions). The machine has been coasting down meanwhile.',
        done: (sim) => !sim.faults.turbineTrip,
        auto: async (api) => {
          api.sim.setFault('turbineTrip', false);
          await api.wait(1);
        },
      },
      {
        text: 'Latch the stop valves of turbine 8 and let the governor bring it to 3,000 rpm',
        detail: 'Off the grid the governor holds speed: it opens the valves just enough to turn the machine against its own losses, a few percent of full steam.',
        controls: ['tg8Stop', 'tg8Speed'],
        done: (sim) => on(sim, 'tg8Stop') && Math.abs(rpm(sim, 8) - 3000) < 6,
        auto: async (api) => {
          await api.set('tg8Stop', 1);
        },
        timeout: 600,
      },
      {
        text: 'Close the generator breaker',
        detail: 'It closes only with the field on and the machine within 0.4 % of the grid’s speed. Once closed, the grid holds the speed and the governor’s job becomes load.',
        controls: ['tg8Breaker', 'tg8Field'],
        done: (sim) => on(sim, 'tg8Breaker'),
        auto: async (api) => {
          await api.set('tg8Field', 1);
          await api.set('tg8Breaker', 1);
        },
      },
      {
        text: 'Put the sections of generator 8 back on their own supply',
        controls: ['src8RA', 'src8RB'],
        done: (sim) => !on(sim, 'src8RA') && !on(sim, 'src8RB'),
        auto: async (api) => {
          await api.set('src8RA', 0);
          await api.set('src8RB', 0);
        },
      },
      {
        text: 'Check the governor of turbine 8 is on PRESSURE with its load setting at 100 %',
        detail: 'Both machines then follow the one pressure regulator and share the steam.',
        controls: ['tg8Pressure', 'tg8Load'],
        done: (sim) => on(sim, 'tg8Pressure') && inp(sim, 'tg8Load') > 0.95,
        auto: async (api) => {
          await api.set('tg8Pressure', 1);
          await api.set('tg8Load', 1);
        },
      },
      raiseToFull('Set the power setpoint back to 100 % and wait for 3,200 MW', 'The steam now has two turbines to go to again.'),
      {
        text: 'Check both generators are carrying about 500 MW',
        done: (sim) => out(sim, 'tg7Output') > 450 * MW && out(sim, 'tg8Output') > 450 * MW,
        timeout: 300,
      },
    ],
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'rundown',
    title: 'Experiment: generator rundown',
    description:
      'What the test of 26 April 1986 set out to measure: for how long a generator that has lost its steam, coasting down on the energy of its rotor, can keep circulation pumps going. Here at full power, with every protection in and the grid at hand.',
    steps: [
      {
        text: 'Start the standby circulation pumps 14 and 24',
        detail: 'As in the test, all eight pumps run: four will stay on the grid’s supply, and four (13, 14, 23, 24) hang on the two sections of generator 8.',
        controls: ['mcp14', 'mcp24'],
        done: (sim) => pumpRuns(sim, 14) && pumpRuns(sim, 24),
        auto: async (api) => {
          await api.set('mcp14', 1);
          await api.set('mcp24', 1);
        },
        timeout: 120,
      },
      {
        text: 'Switch off the automatic transfer of generator 8’s sections',
        detail: 'Normally they would go over to the reserve transformer the moment the generator left the grid. For the test they must stay with it.',
        controls: ['transfer8'],
        done: (sim) => !on(sim, 'transfer8'),
        auto: async (api) => {
          await api.set('transfer8', 0);
        },
      },
      {
        text: 'Trip turbine 8 and open its generator breaker, leaving the field on',
        detail: 'The generator is now alone with its own sections, and nothing drives it. The reactor is run back to 50 % by AZ-2, since one of two turbines is gone.',
        controls: ['tg8Stop', 'tg8Breaker', 'tg8Field'],
        done: (sim) => !on(sim, 'tg8Stop') && !on(sim, 'tg8Breaker') && on(sim, 'tg8Field'),
        auto: async (api) => {
          await api.set('tg8Field', 1);
          api.sim.setInput('tg8Stop', 0);
          await api.set('tg8Breaker', 0);
        },
      },
      {
        text: 'Watch the frequency of sections 8RA and 8RB fall to 40 Hz, and the four pumps slow with it',
        detail:
          'The rotor gives up its energy to the pumps; voltage is held, frequency is not. In half a minute it is down by a fifth and the four pumps with it, while the core flow has lost a tenth. In 1986 that was the whole experiment. What made it fatal was the state the reactor had been brought into before it began.',
        done: (sim) => out(sim, 'tg8Frequency') < 40,
        timeout: 120,
      },
      {
        text: 'Give the sections back to the grid: automatic transfer on',
        controls: ['transfer8'],
        done: (sim) => on(sim, 'transfer8') && out(sim, 'bus8RA') > 49 && out(sim, 'bus8RB') > 49,
        auto: async (api) => {
          await api.set('transfer8', 1);
        },
        timeout: 30,
      },
      {
        text: 'Check the four pumps are back at speed and the reactor has settled at 50 %',
        detail: 'As the pumps pick up, the extra water takes reactivity out again and the power dips below the setpoint before the regulators have it back.',
        done: (sim) => [13, 14, 23, 24].every((n) => pumpRuns(sim, n)) && out(sim, 'scram') < 0.5 && out(sim, 'setback') < 0.5 && steady(sim, 0.02),
        timeout: 300,
      },
    ],
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'steam-effect',
    title: 'Experiment: steam and reactivity',
    description:
      'Change the amount of steam in the core without touching the rods, and see which way the reactor answers. Open the overlay’s Reactivity tab first. In this reactor water absorbs neutrons and graphite does the moderating, so replacing water by steam adds reactivity: the positive void effect.',
    steps: [
      regulatorsInCharge,
      {
        text: 'Start the standby circulation pumps 14 and 24',
        detail: 'Eight pumps instead of six push a tenth more water through the channels. The same heat then boils a smaller share of it.',
        controls: ['mcp14', 'mcp24'],
        done: (sim) => pumpRuns(sim, 14) && pumpRuns(sim, 24),
        auto: async (api) => {
          await api.set('mcp14', 1);
          await api.set('mcp24', 1);
        },
        timeout: 120,
      },
      {
        text: 'Watch the steam’s share of the reactivity fall, and the regulators pull rods to hold the power',
        detail:
          'Less steam means more water in the core, and water absorbs neutrons: the power sags until the regulators have withdrawn rods to make up for it. Read off both in the reactivity balance. More flow, less reactivity: remember it the other way round.',
        done: (sim) => pumpRuns(sim, 14) && pumpRuns(sim, 24) && steady(sim, 0.004),
        auto: (api) => api.wait(40),
        timeout: 300,
      },
      {
        text: 'Stop pumps 14 and 24 again',
        detail: 'They coast down on their flywheels, and their check valves shut when they can no longer hold the pressure of the others.',
        controls: ['mcp14', 'mcp24'],
        done: (sim) => !on(sim, 'mcp14') && !on(sim, 'mcp24'),
        auto: async (api) => {
          await api.set('mcp14', 0);
          await api.set('mcp24', 0);
        },
      },
      {
        text: 'Watch the opposite: less water, more steam, more reactivity, and rods going in',
        detail:
          'This is the direction that matters. Whatever takes flow away or brings the water nearer to boiling adds reactivity, and the more so the lower the power, where the fuel temperature gives little help. At full power the hotter fuel (the Doppler effect) outweighs the steam; below about a fifth of full power it no longer does.',
        done: (sim) => out(sim, 'mcpSpeed14') < 0.6 * PUMPS.speed && out(sim, 'mcpSpeed24') < 0.6 * PUMPS.speed && steady(sim, 0.004),
        auto: (api) => api.wait(40),
        timeout: 300,
      },
      {
        text: 'Now lower the drum pressure setpoint by 0.3 MPa',
        detail: 'The turbines open their valves to bring the pressure down. Water all along the channels, and in the drums, is suddenly hotter than its new boiling point, and some of it flashes into steam.',
        controls: ['pressureSet'],
        done: (sim) => inp(sim, 'pressureSet') <= CIRCUIT.drumPressure - 0.29e6,
        auto: async (api) => {
          await api.set('pressureSet', CIRCUIT.drumPressure - 0.3e6);
        },
      },
      {
        text: 'Watch the pressure fall and the steam’s share rise again, by less this time',
        detail: 'Falling pressure makes steam as surely as falling flow does, only less of it here: half a minute of it is worth a few hundredths of a beta, which the regulators take back with their rods.',
        done: (sim) => out(sim, 'drumPressure1') < CIRCUIT.drumPressure - 0.25e6,
        timeout: 600,
      },
      {
        text: 'Put the setpoint back to its normal value and wait for the pressure',
        controls: ['pressureSet'],
        done: (sim) => inp(sim, 'pressureSet') >= CIRCUIT.drumPressure - 0.01e6 && out(sim, 'drumPressure1') > CIRCUIT.drumPressure - 0.05e6 && steady(sim, 0.01),
        auto: async (api) => {
          await api.set('pressureSet', CIRCUIT.drumPressure);
          await api.wait(60);
        },
        timeout: 600,
      },
    ],
  },
];
