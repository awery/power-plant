import type { PlantDefinition } from '../core/types';
import { rbmk1000 } from './rbmk';
import { testRig } from './testrig';

/**
 * Every plant the workbench knows about.
 *
 * To add one, write a folder that exports a `PlantDefinition` (see
 * `core/types.ts` and the README) and list it here; `physics/` has the
 * building blocks the existing plants are made of, and `testrig/` is the
 * shortest complete example. Entries marked `planned` show what the bench is
 * designed to take next; they appear in the plant picker but cannot be loaded
 * yet. The picker groups the plants by category, in the order the categories
 * first appear here, and shows the available ones first within each.
 */
const planned = (id: string, name: string, category: PlantDefinition['category'], summary: string, specs: [string, string][]): PlantDefinition => ({
  id,
  name,
  category,
  summary,
  specs: specs.map(([label, value]) => ({ label, value })),
  status: 'planned',
});

export const PLANTS: PlantDefinition[] = [
  rbmk1000,
  planned('pwr-900', 'Three-loop pressurised water reactor', 'pressurised-water', 'Water under 155 bar carries the heat of the core to steam generators without boiling; a pressuriser holds the pressure, and boron in the water does most of the slow reactivity control.', [
    ['Layout', 'Pressure vessel, three loops, U-tube steam generators, pressuriser, large dry containment'],
    ['To explore', 'Pressuriser and loop behaviour, boron and rods, a stuck-open relief valve read from the wrong instruments (Three Mile Island, 1979)'],
  ]),
  planned('bwr-4', 'Boiling water reactor', 'boiling-water', 'The water boils in the core itself and the steam goes straight to the turbine. Recirculation flow, not rods, does the quick power changes.', [
    ['Layout', 'Pressure vessel with jet pumps and steam separators, pressure-suppression containment'],
    ['To explore', 'Void feedback and recirculation flow, isolation cooling, a station blackout and the loss of the ultimate heat sink (Fukushima Daiichi, 2011)'],
  ]),
  planned('candu-6', 'Pressure-tube heavy water reactor', 'heavy-water', 'Natural uranium in horizontal pressure tubes, cooled and moderated by heavy water kept apart from each other; refuelled at full power.', [
    ['Layout', 'Calandria with 380 pressure tubes, two coolant loops, four steam generators'],
    ['To explore', 'On-power refuelling, zone control, two independent shutdown systems, the cool moderator as a heat sink'],
  ]),
  testRig,
];

export function findPlant(id: string): PlantDefinition | undefined {
  return PLANTS.find((e) => e.id === id);
}
