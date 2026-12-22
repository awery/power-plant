// A centrifugal pump and the induction motor that drives it.
//
// The head a centrifugal pump develops and the torque it takes scale with the square of its speed
// (the affinity laws). In terms of speed n and flow q, both relative to the rated point:
//
//   head / rated head     = s n2 + (1 - s) q2 ... falling from s (shut-off) at no flow to 1 at rated flow
//   torque / rated torque = t n2 + (1 - t) n q
//
// When the motor loses its supply the pump coasts on its inertia against that torque. With the
// flow following the speed, torque goes as speed squared and the speed falls as 1 / (1 + t/T):
// half speed after T seconds, a third after 2T. Reactor circulation pumps are given flywheels to
// make T long enough for the reactor to be shut down while the flow is still there.

const G0 = 9.80665;

export interface PumpSpec {
  /** Rated point: shaft speed rad/s, flow m3/s, head m of the liquid pumped. */
  speed: number;
  flow: number;
  head: number;
  /** Efficiency at the rated point. */
  efficiency: number;
  /** Head at no flow over rated head (typically 1.2 to 1.35). */
  shutoffHead: number;
  /** Torque at no flow over rated torque (typically 0.4 to 0.5). */
  shutoffTorque: number;
  /** Seconds for the speed to halve when coasting at the rated system resistance. Sets the inertia. */
  coastHalfTime: number;
  /** Density the rating refers to, kg/m3. */
  density: number;
  /** Net positive suction head required at rated flow, m. */
  npshRequired: number;
}

export interface MotorSpec {
  /** Synchronous shaft speed at rated frequency, rad/s. */
  synchronousSpeed: number;
  /** Rated frequency, Hz. */
  frequency: number;
  /** Slip at rated torque (0.01 means 1 %). */
  ratedSlip: number;
  /** Largest torque over rated torque (pull-out). */
  maxTorque: number;
}

export class Pump {
  /** Shaft speed, rad/s. */
  speed = 0;
  /** Torques at the last step, N m, and the power the motor draws, W. */
  hydraulicTorque = 0;
  motorTorque = 0;
  electricalPower = 0;
  /** Factor below 1 when the suction pressure is too low and the pump cavitates. */
  cavitation = 1;
  /** A seized shaft does not turn. */
  seized = false;

  readonly ratedTorque: number;
  readonly inertia: number;

  constructor(
    readonly spec: PumpSpec,
    readonly motor: MotorSpec,
  ) {
    this.ratedTorque = (spec.density * G0 * spec.flow * spec.head) / (spec.efficiency * spec.speed);
    this.inertia = (spec.coastHalfTime * this.ratedTorque) / spec.speed;
  }

  /** Pressure rise across the pump at volume flow q (m3/s) for liquid of density rho, Pa. Negative flow is resisted. */
  pressureRise(q: number, rho: number): number {
    const s = this.spec;
    const n = this.speed / s.speed;
    const f = q / s.flow;
    const head = s.head * (s.shutoffHead * n * n - (s.shutoffHead - 1) * f * Math.abs(f)) * this.cavitation;
    return rho * G0 * head;
  }

  /** Volume flow at which the pump gives pressure rise dp, m3/s (the inverse of pressureRise). */
  flowAt(dp: number, rho: number): number {
    const s = this.spec;
    const n = this.speed / s.speed;
    const head = dp / (rho * G0 * Math.max(this.cavitation, 1e-3));
    const f2 = (s.shutoffHead * n * n - head / s.head) / (s.shutoffHead - 1);
    return s.flow * (f2 >= 0 ? Math.sqrt(f2) : -Math.sqrt(-f2));
  }

  /**
   * Set the cavitation factor from the suction conditions: available head above vapour pressure
   * (m) against what the pump needs at this flow. Head collapses as the margin goes.
   */
  setSuction(npshAvailable: number, q: number): void {
    const f = Math.max(0, q / this.spec.flow);
    const required = this.spec.npshRequired * (0.4 + 0.6 * f * f);
    const ratio = npshAvailable / required;
    this.cavitation = ratio >= 1 ? 1 : ratio <= 0.4 ? 0.1 : 0.1 + 0.9 * ((ratio - 0.4) / 0.6) ** 2;
  }

  /**
   * Advance the shaft by dt. `frequency` (Hz) and `voltage` (relative to rated) are the supply at
   * the motor terminals; zero frequency or voltage means no supply. q is the volume flow and rho
   * the density being pumped.
   */
  step(dt: number, frequency: number, voltage: number, q: number, rho: number): void {
    const s = this.spec;
    const m = this.motor;
    if (this.seized) {
      this.speed = 0;
      this.hydraulicTorque = 0;
      this.motorTorque = 0;
      this.electricalPower = 0;
      return;
    }
    const n = this.speed / s.speed;
    const f = q / s.flow;
    const load = this.ratedTorque * (rho / s.density) * (s.shutoffTorque * n * n + (1 - s.shutoffTorque) * n * Math.max(0, f)) * (0.3 + 0.7 * this.cavitation);
    const friction = this.ratedTorque * 0.01 * (this.speed > 0 ? 1 : 0);
    this.hydraulicTorque = load;

    let speed: number;
    if (frequency > 0 && voltage > 0.05) {
      // Induction motor near synchronous speed: torque proportional to slip, up to the pull-out torque.
      const sync = (m.synchronousSpeed * frequency) / m.frequency;
      // flux, hence torque for a given slip, goes as (V/f) squared
      const flux = Math.min(1.2, (voltage * m.frequency) / frequency);
      const gain = (this.ratedTorque * flux * flux) / (m.ratedSlip * m.synchronousSpeed);
      const limit = this.ratedTorque * m.maxTorque * flux * flux;
      // implicit in the speed, since the torque-slip line is steep
      speed = (this.inertia * this.speed + dt * (gain * sync - load - friction)) / (this.inertia + dt * gain);
      let torque = gain * (sync - speed);
      if (torque > limit || torque < -limit) {
        torque = torque > 0 ? limit : -limit;
        speed = this.speed + (dt * (torque - load - friction)) / this.inertia;
      }
      this.motorTorque = torque;
      // electrical input: shaft power plus the slip loss, over a nominal motor efficiency
      this.electricalPower = Math.max(0, (torque * sync) / 0.96);
    } else {
      // coasting: implicit in the speed-squared part of the load so that long steps stay stable
      const k = load / Math.max(this.speed, 1e-6);
      speed = (this.inertia * this.speed - dt * friction) / (this.inertia + dt * k);
      this.motorTorque = 0;
      this.electricalPower = 0;
    }
    this.speed = speed > 0 ? speed : 0;
  }
}

/** Volume flow through a fixed resistance: dp = k rho q |q| / 2 with k in 1/m4. */
export function flowThrough(dp: number, k: number, rho: number): number {
  const q2 = (2 * dp) / (k * rho);
  return q2 >= 0 ? Math.sqrt(q2) : -Math.sqrt(-q2);
}
