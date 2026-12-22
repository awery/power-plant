// The steam side: the four steam lines from the drum separators, the two turbogenerators with
// their separator-reheaters and condensers, the deaerators and feed pumps that send the water
// back, the cooling water of the condensers and the way out of the electricity. Sizes of the
// machines are those of site.ts; the runs of the pipes are tidy inventions between true ends.

import * as THREE from 'three';
import { hollow, latheX, merge, v3 } from '../../../core/geom';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import type { Build, Loop, Temp } from './build';
import { TEMP } from './build';
import { CIRCUIT, TURBINE_HALL } from './site';
import { boxAt, drumAt, filleted, PipeBundle, vesselAt } from './solids';

export type SetName = 7 | 8;

export interface TurbineModel {
  set: SetName;
  /** what turns: the shaft with its blades, and the generator's rotor */
  rotor: THREE.Object3D;
  /** middle of the high-pressure cylinder, of the four low-pressure ones and of the generator, along the hall */
  hp: number;
  lp: number[];
  generator: number;
  /** where the set begins and ends along the hall, and where its bearings stand */
  front: number;
  back: number;
  between: number[];
}

export interface Route {
  path: THREE.Vector3[];
  radius: number;
}

export interface SteamPlant {
  turbines: TurbineModel[];
  /** out of the top of a drum separator into the collector above it */
  risers: (Route & { loop: Loop })[];
  /** drum separators to a turbine's stop valves: one line from each loop to each turbine */
  steamLines: (Route & { loop: Loop; set: SetName })[];
  /** through a turbine: high-pressure cylinder, separator-reheater, low-pressure cylinder, down into the condenser */
  expansion: (Route & { set: SetName })[];
  /** through the blading of a cylinder, from its middle out to one end: a ring about the shaft that widens as the steam expands */
  blading: { set: SetName; low: boolean; from: number; to: number; hub: number; tip: [number, number] }[];
  /** out of the end of a low-pressure cylinder, down into its condenser */
  exhaust: (Route & { set: SetName })[];
  /** past the turbine, straight to the condensers */
  bypass: (Route & { set: SetName })[];
  /** condenser hotwells to the deaerators */
  condensate: (Route & { set: SetName })[];
  /** deaerators to the feed pumps' suction header */
  toFeedPumps: Route[];
  /** each feed pump, from the suction header to the discharge header */
  feedPumps: (Route & { n: number })[];
  /** feed pumps to the drum separators of a loop */
  feed: (Route & { loop: Loop })[];
  /** cooling water in and out of a turbine's condensers */
  cooling: (Route & { set: SetName })[];
  /** generator to the grid */
  power: (Route & { set: SetName })[];
}

const T = TURBINE_HALL;
const AXIS = T.hall.axis;
const SHAFT = T.shaft;

/** Where the parts of a set lie along the hall: it starts 28 m on the reactor's side of its middle and runs away from unit 3. */
function layoutOf(zc: number): { lp: number[]; hp: number; generator: number; exciter: number; front: number; back: number } {
  const front = zc + 28;
  let z = front;
  const take = (length: number, gap: number): number => {
    const mid = z - length / 2;
    z -= length + gap;
    return mid;
  };
  const lp1 = take(T.lowPressure.length, 0.8);
  const lp2 = take(T.lowPressure.length, 0.8);
  const hp = take(T.highPressure.length, 0.8);
  const lp3 = take(T.lowPressure.length, 0.8);
  const lp4 = take(T.lowPressure.length, 1.4);
  const generator = take(T.generator.length, 0.5);
  const exciter = take(T.exciter.length, 0);
  return { lp: [lp1, lp2, lp3, lp4], hp, generator, exciter, front, back: z };
}

/** A hollow casing of revolution about the shaft: `profile` gives its outer radius along the hall. */
function casing(profile: [number, number][], wall: number, bore: number, segments = 40): THREE.BufferGeometry {
  const n = profile.length;
  const z0 = profile[0]![0];
  const z1 = profile[n - 1]![0];
  const dir = Math.sign(z1 - z0);
  const loop: [number, number][] = [[z0, bore], ...profile, [z1, bore], [z1 - dir * wall, bore]];
  for (let i = n - 1; i >= 0; i--) {
    const [z, r] = profile[i]!;
    const zi = i === 0 ? z0 + dir * wall : i === n - 1 ? z1 - dir * wall : z;
    loop.push([zi, Math.max(bore + 0.02, r - wall)]);
  }
  loop.push([z0 + dir * wall, bore]);
  // the lathe turns about x: lay its axis along the hall, on the shaft
  return latheX(loop, segments).rotateY(-Math.PI / 2).translate(AXIS, SHAFT, 0);
}

