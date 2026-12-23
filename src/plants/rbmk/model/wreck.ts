// The unit as it stood after 01:24 on 26 April 1986, in outline: what the 1986 and later reports
// agree on, and no more.
//
//   - the upper plate of the reactor, with what was left of the channels hanging from it, stood
//     on its edge in the mouth of the reactor well, about 15 degrees from the vertical;
//   - the well under it was all but empty: of the graphite about a quarter had been thrown out
//     of the building, and most of the fuel that stayed went down as lava in the days after;
//   - the roof of the central hall and much of its walls were gone, most of all on the side away
//     from the turbine hall; the refuelling machine and the crane had fallen;
//   - graphite blocks and pieces of fuel lay on the roofs round about and on the ground.
//
// Nothing here is to scale in its detail: where each block came down is not known to this model,
// and the fire, the smoke and the glow are left out.

import * as THREE from 'three';
import { merge } from '../../../core/geom';
import type { Build } from './build';
import { TEMP } from './build';
import { HALL, REACTOR, TURBINE_HALL } from './site';
import { boxAt, drumAt } from './solids';

/** What the wreck takes the place of. */
export interface Intact {
  upperPlate: THREE.Object3D;
  shroud: THREE.Object3D;
  core: THREE.Object3D;
  hall: THREE.Object3D;
  machine: THREE.Object3D;
  bridge: THREE.Object3D;
  steamWaterLines: THREE.Object3D[];
}

/** Angle of the upper plate from the vertical as it came to rest, rad. */
const PLATE_LEAN = (15 * Math.PI) / 180;

