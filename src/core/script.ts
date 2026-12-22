import type { Checklist, MessageLevel, PlantSim, ScriptApi, SimEvent } from './types';

/**
 * Automatic runs of a procedure. Kept free of anything to do with the screen,
 * so procedures can be run against a bare simulation in tests.
 */

/** Thrown inside a run when it is stopped part-way. */
export class Cancelled extends Error {}

/** Carries out the automatic steps of a procedure, in simulated time. */
export class ScriptRunner implements ScriptApi {
  private waits: { due: number; test?: () => boolean; resolve: (ok: boolean) => void; reject: (e: Error) => void }[] = [];
  private ramps: { id: string; from: number; to: number; t0: number; t1: number; resolve: () => void; reject: (e: Error) => void }[] = [];
  private cancelled = false;
  /** called on every tick; lets a step notice things while it is being carried out */
  watch: (() => void) | null = null;
  /** the clock the run last asked for (1 = real time) */
  paceWanted = 1;
  /** called when the run asks for another clock */
  onPace: (scale: number) => void = () => {};
  /** called when the run has something to tell the operator */
  onSay: (text: string, level: MessageLevel) => void = () => {};

  constructor(
    readonly sim: PlantSim,
    private changed: () => void = () => {},
  ) {}

  set(id: string, value: number, rampSeconds = 0): Promise<void> {
    if (this.cancelled) return Promise.reject(new Cancelled());
    if (rampSeconds <= 0 || this.sim.inputs[id] === value) {
      this.sim.setInput(id, value);
      this.changed();
      // a hand needs a moment to get from one control to the next
      return this.wait(0.3);
    }
    return new Promise<void>((resolve, reject) => {
      this.ramps.push({ id, from: this.sim.inputs[id] ?? 0, to: value, t0: this.sim.time, t1: this.sim.time + rampSeconds, resolve, reject });
    });
  }

  trigger(id: string): void {
    if (this.cancelled) return;
    this.sim.trigger(id);
    this.changed();
  }

  wait(seconds: number): Promise<void> {
    if (this.cancelled) return Promise.reject(new Cancelled());
    return new Promise<void>((resolve, reject) => this.waits.push({ due: this.sim.time + seconds, resolve: () => resolve(), reject }));
  }

  until(test: () => boolean, timeoutSeconds: number): Promise<boolean> {
    if (this.cancelled) return Promise.reject(new Cancelled());
    return new Promise<boolean>((resolve, reject) => this.waits.push({ due: this.sim.time + timeoutSeconds, test, resolve, reject }));
  }

  pace(scale: number): void {
    if (this.cancelled || scale === this.paceWanted) return;
    this.paceWanted = scale;
    this.onPace(scale);
  }

  say(text: string, level: MessageLevel = 'info'): void {
    if (!this.cancelled) this.onSay(text, level);
  }

  /** Called after every simulation step. */
  tick(): void {
    const t = this.sim.time;
    this.watch?.();
    for (let k = this.ramps.length - 1; k >= 0; k--) {
      const r = this.ramps[k];
      const f = Math.min(1, (t - r.t0) / (r.t1 - r.t0));
      this.sim.setInput(r.id, r.from + (r.to - r.from) * f);
      this.changed();
      if (f >= 1) {
        this.ramps.splice(k, 1);
        r.resolve();
      }
    }
    for (let k = this.waits.length - 1; k >= 0; k--) {
      const w = this.waits[k];
      if (w.test && w.test()) {
        this.waits.splice(k, 1);
        w.resolve(true);
      } else if (t >= w.due) {
        this.waits.splice(k, 1);
        w.resolve(!w.test);
      }
    }
  }

  cancel(): void {
    this.cancelled = true;
    const err = new Cancelled();
    for (const w of this.waits.splice(0)) w.reject(err);
    for (const r of this.ramps.splice(0)) r.reject(err);
  }
}

/** How long an automatic run waits for a step to take effect unless the step says otherwise, in simulated seconds. */
export const STEP_TIMEOUT = 25;

/**
 * Work through a procedure with a runner whose `tick` is being called as the
 * simulation advances. Returns the index of the step that failed to complete,
 * or -1 if the whole list went through. Rejects with `Cancelled` if stopped.
 */
export async function runSteps(runner: ScriptRunner, list: Checklist, onStep: (index: number) => void = () => {}): Promise<number> {
  const sim = runner.sim;
  for (let k = 0; k < list.steps.length; k++) {
    const step = list.steps[k];
    onStep(k);
    if (!step.done(sim)) {
      // Keep checking while the step is carried out: some steps are satisfied
      // by something seen on the way, not by the final state.
      runner.watch = () => void step.done(sim);
      try {
        if (step.auto) await step.auto(runner);
        if (!(await runner.until(() => step.done(sim), step.timeout ?? STEP_TIMEOUT))) return k;
      } finally {
        runner.watch = null;
      }
    }
    await runner.wait(0.4);
  }
  // a run that asked for a faster clock gives it back when it is through
  runner.pace(1);
  return -1;
}

export interface HeadlessOptions {
  /** simulated seconds per step at a pace of 1 (default 0.02) */
  dt?: number;
  /** the largest step taken however fast the run asks the clock to go (default 20 s) */
  maxDt?: number;
  /** give up after this many simulated seconds (default: two days) */
  limit?: number;
  /** called after every step, with what the plant reported during it */
  each?: (sim: PlantSim, events: SimEvent[]) => void;
}

/**
 * Run a procedure against a simulation with no bench round it, stepping the
 * simulation as fast as it will go. A run that asks for a faster clock gets
 * proportionally longer steps. Returns what `runSteps` returns.
 */
export async function runChecklistHeadless(sim: PlantSim, list: Checklist, options: HeadlessOptions = {}): Promise<number> {
  const dt = options.dt ?? 0.02;
  const maxDt = options.maxDt ?? 20;
  const end = sim.time + (options.limit ?? 2 * 86400);
  const runner = new ScriptRunner(sim);
  let finished = false;
  let current = 0;
  const job = runSteps(runner, list, (k) => (current = k)).finally(() => (finished = true));
  job.catch(() => {});
  // promises settle between steps, so the script keeps pace with the simulation
  while (!finished && sim.time < end) {
    const pace = Math.max(1, runner.paceWanted);
    sim.step(Math.min(maxDt, dt * pace), undefined, pace);
    const events = sim.drainEvents();
    options.each?.(sim, events);
    runner.tick();
    for (let k = 0; k < 6; k++) await Promise.resolve();
  }
  if (!finished) {
    runner.cancel();
    try {
      await job;
    } catch {
      // cancelled: the run ran out of time
    }
    return current;
  }
  return job;
}
