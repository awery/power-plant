import type { Checklist, PlantDefinition, PlantSim, Scenario } from '../../core/types';
import { HEATER_POWER, INPUT_DEFAULTS, RELIEF_PRESSURE, type TestRigSim } from './sim';

/**
 * The test rig as the bench sees it: everything on screen is generated from
 * what is declared here.
 */

const o = (s: PlantSim) => s.outputs;
const i = (s: PlantSim) => s.inputs;
const d = INPUT_DEFAULTS;

const raise: Checklist = {
  id: 'raise',
  title: 'Raise steam',
  description: 'From an empty, cold vessel to steam at five bar.',
  steps: [
    {
      text: 'Feed pump ON until the vessel is half full',
      detail: 'The element must be under water before it is switched on.',
      controls: ['feed'],
      done: (s) => o(s).level >= 0.5,
      timeout: 900,
      auto: async (api) => {
        await api.set('feed', 1);
        api.pace(60);
        await api.until(() => o(api.sim).level >= 0.5, 900);
        await api.set('feed', 0);
      },
    },
    {
      text: 'Heater to full',
      detail: `Sixty kilowatts take about an hour to bring two hundred litres to the boil and on to five bar: let the clock run.`,
      controls: ['heater'],
      done: (s) => i(s).heater > 0.95 || o(s).pressure > 5e5,
      auto: (api) => api.set('heater', 1),
    },
    {
      text: 'Wait for five bar',
      controls: [],
      done: (s) => o(s).pressure >= 5e5,
      timeout: 4 * 3600,
      auto: async (api) => {
        api.pace(600);
        await api.until(() => o(api.sim).pressure >= 5e5, 4 * 3600);
        api.pace(1);
      },
    },
    {
      text: 'Open the steam valve a quarter',
      detail: 'Steam leaves, and takes its heat with it: the pressure settles where what the element gives equals what the steam carries off.',
      controls: ['valve'],
      done: (s) => i(s).valve >= 0.2,
      auto: (api) => api.set('valve', 0.25, 4),
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shut down',
  description: 'Heater off, and the steam let out.',
  steps: [
    { text: 'Heater OFF', controls: ['heater'], done: (s) => i(s).heater < 0.02, auto: (api) => api.set('heater', 0) },
    {
      text: 'Steam valve fully open until the pressure is gone',
      controls: ['valve'],
      done: (s) => o(s).pressure < 0.2e5,
      timeout: 3600,
      auto: async (api) => {
        await api.set('valve', 1, 3);
        api.pace(60);
        await api.until(() => o(api.sim).pressure < 0.2e5, 3600);
      },
    },
  ],
};

const boilDry: Scenario = {
  id: 'boil-dry',
  title: 'The boiler that was left alone',
  description: 'A steaming boiler, a feed pump that has failed, and nobody watching the level.',
  chapters: [
    {
      id: 'steaming',
      title: 'Steaming, feed pump failed',
      opens: '09:00',
      description: 'The rig steams at half power with its valve a quarter open. The feed pump no longer delivers.',
      enter: (sim) => {
        const rig = sim as TestRigSim;
        rig.setInitialCondition('steaming');
        rig.setFault('feed', true);
        rig.epoch = Date.UTC(1975, 0, 1, 9, 0, 0);
      },
      steps: [
        {
          at: '09:00',
          text: 'The operator turns the heater up and leaves',
          detail: 'More heat, more steam, and nothing coming in to replace it.',
          controls: ['heater'],
          done: (s) => i(s).heater > 0.95,
          auto: (api) => api.set('heater', 1),
        },
        {
          text: 'The level falls',
          done: (s) => o(s).level < 0.2,
          timeout: 6 * 3600,
          auto: async (api) => {
            api.pace(600);
            await api.until(() => o(api.sim).level < 0.2, 6 * 3600);
          },
        },
      ],
    },
    {
      id: 'dry',
      title: 'The element comes out of the water',
      opens: 'later',
      description: 'Nothing is done, and the water goes on boiling away.',
      enter: (sim) => {
        const rig = sim as TestRigSim;
        rig.setInitialCondition('steaming');
        rig.setFault('feed', true);
        rig.setInput('heater', 1);
        rig.water = 60;
        rig.epoch = Date.UTC(1975, 0, 1, 11, 30, 0);
      },
      steps: [
        {
          text: 'The element burns out',
          done: (s) => o(s).dry > 0.5,
          timeout: 6 * 3600,
          auto: async (api) => {
            api.pace(600);
            await api.until(() => o(api.sim).dry > 0.5, 6 * 3600);
          },
        },
      ],
    },
  ],
  ended: (s) => o(s).dry > 0.5,
  epilogue: [{ heading: 'Afterwards', text: 'A new element, and a level alarm.' }],
  sources: ['None: this scenario is here to try the bench out.'],
};

export const testRig: PlantDefinition = {
  id: 'test-rig',
  name: 'Electric boiler (test rig)',
  category: 'test',
  summary: 'A vessel, a heating element, a feed pump and a steam valve. Small enough to see the whole of, and what the bench itself is tried out on.',
  specs: [
    { label: 'Vessel', value: '400 litres, relief valve at 10 bar' },
    { label: 'Heater', value: `${HEATER_POWER / 1000} kW electric` },
  ],
  status: 'available',
  hidden: true,
  panels: [
    { id: 'boiler', label: 'Boiler' },
    { id: 'steam', label: 'Steam' },
  ],
  controlGroups: [
    { id: 'water', label: 'Water', dock: 'main', panel: 'boiler' },
    { id: 'heat', label: 'Heat', dock: 'main', panel: 'boiler' },
    { id: 'steam', label: 'Steam', dock: 'main', panel: 'steam' },
    { id: 'room', label: 'Conditions', dock: 'environment' },
  ],
  controls: [
    { id: 'feed', label: 'Feed pump', kind: 'toggle', group: 'water', default: d.feed, states: ['OFF', 'ON'], hint: 'Pumps cold water into the vessel.' },
    { id: 'drain', label: 'Drain', kind: 'guarded', group: 'water', default: 0, hint: 'Empties the vessel at once.' },
    { id: 'heater', label: 'Heater', kind: 'lever', group: 'heat', default: d.heater, min: 0, max: 1, step: 0.05, color: '#c0392f', ends: ['FULL', 'OFF'], quantity: 'percent', hint: 'Power of the electric element.' },
    { id: 'valve', label: 'Steam valve', kind: 'slider', group: 'steam', default: d.valve, min: 0, max: 1, step: 0.01, quantity: 'percent', hint: 'How far the steam valve is open.' },
    { id: 'room', label: 'Room temperature', kind: 'slider', group: 'room', default: d.room, min: 0, max: 40, step: 1, quantity: 'temperature' },
  ],
  gaugeGroups: [
    { id: 'main', label: 'Boiler' },
    { id: 'more', label: '', columns: 3 },
  ],
  gauges: [
    { id: 'pressure', label: 'Pressure', kind: 'dial', source: 'pressure', quantity: 'pressure', min: 0, max: 12e5, size: 'large', group: 'main', decimals: 2, redline: RELIEF_PRESSURE, ranges: [{ from: 9e5, to: 12e5, status: 'critical' }] },
    { id: 'temp', label: 'Water', kind: 'dial', source: 'temp', quantity: 'temperature', min: 0, max: 200, size: 'large', group: 'main' },
    { id: 'level', label: 'Level', kind: 'readout', source: 'level', quantity: 'percent', min: 0, max: 1, group: 'more' },
    { id: 'steam', label: 'Steam', kind: 'readout', source: 'steamFlow', quantity: 'massFlow', min: 0, max: 0.1, group: 'more', decimals: 3 },
    { id: 'heat', label: 'Heat', kind: 'readout', source: 'heat', quantity: 'power', min: 0, max: HEATER_POWER, group: 'more' },
  ],
  annunciators: [
    { id: 'relief', label: 'RELIEF VALVE', level: 'alert', hint: 'The relief valve has lifted.', active: (out) => out.relief > 0.5 },
    { id: 'low', label: 'LOW LEVEL', level: 'warn', hint: 'Less than a fifth of the vessel is full.', active: (out) => out.level < 0.2 && out.water > 0 },
    { id: 'dry', label: 'ELEMENT BURNED OUT', level: 'alert', hint: 'The element ran uncovered.', active: (out) => out.dry > 0.5 },
  ],
  faults: [
    { id: 'feed', label: 'Feed pump failed', description: 'The pump runs but delivers nothing.', symptoms: 'The level no longer rises with the pump on.' },
    { id: 'heater', label: 'Heater failed', description: 'The element is open circuit.', symptoms: 'No heat, whatever the lever says; pressure and temperature fall away.' },
  ],
  checklists: [raise, shutdown],
  initialConditions: [
    { id: 'cold', label: 'Cold and empty', description: 'An empty vessel at room temperature.' },
    { id: 'steaming', label: 'Steaming', description: 'Six tenths full, at about four bar, heater at half power and the valve a quarter open.' },
  ],
  scenarios: [boilDry],
  quick: { start: 'raise', stop: 'shutdown', running: (s) => s.outputs.steaming > 0.5 },
  create: async (ctx) => (await import('./create')).createTestRig(ctx),
};
