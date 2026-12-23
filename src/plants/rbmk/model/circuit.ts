// The main circulation circuit, two loops alike, one either side of the reactor: drum
// separators, downcomers, suction header, four pumps, pressure header, 22 group headers, and
// from those a lower water line to every fuel channel; from the top of every channel a
// steam-water line back to a drum. The 1,661 lines of each kind are routed one by one so that
// no two of them run through each other; their real runs are a good deal less tidy.

import * as THREE from 'three';
import { cylinder, hollow, merge, v3 } from '../../../core/geom';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { PUMPS } from '../params';
import type { Build, Loop } from './build';
import { TEMP } from './build';
import { CIRCUIT, HALL, REACTOR } from './site';
import { boxAt, drumAt, filleted, PipeBundle, vesselAt } from './solids';

/** One loop's side of the reactor: -1 for loop 1 (x < 0), +1 for loop 2. */
type Side = -1 | 1;

export interface PumpModel {
  loop: Loop;
  /** 1 to 4 along the row */
  n: number;
  /** what turns: impeller, shaft and motor rotor */
  rotor: THREE.Object3D;
  /** from the suction header into the pump, and from the pump to the pressure header */
  suction: THREE.Vector3[];
  discharge: THREE.Vector3[];
}

export interface DrumModel {
  loop: Loop;
  x: number;
  /** height of the water's surface in the model, m */
  level: { value: number };
}

export interface Circuit {
  /** which loop a fuel channel belongs to */
  loopOf(fuel: number): Loop;
  /** the way of the water through one fuel channel: along its group header, down the lower line, up the channel, along the steam-water line into a drum */
  channelRoute(fuel: number): THREE.Vector3[];
  pumps: PumpModel[];
  drums: DrumModel[];
  /** from a drum down to the suction header, a few of them */
  downcomers: { loop: Loop; path: THREE.Vector3[] }[];
  /** from the pressure header up into a group header */
  headerFeeds: { loop: Loop; path: THREE.Vector3[] }[];
  /** the bundles of steam-water lines from the channel tops to the drums, one a loop */
  steamWaterLines: THREE.Mesh[];
}

/** Height of the mid-line of the drums, about which their level is measured. */
const DRUM_Y = CIRCUIT.drum.y;

/** Where the lines to the channels pass through the side of the vault. */
const WALL = REACTOR.vault.half + REACTOR.vault.wall;

