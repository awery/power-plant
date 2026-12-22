// A PID controller, and latched trips: the two things automatic control is made of.

export interface PidSpec {
  /** Proportional gain, output per unit of error. */
  gain: number;
  /** Integral time, s (0 for none): the time in which the integral repeats the proportional action. */
  integralTime: number;
  /** Derivative time, s (0 for none). */
  derivativeTime?: number;
  /** Output limits. */
  min: number;
  max: number;
  /** Fastest the output may move, per second (0 for no limit). */
  rate?: number;
}

export class Pid {
  output = 0;
  private integral = 0;
  private lastError = 0;
  private primed = false;

  constructor(readonly spec: PidSpec) {}

  /** Start from a given output without a bump (used when switching from manual to automatic). */
  track(output: number): void {
    this.output = output;
    this.integral = output;
    this.primed = false;
  }

  /** One step: error = setpoint - measurement (or the reverse for a reverse-acting loop). */
  step(dt: number, error: number): number {
    const s = this.spec;
    const derivative = this.primed && s.derivativeTime ? (s.derivativeTime * (error - this.lastError)) / dt : 0;
    this.lastError = error;
    this.primed = true;
    let wanted = s.gain * (error + derivative) + this.integral;
    const limited = wanted < s.min ? s.min : wanted > s.max ? s.max : wanted;
    // integrate only while the output is free to move, or when the error would bring it back
    if (s.integralTime > 0 && (limited === wanted || (wanted > s.max && error < 0) || (wanted < s.min && error > 0))) {
      this.integral += (s.gain * error * dt) / s.integralTime;
      if (this.integral > s.max) this.integral = s.max;
      if (this.integral < s.min) this.integral = s.min;
    }
    wanted = limited;
    if (s.rate && s.rate > 0) {
      const step = s.rate * dt;
      if (wanted > this.output + step) wanted = this.output + step;
      else if (wanted < this.output - step) wanted = this.output - step;
    }
    this.output = wanted;
    return wanted;
  }
}

/**
 * A protection trip: a condition that, once it has held for its delay, latches until reset.
 * A bypassed trip still shows that its condition is present but does not latch or act.
 */
export class Trip {
  /** The condition is present now. */
  present = false;
  /** Latched: the trip has fired and not been reset. */
  tripped = false;
  /** Defeated by a bypass switch. */
  bypassed = false;
  /** Seconds the condition has been present. */
  held = 0;

  constructor(
    readonly id: string,
    readonly label: string,
    /** Seconds the condition must persist. */
    readonly delay = 0,
  ) {}

  /** Feed the condition; returns true on the step the trip fires. */
  update(dt: number, condition: boolean): boolean {
    this.present = condition;
    this.held = condition ? this.held + dt : 0;
    if (condition && !this.bypassed && !this.tripped && this.held >= this.delay) {
      this.tripped = true;
      return true;
    }
    return false;
  }

  /** Clear the latch; it stays clear only if the condition has gone. */
  reset(): void {
    if (!this.present) this.tripped = false;
  }
}
