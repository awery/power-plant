// The RBMK-1000's console and instruments, as data: the bench builds every control, gauge and
// warning light on screen from what is listed here. Ids of controls are the simulation's inputs
// (inputs.ts); sources of gauges are its outputs (sim.ts, publish).

import type { AnnunciatorSpec, ConsolePanelSpec, ControlGroupSpec, ControlSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { FEED_PUMP_IDS, INPUT_DEFAULTS, MCP_IDS } from './inputs';
import { CIRCUIT, CORE, DRUMS, ELECTRICAL, MARGIN_PRINTOUT, MODIFICATIONS, PUMPS, STEAM, TURBINE } from './params';
import { PERIOD_STEADY } from './period';

const d = INPUT_DEFAULTS;
const rpm = (v: number): string => `${Math.round((v * 30) / Math.PI)} rpm`;

export const PANELS: ConsolePanelSpec[] = [
  { id: 'reactor', label: 'Reactor' },
  { id: 'circulation', label: 'Circulation' },
  { id: 'feedwater', label: 'Feedwater' },
  { id: 'steam', label: 'Steam and turbines' },
  { id: 'electrical', label: 'Electrical' },
  { id: 'protection', label: 'Protection' },
];

export const CONTROL_GROUPS: ControlGroupSpec[] = [
  { id: 'regulation', label: 'Power regulation', dock: 'main', panel: 'reactor' },
  { id: 'rods', label: 'Rods', dock: 'main', panel: 'reactor' },
  { id: 'emergency', label: 'Emergency protection', dock: 'main', panel: 'reactor' },
  { id: 'computer', label: 'Unit computer', dock: 'main', panel: 'reactor' },
  { id: 'pumps1', label: 'Loop 1 (left half) pumps', dock: 'main', panel: 'circulation' },
  { id: 'pumps2', label: 'Loop 2 (right half) pumps', dock: 'main', panel: 'circulation' },
  { id: 'throttles1', label: 'Loop 1 throttle valves', dock: 'main', panel: 'circulation' },
  { id: 'throttles2', label: 'Loop 2 throttle valves', dock: 'main', panel: 'circulation' },
  { id: 'feedpumps', label: 'Feed pumps', dock: 'main', panel: 'feedwater' },
  { id: 'drum1', label: 'Loop 1 drum level', dock: 'main', panel: 'feedwater' },
  { id: 'drum2', label: 'Loop 2 drum level', dock: 'main', panel: 'feedwater' },
  { id: 'pressure', label: 'Steam pressure', dock: 'main', panel: 'steam' },
  { id: 'tg7', label: 'Turbogenerator 7', dock: 'main', panel: 'steam' },
  { id: 'tg8', label: 'Turbogenerator 8', dock: 'main', panel: 'steam' },
  { id: 'sections', label: '6 kV sections', dock: 'main', panel: 'electrical' },
  { id: 'keys', label: 'Protection keys', dock: 'main', panel: 'protection' },
  { id: 'surroundings', label: 'Surroundings', dock: 'environment' },
  { id: 'instruments', label: 'What the operator is shown', dock: 'environment' },
  { id: 'modifications', label: 'Changes made after 1986', dock: 'environment' },
];

const pumpControls = (): ControlSpec[] =>
  MCP_IDS.flatMap((n): ControlSpec[] => {
    const loop = Math.floor(n / 10);
    const section = ELECTRICAL.buses[ELECTRICAL.pumpBus[n]!]!;
    return [
      {
        id: `mcp${n}`,
        label: `MCP ${n}`,
        kind: 'toggle',
        group: `pumps${loop}`,
        default: d[`mcp${n}`]!,
        states: ['OFF', 'ON'],
        hint: `Main circulation pump ${n}, supplied from 6 kV section ${section}. Three of a loop's four run at power; the fourth stands by.`,
      },
      {
        id: `throttle${n}`,
        label: `Throttle ${n}`,
        kind: 'slider',
        group: `throttles${loop}`,
        default: d[`throttle${n}`]!,
        min: 0.1,
        max: 1,
        step: 0.01,
        quantity: 'percent',
        hint: `Throttle-regulating valve on the delivery of pump ${n}: sets how much the pump gives.`,
      },
    ];
  });

const feedPumpControls = (): ControlSpec[] =>
  FEED_PUMP_IDS.map((n): ControlSpec => ({
    id: `fp${n}`,
    label: `Feed pump ${n}`,
    kind: 'toggle',
    group: 'feedpumps',
    default: d[`fp${n}`]!,
    states: ['OFF', 'ON'],
    hint: `Electric feed pump ${n}, on section ${ELECTRICAL.buses[ELECTRICAL.feedPumpBus[n - 1]!]}. Four carry full power; the fifth stands by.`,
  }));

const drumControls = (n: number): ControlSpec[] => [
  { id: `feedAuto${n}`, label: 'Level regulator', kind: 'toggle', group: `drum${n}`, default: d[`feedAuto${n}`]!, states: ['MANUAL', 'AUTO'], hint: 'On AUTO the regulator moves the feedwater valve to hold the level, from level, steam flow and feed flow together.' },
  { id: `levelSet${n}`, label: 'Level setpoint', kind: 'slider', group: `drum${n}`, default: d[`levelSet${n}`]!, min: -0.4, max: 0.2, step: 0.01, quantity: 'level', hint: 'Level the regulator holds, against the gauge zero.' },
  { id: `feedStartup${n}`, label: 'Valve in use', kind: 'toggle', group: `drum${n}`, default: d[`feedStartup${n}`]!, states: ['MAIN', 'START-UP'], hint: 'The main valve cannot regulate small flows: at low power the feed goes through the small start-up valve.' },
  { id: `feedValve${n}`, label: 'Valve (manual)', kind: 'slider', group: `drum${n}`, default: d[`feedValve${n}`]!, min: 0, max: 1, step: 0.01, quantity: 'percent', hint: 'Opening asked of the valve in use when the regulator is on MANUAL; on AUTO it shows what the regulator asks.' },
];

const turbineControls = (n: 7 | 8): ControlSpec[] => {
  const tg = `tg${n}`;
  return [
    { id: `${tg}Stop`, label: 'Stop valves', kind: 'toggle', group: tg, default: d[`${tg}Stop`]!, states: ['TRIPPED', 'LATCHED'], hint: 'Latched, the stop valves are open and the governor has the steam. Tripping shuts them in a fraction of a second.' },
    { id: `${tg}Breaker`, label: 'Generator breaker', kind: 'toggle', group: tg, default: d[`${tg}Breaker`]!, states: ['OPEN', 'CLOSED'], hint: 'Closes only with the machine at the speed of the grid and its field on.' },
    { id: `${tg}Field`, label: 'Field', kind: 'toggle', group: tg, default: d[`${tg}Field`]!, states: ['OFF', 'ON'], hint: 'Excitation. A generator cut off from the grid with its field on goes on feeding its own sections as it runs down.' },
    { id: `${tg}Pressure`, label: 'Governor holds', kind: 'toggle', group: tg, default: d[`${tg}Pressure`]!, states: ['LOAD', 'PRESSURE'], hint: 'PRESSURE: the turbine takes whatever steam keeps the drum pressure at its setpoint (the reactor leads). LOAD: the valves stay at the load setting.' },
    { id: `${tg}Load`, label: 'Load setting', kind: 'slider', group: tg, default: d[`${tg}Load`]!, min: 0, max: 1, step: 0.01, quantity: 'percent', hint: 'Governor valve opening on LOAD, and the most the pressure regulator may ask for.' },
    { id: `${tg}Speed`, label: 'Speed setting', kind: 'slider', group: tg, default: d[`${tg}Speed`]!, min: 0, max: 1.06 * TURBINE.speed, step: TURBINE.speed / 600, format: (v) => rpm(v), hint: 'Speed the governor holds while the generator is off the grid.' },
  ];
};

export const CONTROLS: ControlSpec[] = [
  // --- reactor
  {
    id: 'regulator',
    label: 'Regulator in charge',
    kind: 'selector',
    group: 'regulation',
    default: d.regulator!,
    options: [
      { value: 0, label: 'MANUAL' },
      { value: 1, label: 'LAR' },
      { value: 2, label: 'AR-1' },
      { value: 3, label: 'AR-2' },
      { value: 4, label: 'AR-3' },
    ],
    hint: 'LAR: twelve local regulators, one rod each, hold the power of their own zones and the total with it; the normal mode at power. AR-1, AR-2, AR-3: one group of four rods holds the total only, and the shape is left to the operator. MANUAL: nobody holds anything.',
  },
  { id: 'demand', label: 'Power setpoint', kind: 'slider', group: 'regulation', default: d.demand!, min: 0, max: 1.05, step: 0.005, quantity: 'percent', decimals: 1, hint: 'Power asked of the regulator, as a share of 3,200 MW. The setpoint moves towards it at half a percent a second.' },
  { id: 'assist', label: 'Rod operator', kind: 'toggle', group: 'rods', default: d.assist!, states: ['YOU', 'AUTO'], hint: 'AUTO: the manual rods are moved for you, the way the reactor operator did it, to keep the regulators in the middle of their travel and the power evenly spread. YOU: pick rods on the core map and drive them yourself.' },
  {
    id: 'rodDrive',
    label: 'Selected rods',
    kind: 'selector',
    group: 'rods',
    default: 0,
    options: [
      { value: -1, label: 'OUT' },
      { value: 0, label: 'STOP' },
      { value: 1, label: 'IN' },
    ],
    hint: 'Drives the rods picked on the core map, at 0.4 m/s. Up to four were moved at once.',
  },
  { id: 'az5', label: 'AZ-5', kind: 'guarded', group: 'emergency', default: 0, hint: 'Emergency protection: every rod except the shortened ones drives into the core. Full insertion takes 18 to 20 seconds.' },
  { id: 'reset', label: 'Reset protection', kind: 'action', group: 'emergency', default: 0, hint: 'Clears the protection once its cause has gone. The rods stay where they are.' },
  {
    id: 'printMargin',
    label: 'Calculate margin',
    kind: 'action',
    group: 'computer',
    default: 0,
    hint: `Asks the unit's computer for the operating reactivity margin, as in 1986: it goes through the rod positions and flux readings and gives its figure about ${Math.round(MARGIN_PRINTOUT / 60)} minutes later, for the core as it was when asked. Only needed when the margin is not shown live (Conditions).`,
  },

  // --- circulation, feedwater
  ...pumpControls(),
  ...feedPumpControls(),
  ...drumControls(1),
  ...drumControls(2),

  // --- steam
  { id: 'pressureSet', label: 'Drum pressure setpoint', kind: 'slider', group: 'pressure', default: d.pressureSet!, min: 5.5e6, max: 7.2e6, step: 0.01e6, quantity: 'pressure', hint: 'Pressure the turbines hold in the drum separators.' },
  { id: 'bypassAuto', label: 'Bypass to condensers', kind: 'toggle', group: 'pressure', default: d.bypassAuto!, states: ['MANUAL', 'AUTO'], hint: 'BRU-K: steam past the turbines, straight to the condensers. On AUTO the valves open above the pressure set below.' },
  { id: 'bypassSet', label: 'Bypass opens above', kind: 'slider', group: 'pressure', default: d.bypassSet!, min: 5.5e6, max: 7.3e6, step: 0.01e6, quantity: 'pressure', hint: `Pressure above which the bypass valves open on AUTO: ${(STEAM.bypassOpens / 1e6).toFixed(2)} MPa in normal running, a little above what the turbines hold. With no turbine taking steam, this is what holds the pressure.` },
  { id: 'bypassManual', label: 'Bypass (manual)', kind: 'slider', group: 'pressure', default: d.bypassManual!, min: 0, max: 1, step: 0.01, quantity: 'percent', hint: 'Opening of the bypass valves when they are on MANUAL.' },
  ...turbineControls(7),
  ...turbineControls(8),

  // --- electrical
  ...ELECTRICAL.buses.flatMap((name): ControlSpec[] => [
    { id: `src${name}`, label: `Section ${name}`, kind: 'toggle', group: 'sections', default: d[`src${name}`]!, states: ['UNIT', 'RESERVE'], hint: `Where 6 kV section ${name} takes its supply: from its own generator's side, or from the reserve transformer.` },
  ]),
  { id: 'transfer7', label: 'Auto-transfer, TG 7 sections', kind: 'toggle', group: 'sections', default: d.transfer7!, states: ['OFF', 'ON'], hint: 'On, the sections of generator 7 go over to the reserve supply by themselves when it leaves the grid. Off, they stay with the generator as it runs down.' },
  { id: 'transfer8', label: 'Auto-transfer, TG 8 sections', kind: 'toggle', group: 'sections', default: d.transfer8!, states: ['OFF', 'ON'], hint: 'On, the sections of generator 8 go over to the reserve supply by themselves when it leaves the grid. Off, they stay with the generator as it runs down: the arrangement of the test of 26 April 1986.' },

  // --- protection keys
  { id: 'keyLowLevel', label: 'Drum level -600 mm', kind: 'toggle', group: 'keys', default: d.keyLowLevel!, states: ['OUT', 'IN'], hint: 'Switches in the emergency protection on a drum level of -600 mm, meant for running at low power. (At high power the same level runs the reactor back to 60 %.)' },
  { id: 'bypassLevel', label: 'Drum level protections', kind: 'toggle', group: 'keys', default: d.bypassLevel!, states: ['IN', 'BLOCKED'], hint: 'Takes out every protection on drum level, low and high.' },
  { id: 'bypassPressure', label: 'Drum pressure protection', kind: 'toggle', group: 'keys', default: d.bypassPressure!, states: ['IN', 'BLOCKED'], hint: 'Takes out the protection on high drum pressure.' },
  { id: 'bypassFeed', label: 'Feedwater flow protection', kind: 'toggle', group: 'keys', default: d.bypassFeed!, states: ['IN', 'BLOCKED'], hint: 'Takes out the protection on loss of feedwater flow.' },
  { id: 'bypassPumps', label: 'Circulation pump protection', kind: 'toggle', group: 'keys', default: d.bypassPumps!, states: ['IN', 'BLOCKED'], hint: 'Takes out the protection on the loss of two circulation pumps of a loop.' },
  { id: 'bypassTurbines', label: 'Two-turbine trip protection', kind: 'toggle', group: 'keys', default: d.bypassTurbines!, states: ['IN', 'BLOCKED'], hint: 'Takes out the protection that shuts the reactor down when both turbines are tripped. On 26 April 1986 it was blocked so that the rundown test could be repeated.' },
  { id: 'lowPressureTrip', label: 'Turbine trip on low pressure', kind: 'slider', group: 'keys', default: d.lowPressureTrip!, min: 4.5e6, max: 6e6, step: 0.01e6, quantity: 'pressure', hint: 'Drum pressure below which a turbine trips. It was lowered during the night of the accident to keep the turbine in.' },

  // --- surroundings
  { id: 'grid', label: 'Grid', kind: 'toggle', group: 'surroundings', default: d.grid!, states: ['LOST', 'AVAILABLE'], hint: 'The 750 kV and 330 kV grid: what the generators feed and the reserve transformer draws from.' },
  { id: 'coolingWater', label: 'Cooling water', kind: 'slider', group: 'surroundings', default: d.coolingWater!, min: 2, max: 32, step: 1, quantity: 'temperature', hint: 'Temperature of the pond water that cools the condensers.' },

  // --- the plant as it was, or as it was changed
  {
    id: 'liveMargin',
    label: 'Reactivity margin',
    kind: 'toggle',
    group: 'instruments',
    default: d.liveMargin!,
    states: ['AS IN 1986', 'LIVE'],
    hint: 'LIVE: the margin is shown as it is at every moment, which no operator of 1986 had (a display of it was among the changes made afterwards). AS IN 1986: the figure has to be asked of the unit’s computer (Reactor panel) and comes minutes late; between two calculations the instruments show the last one.',
  },
  {
    id: 'modRods',
    label: 'Rods',
    kind: 'toggle',
    group: 'modifications',
    default: d.modRods!,
    states: ['AS BUILT', 'REDESIGNED'],
    hint: 'AS BUILT: a withdrawn rod leaves 1.25 m of water under its graphite displacer, and its first movement into the core replaces that water by graphite. REDESIGNED: the displacer reaches the bottom of the core and no water is left to displace. The core is kept as critical as it was when the rods are exchanged, but its power sits elsewhere along the height at once: under power the exchange is a jolt, and at full power the way back to the rods of 1986 can end with the protection shutting the reactor down.',
  },
  {
    id: 'modFast',
    label: 'Emergency insertion',
    kind: 'toggle',
    group: 'modifications',
    default: d.modFast!,
    states: ['18 s', 'FAST'],
    hint: `FAST: on AZ-5 every rod is in within ${MODIFICATIONS.scramTime} s instead of 18, and the 24 emergency rods within ${MODIFICATIONS.fastScramTime} s (the fast-acting emergency protection fitted from 1987).`,
  },
  {
    id: 'modShort',
    label: 'Shortened rods on AZ-5',
    kind: 'toggle',
    group: 'modifications',
    default: d.modShort!,
    states: ['STAY', 'GO IN'],
    hint: 'The 24 shortened rods enter from below, where the others arrive last. In 1986 the emergency protection did not move them.',
  },
];

export const GAUGE_GROUPS: GaugeGroupSpec[] = [
  { id: 'reactor', label: 'Reactor' },
  { id: 'reactor2', label: '', columns: 3 },
  { id: 'circuit', label: 'Circulation and drums' },
  { id: 'circuit2', label: '', columns: 3 },
  { id: 'pumps', label: '', columns: 1 },
  { id: 'steam', label: 'Steam and turbines' },
  { id: 'steam2', label: '', columns: 3 },
  { id: 'electrical', label: 'Electrical', columns: 3 },
  { id: 'sections', label: '', columns: 1 },
];

const MW = 1e6;
const levelRanges = [
  { from: -1.4, to: DRUMS.lowLevelTrip2, status: 'critical' as const },
  { from: DRUMS.lowLevelTrip2, to: DRUMS.lowLevelTrip, status: 'warning' as const },
  { from: DRUMS.highLevelTrip, to: 0.5, status: 'critical' as const },
];

/** How old the margin shown is, as the console writes it. */
export function marginAgeText(age: number): string {
  if (!(age >= 30)) return 'now';
  return age < 5400 ? `${Math.round(age / 60)} min old` : `${(age / 3600).toFixed(1)} h old`;
}

/** A period as the console writes it. */
export function periodText(period: number): string {
  const size = Math.abs(period);
  if (!(size < PERIOD_STEADY)) return 'steady';
  return `${period > 0 ? '+' : '−'}${size.toFixed(size < 10 ? 1 : 0)} s`;
}

export const GAUGES: GaugeSpec[] = [
  // --- reactor
  { id: 'power', label: 'Thermal power', kind: 'dial', source: 'power', quantity: 'megawatt', min: 0, max: 4000 * MW, size: 'large', group: 'reactor', redline: 1.1 * CORE.thermalPower, ranges: [{ from: 1.02 * CORE.thermalPower, to: 4000 * MW, status: 'warning' }], note: 'Heat reaching the coolant: fission, plus the decay heat of what earlier fission left behind.' },
  { id: 'neutron', label: 'Neutron power', kind: 'dial', source: 'neutronPower', quantity: 'percent', min: 0, max: 1.2, size: 'large', group: 'reactor', decimals: 1, redline: 1.1, note: 'Fission power as the ion chambers read it, as a share of 3,200 MW. What the regulators hold.' },
  { id: 'reactivity', label: 'Reactivity, β', kind: 'readout', source: 'reactivity', quantity: 'ratio', min: -30, max: 2, group: 'reactor2', decimals: 3, note: 'In units of the delayed-neutron fraction β. At +1 β the reactor is critical on prompt neutrons alone.' },
  { id: 'period', label: 'Period', kind: 'readout', source: 'period', quantity: 'seconds', min: -1000, max: 1000, group: 'reactor2', format: periodText, note: 'Time for the power to change by a factor e at the rate it has kept up over the last seconds. Shorter than 10 s, rising, trips the reactor.' },
  { id: 'margin', label: 'Margin, rods', kind: 'readout', source: 'marginShown', quantity: 'ratio', min: 0, max: 60, group: 'reactor2', decimals: 1, ranges: [{ from: 0, to: 15, status: 'critical' }, { from: 15, to: 26, status: 'warning' }], note: 'Operating reactivity margin (ORM): the absorber standing in the core, counted in fully inserted rods. The 1986 rules asked for 26 or more; below 15 the reactor was to be shut down. Shown live, or as the computer last calculated it (Conditions).' },
  { id: 'marginAge', label: 'Margin figure', kind: 'readout', source: 'marginAge', quantity: 'seconds', min: 0, max: 86400, group: 'reactor2', format: marginAgeText, note: 'How old the readings are that the margin shown was worked out from.' },
  { id: 'setpoint', label: 'Setpoint', kind: 'readout', source: 'setpoint', quantity: 'percent', min: 0, max: 1.2, group: 'reactor2', decimals: 1 },
  { id: 'peaking', label: 'Peak channel', kind: 'readout', source: 'peaking', quantity: 'ratio', min: 0, max: 3, group: 'reactor2', decimals: 2, note: 'Power of the hottest fuel channel over the mean of all.' },
  { id: 'axial', label: 'Top − bottom', kind: 'readout', source: 'axialOffset', quantity: 'percent', min: -1, max: 1, group: 'reactor2', decimals: 1, note: 'Share of the power made in the upper half of the core less the share made in the lower half.' },
  { id: 'scramFirst', label: 'AZ-5 at first, β', kind: 'readout', source: 'scramFirst', quantity: 'ratio', min: -4, max: 2, group: 'reactor2', decimals: 2, ranges: [{ from: 0, to: 2, status: 'critical' }], note: 'What the first 1.25 m of an emergency insertion would do to the reactivity with the rods where they are now: below zero it shuts down from the start, above zero it first adds. Nobody had this figure in 1986; it is worked out here from the flux and the rods to show what the margin stood for.' },

  // --- circulation and drums
  { id: 'drumPressure', label: 'Drum pressure', kind: 'bars', source: ['drumPressure1', 'drumPressure2'], barLabels: ['1', '2'], quantity: 'pressure', min: 0, max: 8e6, group: 'circuit', decimals: 2, redline: DRUMS.highPressureTrip, ranges: [{ from: DRUMS.highPressureTrip, to: 8e6, status: 'critical' }] },
  { id: 'level', label: 'Drum level', kind: 'bars', source: ['level1', 'level2'], barLabels: ['1', '2'], quantity: 'level', min: -1.4, max: 0.5, group: 'circuit', ranges: levelRanges, note: 'Against the gauge zero. Low: the pumps may draw steam. High: water may reach the turbines.' },
  { id: 'coreFlow', label: 'Core flow', kind: 'readout', source: 'coreFlow', quantity: 'tonneFlow', min: 0, max: 16000, group: 'circuit2' },
  { id: 'inlet1', label: 'Inlet, loop 1', kind: 'readout', source: 'inletT1', quantity: 'temperature', min: 0, max: 300, group: 'circuit2', decimals: 1, note: 'Water entering the fuel channels. The nearer to boiling it enters, the more of the core is in steam.' },
  { id: 'inlet2', label: 'Inlet, loop 2', kind: 'readout', source: 'inletT2', quantity: 'temperature', min: 0, max: 300, group: 'circuit2', decimals: 1 },
  { id: 'subcooling', label: 'Below boiling', kind: 'readout', source: 'subcooling1', quantity: 'ratio', min: 0, max: 40, group: 'circuit2', decimals: 1, note: 'Degrees by which the water at the pump suction is below its boiling point (loop 1).' },
  { id: 'cavitation', label: 'Cavitation margin, m', kind: 'readout', source: 'cavitationMargin1', quantity: 'ratio', min: -20, max: 200, group: 'circuit2', decimals: 0, ranges: [{ from: -20, to: 0, status: 'critical' }], note: 'Head at the pump suction above what the pumps need (loop 1). Below zero they cavitate and lose flow.' },
  { id: 'quality', label: 'Steam at outlet', kind: 'readout', source: 'exitQuality1', quantity: 'percent', min: 0, max: 1, group: 'circuit2', decimals: 1, note: 'Share of steam, by mass, in what leaves the channels of loop 1.' },
  { id: 'mcpFlow', label: 'Pump flows', kind: 'bars', source: MCP_IDS.map((n) => `mcpFlow${n}`), barLabels: MCP_IDS.map(String), quantity: 'volumeFlow', min: 0, max: 1.4 * PUMPS.flow, group: 'pumps', redline: 7000 / 3600, note: 'Above 7,000 m3/h a pump was outside its permitted range: too little head left against cavitation.' },

  // --- steam and turbines
  { id: 'steamFlow', label: 'Steam', kind: 'readout', source: 'steamFlow', quantity: 'tonneFlow', min: 0, max: 1800, group: 'steam2' },
  { id: 'feedFlow', label: 'Feedwater', kind: 'readout', source: 'feedFlow', quantity: 'tonneFlow', min: 0, max: 1800, group: 'steam2' },
  { id: 'feedT', label: 'Feed temperature', kind: 'readout', source: 'feedTemperature', quantity: 'temperature', min: 0, max: 200, group: 'steam2' },
  { id: 'tg7', label: 'Generator 7', kind: 'dial', source: 'tg7Output', quantity: 'megawatt', min: 0, max: 600 * MW, group: 'steam', redline: TURBINE.overload * TURBINE.power },
  { id: 'tg8', label: 'Generator 8', kind: 'dial', source: 'tg8Output', quantity: 'megawatt', min: 0, max: 600 * MW, group: 'steam', redline: TURBINE.overload * TURBINE.power },
  { id: 'rpm7', label: 'Turbine 7', kind: 'readout', source: 'tg7Rpm', quantity: 'rpm', min: 0, max: 3600, group: 'steam2' },
  { id: 'rpm8', label: 'Turbine 8', kind: 'readout', source: 'tg8Rpm', quantity: 'rpm', min: 0, max: 3600, group: 'steam2' },
  { id: 'bypass', label: 'To condensers', kind: 'readout', source: 'bypassFlow', quantity: 'tonneFlow', min: 0, max: 800, group: 'steam2', note: 'Steam going past the turbines through the bypass valves (BRU-K).' },
  { id: 'vacuum7', label: 'Condenser 7', kind: 'readout', source: 'tg7Vacuum', quantity: 'smallPressure', min: 0, max: 100e3, group: 'steam2', decimals: 1, ranges: [{ from: TURBINE.vacuumTrip, to: 100e3, status: 'critical' }] },
  { id: 'vacuum8', label: 'Condenser 8', kind: 'readout', source: 'tg8Vacuum', quantity: 'smallPressure', min: 0, max: 100e3, group: 'steam2', decimals: 1, ranges: [{ from: TURBINE.vacuumTrip, to: 100e3, status: 'critical' }] },
  { id: 'relief', label: 'Safety valves', kind: 'readout', source: 'steamLost', quantity: 'tonneFlow', min: 0, max: 1600, group: 'steam2', ranges: [{ from: 1, to: 1600, status: 'warning' }], note: 'Steam leaving through the main safety valves to the pressure suppression pool under the reactor: lost to the circuit, and to be made up.' },

  // --- electrical
  { id: 'gross', label: 'Generated', kind: 'readout', source: 'gross', quantity: 'megawatt', min: 0, max: 1200 * MW, group: 'electrical' },
  { id: 'house', label: 'Own needs', kind: 'readout', source: 'houseLoad', quantity: 'megawatt', min: 0, max: 120 * MW, group: 'electrical', decimals: 1 },
  { id: 'net', label: 'To the grid', kind: 'readout', source: 'net', quantity: 'megawatt', min: -100 * MW, max: 1200 * MW, group: 'electrical' },
  { id: 'buses', label: '6 kV sections', kind: 'bars', source: ELECTRICAL.buses.map((b) => `bus${b}`), barLabels: [...ELECTRICAL.buses], quantity: 'frequency', min: 0, max: 55, group: 'sections', decimals: 1, ranges: [{ from: 0, to: ELECTRICAL.minFrequency, status: 'critical' }, { from: ELECTRICAL.minFrequency, to: 48, status: 'warning' }], note: 'Frequency on each section; zero when it is dead. A section fed by a generator running down falls with it.' },
];

const any = (out: Record<string, number>, ids: string[], test: (v: number) => boolean): boolean => ids.some((id) => test(out[id] ?? 0));

export const ANNUNCIATORS: AnnunciatorSpec[] = [
  { id: 'az5', label: 'AZ-5', level: 'alert', hint: 'The emergency protection is in force: rods driving in, or held in.', active: (o) => o.scram! > 0.5 },
  { id: 'setback', label: 'POWER RUN-BACK', level: 'warn', hint: 'AZ-1, AZ-2 or AZ-3 is taking the power down to 60, 50 or 20 %.', active: (o) => o.setback! > 0.5 },
  { id: 'overpower', label: 'POWER HIGH', level: 'alert', hint: 'Power more than 10 % of full power above the setpoint.', active: (o) => o['trip.power']! > 0.5 },
  { id: 'period', label: 'PERIOD SHORT', level: 'alert', hint: 'The power is rising with a period under 20 seconds.', active: (o) => o.period! > 0 && o.period! < 20 },
  { id: 'margin', label: 'MARGIN LOW', level: 'warn', hint: 'Fewer than 26 rods of operating reactivity margin: with few rods in the core the power distribution is hard to hold, and the first metres of a scram add reactivity instead of taking it away.', active: (o) => o.marginShown! < 26 && o.scram! < 0.5 },
  { id: 'regulator', label: 'REGULATOR AT LIMIT', level: 'warn', hint: 'A rod of the regulator in charge is at the end of its range: manual rods must be moved to bring it back.', active: (o) => o.regulatorLimit! > 0.5 },
  { id: 'zones', label: 'POWER TILT', level: 'warn', hint: 'A zone of the core is more than 10 % off its share of the power.', active: (o) => o.zoneError! > 0.1 && o.neutronPower! > 0.02 },
  { id: 'levelLow', label: 'DRUM LEVEL LOW', level: 'alert', hint: 'A drum separator level is below -600 mm.', active: (o) => Math.min(o.level1!, o.level2!) < DRUMS.lowLevelTrip },
  { id: 'levelHigh', label: 'DRUM LEVEL HIGH', level: 'alert', hint: 'A drum separator level is above its limit.', active: (o) => Math.max(o.level1!, o.level2!) > DRUMS.highLevelTrip },
  { id: 'pressureHigh', label: 'DRUM PRESSURE HIGH', level: 'alert', hint: 'Drum pressure above the protection setting.', active: (o) => Math.max(o.drumPressure1!, o.drumPressure2!) > DRUMS.highPressureTrip },
  { id: 'space', label: 'PRESSURE IN REACTOR SPACE', level: 'alert', hint: 'The sealed space round the graphite is above its pressure: a fuel channel has burst inside it.', active: (o) => o['trip.space']! > 0.5 },
  { id: 'feed', label: 'FEEDWATER LOW', level: 'warn', hint: 'Feedwater flow is less than half the steam flow.', active: (o) => o['trip.feedLow']! > 0.5 },
  { id: 'cavitation', label: 'PUMP CAVITATION', level: 'alert', hint: 'The water at the suction of the circulation pumps is too near boiling for the flow they are giving.', active: (o) => Math.min(o.cavitationMargin1!, o.cavitationMargin2!) < 0 },
  { id: 'pumps', label: 'CIRCULATION PUMP OFF', level: 'warn', hint: 'Fewer than three pumps are running in one of the loops.', active: (o) => [1, 2].some((l) => [1, 2, 3, 4].filter((i) => o[`mcpSpeed${l}${i}`]! > 0.7 * PUMPS.speed).length < 3) },
  { id: 'bypass', label: 'STEAM BYPASS OPEN', level: 'info', hint: 'Steam is going to the condensers past the turbines.', active: (o) => o.bypassFlow! > 1 },
  { id: 'relief', label: 'SAFETY VALVES OPEN', level: 'alert', hint: 'A main safety valve on the drums is open: steam is going to the pressure suppression pool.', active: (o) => o.steamLost! > 1 },
  { id: 'tg7', label: 'TURBINE 7 TRIPPED', level: 'warn', hint: 'Stop valves of turbine 7 shut.', active: (o) => o.tg7StopValve! < 0.5 },
  { id: 'tg8', label: 'TURBINE 8 TRIPPED', level: 'warn', hint: 'Stop valves of turbine 8 shut.', active: (o) => o.tg8StopValve! < 0.5 },
  { id: 'section', label: '6 kV SECTION DEAD', level: 'alert', hint: 'A section has no supply: its pumps are coasting down.', active: (o) => any(o, ELECTRICAL.buses.map((b) => `bus${b}`), (v) => v < 1) },
  { id: 'blocked', label: 'PROTECTION BLOCKED', level: 'warn', hint: 'At least one protection has been taken out with its key.', active: (_o, sim) => ['bypassLevel', 'bypassPressure', 'bypassFeed', 'bypassPumps', 'bypassTurbines'].some((id) => sim.inputs[id]! > 0.5) },
  { id: 'lapse', label: 'TIME-LAPSE HELD BACK', level: 'info', hint: 'The plant is being run more slowly than asked, because something quick is going on or the rod operator needs the time.', active: (o) => o.lapseHeld! > 0.5 },
];

/** Figures for the plant picker. */
export const SPEC_LINES: [string, string][] = [
  ['Reactor', `RBMK-1000: ${(CORE.thermalPower / 1e6).toLocaleString('en-US')} MW thermal, graphite-moderated, boiling light water in 1,661 pressure tubes`],
  ['Core', '11.8 m across and 7 m high; 1,884 channels on a 0.25 m square lattice; 211 control and protection rods'],
  ['Circuit', `Two loops, each with two drum separators and four circulation pumps (three running); ${(CIRCUIT.drumPressure / 1e6).toFixed(1)} MPa in the drums`],
  ['Turbines', 'Two K-500-65/3000 turbogenerators of 500 MW on saturated steam'],
  ['As it stood', 'Chernobyl unit 4, April 1986: 2 % enriched fuel at about 10 MWd/kg, rods with graphite displacers and water columns below them'],
];
