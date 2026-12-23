// The buildings: reactor block with its central hall, the rooms of the drum separators and
// pumps either side and the pressure suppression pool beneath; the deaerator bay with the
// control room; the turbine hall; the block shared with unit 3 and the vent stack on it; and
// the ground they stand in. Outlines and floor levels are from the published section; where
// the inner walls stand is a guess that leaves the plant room.

import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import { figureGeometry } from '../../shared/figure';
import type { Build } from './build';
import { TEMP } from './build';
import { CIRCUIT, GROUND, HALL, REACTOR, TURBINE_HALL } from './site';
import { boxAt, drumAt, ringAt, shellAt, slabAt } from './solids';

export interface Buildings {
  /** the refuelling machine's trolley with its container, which can be moved along its bridge */
  machine: THREE.Object3D;
  /** its bridge and rails */
  bridge: THREE.Mesh;
  /** walls and roof of the central hall's high bay */
  hall: THREE.Mesh;
}

export function buildBuildings(b: Build, plugFloorRadius: number, sets: { front: number; back: number; generator: number; between: number[] }[]): Buildings {
  const { rig } = b;
  const H = HALL;
  const T = TURBINE_HALL;
  const wall = 0.8;
  const concrete = b.concrete();
  const pale = b.concrete(0.07);
  const dark = b.concrete(-0.12);
  const part = (geo: THREE.BufferGeometry | THREE.BufferGeometry[], key: string, mat: THREE.Material = concrete, id = key): THREE.Mesh => {
    const mesh = b.wall(Array.isArray(geo) ? merge(geo) : geo, mat);
    rig.part(mesh, key, id);
    return mesh;
  };

  // ------------------------------------------------------------------ the ground
  // One slab, cut with everything else: basements and the pool show in it where a section passes.
  part(
    boxAt(GROUND.x0, GROUND.x1, -GROUND.depth, -0.02, GROUND.z0, GROUND.z1),
    'ground',
    b.mat('ground', () => rig.M('paintGrey', 'casing', () => 12, { color: 0x4e5148, metalness: 0, roughness: 1, cut: 0x7d735f, clearcoat: 0, envMapIntensity: 0.2 })),
  );

  // ------------------------------------------------------------------ reactor block
  const B = H.block;
  const C = H.central;
  const hallWall = C.x1 + 1.0;
  const sides: THREE.BufferGeometry[] = [];
  const floors: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? B.x0 : hallWall;
    const x1 = s < 0 ? -hallWall : B.x1;
    sides.push(shellAt(x0, x1, 0, B.roof, B.z0, B.z1, wall, { roof: 0.6, open: [s < 0 ? 'x1' : 'x0'] }));
    const inner0 = s < 0 ? B.x0 + wall : hallWall;
    const inner1 = s < 0 ? -hallWall : B.x1 - wall;
    const z0 = B.z0 + wall;
    const z1 = B.z1 - wall;
    // ground floor, the floor of the drum separators' compartment, and the wall between the pumps and the headers
    floors.push(boxAt(inner0, inner1, 0, 0.3, z0, z1));
    floors.push(boxAt(inner0, inner1, H.drumFloor - 0.6, H.drumFloor, z0, z1));
    const px = s * 25.4;
    floors.push(boxAt(px - 0.4, px + 0.4, 0.3, H.drumFloor - 0.6, z0, z1));
    // the floor of the motor hall, with the pumps coming up through it
    const P = CIRCUIT.pump;
    const m0 = s < 0 ? inner0 : px + 0.4;
    const m1 = s < 0 ? px - 0.4 : inner1;
    floors.push(
      slabAt(
        m0,
        m1,
        H.motorFloor - 0.6,
        H.motorFloor,
        z0,
        z1,
        P.z.map((z) => [s * P.x, z, P.tankRadius * 0.62 + 0.15] as [number, number, number]),
      ),
    );
    // the wall of the central hall where there is no vault behind it
    for (const e of [-1, 1]) {
      const za = e < 0 ? z0 : REACTOR.vault.half + REACTOR.vault.wall;
      const zb = e < 0 ? -(REACTOR.vault.half + REACTOR.vault.wall) : z1;
      floors.push(boxAt(s < 0 ? -hallWall : C.x1, s < 0 ? C.x0 : hallWall, 0.3, C.floor - 1.0, za, zb));
    }
  }
  part(sides, 'reactorBlock');
  part(floors, 'blockFloors', dark);

  // --- the central hall: a high bay over the reactor, with the floor the refuelling machine works over
  const hall: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    hall.push(boxAt(s < 0 ? -hallWall : C.x1, s < 0 ? C.x0 : hallWall, C.floor - 1.0, C.roof, C.z0 + wall, C.z1 - wall));
    hall.push(boxAt(-hallWall, hallWall, 0, C.roof, s < 0 ? C.z0 : C.z1 - wall, s < 0 ? C.z0 + wall : C.z1));
  }
  hall.push(boxAt(-hallWall, hallWall, C.roof - 0.6, C.roof, C.z0, C.z1));
  const hallMesh = part(hall, 'centralHall', pale);
  part(slabAt(C.x0, C.x1, C.floor - 1.0, C.floor, C.z0 + wall, C.z1 - wall, [[0, 0, plugFloorRadius]]), 'hallFloor', dark);

  // --- under the reactor: the steam distribution corridor, and the two storeys of the pressure suppression pool
  const px = 24;
  const pz = REACTOR.vault.half + REACTOR.vault.wall + 1.0;
  const [upper, lower] = H.pool;
  part(
    [
      shellAt(-px, px, lower - 1.2, H.corridor, -pz, pz, wall, { floor: 1.2, roof: 0.5 }),
      boxAt(-px + wall, px - wall, upper - 0.4, upper, -pz + wall, pz - wall),
      shellAt(-(pz - 1), pz - 1, H.corridor, H.underReactor, -(pz - 1), pz - 1, REACTOR.vault.wall),
    ],
    'pool',
    dark,
  );
  const water = b.mat('poolWater', () => rig.M('paintBlue', 'fluid', () => 30, { color: 0x2f7fd0, metalness: 0, roughness: 0.2, opacity: 0.7, clearcoat: 0 }));
  rig.part(b.add(merge([boxAt(-px + wall, px - wall, lower, lower + 1.2, -pz + wall, pz - wall), boxAt(-px + wall, px - wall, upper, upper + 1.2, -pz + wall, pz - wall)]), water, b.buildings, false), 'poolWater');

  // --- the refuelling machine: a bridge across the hall on rails along it, and a trolley carrying the container
  const crane = H.crane;
  const railX = crane.span / 2;
  const yellow = b.mat('machine', () => rig.M('paintYellow', 'casing', TEMP.ambient, { color: 0xc9a227 }));
  const bridgeZ = 2.625;
  const rails: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    rails.push(boxAt(s * railX - 0.5, s * railX + 0.5, crane.rail - 0.6, crane.rail, C.z0 + wall, C.z1 - wall));
    // brackets down the wall
    for (let z = C.z0 + 4; z < C.z1; z += 7.6) rails.push(boxAt(s * railX - 0.5, s * (C.x1 + 0.02), crane.rail - 2.2, crane.rail - 0.6, z - 0.3, z + 0.3));
    rails.push(boxAt(s * railX - 0.9, s * railX + 0.9, crane.rail, crane.rail + 1.1, bridgeZ - 3.4, bridgeZ + 3.4));
  }
  for (const e of [-1, 1]) rails.push(boxAt(-railX, railX, crane.rail + 0.2, crane.rail + 2.0, bridgeZ + e * 2.6 - 0.45, bridgeZ + e * 2.6 + 0.45));
  const bridge = part(rails, 'refuellingMachine', yellow, 'machineBridge');
  const machine = new THREE.Group();
  b.buildings.add(machine);
  const mx = 3.125;
  machine.position.set(mx, 0, bridgeZ);
  const trolley = [
    boxAt(-3.0, 3.0, crane.rail + 2.0, crane.rail + 3.0, -3.2, 3.2),
    // the container: a shielded tube tall enough to take a whole fuel assembly, reaching down to just above the floor
    drumAt(1.45, C.floor + 1.4, crane.rail + 7.5, 0, 0, 28),
    drumAt(0.9, crane.rail + 7.5, crane.rail + 10.5, 0, 0, 20),
    drumAt(0.5, C.floor + 0.5, C.floor + 1.4, 0, 0, 16),
  ];
  rig.part(b.add(merge(trolley), yellow, machine), 'refuellingMachine');
  rig.tag(v3(mx, crane.rail + 12, bridgeZ), 'refuellingMachine');

  // ------------------------------------------------------------------ deaerator bay, with the control room
  const bay = T.bay;
  part(shellAt(bay.x0, bay.x1, 0, bay.roof, T.z0, T.z1, 0.7, { roof: 0.5 }), 'deaeratorBay');
  part(
    [boxAt(bay.x0 + 0.7, bay.x1 - 0.7, 0, 0.3, T.z0 + 0.7, T.z1 - 0.7), ...bay.floors.map((level) => boxAt(bay.x0 + 0.7, bay.x1 - 0.7, level - 0.4, level, T.z0 + 0.7, T.z1 - 0.7))],
    'bayFloors',
    dark,
  );
  // the control room of the unit, on the +10 floor: the mimic wall, the desks in front of it, and the operators' places
  const room = bay.floors[1];
  const lit = b.mat('controlRoom', () => rig.M('paintGrey', 'casing', TEMP.ambient, { color: 0x8f9a8c, emissive: 0x2d3a2c, emissiveIntensity: 0.9 }));
  const desks: THREE.BufferGeometry[] = [boxAt(bay.x0 + 1.0, bay.x0 + 1.5, room, room + 3.4, -11, 11)];
  // (their ends keep clear of the pumps' planes, where a section through a loop passes: a face lying in a section plane is cut or kept as the rounding falls)
  for (const [z0, z1] of [
    [-9.5, -3.8],
    [-3.1, 3.1],
    [3.8, 9.5],
  ] as [number, number][]) {
    desks.push(boxAt(bay.x0 + 5.2, bay.x0 + 6.6, room, room + 1.05, z0, z1));
  }
  part(desks, 'controlRoom', lit);
  rig.tag(v3(bay.x0 + 4, room + 4.4, 0), 'controlRoom');

  // ------------------------------------------------------------------ turbine hall
  const TH = T.hall;
  const panel = b.mat('hallPanels', () => rig.M('paintGrey', 'casing', TEMP.ambient, { color: 0xb4b8b6, metalness: 0.1, roughness: 0.8, cut: 0xc9c2b2, clearcoat: 0 }));
  part([shellAt(TH.x0, TH.x1, TH.basement - 0.8, TH.roof, T.z0, T.z1, 0.7, { floor: 0.8, roof: 0.5, open: ['x0'] }), boxAt(TH.x0 - 0.7, TH.x0, TH.basement - 0.8, 0, T.z0, T.z1)], 'turbineHall', panel);
  // the operating floor, open round each set so that the cylinders sit in it and exhaust down into their condensers
  const holes = sets.map((s) => [TH.axis - 5.6, TH.axis + 5.6, s.back + 16.5, s.front + 1.8] as [number, number, number, number]);
  part(slabAt(TH.x0, TH.x1 - 0.7, TH.floor - 0.5, TH.floor, T.z0 + 0.7, T.z1 - 0.7, [], holes), 'turbineFloor', dark);
  const found: THREE.BufferGeometry[] = [];
  for (const s of sets) {
    for (const z of s.between) for (const e of [-1, 1]) found.push(boxAt(TH.axis + e * 5.5 - 0.55, TH.axis + e * 5.5 + 0.55, TH.basement, TH.floor - 0.5, z - 0.55, z + 0.55));
    for (const z of s.between.slice(0, 6)) found.push(boxAt(TH.axis - 6.0, TH.axis + 6.0, TH.floor - 1.5, TH.floor - 0.5, z - 0.5, z + 0.5));
    for (const e of [-1, 1]) found.push(boxAt(TH.axis + e * 2.3 - 0.5, TH.axis + e * 2.3 + 0.5, TH.basement, TH.floor - 0.5, s.back + 4, s.back + 15.8));
  }
  part(found, 'foundations', dark);
  // the travelling crane under the roof
  const cranes: THREE.BufferGeometry[] = [];
  for (const x of [TH.x0 + 1.2, TH.x1 - 1.9]) cranes.push(boxAt(x - 0.5, x + 0.5, TH.roof - 6.6, TH.roof - 6.0, T.z0 + 0.7, T.z1 - 0.7));
  cranes.push(boxAt(TH.x0 + 0.7, TH.x1 - 1.4, TH.roof - 6.0, TH.roof - 4.2, -42, -39), boxAt(TH.axis - 3, TH.axis + 3, TH.roof - 6.3, TH.roof - 3.9, -43.5, -37.5));
  b.wall(merge(cranes), yellow);
  // a band of windows along the outer wall
  const glass = b.mat('glass', () => rig.M('paintBlue', 'casing', TEMP.ambient, { color: 0x2c3e50, metalness: 0.6, roughness: 0.2 }));
  const windows: THREE.BufferGeometry[] = [];
  for (let z = T.z0 + 5; z < T.z1 - 8; z += 9) windows.push(boxAt(TH.x1 - 0.02, TH.x1 + 0.06, 14.5, 26, z, z + 7.4));
  b.wall(merge(windows), glass);

  // ------------------------------------------------------------------ the block shared with unit 3, and the vent stack
  const A = H.auxiliary;
  part([shellAt(B.x0, B.x1, 0, B.roof, A.z0, A.z1, wall, { roof: 0.6, open: ['z0'] }), shellAt(-hallWall, hallWall, B.roof, C.roof, A.z0, A.z1, wall, { roof: 0.6, open: ['z0'] })], 'auxiliary');
  const S = H.stack;
  const stack: THREE.BufferGeometry[] = [boxAt(S.x - 6, S.x + 6, C.roof, S.bottom, S.z - 6, S.z + 6), ringAt(S.radius - 0.3, S.radius, S.bottom, S.top, S.x, S.z, 40)];
  for (let y = S.bottom + 12; y < S.top - 4; y += 12.5) stack.push(ringAt(S.radius, S.radius + 1.3, y, y + 0.3, S.x, S.z, 40));
  part(stack, 'stack', b.mat('stack', () => rig.M('paintWhite', 'casing', TEMP.ambient, { color: 0xc9c6bf, clearcoat: 0, roughness: 0.8 })));
  rig.tag(v3(S.x, S.top + 4, S.z), 'stack');

  // ------------------------------------------------------------------ people, for scale
  const { body, helmet } = figureGeometry();
  const overalls = b.mat('overalls', () => rig.M('paintWhite', 'fixture', TEMP.ambient, { color: 0xe8e6e0, clearcoat: 0, roughness: 0.8 }));
  const cap = b.mat('cap', () => rig.M('paintWhite', 'fixture', TEMP.ambient, { color: 0xf4f4f0, clearcoat: 0 }));
  const stand = (x: number, y: number, z: number, turn: number, id: string): void => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = turn;
    b.buildings.add(g);
    b.add(body, overalls, g);
    b.add(helmet, cap, g);
    rig.part(g, 'figure', id);
  };
  stand(-7.6, C.floor, 4.2, 1.2, 'figureHall');
  stand(TH.axis - 8.5, TH.floor, sets[0]!.front - 20, 1.6, 'figureTurbine');
  stand(bay.x0 + 7.6, room, -0.6, -Math.PI / 2, 'figureControl');
  stand(TH.x1 + 6, 0, sets[0]!.generator + 9, 2.2, 'figureOutside');
  stand(CIRCUIT.pump.x - 3.2, H.motorFloor, 0, -1.4, 'figurePumps');

  return { machine, bridge, hall: hallMesh };
}
