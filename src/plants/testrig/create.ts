import type { BenchContext, PlantInstance } from '../../core/types';
import { TestRigSim } from './sim';
import { TestRigView } from './view';

/** Builds the test rig. Loaded on demand, like every plant. */
export async function createTestRig(ctx: BenchContext): Promise<PlantInstance> {
  await ctx.progress('Setting up the boiler');
  const sim = new TestRigSim();
  const view = new TestRigView(ctx, sim);
  return { sim, view };
}
