// The 211 rods of the control and protection system: where each one is, and what that puts in
// each half-metre of its channel.
//
// A manual or emergency rod is a train of three parts hanging in a water-cooled channel:
//
//      absorber      boron carbide, the part that stops neutrons
//      link          a thin telescopic rod; the channel round it is full of water
//      displacer     graphite, which absorbs far less than the water it pushes out of the way
//
// Fully withdrawn, the absorber stands just above the core and the displacer is centred in it,
// leaving a column of water 1.25 m high in the channel below the displacer, and another above it.
// Water absorbs neutrons; graphite hardly does. So the first thing an inserted rod does at the
// bottom of the core is to replace water by graphite: it ADDS reactivity there, for the three
// seconds it takes the displacer to travel 1.25 m, while at the top the absorber is going in.
// Which of the two wins depends on where the neutrons are. This file only keeps track of the
// geometry; the consequences are for the flux solver to work out.

import { clamp } from '../../../core/mathx';
import { AR, AZ, LAR, RR, USP, type CoreLayout } from '../layout';
import { CORE, MODIFICATIONS, RODS } from '../params';

/** What a post-accident modification changes about the rods. */
export interface RodDesign {
  /** Redesigned rods: longer link so that no water column is left under the displacer. */
  noWaterColumn: boolean;
  /** Shortened rods (USP) also go in on an emergency signal. */
  shortRodsScram: boolean;
  /** Faster protection: every rod in within 12 s instead of 18, and the 24 emergency rods within 2.5 s. */
  fastScram: boolean;
}

export class Rods {
  readonly count: number;
  readonly kind: Uint8Array;
  readonly column: Int32Array;
  /** Insertion, m: 0 fully withdrawn. Top-entry rods go to RODS.travel; shortened rods, entering from below, to RODS.shortTravel. */
  readonly position: Float64Array;
  /** Drive command as a fraction of the drive's speed: -1 withdrawing, 0 stopped, +1 inserting. The operator's switches give full speed; the regulators anything up to it. */
  readonly drive: Float32Array;
  /** A rod that no longer answers its drive. */
  readonly stuck: Uint8Array;
  /** Selected on the operator's panel. */
  readonly selected: Uint8Array;
  /** Fractions of each node of each rod channel filled by absorber and by water; the rest is graphite displacer. Rod after rod, bottom to top. */
  readonly absorber: Float64Array;
  readonly water: Float64Array;
  /** Water fraction of each node with the rod fully withdrawn (there is then no absorber in the core). */
  readonly waterWithdrawn: Float64Array;
  private readonly scratch: Float64Array;

  /** Whether any rod moved in the last step. */
  moving = false;
  /** Emergency insertion in progress (AZ-5): every rod that takes part drives in, whatever its command. */
  scram = false;
  /** Drives without power, or channels too distorted for rods to move: everything stays where it is. */
  frozen = false;
  design: RodDesign = { noWaterColumn: false, shortRodsScram: false, fastScram: false };

  private readonly layers: number;
  private readonly dz: number;

  constructor(
    readonly layout: CoreLayout,
    layers: number,
  ) {
    const n = layout.rods.length;
    this.count = n;
    this.layers = layers;
    this.dz = CORE.height / layers;
    this.kind = Uint8Array.from(layout.rods, (r) => r.kind);
    this.column = Int32Array.from(layout.rods, (r) => r.column);
    this.position = new Float64Array(n);
    this.drive = new Float32Array(n);
    this.stuck = new Uint8Array(n);
    this.selected = new Uint8Array(n);
    this.absorber = new Float64Array(n * layers);
    this.water = new Float64Array(n * layers);
    this.waterWithdrawn = new Float64Array(n * layers);
    this.scratch = new Float64Array(n * layers);
    this.compose();
    this.composeWithdrawn();
  }

  /** Full travel of rod r, m. */
  travel(r: number): number {
    return this.kind[r] === USP ? RODS.shortTravel : RODS.travel;
  }

  /** Insertion of rod r as a fraction of its travel. */
  inserted(r: number): number {
    return this.position[r]! / this.travel(r);
  }

  /** Whether rod r takes part in an emergency insertion. */
  scrams(r: number): boolean {
    return this.kind[r] !== USP || this.design.shortRodsScram;
  }

  /** Move every rod by what its drive and the scram ask over dt seconds. Returns true if any rod moved. */
  step(dt: number): boolean {
    this.moving = false;
    if (this.frozen) return false;
    let moved = false;
    for (let r = 0; r < this.count; r++) {
      if (this.stuck[r]) continue;
      const travel = this.travel(r);
      let direction = this.drive[r]!;
      let speed = this.kind[r] === LAR ? RODS.localSpeed : RODS.speed;
      if (this.scram && this.scrams(r)) {
        direction = 1;
        speed = RODS.speed;
        if (this.design.fastScram) speed = travel / (this.kind[r] === AZ ? MODIFICATIONS.fastScramTime : MODIFICATIONS.scramTime);
      }
      if (direction === 0) continue;
      const p = this.position[r]!;
      const next = clamp(p + direction * speed * dt, 0, travel);
      if (next !== p) {
        this.position[r] = next;
        moved = true;
      } else if (!this.scram) this.drive[r] = 0; // at a limit switch
    }
    if (moved) this.compose();
    this.moving = moved;
    return moved;
  }

