import type { PlantDefinition } from '../../core/types';
import { ANNUNCIATORS, CONTROL_GROUPS, CONTROLS, GAUGE_GROUPS, GAUGES, PANELS, SPEC_LINES } from './spec';

/** The RBMK-1000 as the bench sees it. */
export const rbmk1000: PlantDefinition = {
  id: 'rbmk-1000',
  name: 'RBMK-1000',
  category: 'graphite',
  summary:
    'A graphite-moderated reactor cooled by water boiling in 1,661 pressure tubes, as Chernobyl unit 4 stood in April 1986. Large, loosely coupled and refuelled at power; its steam adds reactivity, and at low power so does the first second of its own emergency shutdown.',
  specs: SPEC_LINES.map(([label, value]) => ({ label, value })),
  status: 'available',
  panels: PANELS,
  controlGroups: CONTROL_GROUPS,
  controls: CONTROLS,
  gaugeGroups: GAUGE_GROUPS,
  gauges: GAUGES,
  annunciators: ANNUNCIATORS,
  faults: [],
  checklists: [],
  initialConditions: [{ id: 'full-power', label: 'Full power', description: '3,200 MW with xenon and graphite in balance, both turbines on the grid, the local regulators holding the power.' }],
  create: async (ctx) => (await import('./create')).createRbmk(ctx),
};
