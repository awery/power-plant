// The RBMK-1000's simulation run on the page's own thread, a frame's worth of time at a call:
// for a browser that cannot give it a thread of its own, and for comparing the two.

import { RbmkSim } from './sim';

/** Length of a step of the plant, s (see sim.ts). */
const STEP = 0.05;

export class PagedRbmk extends RbmkSim {
  /** Plant time asked for and not yet due as a whole step. */
  private owed = 0;

  constructor(states: Record<string, ArrayBuffer>, initial?: string) {
    super(states, initial);
    this.wholeSteps = true;
  }

  /** Whole steps only: what is asked for is kept until it makes a step. Returns what was asked, less what could not be computed in the time allowed. */
  override step(dt: number, budgetMs?: number, scale?: number): number {
    this.owed += dt;
    this.owed -= super.step(this.owed, budgetMs, scale);
    // less than a step is simply not yet due; more is what the time allowed did not cover, and is let go
    const due = STEP * Math.min(1, scale ?? 1) * Math.max(1, this.warp);
    const dropped = Math.max(0, this.owed - due);
    this.owed -= dropped;
    return Math.max(0, dt - dropped);
  }

  override load(buffer: ArrayBuffer): void {
    this.owed = 0;
    super.load(buffer);
  }
}
