// The simulation's side of the link: owns the plant, lets its clock run as far as the page has
// allowed, and sends back what the page shows. Knows nothing of threads: it is handed a way to
// post messages and a way to be called back, so that it can be run in a test as well.

import type { PlantSim } from '../../../core/types';
import type { FromSim, Hosted, ToSim } from './protocol';

/** Real milliseconds the plant may compute at a stretch before it looks at its messages again. */
const TURN_BUDGET_MS = 20;
/** Never owe more than this many real seconds' worth of plant time: beyond it the plant is simply running slower than asked. */
const MOST_OWED_S = 0.25;
/** Real milliseconds between pictures. */
const PICTURE_EVERY_MS = 100;

export interface HostOptions<S> {
  make(states: Record<string, ArrayBuffer>, initial?: string): S;
  post(message: FromSim, transfer?: Transferable[]): void;
  /** call back soon, after any messages that are waiting */
  soon(turn: () => void): void;
  now?(): number;
}

export class SimHost<S extends PlantSim & Hosted> {
  sim: S | null = null;
  private owed = 0;
  private scale = 1;
  private seq = 0;
  private waiting = false;
  /** something other than the clock changed: the page should hear of it even if no time passes */
  private stale = false;
  private wantPicture = true;
  private pictureAt = -Infinity;
  private outputCount = -1;
  private inputCount = -1;
  private readonly now: () => number;

  constructor(private readonly options: HostOptions<S>) {
    this.now = options.now ?? (() => performance.now());
  }

  receive(message: ToSim): void {
    try {
      this.take(message);
    } catch (e) {
      this.options.post({ type: 'failed', message: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e) });
    }
  }

  private take(m: ToSim): void {
    if (m.type === 'init') {
      this.sim = this.options.make(m.states, m.initial);
      this.sim.wholeSteps = true;
      this.changed();
      return;
    }
    const sim = this.sim;
    if (!sim) throw new Error(`Message "${m.type}" before the plant was made`);
    switch (m.type) {
      case 'run':
        this.owed += m.dt;
        this.scale = m.scale ?? 1;
        this.wake();
        return;
      case 'input':
        sim.setInput(m.id, m.value);
        this.seq = m.seq;
        break;
      case 'trigger':
        sim.trigger(m.id);
        break;
      case 'fault':
        sim.setFault(m.id, m.active);
        break;
      case 'command':
        sim.command?.(m.name, m.args);
        break;
      case 'reset':
        sim.reset();
        this.owed = 0;
        break;
      case 'condition':
        sim.setInitialCondition?.(m.id);
        this.owed = 0;
        break;
      case 'state':
        sim.addState?.(m.id, m.buffer);
        return;
      case 'load':
        sim.load?.(m.buffer);
        this.owed = 0;
        break;
      case 'save': {
        const buffer = sim.save?.() as ArrayBuffer;
        this.options.post({ type: 'saved', token: m.token, buffer }, [buffer]);
        return;
      }
    }
    this.changed();
  }

  private changed(): void {
    this.stale = true;
    this.wantPicture = true;
    this.wake();
  }

  private wake(): void {
    if (this.waiting) return;
    this.waiting = true;
    this.options.soon(() => {
      this.waiting = false;
      try {
        this.turn();
      } catch (e) {
        this.options.post({ type: 'failed', message: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e) });
      }
    });
  }

  private turn(): void {
    const sim = this.sim;
    if (!sim) return;
    let covered = 0;
    if (this.owed > 0) {
      const most = MOST_OWED_S * Math.max(this.scale, 1e-3);
      covered = sim.step(Math.min(this.owed, most), TURN_BUDGET_MS, this.scale);
      this.owed -= covered;
      // what could not be covered in the time allowed is let go, less one turn's worth to go straight on with
      if (this.owed > most) this.owed = most;
      if (this.owed < 1e-9) this.owed = 0;
    }
    if (covered > 0 || this.stale) this.send(covered);
    // more to do: go on, after a look at the messages
    if (covered > 0 && this.owed > 0) this.wake();
  }

  private send(covered: number): void {
    const sim = this.sim!;
    const outputKeys = Object.keys(sim.outputs);
    const inputKeys = Object.keys(sim.inputs);
    const outputs = new Float64Array(outputKeys.length);
    for (let i = 0; i < outputKeys.length; i++) outputs[i] = sim.outputs[outputKeys[i]!]!;
    const inputs = new Float64Array(inputKeys.length);
    for (let i = 0; i < inputKeys.length; i++) inputs[i] = sim.inputs[inputKeys[i]!]!;
    const frame: FromSim = { type: 'frame', seq: this.seq, time: sim.time, covered, outputs, inputs, events: sim.drainEvents() };
    const transfer: Transferable[] = [outputs.buffer, inputs.buffer];
    if (this.stale || outputKeys.length !== this.outputCount) frame.outputKeys = outputKeys;
    if (this.stale || inputKeys.length !== this.inputCount) frame.inputKeys = inputKeys;
    this.outputCount = outputKeys.length;
    this.inputCount = inputKeys.length;
    if (this.stale) {
      frame.faults = { ...sim.faults };
      if (sim.initialCondition !== undefined) frame.condition = sim.initialCondition;
      if (sim.epoch !== undefined) frame.epoch = sim.epoch;
    }
    const now = this.now();
    if (sim.takePicture && (this.wantPicture || now - this.pictureAt >= PICTURE_EVERY_MS)) {
      const picture = sim.takePicture();
      frame.picture = picture;
      transfer.push(picture.buffer);
      this.pictureAt = now;
      this.wantPicture = false;
    }
    this.stale = false;
    this.options.post(frame, transfer);
  }
}
