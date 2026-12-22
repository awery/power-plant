// The RBMK-1000 on the page while its simulation runs on a thread of its own: the bench's
// stand-in, with the reactor's layout, its rods and the picture of its core kept up to date from
// what the simulation sends.

import { layers } from '../../physics/kinetics/lattice';
import { RemoteSim } from '../shared/remote/client';
import type { ToSim } from '../shared/remote/protocol';
import { buildLayout, type CoreLayout } from './layout';
import { CORE, LAYERS } from './params';
import { CorePicture } from './picture';
import type { RbmkPlant } from './plant';
import { Rods } from './sim/rods';

export class RemoteRbmk extends RemoteSim implements RbmkPlant {
  readonly layout: CoreLayout = buildLayout(layers(CORE.height, LAYERS));
  readonly rods = new Rods(this.layout, LAYERS);
  readonly picture = new CorePicture(this.layout.fuel.length, this.rods.count);

  constructor(send: (message: ToSim, transfer?: Transferable[]) => void) {
    super(send);
  }

  protected override takePicture(block: Float32Array): void {
    const { picture, rods } = this;
    picture.unpack(block);
    rods.position.set(picture.rodPosition);
    rods.drive.set(picture.rodDrive);
    rods.selected.set(picture.rodSelected);
    rods.stuck.set(picture.rodStuck);
    rods.scram = picture.scram;
    rods.design.noWaterColumn = picture.noWaterColumn;
    rods.design.shortRodsScram = picture.shortRodsScram;
  }
}
