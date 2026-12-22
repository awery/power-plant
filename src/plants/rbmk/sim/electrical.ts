// The unit's electrical side, as far as the plant's behaviour depends on it.
//
// Each generator sends its output to the grid through its breaker. The unit's own machinery
// (circulation pumps, feed pumps, everything else) hangs on four 6 kV sections, two belonging to
// each generator. A section takes its supply either from its own generator's side, which while
// the breaker is closed is the grid too, or from the reserve transformer, which is the grid by
// another way.
//
// A generator that has been cut off from the grid but still turns and has its field on can go on
// feeding its own sections as it slows down, giving up the energy of its rotor: the rundown. The
// pumps on those sections slow with it. Whether that could keep the cooling going through the
// first seconds of a blackout was what the test of 26 April 1986 set out to show.

import { ELECTRICAL, TURBINE } from '../params';
import type { Supply } from './circuit';
import type { TurbineUnit } from './steam';

export const UNIT = 0;
export const RESERVE = 1;

const NONE: Supply = { frequency: 0, voltage: 0 };

export class Electrical {
  // --- commands (inputs)
  /** The grid is there. */
  gridAvailable = true;
  gridFrequency = 50;
  /** Where each section takes its supply: UNIT or RESERVE. */
  readonly source = new Uint8Array(ELECTRICAL.buses.length);
  /** Sections go over to the reserve supply by themselves when their generator leaves the grid. */
  readonly autoTransfer = ELECTRICAL.buses.map(() => true);

  // --- results
  readonly supply: Supply[] = ELECTRICAL.buses.map(() => ({ frequency: 50, voltage: 1 }));
  /** Load on each section, W, as of the last step. */
  readonly load = new Float64Array(ELECTRICAL.buses.length);
  /** What each generator feeds while off the grid, W. */
  readonly islandLoad = [0, 0];
  /** Power going out to the grid, W (negative when the unit draws from it). */
  netOutput = 0;
  houseLoad = 0;

  /** Generator a section belongs to. */
  generatorOf(bus: number): number {
    return bus < 2 ? 0 : 1;
  }

  /** Grid frequency as a rotor speed, rad/s; 0 without a grid. */
  get gridSpeed(): number {
    return this.gridAvailable ? (TURBINE.speed * this.gridFrequency) / 50 : 0;
  }

  /**
   * Work out what every section has, from the generators as they stand and the loads the
   * sections carried at the last step. Returns messages for the log.
   */
  step(units: TurbineUnit[], say: (text: string) => void): void {
    this.islandLoad[0] = this.islandLoad[1] = 0;
    let fromGrid = 0;
    let generated = 0;
    for (const unit of units) if (unit.machine.synchronised) generated += unit.machine.electricalPower;
    for (let b = 0; b < this.supply.length; b++) {
      const g = this.generatorOf(b);
      const unit = units[g]!;
      const m = unit.machine;
      const s = this.supply[b]!;
      const onGrid = m.synchronised && this.gridAvailable;
      if (this.source[b] === UNIT && !onGrid && this.autoTransfer[b] && this.gridAvailable) {
        this.source[b] = RESERVE;
        say(`Section ${ELECTRICAL.buses[b]} transferred to the reserve supply`);
      }
      if (this.source[b] === RESERVE) {
        if (this.gridAvailable) {
          s.frequency = this.gridFrequency;
          s.voltage = 1;
          fromGrid += this.load[b]!;
        } else Object.assign(s, NONE);
      } else if (onGrid) {
        s.frequency = this.gridFrequency;
        s.voltage = 1;
        fromGrid += this.load[b]!;
      } else if (unit.excited && m.frequency >= ELECTRICAL.minFrequency) {
        // rundown: the generator alone, its regulator holding the voltage as the frequency falls
        s.frequency = m.frequency;
        s.voltage = 1;
        this.islandLoad[g]! += this.load[b]!;
      } else {
        if (s.voltage > 0) say(`Section ${ELECTRICAL.buses[b]} dead`);
        Object.assign(s, NONE);
      }
    }
    this.houseLoad = fromGrid + this.islandLoad[0]! + this.islandLoad[1]!;
    this.netOutput = generated - fromGrid;
  }

  save(): Record<string, unknown> {
    return { gridAvailable: this.gridAvailable, gridFrequency: this.gridFrequency, source: Array.from(this.source), autoTransfer: [...this.autoTransfer], load: Array.from(this.load) };
  }

  load_(s: Record<string, unknown>): void {
    this.gridAvailable = Boolean(s.gridAvailable);
    this.gridFrequency = Number(s.gridFrequency);
    this.source.set(s.source as number[]);
    (s.autoTransfer as boolean[]).forEach((v, i) => (this.autoTransfer[i] = v));
    this.load.set(s.load as number[]);
    for (const supply of this.supply) {
      supply.frequency = this.gridAvailable ? this.gridFrequency : 0;
      supply.voltage = this.gridAvailable ? 1 : 0;
    }
  }
}
