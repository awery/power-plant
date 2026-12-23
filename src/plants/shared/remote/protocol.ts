// What is said between the page and the thread a plant's simulation runs on.

import type { SimEvent } from '../../../core/types';

/** From the page to the simulation. */
export type ToSim =
  | { type: 'init'; states: Record<string, ArrayBuffer>; initial?: string }
  /** let `dt` more seconds of plant time run, at this time scale */
  | { type: 'run'; dt: number; scale?: number }
  /** `seq` counts the page's changes of inputs, so that it can tell which of them a frame already knows of */
  | { type: 'input'; id: string; value: number; seq: number }
  | { type: 'trigger'; id: string }
  | { type: 'fault'; id: string; active: boolean }
  | { type: 'command'; name: string; args: number[] }
  | { type: 'reset' }
  | { type: 'condition'; id: string }
  | { type: 'state'; id: string; buffer: ArrayBuffer }
  | { type: 'load'; buffer: ArrayBuffer }
  | { type: 'save'; token: number };

/** From the simulation to the page. */
export type FromSim =
  | {
      type: 'frame';
      /** the last change of inputs taken in */
      seq: number;
      time: number;
      /** plant seconds advanced since the frame before */
      covered: number;
      /** names of the outputs and inputs, sent when they change (and first of all) */
      outputKeys?: string[];
      inputKeys?: string[];
      outputs: Float64Array;
      inputs: Float64Array;
      faults?: Record<string, boolean>;
      events: SimEvent[];
      condition?: string;
      /** the moment the plant's time zero stands for; null: its clock has no date */
      epoch?: number | null;
      /** the plant's own picture of itself for its displays, when a new one was taken */
      picture?: Float32Array;
    }
  | { type: 'saved'; token: number; buffer: ArrayBuffer }
  | { type: 'failed'; message: string };

/** A simulation that can be run from afar: the bench's contract, and what a plant adds to it. */
export interface Hosted {
  /** Take whole steps only, and leave what is less than a step for the next call (see PlantSim.step). */
  wholeSteps?: boolean;
  /** Something a plant's displays may ask of it beyond inputs and actions. */
  command?(name: string, args: number[]): void;
  /** The plant's picture of itself, packed. */
  takePicture?(): Float32Array;
  addState?(id: string, buffer: ArrayBuffer): void;
}
