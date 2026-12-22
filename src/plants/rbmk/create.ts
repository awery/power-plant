import type { BenchContext, PlantInstance } from '../../core/types';
import type { FromSim } from '../shared/remote/protocol';
import type { RbmkPlant } from './plant';
import { RemoteRbmk } from './remote';
import { INITIAL_CONDITIONS } from './states';
import { RbmkView } from './view';

/** Saved states the plant starts from, by initial-condition id, and the file each is in (under public/rbmk). */
const STATES: Record<string, string> = Object.fromEntries(INITIAL_CONDITIONS.map((c) => [c.id, c.file]));

async function fetchState(file: string): Promise<ArrayBuffer> {
  const response = await fetch(`${import.meta.env.BASE_URL}rbmk/${file}`);
  if (!response.ok) throw new Error(`Could not load the saved plant state ${file} (${response.status})`);
  return response.arrayBuffer();
}

/**
 * The simulation on a thread of its own, so that the picture never waits for the physics: a step
 * of the plant takes some milliseconds, and a new solution of the flux's shape tens of them.
 */
async function onItsOwnThread(states: Record<string, ArrayBuffer>, initial: string): Promise<{ plant: RbmkPlant; stop: () => void }> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'rbmk-1000' });
  const plant = new RemoteRbmk((message, transfer) => worker.postMessage(message, transfer ?? []));
  worker.onmessage = (e: MessageEvent<FromSim>) => plant.receive(e.data);
  const broken = new Promise<never>((_, reject) => {
    worker.onerror = (e) => reject(new Error(e.message || 'The simulation could not be started'));
  });
  plant.init(states, initial);
  await Promise.race([plant.ready, broken]);
  worker.onerror = (e) => plant.onFailure(e.message);
  return { plant, stop: () => worker.terminate() };
}

/** The simulation on the page's own thread: for a browser without module workers, and with ?thread=page for comparison. */
async function onThePage(states: Record<string, ArrayBuffer>, initial: string): Promise<{ plant: RbmkPlant; stop: () => void }> {
  const { PagedRbmk } = await import('./paged');
  return { plant: new PagedRbmk(states, initial), stop: () => {} };
}

/** Builds the RBMK-1000. Loaded on demand, like every plant. */
export async function createRbmk(ctx: BenchContext): Promise<PlantInstance> {
  await ctx.progress('Loading the reactor’s state');
  const states: Record<string, ArrayBuffer> = {};
  for (const [id, file] of Object.entries(STATES)) states[id] = await fetchState(file);
  await ctx.progress('Setting up the core: 1,884 channels, 211 rods');
  const asked = new URLSearchParams(location.search).get('thread');
  let made: { plant: RbmkPlant; stop: () => void };
  if (asked === 'page' || typeof Worker === 'undefined') made = await onThePage(states, 'full-power');
  else {
    try {
      made = await onItsOwnThread(states, 'full-power');
    } catch (e) {
      console.warn('The simulation could not be given a thread of its own; it runs on the page instead.', e);
      made = await onThePage(states, 'full-power');
    }
  }
  await ctx.progress('Building the plant');
  const view = new RbmkView(ctx, made.plant, made.stop);
  return { sim: made.plant, view };
}
