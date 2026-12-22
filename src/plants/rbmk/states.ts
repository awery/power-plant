// The states the plant can be put in directly. Each is a saved plant under public/rbmk, found
// beforehand by `npm run build:states` (scripts/states.build.ts), because settling a reactor
// takes minutes of computing and its xenon a day and a half of its own clock.

export interface SavedState {
  id: string;
  label: string;
  description: string;
  /** File under public/rbmk. */
  file: string;
}

export const INITIAL_CONDITIONS: SavedState[] = [
  {
    id: 'full-power',
    label: 'Full power',
    description: '3,200 MW with xenon and graphite in balance, both turbines on the grid, the local regulators holding the power.',
    file: 'full-power.bin',
  },
  {
    id: 'half-power',
    label: 'Half power',
    description: '1,600 MW, a day and a half after coming down from full power: the xenon has been through its peak and settled, and the rods that were pulled against it are back in.',
    file: 'half-power.bin',
  },
];
