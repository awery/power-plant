// The RBMK-1000 as its displays and procedures see it: the bench's contract, and the reactor's
// own additions. The simulation itself fits this, and so does the stand-in the page talks to
// while the simulation runs on a thread of its own.

import type { PlantSim } from '../../core/types';
import type { CoreLayout } from './layout';
import type { CorePicture } from './picture';
import type { Rods } from './sim/rods';

export interface RbmkPlant extends PlantSim {
  /** Where every channel and rod stands. */
  readonly layout: CoreLayout;
  /** The rods: where each is, how it is moving, which are picked. To be read, not written (see command). */
  readonly rods: Rods;
  /** The core as it stands, for drawing. */
  readonly picture: CorePicture;
  /** pickRod r more · pickRods r1 r2 ... · clearPicked · driveSelected d (see RbmkSim.command). */
  command(name: string, args?: number[]): void;
}
