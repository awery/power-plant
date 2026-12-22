import type { AudioBus } from '../../core/AudioBus';
import type { FrameInfo } from '../../core/types';

/** How far ahead of the audio clock events are scheduled, so none arrives late. */
const LOOKAHEAD = 0.09;

/**
 * One sound synthesiser running on the audio thread, and the bookkeeping every
 * engine needs round it: loading the module once sound is allowed, and turning
 * simulation time into audio time so events are heard exactly when they happen.
 */
export class WorkletVoice {
  private node: AudioWorkletNode | null = null;
  private loading = false;
  private disposed = false;
  private unsubscribe: () => void;
  private anchorSim = 0;
  private anchorAudio = 0;
  private anchorRate = 0;

  /**
   * @param moduleUrl address of the processor script
   * @param processor the name it registers itself under
   */
  constructor(
    private bus: AudioBus,
    private moduleUrl: string,
    private processor: string,
  ) {
    this.unsubscribe = bus.onChange(() => void this.connect());
    void this.connect();
  }

  get ready(): boolean {
    return !!this.node && !!this.bus.context;
  }

  private async connect(): Promise<void> {
    const ctx = this.bus.context;
    if (!ctx || this.node || this.loading || this.disposed) return;
    this.loading = true;
    try {
      await ctx.audioWorklet.addModule(this.moduleUrl);
      if (this.disposed || !this.bus.output) return;
      this.node = new AudioWorkletNode(ctx, this.processor, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.node.connect(this.bus.output);
    } catch (err) {
      console.warn('Plant sound is unavailable:', err);
    } finally {
      this.loading = false;
    }
  }

  /**
   * Call once per frame before `at`. Returns the playback rate: simulated
   * seconds per real second, zero while paused.
   */
  sync(simTime: number, frame: FrameInfo): number {
    const ctx = this.bus.context;
    const rate = frame.paused ? 0 : frame.timeScale;
    if (!ctx || rate <= 0) return rate;
    // keep one mapping from simulation time to audio time for as long as it stays true
    const due = this.anchorAudio + (simTime - this.anchorSim) / (this.anchorRate || 1);
    if (rate !== this.anchorRate || Math.abs(due - (ctx.currentTime + LOOKAHEAD)) > 0.05) {
      this.anchorSim = simTime;
      this.anchorAudio = ctx.currentTime + LOOKAHEAD;
      this.anchorRate = rate;
    }
    return rate;
  }

  /** Audio-clock time at which something that happened at simulation time `t` should be heard. */
  at(t: number): number {
    return this.anchorAudio + (t - this.anchorSim) / (this.anchorRate || 1);
  }

  post(message: unknown): void {
    this.node?.port.postMessage(message);
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribe();
    if (this.node) {
      this.node.port.postMessage({ flush: true, p: { gain: 0 } });
      this.node.disconnect();
      this.node = null;
    }
  }
}