export function buildCircuit(b: Build): Circuit {
  const { rig, sim } = b;
  const steamWaterLines: THREE.Mesh[] = [];
  const o = sim.outputs;
  const layout = sim.layout;
  const lat = layout.lattice;
  const C = CIRCUIT;

  // ------------------------------------------------------------------ the lines to every channel
  interface Line {
    fuel: number;
    x: number;
    z: number;
    side: Side;
    lower: THREE.Vector3[];
    upper: THREE.Vector3[];
    header: THREE.Vector3;
    drumEnd: THREE.Vector3;
  }
  const lines: Line[] = Array.from(layout.fuel, (c, fuel) => {
    const x = lat.x(c);
    return { fuel, x, z: lat.y(c), side: x < 0 ? -1 : 1, lower: [], upper: [], header: v3(), drumEnd: v3() };
  });
  const headerFeeds: Circuit['headerFeeds'] = [];
  const groupHeaders = new PipeBundle(C.group.radius, 10, 'closed');

  for (const side of [-1, 1] as Side[]) {
    const loop: Loop = side < 0 ? 1 : 2;
    const mine = lines.filter((l) => l.side === side);

    // --- lower water lines. The channels of a loop are shared out among its 22 group headers
    // in bands across the core; each header lies over the middle of its band.
    const byZ = mine.slice().sort((p, q) => p.z - q.z || p.x - q.x);
    const perHeader = Math.ceil(byZ.length / C.group.count);
    for (let h = 0; h < C.group.count; h++) {
      const group = byZ.slice(h * perHeader, (h + 1) * perHeader);
      if (!group.length) continue;
      const zh = group.reduce((sum, l) => sum + l.z, 0) / group.length;
      // the header, fed from the pressure header through a riser at its outer end
      const feed = [v3(side * C.pressure.x, C.pressure.y + C.pressure.radius * 0.8, zh), v3(side * C.pressure.x, C.group.y, zh), v3(side * (WALL + 0.5), C.group.y, zh)];
      groupHeaders.add(filleted(feed, 0.5, 3));
      headerFeeds.push({ loop, path: feed });
      // Its lines leave it one after another along its length, drop, and run in under the
      // reactor one above the other. The line with the farthest to go sideways leaves farthest
      // out and runs lowest, so that none passes through another's drop or rise.
      group.sort((p, q) => Math.abs(p.z - zh) - Math.abs(q.z - zh) || Math.abs(q.x) - Math.abs(p.x));
      group.forEach((l, j) => {
        const share = group.length > 1 ? j / (group.length - 1) : 0;
        const takeOff = side * (WALL + 0.9 + (C.group.from - WALL - 1.3) * share);
        const run = 15.0 - 2.9 * share;
        l.header = v3(side * C.group.from, C.group.y, zh);
        l.lower = [v3(takeOff, C.group.y, zh), v3(takeOff, run, zh), v3(l.x, run, zh), v3(l.x, run, l.z), v3(l.x, REACTOR.channelBottom, l.z)];
      });
    }

    // --- steam-water lines. Each leaves its channel under the floor, rises to a level of its
    // own in the gap between two rows of channels, runs out sideways over the heads of the
    // channels beyond it, and fans out to a place along one of the two drums.
    const rows = new Map<number, Line[]>();
    for (const l of mine) {
      const key = Math.round(l.z * 1000);
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push(l);
    }
    const runOf = new Map<Line, number>();
    for (const row of rows.values()) {
      // the innermost runs highest
      row.sort((p, q) => Math.abs(p.x) - Math.abs(q.x));
      row.forEach((l, i) => runOf.set(l, 34.2 - 2.4 * (i / 25)));
    }
    for (let d = 0; d < 2; d++) {
      const xd = side * C.drum.x[d]!;
      const forDrum = mine.filter((l) => (Math.round((l.x + l.z) / lat.pitch) & 1) === d).sort((p, q) => p.z - q.z || Math.abs(p.x) - Math.abs(q.x));
      forDrum.forEach((l, m) => {
        const along = -14.2 + 28.4 * (forDrum.length > 1 ? m / (forDrum.length - 1) : 0.5);
        const across = [-0.66, -0.22, 0.22, 0.66][m % 4]!;
        const run = runOf.get(l)!;
        const gap = l.z + lat.pitch / 2;
        const entry = DRUM_Y - Math.sqrt(C.drum.radius ** 2 - across ** 2) + 0.05;
        l.drumEnd = v3(xd + across, DRUM_Y - 0.5, along);
        l.upper = [v3(l.x, REACTOR.outlet, l.z), v3(l.x, run, gap), v3(side * (WALL + 0.8), run, gap), v3(xd + across, DRUM_Y - 2.7, along), v3(xd + across, entry, along)];
      });
    }

    const lower = new PipeBundle(C.waterLine, 5);
    const upper = new PipeBundle(C.steamWaterLine, 5);
    for (const l of mine) {
      lower.add(l.lower);
      upper.add(l.upper);
    }
    const lowerMesh = b.add(lower.build(), b.steel(`waterLines${loop}`, TEMP.inlet(loop), { color: 0x9aa7b4, metalness: 0.6, roughness: 0.5, cut: 0xb4bfca }), b.plant, false);
    rig.part(lowerMesh, 'waterLines', `waterLines${loop}`);
    const upperMesh = b.add(upper.build(), b.steel(`steamWaterLines${loop}`, TEMP.saturation(loop), { color: 0xb9bfc4, metalness: 0.55, roughness: 0.5, cut: 0xcdd3d8 }), b.plant, false);
    rig.part(upperMesh, 'steamWaterLines', `steamWaterLines${loop}`);
    steamWaterLines.push(upperMesh);
  }
  const headerMesh = b.add(groupHeaders.build(), b.steel('groupHeaders', TEMP.inlet(1), { color: 0x7f8b97 }));
  rig.part(headerMesh, 'groupHeaders');

  // ------------------------------------------------------------------ drums, headers and pumps
  const pumps: PumpModel[] = [];
  const drums: DrumModel[] = [];
  const downcomers: Circuit['downcomers'] = [];
  const insulated = (name: string, loop: Loop, hot: boolean) => b.steel(name, hot ? TEMP.saturation(loop) : TEMP.inlet(loop), { color: 0xc3c7ca, metalness: 0.35, roughness: 0.55 });

  for (const side of [-1, 1] as Side[]) {
    const loop: Loop = side < 0 ? 1 : 2;
    const pressure = (u: UnitSystem): string => formatValue(o[`drumPressure${loop}`] ?? 0, 'pressure', u);

    // --- drum separators, with the water in them
    const level = { value: DRUM_Y };
    const downBundle = new PipeBundle(C.downcomer.radius, 12, 'closed', C.downcomer.radius - 0.03);
    C.drum.x.forEach((dx, d) => {
      const x = side * dx;
      const outer = C.drum.radius + C.drum.wall;
      const shell = b.add(hollow(vesselAt(outer, C.drum.length, x, DRUM_Y, 0, 'z', 40), vesselAt(C.drum.radius, C.drum.length - 2 * C.drum.wall, x, DRUM_Y, 0, 'z', 40)), insulated(`drum${loop}`, loop, true));
      rig.part(shell, 'drum', `drum${loop}${d + 1}`, {
        name: `Drum separator ${loop}-${d + 1}`,
        live: (u) => `${pressure(u)} · level ${formatValue(o[`level${loop}`] ?? 0, 'level', u)} · ${formatValue(o[`steam${loop}`] ?? 0, 'tonneFlow', u)} of steam from the loop`,
      });
      const water = b.add(cylinder(C.drum.radius - 0.02, C.drum.length - 1.6, 'z', 32).translate(x, DRUM_Y, 0), b.levelWater(`drumWater${loop}`, level, TEMP.saturation(loop)), b.plant, false);
      rig.part(water, 'drumWater', `drumWater${loop}${d + 1}`);
      drums.push({ loop, x, level });
      // saddles on legs from the floor of the compartment
      const legs: THREE.BufferGeometry[] = [];
      for (const z of [-13.4, -6.6, 6.6, 13.4]) {
        legs.push(boxAt(x - 1.55, x + 1.55, DRUM_Y - outer - 0.5, DRUM_Y - outer + 0.35, z - 0.2, z + 0.2));
        for (const e of [-1, 1]) legs.push(boxAt(x + e * 1.35 - 0.2, x + e * 1.35 + 0.2, HALL.drumFloor, DRUM_Y - outer - 0.5, z - 0.2, z + 0.2));
      }
      b.add(merge(legs), b.steel('supports', TEMP.ambient, { color: 0x4c535b, metalness: 0.5, roughness: 0.6 }), shell);

      // --- downcomers: from the bottom of the drum to the suction header
      for (let k = 0; k < C.downcomer.perDrum; k++) {
        const z = (d ? -11.25 : -12.5) + (d ? 4.5 : 5) * k;
        const zEnd = z * 0.78;
        const path = [
          v3(x, DRUM_Y - C.drum.radius - 0.02, z),
          v3(x, d ? 26.5 : 33.0, z),
          v3(side * (C.suction.x - 1.2), d ? 23.6 : 23.0 + 0.9, zEnd),
          v3(side * (C.suction.x - 0.2), C.suction.y + 0.35, zEnd),
        ];
        downBundle.add(filleted(path, 0.8, 3));
        if (k === 1 || k === 4) downcomers.push({ loop, path });
      }
    });
    const down = b.add(downBundle.build(), insulated(`downcomers${loop}`, loop, false));
    rig.part(down, 'downcomers', `downcomers${loop}`);

    // --- suction and pressure headers
    const header = (at: { x: number; y: number; radius: number; length: number }, key: string, live: (u: UnitSystem) => string): void => {
      const mesh = b.add(hollow(vesselAt(at.radius + 0.05, at.length, side * at.x, at.y, 0, 'z', 28), vesselAt(at.radius - 0.02, at.length - 0.3, side * at.x, at.y, 0, 'z', 28)), insulated(`${key}${loop}`, loop, false));
      rig.part(mesh, key, `${key}${loop}`, { live });
    };
    header(C.suction, 'suctionHeader', (u) => `${formatValue(o[`suctionPressure${loop}`] ?? 0, 'pressure', u)} · ${formatValue(o[`inletT${loop}`] ?? 0, 'temperature', u)}`);
    header(C.pressure, 'pressureHeader', (u) => `${formatValue(o[`headerPressure${loop}`] ?? 0, 'pressure', u)} · ${formatValue(o[`flow${loop}`] ?? 0, 'tonneFlow', u)}`);

    // --- the pumps: tank below the motor floor, motor above it, a pipe in from the suction header and one out to the pressure header
    const P = C.pump;
    const pipes = new PipeBundle(C.pumpPipe, 14, 'closed', C.pumpPipe - 0.045);
    const pipeMat = insulated(`pumpPipes${loop}`, loop, false);
    P.z.forEach((z, i) => {
      const n = i + 1;
      const x = side * P.x;
      const id = `${loop}${n}`;
      const live = (u: UnitSystem): string => {
        const flow = o[`mcpFlow${id}`] ?? 0;
        const speed = (o[`mcpSpeed${id}`] ?? 0) / PUMPS.speed;
        return speed < 0.01 ? 'stopped' : `${formatValue(flow, 'volumeFlow', u)} · ${(speed * 100).toFixed(0)} % speed · ${formatValue(o[`mcpPower${id}`] ?? 0, 'megawatt', u)}`;
      };
      const set = new THREE.Group();
      b.plant.add(set);
      // the tank, with the cover that closes it at the motor floor
      b.add(
        merge([hollow(drumAt(P.tankRadius, P.tankBottom, P.tankTop, x, z, 28), drumAt(P.tankRadius - 0.18, P.tankBottom + 0.25, P.tankTop - 0.2, x, z, 28)), drumAt(P.tankRadius * 0.62, P.tankTop, P.floor + 0.5, x, z, 24)]),
        b.steel(`pumpTank${loop}`, TEMP.inlet(loop), { color: 0x5f6b78, metalness: 0.6, roughness: 0.5 }),
        set,
      );
      // the motor on its stool, with the flywheel that keeps the pump turning for a while when power is lost
      b.add(
        merge([drumAt(P.motorRadius * 0.7, P.floor + 0.5, P.floor + 1.5, x, z, 24), drumAt(P.motorRadius, P.floor + 1.5, P.motorTop - 0.5, x, z, 28), drumAt(P.motorRadius * 0.55, P.motorTop - 0.5, P.motorTop, x, z, 20)]),
        rig.M('paintBlue', 'casing', (s) => 35 + 40 * Math.min(1.2, (s.outputs[`mcpSpeed${id}`] ?? 0) / PUMPS.speed), { color: 0x2f6a5e }),
        set,
      );
      // what turns
      const rotor = new THREE.Group();
      rotor.position.set(x, 0, z);
      set.add(rotor);
      const turning = rig.M('steel', 'internal', TEMP.inlet(loop), { color: 0xb08a4e, metalness: 0.9, roughness: 0.4 });
      const blades: THREE.BufferGeometry[] = [drumAt(0.16, P.tankBottom + 1.2, P.motorTop - 0.7, 0, 0, 12), drumAt(0.95, P.tankBottom + 1.1, P.tankBottom + 1.45, 0, 0, 24)];
      for (let k = 0; k < 6; k++) blades.push(boxAt(0.2, 0.92, P.tankBottom + 1.45, P.tankBottom + 2.0, -0.05, 0.05).rotateY((k / 6) * Math.PI * 2 + 0.3));
      b.add(merge(blades), turning, rotor);
      rig.part(set, 'pump', `pump${id}`, { name: `Main circulation pump ${loop}-${n}`, live });

      const zs = z + 1.35;
      const zd = z - 1.2;
      const suction = [v3(side * C.suction.x, C.suction.y - C.suction.radius * 0.7, zs), v3(side * C.suction.x, 5.0, zs), v3(x, 5.0, z), v3(x, P.tankBottom + 0.1, z)];
      const discharge = [v3(x - side * (P.tankRadius - 0.1), 9.7, z), v3(side * 28.3, 9.7, zd), v3(side * 28.3, C.dischargeLow, zd), v3(side * C.pressure.x, C.dischargeLow, zd), v3(side * C.pressure.x, C.pressure.y - C.pressure.radius * 0.7, zd)];
      pipes.add(filleted(suction, 1.0, 4));
      pipes.add(filleted(discharge, 1.0, 4));
      // valves: a gate on each side of the pump, and the throttle valve after it
      const valves: THREE.BufferGeometry[] = [];
      for (const [vx, vy, vz] of [
        [side * C.suction.x, 14.0, zs],
        [side * 28.3, 8.2, zd],
      ] as [number, number, number][]) {
        valves.push(drumAt(0.62, vy - 0.35, vy + 0.35, vx, vz, 16), boxAt(vx - 0.2, vx + 0.2, vy - 0.2, vy + 0.2, vz - 1.5, vz));
      }
      valves.push(cylinder(0.6, 1.1, 'x', 16).translate(side * 25.2, C.dischargeLow, zd), drumAt(0.14, C.dischargeLow, C.dischargeLow + 1.6, side * 25.2, zd, 8));
      b.add(merge(valves), b.steel('valves', TEMP.inlet(loop), { color: 0x8a2f2a, metalness: 0.4, roughness: 0.5 }), set);
      pumps.push({ loop, n, rotor, suction, discharge });
    });
    const pipeMesh = b.add(pipes.build(), pipeMat);
    rig.part(pipeMesh, 'pumpPipes', `pumpPipes${loop}`);
  }

  rig.tag(v3(CIRCUIT.drum.x[1], DRUM_Y + 2.4, 13), 'drum', 'drum22', 'Drum separators');
  rig.tag(v3(CIRCUIT.pump.x, CIRCUIT.pump.motorTop + 1.2, CIRCUIT.pump.z[3]), 'pump', 'pump24', 'Main circulation pumps');
  rig.tag(v3(WALL + 3.5, 16.4, 9.5), 'waterLines', 'waterLines2');
  rig.tag(v3(WALL + 2.2, 35.6, 11), 'steamWaterLines', 'steamWaterLines2');

  const byFuel = new Map(lines.map((l) => [l.fuel, l]));
  return {
    loopOf: (fuel) => (byFuel.get(fuel)!.side < 0 ? 1 : 2),
    channelRoute: (fuel) => {
      const l = byFuel.get(fuel)!;
      return [l.header, ...l.lower, ...l.upper, l.drumEnd];
    },
    pumps,
    drums,
    downcomers,
    headerFeeds,
    steamWaterLines,
  };
}