  /** Whether rod r carries a graphite displacer below its absorber: all the top-entry rods except those of the automatic regulators. */
  displaced(r: number): boolean {
    const kind = this.kind[r]!;
    return kind === RR || kind === AZ || kind === LAR;
  }

  /**
   * Where the parts of rod r stand when it is inserted by s metres (by default, where it is now):
   * the absorber and the displacer, each from its lower to its upper end, in metres above the
   * bottom of the core (they may reach outside it). A rod without a displacer gives an empty one.
   */
  spans(r: number, s: number = this.position[r]!, out: Float64Array = new Float64Array(4)): Float64Array {
    const H = CORE.height;
    // redesigned rods: a longer link, so that the withdrawn displacer reaches the bottom of the core
    const link = this.design.noWaterColumn ? H + RODS.parked - RODS.displacer : RODS.link;
    out[2] = out[3] = 0;
    if (this.kind[r] === USP) {
      // from below: the absorber's upper end is s above the bottom of the core
      out[1] = s;
      out[0] = s - RODS.shortAbsorber;
    } else {
      out[0] = H + RODS.parked - s;
      out[1] = out[0] + RODS.absorber;
      if (this.displaced(r)) {
        out[3] = out[0] - link;
        out[2] = out[3] - RODS.displacer;
      }
    }
    return out;
  }

  private readonly span = new Float64Array(4);

  /** What rod r puts in each node of its channel when inserted by s metres: absorber and water fractions, the rest displacer. */
  private fill(r: number, s: number, absorber: Float64Array, water: Float64Array): void {
    const { layers, dz } = this;
    const [a0, a1, d0, d1] = this.spans(r, s, this.span) as unknown as [number, number, number, number];
    const o = r * layers;
    for (let k = 0; k < layers; k++) {
      const z0 = k * dz;
      const z1 = z0 + dz;
      const a = Math.max(0, Math.min(z1, a1) - Math.max(z0, a0)) / dz;
      const d = Math.max(0, Math.min(z1, d1) - Math.max(z0, d0)) / dz;
      absorber[o + k] = a;
      water[o + k] = Math.max(0, 1 - a - d);
    }
  }

  /**
   * What rod r would put in its channel if it stood s metres in: written into `absorber` and
   * `water` at the rod's own place (r times the number of layers), as compose() fills them.
   */
  contentAt(r: number, s: number, absorber: Float64Array, water: Float64Array): void {
    this.fill(r, clamp(s, 0, this.travel(r)), absorber, water);
  }

  /** Work out what fills each node of each rod channel from the rod positions. */
  compose(): void {
    for (let r = 0; r < this.count; r++) this.fill(r, this.position[r]!, this.absorber, this.water);
  }

  /** The same for every rod fully withdrawn: the state rod worth is counted from. */
  composeWithdrawn(): void {
    for (let r = 0; r < this.count; r++) this.fill(r, 0, this.scratch, this.waterWithdrawn);
  }

  /** Put every rod of a kind (or all, with kind < 0) at a position, m. */
  setAll(kind: number, position: number): void {
    for (let r = 0; r < this.count; r++) {
      if (kind >= 0 && this.kind[r] !== kind) continue;
      this.position[r] = clamp(position, 0, this.travel(r));
    }
    this.compose();
  }

  /** Command the selected rods: -1 out, 0 stop, +1 in. */
  driveSelected(direction: number): void {
    for (let r = 0; r < this.count; r++) if (this.selected[r]) this.drive[r] = direction;
  }

  select(rods: Iterable<number>, on = true): void {
    for (const r of rods) this.selected[r] = on ? 1 : 0;
  }

  clearSelection(): void {
    this.selected.fill(0);
  }

  /** Rods of one kind (and group, if given), as indices. */
  ofKind(kind: number, group = 0): number[] {
    const out: number[] = [];
    for (const rod of this.layout.rods) if (rod.kind === kind && (group === 0 || rod.group === group)) out.push(rod.index);
    return out;
  }

  /** Total absorber length standing in the core, in whole-rod equivalents: a first, purely geometric idea of how much is "in". */
  equivalentInserted(): number {
    let sum = 0;
    for (let i = 0; i < this.absorber.length; i++) sum += this.absorber[i]!;
    return sum / this.layers;
  }
}