/** The same numbers every time: where the debris lies is drawn, not simulated. */
function sequence(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class Wreck {
  /** the plant's own wreckage, and what is left of the buildings */
  private readonly plant = new THREE.Group();
  private readonly ruins = new THREE.Group();
  private shown = false;

  constructor(
    private readonly b: Build,
    private readonly intact: Intact,
  ) {
    const { rig } = b;
    const R = REACTOR;
    const C = HALL.central;
    const B = HALL.block;
    const T = TURBINE_HALL;
    this.plant.name = 'wreck';
    this.ruins.name = 'ruins';
    this.plant.visible = this.ruins.visible = false;
    b.plant.add(this.plant);
    b.buildings.add(this.ruins);
    const random = sequence(1986);

    // --- the upper plate on its edge in the mouth of the well, stubs of the channels on both faces
    const plateMat = b.steel('wreckPlate', TEMP.ambient, { color: 0x5d646b, metalness: 0.5, roughness: 0.7, cut: 0x7f9a78 });
    const thickness = R.upperPlate.top - R.upperPlate.bottom;
    const stubs: THREE.BufferGeometry[] = [drumAt(R.upperPlate.radius, -thickness / 2, thickness / 2, 0, 0, 72)];
    for (let i = 0; i < 260; i++) {
      const r = Math.sqrt(random()) * (R.stackRadius - 0.3);
      const a = random() * Math.PI * 2;
      const up = 0.6 + 2.6 * random();
      const down = 0.4 + 2.2 * random();
      stubs.push(drumAt(R.tube, -thickness / 2 - down, thickness / 2 + up, r * Math.cos(a), r * Math.sin(a), 6));
    }
    const plate = rig.mesh(merge(stubs), plateMat, this.plant);
    // its lower edge rests inside the well, its upper edge stands clear of the hall floor
    plate.rotation.set(0.12, 0.35, Math.PI / 2 - PLATE_LEAN);
    plate.position.set(-1.6, R.upperPlate.bottom - 3.4 + R.upperPlate.radius * Math.cos(PLATE_LEAN), 0.8);
    rig.part(plate, 'wreckPlate');

    // --- what is left in the well: some graphite on the lower plate, the rest gone
    const graphite = b.mat('wreckGraphite', () => rig.M('paintGrey', 'casing', TEMP.ambient, { color: 0x2b2c2e, metalness: 0.1, roughness: 0.9, clearcoat: 0, cut: 0x3a3b3e }));
    const heap: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 420; i++) {
      const r = Math.sqrt(random()) * (R.stackRadius - 0.4);
      const a = random() * Math.PI * 2;
      // deepest against the wall of the well on the side the plate leans from
      const depth = 0.25 + 1.8 * random() * (0.35 + 0.65 * Math.max(0, Math.cos(a - 0.4)));
      heap.push(block(R.blockSize, 0.2 + 0.4 * random(), r * Math.cos(a), R.stackBottom + depth * random(), r * Math.sin(a), random));
    }
    rig.part(rig.mesh(merge(heap), graphite, this.plant), 'wreckCore');

    // --- the central hall: no roof, and walls broken down, lowest on the side away from the turbine hall
    const wall = 0.8;
    const hallWall = C.x1 + 1.0;
    const pale = b.concrete(0.07);
    const stumps: THREE.BufferGeometry[] = [];
    const height = (x: number, z: number): number => {
      // how much of the wall above the floor still stands here: least near the reactor and on the far side
      const near = Math.exp(-(z * z) / (2 * 16 * 16));
      const side = x < 0 ? 0.25 : 0.7;
      const left = (C.roof - C.floor) * Math.max(0.06, side * (1 - 0.75 * near) + 0.18 * (random() - 0.5));
      return C.floor + left;
    };
    const piece = 3.0;
    for (const s of [-1, 1]) {
      for (let z = C.z0 + wall; z < C.z1 - wall - 1e-6; z += piece) {
        const top = height(s * hallWall, z + piece / 2);
        stumps.push(boxAt(s < 0 ? -hallWall : C.x1, s < 0 ? C.x0 : hallWall, C.floor - 1.0, top, z, Math.min(z + piece, C.z1 - wall)));
      }
      for (let x = -hallWall; x < hallWall - 1e-6; x += piece) {
        const z = s < 0 ? C.z0 : C.z1 - wall;
        const top = height(x + piece / 2, s * C.z1);
        stumps.push(boxAt(x, Math.min(x + piece, hallWall), C.floor - 1.0, top, z, z + wall));
        // below the hall floor the end walls stand as they did
        stumps.push(boxAt(x, Math.min(x + piece, hallWall), 0, C.floor - 1.0, z, z + wall));
      }
    }
    const ruin = b.wall(merge(stumps), pale);
    ruin.removeFromParent();
    this.ruins.add(ruin);
    rig.part(ruin, 'wreckHall');

    // --- the refuelling machine's bridge, down across the floor of the hall
    const yellow = b.mat('machine', () => rig.M('paintYellow', 'casing', TEMP.ambient, { color: 0xc9a227 }));
    const span = HALL.crane.span;
    const fallen = rig.mesh(merge([boxAt(-span / 2, span / 2, 0, 1.8, -3.0, -2.1), boxAt(-span / 2, span / 2, 0, 1.8, 2.1, 3.0), boxAt(-3, 3, 0.2, 1.4, -3.2, 3.2), drumAt(1.45, -5.5, 5.5, 0, 0, 24).rotateX(Math.PI / 2).translate(1.5, 1.6, 0)]), yellow, this.ruins);
    fallen.position.set(1.2, C.floor + 0.3, -13.5);
    fallen.rotation.set(0.1, 0.5, -0.16);
    rig.part(fallen, 'wreckMachine');

    // --- graphite and fuel thrown out: on the floor of the hall, the roofs round about, and the ground
    const scatter: THREE.BufferGeometry[] = [];
    const strew = (count: number, x0: number, x1: number, z0: number, z1: number, y: number, keep: (x: number, z: number) => boolean = () => true): void => {
      for (let i = 0; i < count; i++) {
        const x = x0 + (x1 - x0) * random();
        const z = z0 + (z1 - z0) * random();
        if (!keep(x, z)) continue;
        scatter.push(block(R.blockSize, 0.2 + 0.4 * random(), x, y + 0.12, z, random));
      }
    };
    // (not over the well itself)
    strew(520, C.x0 + 0.5, C.x1 - 0.5, C.z0 + 1.5, C.z1 - 1.5, C.floor, (x, z) => Math.hypot(x, z) > R.upperPlate.radius + 0.5);
    strew(260, B.x0 + 2, -hallWall - 1, B.z0 + 2, B.z1 - 2, B.roof);
    strew(260, hallWall + 1, B.x1 - 2, B.z0 + 2, B.z1 - 2, B.roof);
    strew(170, T.bay.x0 + 1, T.bay.x1 - 1, -34, 34, T.bay.roof);
    strew(220, T.hall.x0 + 1, T.hall.x1 - 2, -40, 40, T.hall.roof);
    strew(240, B.x0 - 34, B.x0 - 1.5, -45, 45, 0);
    rig.part(rig.mesh(merge(scatter), graphite, this.ruins), 'wreckDebris');
  }

  /** Show the unit wrecked, or whole again. Returns true if that changed anything. */
  set(wrecked: boolean): boolean {
    if (wrecked === this.shown) return false;
    this.shown = wrecked;
    this.plant.visible = this.ruins.visible = wrecked;
    const i = this.intact;
    for (const o of [i.upperPlate, i.shroud, i.core, i.hall, i.machine, i.bridge, ...i.steamWaterLines]) o.visible = !wrecked;
    this.b.ctx.stage.shadowsChanged();
    return true;
  }
}

/** A graphite block, or a piece of one, lying anyhow at a place. */
function block(side: number, length: number, x: number, y: number, z: number, random: () => number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(side, side, length)
    .rotateX(random() * Math.PI)
    .rotateY(random() * Math.PI)
    .translate(x, y, z);
}
