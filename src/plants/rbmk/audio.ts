import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { FrameInfo, PlantAudio, PlantSim, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { CIRCUIT, PUMPS, TURBINE } from './params';
import processorUrl from './audio/plant-processor.js?url';

/** Seconds between two soundings of the horn at the least: a cascade of trips is one alarm to the ear. */
const HORN_REST = 2.5;
/** Steam to the condensers, and to the open air, at which those sounds are at their loudest, kg/s. */
const FULL_BYPASS = 400;
const FULL_RELIEF = 300;
/** Above this time scale the plant is in time-lapse: the horn is silent and the machines are turned down. */
const LAPSE = 4;

/**
 * Connects the plant to its sound on the audio thread: a handful of slowly changing figures
 * (rotor speeds, loads, flows) and the moments the control room would have heard.
 */
export class RbmkAudio implements PlantAudio {
  private voice: WorkletVoice;
  private lastHorn = -Infinity;
  private destroyed = false;
  private breakers = '';

  constructor(
    bus: AudioBus,
    private sim: PlantSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'rbmk-plant');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const o = sim.outputs;
    const get = (id: string): number => o[id] ?? 0;
    const rate = this.voice.sync(sim.time, frame);
    const lapse = frame.timeScale > LAPSE;
    const now = this.voice.at(sim.time);
    const out: number[][] = [];

    const destroyed = get('destroyed') > 0.5;
    if (destroyed !== this.destroyed) {
      this.destroyed = destroyed;
      // heard only as it happens, not when a ruin is loaded or looked at again
      if (destroyed && rate > 0 && sim.time - get('destroyedAt') < 5) out.push([2, now]);
    }
    if (rate > 0 && !lapse && !destroyed) {
      for (const e of events) {
        if (e.kind !== 'message') continue;
        if (e.level === 'alert' && performance.now() / 1000 - this.lastHorn > HORN_REST) {
          this.lastHorn = performance.now() / 1000;
          out.push([0, now]);
        } else if (e.level === 'warn') out.push([1, now]);
      }
      // breakers and stop valves are heard going over
      const breakers = ['tg7Breaker', 'tg8Breaker', 'tg7Stop', 'tg8Stop'].map((id) => (sim.inputs[id]! > 0.5 ? '1' : '0')).join('');
      if (this.breakers && breakers !== this.breakers) out.push([3, now]);
      this.breakers = breakers;
    }

    let pumps = 0;
    let speed = 0;
    for (const loop of [1, 2])
      for (let i = 1; i <= PUMPS.perLoop; i++) {
        const s = get(`mcpSpeed${loop}${i}`) / PUMPS.speed;
        pumps += s * s;
        speed = Math.max(speed, s);
      }
    const turbineSteam = CIRCUIT.steamFlow / 2;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        n7: get('tg7Rpm') / 3000,
        n8: get('tg8Rpm') / 3000,
        l7: clamp01(get('tg7Output') / TURBINE.power),
        l8: clamp01(get('tg8Output') / TURBINE.power),
        s7: clamp01(get('tg7Steam') / turbineSteam),
        s8: clamp01(get('tg8Steam') / turbineSteam),
        pumps: pumps / 6,
        pumpSpeed: speed,
        flow: clamp01((get('flow1') + get('flow2')) / CIRCUIT.coreFlow),
        bypass: clamp01(get('bypassFlow') / FULL_BYPASS),
        relief: clamp01(get('steamLost') / FULL_RELIEF),
        lapse: lapse ? 1 : 0,
        dead: destroyed ? 1 : 0,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
