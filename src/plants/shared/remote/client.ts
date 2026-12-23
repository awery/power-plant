// The page's side of the link: looks to the bench like the simulation itself, while the real one
// runs on a thread of its own. Inputs, outputs and the clock are kept here as they were last
// heard of; what the page asks is sent on and is in force a step later.

import type { PlantSim, SimEvent } from '../../../core/types';
import type { FromSim, ToSim } from './protocol';

export class RemoteSim implements PlantSim {
  readonly inputs: Record<string, number> = {};
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;
  epoch?: number;
  initialCondition?: string;
  /** Resolves when the plant has been made and has said how it stands. */
  readonly ready: Promise<void>;
  /** Called when the simulation fails. */
  onFailure: (message: string) => void = (message) => console.error(message);

  private outputKeys: string[] = [];
  private inputKeys: string[] = [];
  private events: SimEvent[] = [];
  private seq = 0;
  /** inputs changed here that the simulation has not yet answered for, by the change's number */
  private readonly unanswered = new Map<string, number>();
  /** plant time the simulation has covered and step() has not yet reported */
  private banked = 0;
  private token = 0;
  private readonly saves = new Map<number, (buffer: ArrayBuffer) => void>();
  private settle: (() => void) | null = null;
  private fail: ((e: Error) => void) | null = null;

  constructor(private readonly send: (message: ToSim, transfer?: Transferable[]) => void) {
    this.ready = new Promise((resolve, reject) => {
      this.settle = resolve;
      this.fail = reject;
    });
  }

  /** Make the plant on the other side. The states are copied, not given away. */
  init(states: Record<string, ArrayBuffer>, initial?: string): void {
    this.send(initial === undefined ? { type: 'init', states } : { type: 'init', states, initial });
  }

  /** A message from the simulation. */
  receive(m: FromSim): void {
    if (m.type === 'failed') {
      this.fail?.(new Error(m.message));
      this.fail = this.settle = null;
      this.onFailure(m.message);
      return;
    }
    if (m.type === 'saved') {
      this.saves.get(m.token)?.(m.buffer);
      this.saves.delete(m.token);
      return;
    }
    if (m.outputKeys) {
      // outputs no longer given are forgotten
      const known = new Set(m.outputKeys);
      for (const key of this.outputKeys) if (!known.has(key)) delete this.outputs[key];
      this.outputKeys = m.outputKeys;
    }
    if (m.inputKeys) this.inputKeys = m.inputKeys;
    for (let i = 0; i < this.outputKeys.length; i++) this.outputs[this.outputKeys[i]!] = m.outputs[i]!;
    for (let i = 0; i < this.inputKeys.length; i++) {
      const id = this.inputKeys[i]!;
      // a change made here since the simulation last looked stands until it has answered for it
      const mine = this.unanswered.get(id);
      if (mine !== undefined) {
        if (mine > m.seq) continue;
        this.unanswered.delete(id);
      }
      this.inputs[id] = m.inputs[i]!;
    }
    if (m.faults) {
      for (const id of Object.keys(this.faults)) delete this.faults[id];
      Object.assign(this.faults, m.faults);
    }
    if (m.condition !== undefined) this.initialCondition = m.condition;
    if (m.epoch !== undefined) this.epoch = m.epoch ?? undefined;
    this.time = m.time;
    this.banked += m.covered;
    if (m.events.length) this.events.push(...m.events);
    if (m.picture) this.takePicture(m.picture);
    this.settle?.();
    this.settle = this.fail = null;
  }

  /** For a plant to take in its picture. */
  protected takePicture(_picture: Float32Array): void {}

  setInput(id: string, value: number): void {
    if (!(id in this.inputs) || this.inputs[id] === value) return;
    this.inputs[id] = value;
    const seq = ++this.seq;
    this.unanswered.set(id, seq);
    this.send({ type: 'input', id, value, seq });
  }

  trigger(id: string): void {
    this.send({ type: 'trigger', id });
  }

  setFault(id: string, active: boolean): void {
    this.faults[id] = active;
    this.send({ type: 'fault', id, active });
  }

  command(name: string, args: number[] = []): void {
    this.send({ type: 'command', name, args });
  }

  /**
   * Let the plant's clock run on by dt. What comes back is what the simulation has covered since
   * it was last asked, never more than dt: a plant keeping up reads as running at the rate asked,
   * one that cannot as slower.
   */
  step(dt: number, _budgetMs?: number, timeScale?: number): number {
    this.send(timeScale === undefined ? { type: 'run', dt } : { type: 'run', dt, scale: timeScale });
    const covered = Math.min(dt, this.banked);
    // a little is kept in hand, so that a frame arriving a moment late does not read as a stumble
    this.banked = Math.min(this.banked - covered, 6 * dt);
    return covered;
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  reset(): void {
    this.forget();
    this.send({ type: 'reset' });
  }

  setInitialCondition(id: string): void {
    this.forget();
    this.initialCondition = id;
    this.send({ type: 'condition', id });
  }

  addState(id: string, buffer: ArrayBuffer): void {
    this.send({ type: 'state', id, buffer });
  }

  load(snapshot: unknown): void {
    this.forget();
    this.send({ type: 'load', buffer: snapshot as ArrayBuffer });
  }

  /** Everything needed to come back to this moment, when the simulation has packed it. */
  saved(): Promise<ArrayBuffer> {
    const token = ++this.token;
    return new Promise((resolve) => {
      this.saves.set(token, resolve);
      this.send({ type: 'save', token });
    });
  }

  private forget(): void {
    this.unanswered.clear();
    this.banked = 0;
  }
}
