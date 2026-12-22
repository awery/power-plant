/**
 * The workbench's sound output. Browsers only allow sound after the user has
 * interacted with the page, so the audio context is created on demand, from a
 * click or key press. Plants connect their sound models to `output`.
 */
export class AudioBus {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private listeners = new Set<() => void>();
  /** the user wants sound */
  wanted = true;
  volume = 0.7;

  /** The audio context, or null while sound has not been started yet. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Node that plant sounds connect to. */
  get output(): AudioNode | null {
    return this.master;
  }

  get audible(): boolean {
    return !!this.ctx && this.ctx.state === 'running' && this.wanted;
  }

  /** Start (or resume) sound. Must be called from a user gesture the first time. */
  async start(): Promise<boolean> {
    if (!this.wanted) return false;
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return false;
        this.ctx = new Ctor({ latencyHint: 'interactive' });
        const limiter = this.ctx.createDynamicsCompressor();
        limiter.threshold.value = -9;
        limiter.knee.value = 6;
        limiter.ratio.value = 8;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.2;
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(limiter).connect(this.ctx.destination);
      }
      if (this.ctx.state !== 'running') await this.ctx.resume();
      this.emit();
      return this.ctx.state === 'running';
    } catch {
      return false;
    }
  }

  setWanted(on: boolean): void {
    this.wanted = on;
    if (!this.ctx) {
      this.emit();
      return;
    }
    if (on) void this.ctx.resume().then(() => this.emit());
    else void this.ctx.suspend().then(() => this.emit());
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** Called whenever sound starts, stops or is muted. Returns an unsubscribe function. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
