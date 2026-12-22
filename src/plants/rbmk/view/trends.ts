// What the plant has been doing: the reactor's power, reactivity and margin, xenon, and the
// drums, over minutes or over a day.

import type { TrendChartSpec } from '../../../ui/Trends';
import type { RbmkPlant } from '../plant';

const fixed =
  (decimals: number, unit: string) =>
  (v: number): string =>
    `${(Math.abs(v) < 0.5 * 10 ** -decimals ? 0 : v).toFixed(decimals)}${unit}`;

export function trendCharts(sim: RbmkPlant): TrendChartSpec[] {
  const o = sim.outputs;
  const read = (key: string, scale = 1) => (): number => (o[key] ?? 0) * scale;
  const percent = (v: number): string => `${v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : v.toFixed(0)} %`;
  return [
    {
      id: 'power',
      title: 'Power',
      log: { floor: 0.01 },
      pens: [
        { id: 'neutron', label: 'neutron', color: '#ff9d3c', read: read('neutronPower', 100), format: percent },
        { id: 'setpoint', label: 'setpoint', color: '#8f949c', read: read('setpoint', 100), format: percent },
      ],
    },
    { id: 'reactivity', title: 'Reactivity', minSpan: 0.1, pens: [{ id: 'reactivity', label: 'net', color: '#ef5350', read: read('reactivity'), format: fixed(3, ' β') }] },
    { id: 'margin', title: 'Margin', minSpan: 4, pens: [{ id: 'margin', label: 'ORM', color: '#f2c84b', read: read('marginShown'), format: fixed(1, ' rods') }] },
    {
      id: 'poisons',
      title: 'Slow reactivity',
      minSpan: 1,
      pens: [
        { id: 'xenon', label: 'xenon', color: '#b58cff', read: read('rhoXenon'), format: fixed(2, ' β') },
        { id: 'graphite', label: 'graphite', color: '#8f949c', read: read('rhoGraphite'), format: fixed(2, ' β') },
        { id: 'steam', label: 'steam', color: '#6fc3ff', read: read('rhoSteam'), format: fixed(2, ' β') },
      ],
    },
    {
      id: 'pressure',
      title: 'Drum pressure',
      minSpan: 0.2,
      pens: [
        { id: 'p1', label: 'loop 1', color: '#38c6e8', read: read('drumPressure1', 1e-6), format: fixed(2, ' MPa') },
        { id: 'p2', label: 'loop 2', color: '#2fd6a0', read: read('drumPressure2', 1e-6), format: fixed(2, ' MPa') },
      ],
    },
    {
      id: 'level',
      title: 'Drum level',
      minSpan: 100,
      pens: [
        { id: 'l1', label: 'loop 1', color: '#38c6e8', read: read('level1', 1000), format: fixed(0, ' mm') },
        { id: 'l2', label: 'loop 2', color: '#2fd6a0', read: read('level2', 1000), format: fixed(0, ' mm') },
      ],
    },
    {
      id: 'flows',
      title: 'Steam and feedwater',
      minSpan: 400,
      pens: [
        { id: 'steam', label: 'steam', color: '#e8ecef', read: read('steamFlow', 3.6), format: fixed(0, ' t/h') },
        { id: 'feed', label: 'feed', color: '#4da3ff', read: read('feedFlow', 3.6), format: fixed(0, ' t/h') },
      ],
    },
    { id: 'flow', title: 'Core flow', minSpan: 2000, pens: [{ id: 'core', label: 'water', color: '#38c6e8', read: read('coreFlow', 3.6), format: fixed(0, ' t/h') }] },
  ];
}