export function buildSteamPlant(b: Build): SteamPlant {
  const { rig, sim } = b;
  const o = sim.outputs;
  const plant: SteamPlant = { turbines: [], risers: [], steamLines: [], expansion: [], blading: [], exhaust: [], bypass: [], condensate: [], toFeedPumps: [], feedPumps: [], feed: [], cooling: [], power: [] };

  const pipeMat = (name: string, temp: Temp, color = 0xc3c7ca) => b.steel(name, temp, { color, metalness: 0.35, roughness: 0.55 });
  /** Lay pipes of one kind as one part. */
  const lay = (routes: Route[], sides: number, mat: THREE.Material, key: string, id = key, live?: (u: UnitSystem) => string): void => {
    if (!routes.length) return;
    const r = routes[0]!.radius;
    const bundle = new PipeBundle(r, sides, 'closed', r > 0.18 ? r * 0.86 : 0);
    for (const route of routes) bundle.add(filleted(route.path, Math.max(0.6, r * 2.2), 4));
    rig.part(b.add(bundle.build(), mat), key, id, live ? { live } : {});
  };

  const sets = T.sets.map((s) => ({ set: s.name as SetName, ...layoutOf(s.z), zc: s.z }));

  // ------------------------------------------------------------------ main steam lines
  // Risers from the top of each drum into a collector above it; the two collectors of a loop
  // are joined at each end, and from each end one line leaves for a turbine.
  const D = CIRCUIT.drum;
  const top = D.y + D.radius + D.wall;
  const collectorY = top + 2.6;
  for (const side of [-1, 1]) {
    const loop: Loop = side < 0 ? 1 : 2;
    const mat = pipeMat(`steamPipes${loop}`, TEMP.saturation(loop), 0xd7dadc);
    const small: Route[] = [];
    const collectors: THREE.BufferGeometry[] = [];
    for (const dx of D.x) {
      const x = side * dx;
      for (const z of [-9, -3, 3, 9]) small.push({ path: [v3(x, top - 0.05, z), v3(x, collectorY, z)], radius: 0.2 });
      collectors.push(hollow(vesselAt(0.36, 25, x, collectorY, 0, 'z', 20), vesselAt(0.31, 24.8, x, collectorY, 0, 'z', 20)));
    }
    lay(small, 10, mat, 'steamCollector', `steamRisers${loop}`);
    for (const riser of small) plant.risers.push({ ...riser, loop });
    rig.part(b.add(merge(collectors), mat), 'steamCollector', `steamCollector${loop}`);
    sets.forEach((s, i) => {
      // towards unit 3 for the nearer turbine, away from it for the farther one
      const end = i === 0 ? 1 : -1;
      const ze = end * 12.2;
      const inner = side * D.x[0];
      const outer = side * D.x[1];
      const path: THREE.Vector3[] = [];
      if (side > 0) {
        // the loop on the turbines' side: out over the pump hall, down inside the wall of the block, through the deaerator bay
        path.push(v3(inner, collectorY, ze), v3(outer, collectorY, ze), v3(33.4, collectorY, ze), v3(33.4, 34.2, ze), v3(50.2, 34.2, ze));
      } else {
        // the far loop: down beside the central hall and under its floor, clear of the reactor vault
        const zx = end * 19.5;
        path.push(v3(outer, collectorY, ze), v3(inner, collectorY, ze), v3(inner, collectorY, zx), v3(-14.3, collectorY, zx), v3(-14.3, 32.6, zx), v3(50.2, 32.6, zx));
      }
      const zl = path[path.length - 1]!.z;
      const lane = side > 0 ? 58.5 : 61.5;
      const level = side > 0 ? 20.4 : 22.0;
      const valveX = AXIS + (side > 0 ? -1 : 1) * (T.highPressure.radius + 1.0);
      path.push(v3(50.2, level, zl), v3(lane, level, zl), v3(lane, level, s.hp + side * 0.9), v3(valveX, level, s.hp + side * 0.9), v3(valveX, SHAFT + 0.6, s.hp + side * 0.9));
      plant.steamLines.push({ loop, set: s.set, path, radius: CIRCUIT.steamLine });
    });
    lay(
      plant.steamLines.filter((l) => l.loop === loop),
      16,
      mat,
      'steamLine',
      `steamLine${loop}`,
      (u) => `${formatValue(o[`steam${loop}`] ?? 0, 'tonneFlow', u)} from loop ${loop} · header ${formatValue(o.steamHeader ?? 0, 'pressure', u)}`,
    );
  }
  rig.tag(v3(33.4, collectorY + 1.6, 12.2), 'steamLine', 'steamLine2');

  // ------------------------------------------------------------------ the turbogenerators
  const LP = T.lowPressure;
  const HP = T.highPressure;
  const G = T.generator;
  const E = T.exciter;
  for (const s of sets) {
    const name = s.set;
    const tg = `tg${name}`;
    const group = new THREE.Group();
    b.plant.add(group);
    const lpTemp: Temp = (sm) => 60 + 70 * Math.min(1, (sm.outputs[`${tg}Steam`] ?? 0) / 700);
    const live = (u: UnitSystem): string =>
      `${formatValue(o[`${tg}Output`] ?? 0, 'megawatt', u)} · ${formatValue(o[`${tg}Rpm`] ?? 0, 'rpm', u)} · ${formatValue(o[`${tg}Steam`] ?? 0, 'tonneFlow', u)} of steam · condenser ${formatValue(o[`${tg}Vacuum`] ?? 0, 'smallPressure', u)}`;

    // --- casings
    const lpShells = s.lp.map((z) =>
      casing(
        [
          [z + LP.length / 2, 1.5],
          [z + LP.length / 2 - 0.5, LP.radius],
          [z - LP.length / 2 + 0.5, LP.radius],
          [z - LP.length / 2, 1.5],
        ],
        0.14,
        0.42,
      ),
    );
    // the exhaust of each low-pressure cylinder goes down through the floor into its condenser
    const necks = s.lp.map((z) => hollow(boxAt(AXIS - 3.4, AXIS + 3.4, T.condenser.top, T.hall.floor + 0.6, z - 2.9, z + 2.9), boxAt(AXIS - 3.25, AXIS + 3.25, T.condenser.top - 0.2, T.hall.floor + 0.8, z - 2.75, z + 2.75)));
    const lpMesh = b.add(merge([...lpShells, ...necks]), rig.M('paintGrey', 'casing', lpTemp, { color: 0x8793a0 }), group);
    rig.part(lpMesh, 'lowPressure', `lowPressure${name}`, { live });
    const hpMesh = b.add(
      casing(
        [
          [s.hp + HP.length / 2, 0.9],
          [s.hp + HP.length / 2 - 0.7, HP.radius],
          [s.hp - HP.length / 2 + 0.7, HP.radius],
          [s.hp - HP.length / 2, 0.9],
        ],
        0.22,
        0.42,
      ),
      rig.M('paintGrey', 'casing', TEMP.steam, { color: 0x6d7b8a }),
      group,
    );
    rig.part(hpMesh, 'highPressure', `highPressure${name}`, { live });
    // stop and control valves either side of the high-pressure cylinder, where the steam lines end
    const chests: THREE.BufferGeometry[] = [];
    for (const e of [-1, 1]) chests.push(boxAt(AXIS + e * (HP.radius + 0.3), AXIS + e * (HP.radius + 1.7), SHAFT - 0.7, SHAFT + 0.8, s.hp - 1.6, s.hp + 1.6));
    rig.part(b.add(merge(chests), b.steel('valveChests', TEMP.steam, { color: 0x596573 }), group), 'stopValves', `stopValves${name}`, {
      live: () => `stop valves ${(o[`${tg}StopValve`] ?? 0) > 0.5 ? 'open' : 'closed'} · control valves ${((o[`${tg}Valve`] ?? 0) * 100).toFixed(0)} %`,
    });
    // bearing pedestals between the cylinders
    const pedestals: THREE.BufferGeometry[] = [];
    const between = [s.front + 0.9, (s.lp[0]! + s.lp[1]!) / 2, (s.lp[1]! + s.hp) / 2 - 0.4, (s.hp + s.lp[2]!) / 2 + 0.4, (s.lp[2]! + s.lp[3]!) / 2, s.lp[3]! - LP.length / 2 - 0.7, s.generator - G.length / 2 - 0.3];
    for (const z of between) pedestals.push(boxAt(AXIS - 0.9, AXIS + 0.9, T.hall.floor, SHAFT + 0.75, z - 0.36, z + 0.36));
    b.add(merge(pedestals), b.steel('pedestals', () => 50, { color: 0x4c535b, metalness: 0.5, roughness: 0.6 }), group);

    // --- generator and exciter
    const gz = s.generator;
    const stator = casing(
      [
        [gz + G.length / 2, 1.2],
        [gz + G.length / 2 - 0.3, G.radius],
        [gz - G.length / 2 + 0.3, G.radius],
        [gz - G.length / 2, 1.2],
      ],
      0.55,
      0.5,
    );
    const feet = boxAt(AXIS - 2.3, AXIS + 2.3, T.hall.floor, SHAFT - 1.2, gz - G.length / 2 + 0.6, gz + G.length / 2 - 0.6);
    const genMesh = b.add(merge([stator, feet]), rig.M('paintRed', 'casing', (sm) => 40 + 35 * Math.min(1, (sm.outputs[`${tg}Output`] ?? 0) / 500e6), { color: 0x9a3b2c }), group);
    rig.part(genMesh, 'generator', `generator${name}`, { live: (u) => `${formatValue(o[`${tg}Output`] ?? 0, 'megawatt', u)} · ${(o[`${tg}Frequency`] ?? 0).toFixed(2)} Hz` });
    const ez = s.exciter;
    const exMesh = b.add(
      merge([
        casing(
          [
            [ez + E.length / 2, 0.6],
            [ez + E.length / 2 - 0.2, E.radius],
            [ez - E.length / 2 + 0.2, E.radius],
            [ez - E.length / 2, 0.6],
          ],
          0.3,
          0.3,
          28,
        ),
        boxAt(AXIS - 1.1, AXIS + 1.1, T.hall.floor, SHAFT - 0.5, ez - E.length / 2 + 0.3, ez + E.length / 2 - 0.3),
      ]),
      rig.M('paintGrey', 'casing', () => 45, { color: 0x4f6b8c }),
      group,
    );
    rig.part(exMesh, 'exciter', `exciter${name}`);

    // --- the rotor: one shaft from the first low-pressure cylinder to the exciter
    const rotor = new THREE.Group();
    rotor.position.set(AXIS, SHAFT, 0);
    group.add(rotor);
    const profile: [number, number][] = [[s.front + 1.2, 0]];
    const blades: THREE.BufferGeometry[] = [];
    const reach = (z: number, r: number): void => {
      const last = profile[profile.length - 1]!;
      profile.push([z, last[1]], [z, r]);
    };
    const stage = (z: number, hub: number, tip: number, count: number): void => {
      for (let k = 0; k < count; k++) {
        blades.push(new THREE.BoxGeometry(0.07, tip - hub + 0.04, 0.26).rotateY(0.55).translate(0, (hub + tip) / 2, z).rotateZ((k / count) * Math.PI * 2));
      }
    };
    profile.push([s.front + 1.2, 0.3]);
    const cylinder = (mid: number, length: number, hubIn: number, hubOut: number, tipIn: number, tipOut: number, stages: number): void => {
      // two flows, from the middle out to both ends
      const half = length / 2 - 0.75;
      reach(mid + half + 0.2, 0.3);
      reach(mid + half + 0.2, hubOut);
      reach(mid + 0.25, hubIn);
      profile.push([mid - 0.25, hubIn]);
      profile.push([mid - half - 0.2, hubOut]);
      reach(mid - half - 0.2, 0.3);
      for (let k = 0; k < stages; k++) {
        const t = (k + 0.5) / stages;
        const hub = hubIn + (hubOut - hubIn) * t;
        const tip = tipIn + (tipOut - tipIn) * t * t;
        for (const e of [-1, 1]) stage(mid + e * (0.45 + (half - 0.45) * t), hub - 0.02, tip, 20);
      }
    };
    for (const e of [-1, 1]) {
      plant.blading.push({ set: name, low: false, from: s.hp + e * 0.3, to: s.hp + e * (HP.length / 2 - 0.8), hub: 0.66, tip: [0.85, HP.radius - 0.4] });
      for (const z of s.lp) {
        const end = z + e * (LP.length / 2 - 0.8);
        plant.blading.push({ set: name, low: true, from: z + e * 0.3, to: end, hub: 0.85, tip: [1.25, LP.radius - 0.35] });
        plant.exhaust.push({ set: name, radius: 1.5, path: [v3(AXIS, SHAFT - 1.2, end), v3(AXIS, T.hall.floor - 0.5, z + e * 1.6), v3(AXIS, T.condenser.top - 1.4, z + e * 1.6)] });
      }
    }
    cylinder(s.lp[0]!, LP.length, 0.75, 0.95, 1.25, LP.radius - 0.35, 5);
    cylinder(s.lp[1]!, LP.length, 0.75, 0.95, 1.25, LP.radius - 0.35, 5);
    cylinder(s.hp, HP.length, 0.6, 0.72, 0.85, HP.radius - 0.4, 5);
    cylinder(s.lp[2]!, LP.length, 0.75, 0.95, 1.25, LP.radius - 0.35, 5);
    cylinder(s.lp[3]!, LP.length, 0.75, 0.95, 1.25, LP.radius - 0.35, 5);
    // the generator's rotor and the exciter's
    reach(gz + G.length / 2 - 0.9, 0.3);
    reach(gz + G.length / 2 - 0.9, 0.58);
    reach(gz - G.length / 2 + 0.9, 0.3);
    reach(ez + E.length / 2 - 0.5, 0.3);
    reach(ez + E.length / 2 - 0.5, 0.4);
    reach(ez - E.length / 2 + 0.5, 0.2);
    reach(s.back + 0.2, 0);
    const turning = rig.M('steel', 'internal', lpTemp, { color: 0xb3b8be, metalness: 0.9, roughness: 0.35 });
    b.add(latheX(profile, 28).rotateY(-Math.PI / 2), turning, rotor);
    b.add(merge(blades), rig.M('steel', 'internal', lpTemp, { color: 0xc9a25a, metalness: 0.85, roughness: 0.4 }), rotor);
    // the slots of the generator's rotor, so that it can be seen to turn
    const slots: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 12; k++) slots.push(new THREE.BoxGeometry(0.09, 0.14, G.length - 2.6).translate(0, 0.56, gz).rotateZ((k / 12) * Math.PI * 2));
    b.add(merge(slots), rig.M('copper', 'internal', () => 70), rotor);
    rig.part(rotor, 'rotor', `rotor${name}`, { live: (u) => formatValue(o[`${tg}Rpm`] ?? 0, 'rpm', u) });
    plant.turbines.push({ set: name, rotor, hp: s.hp, lp: s.lp, generator: gz, front: s.front, back: s.back, between });

    // --- condensers, one under each low-pressure cylinder, with their tubes
    const K = T.condenser;
    const shells: THREE.BufferGeometry[] = [];
    const tubes: THREE.BufferGeometry[] = [];
    const boxes: THREE.BufferGeometry[] = [];
    for (const z of s.lp) {
      const x0 = AXIS - K.width / 2;
      const x1 = AXIS + K.width / 2;
      const y0 = K.top - K.height;
      shells.push(hollow(boxAt(x0, x1, y0, K.top, z - K.length / 2, z + K.length / 2), boxAt(x0 + 0.15, x1 - 0.15, y0 + 0.15, K.top - 0.05, z - K.length / 2 + 0.15, z + K.length / 2 - 0.15)));
      for (const e of [-1, 1]) {
        tubes.push(boxAt(x0 + 0.5, x1 - 0.5, y0 + 1.1, K.top - 1.6, z + e * 1.55 - 1.1, z + e * 1.55 + 1.1));
        boxes.push(boxAt(e > 0 ? x1 : x0 - 0.9, e > 0 ? x1 + 0.9 : x0, y0 + 0.6, K.top - 1.1, z - K.length / 2 + 0.4, z + K.length / 2 - 0.4));
      }
    }
    const condTemp = TEMP.condenser(name);
    rig.part(b.add(merge(shells), rig.M('darkSteel', 'casing', condTemp, { color: 0x56606b }), group), 'condenser', `condenser${name}`, {
      live: (u) => `${formatValue(o[`${tg}Vacuum`] ?? 0, 'smallPressure', u)} · ${formatValue(condTemp(sim), 'temperature', u)}`,
    });
    rig.part(b.add(merge(tubes), rig.M('brass', 'internal', condTemp, { color: 0xa98f4c, roughness: 0.5 }), group), 'condenserTubes', `condenserTubes${name}`);
    rig.part(b.add(merge(boxes), rig.M('paintGrey', 'casing', () => 22, { color: 0x3f7f72 }), group), 'waterBoxes', `waterBoxes${name}`);

    // --- separator-reheaters: two either side of the high-pressure cylinder
    const R = T.reheater;
    const places: [number, number][] = [
      [-1, s.lp[1]!],
      [1, s.lp[1]!],
      [-1, s.lp[2]!],
      [1, s.lp[2]!],
    ];
    const vessels = places.map(([e, z]) => {
      const x = AXIS + e * R.offset;
      return vesselAt(R.radius, R.height, x, T.hall.floor + R.height / 2 + 0.6, z, 'y', 28);
    });
    const skirts = places.map(([e, z]) => drumAt(R.radius * 0.8, T.hall.floor, T.hall.floor + 1.4, AXIS + e * R.offset, z, 24));
    rig.part(b.add(merge([...vessels, ...skirts]), pipeMat('reheaters', (sm) => 120 + 140 * Math.min(1, (sm.outputs[`${tg}Steam`] ?? 0) / 700), 0xcfd2d4), group), 'reheater', `reheater${name}`);

    // --- steam through the set
    const cold: Route[] = [];
    const hot: Route[] = [];
    places.forEach(([e, z], k) => {
      const x = AXIS + e * R.offset;
      const towards = k < 2 ? 1 : -1;
      const lpZ = s.lp[k < 2 ? (e < 0 ? 0 : 1) : e < 0 ? 3 : 2]!;
      const out = [v3(AXIS + e * 0.9, SHAFT - HP.radius + 0.15, s.hp + towards * 1.9), v3(AXIS + e * 0.9, T.hall.floor + 0.9, s.hp + towards * 1.9), v3(x - e * 3.4, T.hall.floor + 0.9, z), v3(x - e * (R.radius - 0.1), T.hall.floor + 2.6, z)];
      const back = [v3(x, T.hall.floor + R.height + 0.5, z), v3(x, T.hall.floor + R.height + 2.2, z), v3(AXIS + e * 1.2, T.hall.floor + R.height + 2.2, lpZ), v3(AXIS + e * 1.2, SHAFT + LP.radius - 0.2, lpZ)];
      cold.push({ path: out, radius: 0.45 });
      hot.push({ path: back, radius: 0.55 });
      plant.expansion.push({ set: name, radius: 0.5, path: [v3(AXIS + e * (HP.radius + 1.0), SHAFT + 0.4, s.hp), v3(AXIS + e * 0.9, SHAFT, s.hp + towards * 1.2), ...out, v3(x, T.hall.floor + 5, z), ...back, v3(AXIS, SHAFT, lpZ), v3(AXIS, K.top - 2, lpZ)] });
    });
    const reheatMat = pipeMat(`reheatPipes${name}`, (sm) => 100 + 100 * Math.min(1, (sm.outputs[`${tg}Steam`] ?? 0) / 700));
    lay(cold, 12, reheatMat, 'reheatPipes', `coldReheat${name}`);
    lay(hot, 12, reheatMat, 'reheatPipes', `hotReheat${name}`);

    // --- past the turbine: the bypass valves (BRU-K) let steam straight into the condensers
    const bypass = [v3(58.5, 20.4, s.hp + 4), v3(58.5, 9.4, s.hp + 4), v3(AXIS - K.width / 2 + 0.2, 9.4, s.lp[1]!)];
    plant.bypass.push({ set: name, path: bypass, radius: 0.3 });
    lay([{ path: bypass, radius: 0.3 }], 12, pipeMat('bypass', TEMP.steam, 0xd7dadc), 'bypass', `bypass${name}`, (u) => formatValue(o[`${tg}Bypass`] ?? 0, 'tonneFlow', u));

    // --- condensate: from the hotwells along under the condensers, across the basement, up to the deaerators
    const deaerators = [s.zc + 9.5, s.zc - 9.5];
    const dz = T.deaerator;
    const y0 = K.top - K.height;
    const condensate: Route[] = [];
    const trunk = [v3(AXIS - 2, y0 - 0.9, s.lp[3]! - 2.5), v3(AXIS - 2, y0 - 0.9, s.lp[0]! + 2.5), v3(AXIS - 2, y0 - 0.9, s.zc), v3(57.5, y0 - 0.9, s.zc), v3(49.6, y0 - 0.9, s.zc), v3(49.6, dz.y + dz.radius + 2.2, s.zc)];
    condensate.push({ path: [v3(AXIS - 2, y0 - 0.9, s.lp[3]! - 2.5), v3(AXIS - 2, y0 - 0.9, s.lp[0]! + 2.5)], radius: 0.3 });
    condensate.push({ path: trunk.slice(2), radius: 0.3 });
    for (const z of deaerators) {
      const branch = [v3(49.6, dz.y + dz.radius + 2.2, s.zc), v3(49.6, dz.y + dz.radius + 2.2, z), v3(dz.x, dz.y + dz.radius + 2.2, z), v3(dz.x, dz.y + dz.radius + 1.3, z)];
      condensate.push({ path: branch, radius: 0.3 });
      plant.condensate.push({ set: name, radius: 0.3, path: [...trunk, ...branch.slice(1)] });
    }
    lay(condensate, 12, pipeMat('condensate', condTemp, 0xb9c3d6), 'condensate', `condensate${name}`);
    // condensate pumps beside the trunk
    const cps: THREE.BufferGeometry[] = [];
    for (const k of [-1, 0, 1]) cps.push(drumAt(0.55, T.hall.basement, T.hall.basement + 2.4, 60, s.zc + 2.2 + k * 2.2, 16), drumAt(0.42, T.hall.basement + 2.4, T.hall.basement + 4.4, 60, s.zc + 2.2 + k * 2.2, 16));
    rig.part(b.add(merge(cps), rig.M('paintBlue', 'casing', condTemp, { color: 0x2f6a5e }), group), 'condensatePumps', `condensatePumps${name}`);

    // --- deaerators on the top floor of the bay: a tank with a deaerating column on it
    const tanks: THREE.BufferGeometry[] = [];
    for (const z of deaerators) {
      tanks.push(vesselAt(dz.radius, dz.length, dz.x, dz.y, z, 'z', 28), drumAt(1.05, dz.y + dz.radius - 0.3, dz.y + dz.radius + 2.4, dz.x, z, 20));
      for (const e of [-1, 1]) tanks.push(boxAt(dz.x - 1.3, dz.x + 1.3, 24.0, dz.y - 1.0, z + e * 4.5 - 0.25, z + e * 4.5 + 0.25));
      plant.toFeedPumps.push({ radius: 0.3, path: [v3(dz.x - 1.2, dz.y - dz.radius + 0.2, z), v3(43.0, dz.y - dz.radius - 0.6, z), v3(43.0, 3.0, z)] });
    }
    rig.part(b.add(merge(tanks), pipeMat('deaerators', TEMP.deaerator, 0xcfd2d4), group), 'deaerator', `deaerator${name}`, {
      live: (u) => `${formatValue(o.deaeratorPressure ?? 0, 'pressure', u)} · ${((o.deaeratorLevel ?? 0) * 100).toFixed(0)} % full`,
    });

    // --- cooling water: in along one side of the row of condensers, out along the other
    const zin = s.lp[0]! + 5.2;
    const zout = s.lp[3]! - 5.2;
    const xin = AXIS + K.width / 2 + 1.9;
    const xout = AXIS - K.width / 2 - 1.9;
    const supply = [v3(110, -4.3, zin), v3(xin, -4.3, zin), v3(xin, -4.3, s.lp[3]! - 1)];
    const ret = [v3(xout, -4.3, s.lp[0]! + 1), v3(xout, -4.3, zout), v3(110, -4.3, zout)];
    const mains: Route[] = [
      { path: supply, radius: 0.9 },
      { path: ret, radius: 0.9 },
    ];
    const stubs: Route[] = [];
    for (const z of s.lp) {
      stubs.push({ path: [v3(xin, -4.3, z), v3(xin, y0 + 2.2, z), v3(AXIS + K.width / 2 + 0.85, y0 + 2.2, z)], radius: 0.55 });
      stubs.push({ path: [v3(AXIS - K.width / 2 - 0.85, y0 + 2.2, z), v3(xout, y0 + 2.2, z), v3(xout, -4.3, z)], radius: 0.55 });
    }
    const coolMat = b.steel('coolingPipes', () => 22, { color: 0x3f7f72, metalness: 0.3, roughness: 0.6 });
    lay(mains, 16, coolMat, 'coolingWater', `coolingMains${name}`);
    lay(stubs, 12, coolMat, 'coolingWater', `coolingStubs${name}`);
    const mid = (s.lp[1]! + s.lp[2]!) / 2;
    plant.cooling.push({ set: name, radius: 0.8, path: [...supply.slice(0, 2), v3(xin, -4.3, mid), v3(xin, y0 + 2.2, mid), v3(AXIS + K.width / 2, y0 + 2.6, mid), v3(AXIS - K.width / 2, y0 + 2.6, mid), v3(xout, y0 + 2.2, mid), v3(xout, -4.3, mid), ...ret.slice(1)] });

    // --- the way out of the electricity: a bus duct to the unit transformer outside, and from there to the lines
    const wall = T.hall.x1;
    const duct = [v3(AXIS, SHAFT - G.radius + 0.2, gz), v3(AXIS, 9.6, gz), v3(wall + 4, 9.6, gz), v3(wall + 9, 7.2, gz)];
    const ductBundle = new PipeBundle(0.55, 4, 'closed');
    ductBundle.add(duct);
    rig.part(b.add(ductBundle.build(), b.steel('busDuct', () => 45, { color: 0xb9a15a, metalness: 0.5, roughness: 0.5 }), group), 'busDuct', `busDuct${name}`);
    const tx = wall + 12;
    const transformer: THREE.BufferGeometry[] = [boxAt(tx - 3.5, tx + 3.5, 0, 5.4, gz - 2.6, gz + 2.6), boxAt(tx - 2.2, tx + 2.2, 5.4, 6.6, gz - 1.0, gz + 1.0)];
    for (const e of [-1, 1]) transformer.push(boxAt(tx - 3.0, tx + 3.0, 0.6, 4.6, gz + e * 2.6 - (e < 0 ? 1.1 : 0), gz + e * 2.6 + (e > 0 ? 1.1 : 0)));
    for (const k of [-1, 0, 1]) transformer.push(drumAt(0.22, 5.4, 9.2, tx + 1.2, gz + k * 1.6, 10));
    rig.part(b.add(merge(transformer), rig.M('paintGrey', 'casing', () => 55, { color: 0x77838f }), group), 'transformer', `transformer${name}`, { live: (u) => formatValue(o[`${tg}Output`] ?? 0, 'megawatt', u) });
    const portal: THREE.BufferGeometry[] = [];
    for (const e of [-1, 1]) portal.push(boxAt(tx + 13.6, tx + 14.4, 0, 20, gz + e * 7 - 0.4, gz + e * 7 + 0.4));
    portal.push(boxAt(tx + 13.6, tx + 14.4, 19.2, 20, gz - 7, gz + 7));
    b.add(merge(portal), b.steel('portal', TEMP.ambient, { color: 0x6b7178, metalness: 0.5, roughness: 0.6 }), group);
    plant.power.push({ set: name, radius: 0.4, path: [...duct, v3(tx, 6.4, gz), v3(tx + 1.2, 9.2, gz), v3(tx + 14, 19, gz), v3(GROUND_EDGE, 17, gz)] });

    rig.tag(v3(AXIS, SHAFT + LP.radius + 2.2, s.hp), 'highPressure', `highPressure${name}`, `Turbine ${name}`);
    rig.tag(v3(AXIS, SHAFT + G.radius + 1.6, gz), 'generator', `generator${name}`, `Generator ${name}`);
  }
  rig.tag(v3(T.deaerator.x, T.deaerator.y + 4.6, sets[0]!.zc + 9.5), 'deaerator', 'deaerator7', 'Deaerators');
  rig.tag(v3(AXIS + T.reheater.offset, T.hall.floor + T.reheater.height + 2.6, sets[0]!.lp[1]!), 'reheater', 'reheater7', 'Separator-reheaters');

  // ------------------------------------------------------------------ feedwater
  // Suction header along the bay, five pumps, discharge header, and a line to each loop.
  const F = T.feedPump;
  const zf = (k: number): number => -22 + F.spacing * k;
  const suctionZ: [number, number] = [sets[1]!.zc - 9.5, sets[0]!.zc + 9.5];
  const feedMat = pipeMat('feedPipes', TEMP.feed, 0xb7c6dd);
  lay([{ path: [v3(43.0, 3.0, suctionZ[0]), v3(43.0, 3.0, suctionZ[1])], radius: 0.35 }], 14, pipeMat('feedSuction', TEMP.deaerator, 0xb7c6dd), 'feedSuction');
  lay(plant.toFeedPumps, 12, pipeMat('feedSuction', TEMP.deaerator, 0xb7c6dd), 'feedSuction', 'feedDrops');
  lay([{ path: [v3(48.2, 3.4, zf(0) - 2.5), v3(48.2, 3.4, zf(4) + 1.5)], radius: 0.32 }], 14, feedMat, 'feedLine', 'feedDischarge');
  const pumps: THREE.BufferGeometry[] = [];
  const motors: THREE.BufferGeometry[] = [];
  const stubs: Route[] = [];
  for (let k = 0; k < 5; k++) {
    const z = zf(k);
    pumps.push(vesselAt(0.62, 1.9, F.x + 1.4, F.y + 0.2, z, 'x', 18), boxAt(F.x - 2.4, F.x + 2.6, 0, F.y - 0.55, z - 0.8, z + 0.8));
    motors.push(vesselAt(0.78, 2.6, F.x - 1.1, F.y + 0.2, z, 'x', 18));
    const path = [v3(43.0, 3.0, z), v3(43.0, F.y + 0.2, z), v3(F.x + 1.4, F.y + 0.2, z), v3(F.x + 1.4, 3.4, z), v3(48.2, 3.4, z)];
    stubs.push({ path: [path[0]!, path[1]!, v3(F.x + 0.6, F.y + 0.2, z)], radius: 0.22 }, { path: [v3(F.x + 1.4, F.y + 0.7, z), path[3]!, path[4]!], radius: 0.22 });
    plant.feedPumps.push({ n: k + 1, path, radius: 0.22 });
  }
  rig.part(b.add(merge(pumps), b.steel('feedPumps', TEMP.feed, { color: 0x5f6b78 })), 'feedPump', 'feedPumps', {
    live: (u) => `${[1, 2, 3, 4, 5].filter((n) => (o[`fpFlow${n}`] ?? 0) > 1).length} of 5 running · ${formatValue(o.feedFlow ?? 0, 'tonneFlow', u)} · ${formatValue(o.feedTemperature ?? 0, 'temperature', u)}`,
  });
  b.add(merge(motors), rig.M('paintBlue', 'casing', () => 50, { color: 0x2f6a5e }));
  lay(stubs, 10, feedMat, 'feedLine', 'feedStubs');
  for (const side of [1, -1]) {
    const loop: Loop = side < 0 ? 1 : 2;
    const zl = side > 0 ? -21 : -23.4;
    const riserX = side > 0 ? 40.2 : 38.6;
    const trunk = [v3(48.2, 3.4, zl), v3(riserX, 3.4, zl)];
    // the near loop rises in the bay and goes in over the drum floor; the far one crosses under the central hall first
    if (side > 0) trunk.push(v3(riserX, 36.4, zl), v3(27.4, 36.4, zl));
    else trunk.push(v3(riserX, 28.6, zl), v3(-27.4, 28.6, zl), v3(-27.4, 36.4, zl));
    const routes: Route[] = [{ path: trunk, radius: CIRCUIT.feedLine }];
    const last = trunk[trunk.length - 1]!;
    for (const dx of [...D.x].reverse()) {
      const x = side * dx;
      const branch = [v3(last.x, 36.4, zl), v3(x, 36.4, zl), v3(x, 36.4, -14.8), v3(x, D.y - D.radius - 0.05, -14.8)];
      routes.push({ path: branch.slice(dx === D.x[1] ? 0 : 1), radius: CIRCUIT.feedLine });
      plant.feed.push({ loop, radius: CIRCUIT.feedLine, path: [...trunk, ...branch.slice(1)] });
    }
    lay(routes, 12, feedMat, 'feedLine', `feedLine${loop}`, (u) => `${formatValue(o[`feed${loop}`] ?? 0, 'tonneFlow', u)} to loop ${loop} at ${formatValue(o.feedTemperature ?? 0, 'temperature', u)}`);
  }
  rig.tag(v3(F.x, F.y + 3.2, zf(2)), 'feedPump', 'feedPumps', 'Feed pumps');
  return plant;
}

/** How far out the power lines are drawn. */
const GROUND_EDGE = 136;
