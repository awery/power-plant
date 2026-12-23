// The reactor's own structures: what the graphite stands on, what closes it in and what shields
// it. The core itself (columns, channels, rods) is drawn by view/core3d.ts.

import type * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { Build, Temp } from './build';
import { TEMP } from './build';
import { REACTOR } from './site';
import { boxAt, drumAt, ringAt } from './solids';

export interface Reactor {
  /** the upper plate and the shroud: what an explosion in the reactor space throws off first */
  upperPlate: THREE.Mesh;
  shroud: THREE.Mesh;
}

export function buildReactor(b: Build): Reactor {
  const R = REACTOR;
  const { rig } = b;

  // serpentinite-filled steel boxes: grey-green where they are cut
  const plate = (name: string, temp: Temp) => b.steel(name, temp, { color: 0x6f7780, metalness: 0.55, roughness: 0.55, cut: 0x7f9a78 });

  // --- lower plate and the cross it stands on
  const lower = b.add(drumAt(R.lowerPlate.radius, R.lowerPlate.bottom, R.lowerPlate.top, 0, 0, 72), plate('lowerPlate', TEMP.inlet(1)));
  rig.part(lower, 'lowerPlate');
  const c = R.cross;
  const cross = b.add(
    merge([boxAt(-c.span / 2, c.span / 2, c.bottom, c.top, -c.thickness / 2, c.thickness / 2), boxAt(-c.thickness / 2, c.thickness / 2, c.bottom, c.top, -c.span / 2, c.span / 2)]),
    b.steel('cross', TEMP.inlet(1), { color: 0x59606a, cut: 0x8892a0 }),
  );
  rig.part(cross, 'cross');

  // --- upper plate, hung from the side shield, with every channel passing through it
  const upper = b.add(drumAt(R.upperPlate.radius, R.upperPlate.bottom, R.upperPlate.top, 0, 0, 72), plate('upperPlate', TEMP.saturation(1)));
  rig.part(upper, 'upperPlate');
  const side = b.add(ringAt(R.sideShield.inner, R.sideShield.outer, R.sideShield.bottom, R.sideShield.top), plate('sideShield', TEMP.ambient));
  rig.part(side, 'sideShield');

  // --- the shroud that closes the graphite in its helium and nitrogen
  const shroud = b.add(ringAt(R.shroud.radius, R.shroud.radius + R.shroud.wall, R.shroud.bottom, R.shroud.top, 0, 0, 72), b.steel('shroud', TEMP.graphite, { color: 0x9aa1a8 }));
  rig.part(shroud, 'shroud', 'shroud', { live: rig.liveTemp('graphite', TEMP.graphite) });

  // --- the annular water tank: a shield at the side
  const tank = b.add(ringAt(R.tank.inner, R.tank.outer, R.tank.bottom, R.tank.top, 0, 0, 72), b.steel('tank', () => 60, { color: 0x4d6f8f, metalness: 0.4, roughness: 0.5, cut: 0x3f86c9 }));
  rig.part(tank, 'tank');

  // --- the vault: concrete two metres thick, open at the sides where the pipes pass
  const v = R.vault;
  const out = v.half + v.wall;
  const top = R.floor - 1.0;
  const concrete = b.concrete(-0.04);
  const walls = [
    // towards the neighbouring unit and away from it
    boxAt(-out, out, v.bottom, top, v.half, out),
    boxAt(-out, out, v.bottom, top, -out, -v.half),
    // the floor, and the plinth of the cross
    boxAt(-out, out, v.bottom - 1.0, v.bottom, -out, out),
    boxAt(-c.span / 2, c.span / 2, v.bottom, c.bottom, -0.6, 0.6),
    boxAt(-0.6, 0.6, v.bottom, c.bottom, -c.span / 2, c.span / 2),
  ];
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -out : v.half;
    const x1 = s < 0 ? -v.half : out;
    // below the lower water lines, between them and the steam-water lines
    walls.push(boxAt(x0, x1, v.bottom, VAULT_GAPS.lower[0], -v.half, v.half));
    walls.push(boxAt(x0, x1, VAULT_GAPS.lower[1], VAULT_GAPS.upper[0], -v.half, v.half));
  }
  const vault = b.add(merge(walls), concrete);
  rig.part(vault, 'vault');

  rig.tag(v3(0, R.coreTop + 0.2, R.stackRadius + 0.4), 'core', 'core', 'Reactor core');
  rig.tag(v3(-5.5, R.upperPlate.top + 0.6, 6.2), 'upperPlate');
  rig.tag(v3(-5.5, R.lowerPlate.bottom - 0.5, 6.2), 'lowerPlate');
  return { upperPlate: upper, shroud };
}

/** Heights between which the side walls of the vault are open: for the lower water lines, and for the steam-water lines. */
export const VAULT_GAPS = { lower: [11.8, 15.9] as const, upper: [31.0, REACTOR.floor - 1.0] as const };
