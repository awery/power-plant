// What the displays draw of the core, as plain arrays: a picture taken of the simulation after a
// step. The simulation runs on a thread of its own (see shared/remote), so nothing that draws may
// reach into it; this is what crosses instead, packed into one block of numbers.

import { LAYERS } from './params';
import type { RbmkCore } from './sim/core';

/** Scalars at the end of the packed picture. */
const SCALARS = 8;

export class CorePicture {
  /** Fission power of each node of each fuel channel, W (channel × layer, bottom layer first). */
  readonly fission: Float32Array;
  /** Share of the coolant volume that is steam, per node. */
  readonly void: Float32Array;
  /** Mean fuel temperature and graphite temperature per node, deg C. */
  readonly fuelT: Float32Array;
  readonly graphiteT: Float32Array;
  /** Xenon-135 per node, atoms per m3 of fuel cell. */
  readonly xenon: Float32Array;
  /** Burn-up per node, MWd/kg. */
  readonly burnup: Float32Array;
  /** Per fuel channel: power W, water entering kg/s, share of steam by mass at the outlet, and whether an absorber stands in place of fuel. */
  readonly channelPower: Float32Array;
  readonly flowIn: Float32Array;
  readonly exitQuality: Float32Array;
  readonly absorberIn: Float32Array;
  /** Per rod: metres in, drive (-1 out, +1 in), picked, stuck. */
  readonly rodPosition: Float32Array;
  readonly rodDrive: Float32Array;
  readonly rodSelected: Float32Array;
  readonly rodStuck: Float32Array;
  /** An emergency insertion is in force. */
  scram = false;
  /** Index of the fuel channel making most power, and the heat reaching the coolant, W. */
  peakChannel = 0;
  thermalPower = 0;
  /** Rod design switches (see RodDesign). */
  noWaterColumn = false;
  shortRodsScram = false;
  /** Counts up with every picture taken: whoever draws can tell a new one from the last. */
  serial = 0;

  private readonly all: Float32Array;

  constructor(
    readonly fuelCount: number,
    readonly rodCount: number,
  ) {
    const nodes = fuelCount * LAYERS;
    this.all = new Float32Array(6 * nodes + 4 * fuelCount + 4 * rodCount + SCALARS);
    let at = 0;
    const take = (n: number): Float32Array => {
      const part = this.all.subarray(at, at + n);
      at += n;
      return part;
    };
    this.fission = take(nodes);
    this.void = take(nodes);
    this.fuelT = take(nodes);
    this.graphiteT = take(nodes);
    this.xenon = take(nodes);
    this.burnup = take(nodes);
    this.channelPower = take(fuelCount);
    this.flowIn = take(fuelCount);
    this.exitQuality = take(fuelCount);
    this.absorberIn = take(fuelCount);
    this.rodPosition = take(rodCount);
    this.rodDrive = take(rodCount);
    this.rodSelected = take(rodCount);
    this.rodStuck = take(rodCount);
  }

  /** Take the picture. */
  capture(core: RbmkCore): void {
    const { layout, rods } = core;
    this.fission.set(core.fission);
    this.void.set(core.void);
    this.fuelT.set(core.fuelT);
    this.graphiteT.set(core.graphiteT);
    this.xenon.set(core.xenon.xenon);
    this.burnup.set(core.burnup);
    this.channelPower.set(core.channelPower);
    this.absorberIn.set(core.absorberIn);
    for (let f = 0; f < this.fuelCount; f++) {
      const bank = core.banks[layout.loop[f]!]!;
      const j = layout.bankIndex[f]!;
      this.flowIn[f] = bank.flowIn[j]!;
      this.exitQuality[f] = bank.exitQuality[j]!;
    }
    this.rodPosition.set(rods.position);
    this.rodDrive.set(rods.drive);
    this.rodSelected.set(rods.selected);
    this.rodStuck.set(rods.stuck);
    this.scram = rods.scram;
    this.peakChannel = core.peakChannel;
    this.thermalPower = core.thermalPower;
    this.noWaterColumn = rods.design.noWaterColumn;
    this.shortRodsScram = rods.design.shortRodsScram;
    this.serial++;
  }

  /** The picture as one block, to send. */
  pack(): Float32Array {
    const s = this.all.length - SCALARS;
    this.all[s] = this.scram ? 1 : 0;
    this.all[s + 1] = this.peakChannel;
    this.all[s + 2] = this.thermalPower;
    this.all[s + 3] = this.noWaterColumn ? 1 : 0;
    this.all[s + 4] = this.shortRodsScram ? 1 : 0;
    return this.all.slice();
  }

  /** Take in a block made by pack(). */
  unpack(block: Float32Array): void {
    if (block.length !== this.all.length) throw new Error(`Core picture of ${block.length} numbers where ${this.all.length} were expected`);
    this.all.set(block);
    const s = this.all.length - SCALARS;
    this.scram = this.all[s]! > 0;
    this.peakChannel = this.all[s + 1]!;
    this.thermalPower = this.all[s + 2]!;
    this.noWaterColumn = this.all[s + 3]! > 0;
    this.shortRodsScram = this.all[s + 4]! > 0;
    this.serial++;
  }
}
