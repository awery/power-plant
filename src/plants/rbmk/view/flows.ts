// What moves through the plant, shown as particles: water round the two circulation loops and up
// through chosen rows of fuel channels, steam to the turbines and through them, condensate and
// feedwater back to the drums, cooling water through the condensers, electricity out. Every path
// takes its pace and its fullness from the simulation. Inside a closed pipe nothing could be
// seen, so there the particles ride along the outside of the pipe; where a section opens a
// channel they are in the water itself.

import * as THREE from 'three';
import type { FlowPath } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import type { BenchContext } from '../../../core/types';
import { FLOW } from '../../shared/rigkit';
import type { Circuit } from '../model/circuit';
import { CIRCUIT as PIPES, REACTOR, TURBINE_HALL as T } from '../model/site';
import { filleted } from '../model/solids';
import type { Route, SteamPlant } from '../model/steam';
import { CIRCUIT, FEEDWATER, LAYERS, PUMPS } from '../params';
import type { RbmkPlant } from '../plant';

/** Which fuel channels are shown with the water in them: those a section cuts open. */
export interface FlowRows {
  /** z of the row cut by the section through the unit, and x of the row cut by the second plane of the quarter cut */
  row: number;
  column: number;
  /** the row of the close view, and where along it the view looks */
  closeRow: number;
  closeX: number;
}

/** How fast the particles of each fluid travel when its flow is the rated one, m/s: for the eye, not to scale. */
const PACE = { water: 4.5, mixture: 7, steam: 11, cooling: 4, electricity: 26 };

/** Rated flows the paths are measured against. */
const RATED = {
  channel: CIRCUIT.coreFlow / 1661,
  loop: CIRCUIT.coreFlow / 2,
  steamLine: CIRCUIT.steamFlow / 4,
  turbine: CIRCUIT.steamFlow / 2,
  bypass: CIRCUIT.steamFlow / 4,
  feedPump: FEEDWATER.pumpFlow,
  output: 500e6,
};

interface Driven {
  path: FlowPath;
  /** the flow it stands for, in the units of `rated` */
  flow: () => number;
  rated: number;
  pace: number;
}

interface ChannelFlow {
  fuel: number;
  lower: FlowPath | null;
  inside: FlowPath | null;
  upper: FlowPath | null;
  /** a point in the half of the tube the water is shown in, and one in the other half */
  shown: THREE.Vector3;
  other: THREE.Vector3;
}

const lengthOf = (points: THREE.Vector3[]): number => {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += points[i]!.distanceTo(points[i - 1]!);
  return sum;
};

export class PlantFlows {
  private running = true;
  private readonly driven: Driven[] = [];
  private readonly channels: ChannelFlow[] = [];
  private readonly water = new THREE.Color(FLOW.coolant);
  private readonly steam = new THREE.Color(FLOW.steam);
  private serial = -1;

  constructor(
    private readonly ctx: BenchContext,
    private readonly sim: RbmkPlant,
    circuit: Circuit,
    plant: SteamPlant,
    rows: FlowRows,
  ) {
    const o = sim.outputs;
    const get = (key: string) => (): number => o[key] ?? 0;
    // from across the site a particle would be smaller than a dot of the screen
    ctx.flows.minPixels = 2.2;
    ctx.flows.minPixelsFrom = 0.2;

    // ---------------------------------------------------------------- circulation
    for (const d of circuit.downcomers) this.ride('coolant', filleted(d.path, 0.8, 3), PIPES.downcomer.radius, 0.2, [FLOW.coolant], get(`flow${d.loop}`), RATED.loop, PACE.water);
    for (const p of circuit.pumps) {
      // in through the suction pipe, through the pump, out to the pressure header
      const path = [...filleted(p.suction, 1, 4), ...filleted(p.discharge, 1, 4)];
      this.ride('coolant', path, PIPES.pumpPipe, 0.3, [FLOW.coolant], get(`mcpFlow${p.loop}${p.n}`), PUMPS.flow, PACE.water);
    }
    for (const f of circuit.headerFeeds) this.ride('coolant', filleted(f.path, 0.5, 3), PIPES.group.radius, 0.18, [FLOW.coolant], get(`flow${f.loop}`), RATED.loop, PACE.water, 1.6);

    // ---------------------------------------------------------------- chosen fuel channels
    const { layout } = sim;
    const lat = layout.lattice;
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;
    layout.fuel.forEach((c, fuel) => {
      const x = lat.x(c);
      const z = lat.y(c);
      // cut open along its axis by the section through the unit, by the second plane of the quarter cut, or by the close view
      const open: [number, number] | null = near(z, rows.row) || (near(z, rows.closeRow) && Math.abs(x - rows.closeX) < 4.2) ? [0, -1] : near(x, rows.column) && z > rows.row ? [1, 0] : null;
      // the lines of the row cut open, and of the first row left whole behind it
      const lines = near(z, rows.row) || near(z, rows.row - lat.pitch);
      if (!open && !lines) return;
      const route = circuit.channelRoute(fuel);
      // header, five points of lower line, five of steam-water line, the end in the drum
      const mid = (REACTOR.coreBottom + REACTOR.coreTop) / 2;
      const entry: ChannelFlow = { fuel, lower: null, inside: null, upper: null, shown: v3(x, mid, z), other: v3(x, mid, z) };
      if (lines) {
        entry.lower = this.add('coolant', route.slice(0, 6), PIPES.waterLine, 0.075, [FLOW.coolant], 2.4);
        entry.upper = this.add('coolant', route.slice(6), PIPES.steamWaterLine, 0.085, [FLOW.mixture], 2.4);
      }
      if (open) {
        // in the half of the tube that the section leaves standing
        const shift = 0.021;
        entry.shown.set(x + open[0] * shift, mid, z + open[1] * shift);
        entry.other.set(x - open[0] * shift, mid, z - open[1] * shift);
        const points = [v3(x + open[0] * shift, REACTOR.channelBottom, z + open[1] * shift), v3(x + open[0] * shift, REACTOR.outlet, z + open[1] * shift)];
        entry.inside = ctx.flows.addPath({ group: 'coolant', points, straight: true, radius: 0.016, count: 46, size: 0.036, colors: new Array<number>(15).fill(FLOW.coolant), fadeIn: 0.02, fadeOut: 0.02, sampleStep: 0.5 });
      }
      this.channels.push(entry);
    });

    // ---------------------------------------------------------------- steam
    const steamTo = (set: number): number => (o[`tg${set}Steam`] ?? 0) + (o[`tg${set}Bypass`] ?? 0);
    for (const r of plant.risers) this.ride('steam', r.path, r.radius, 0.2, [FLOW.steam], () => (o[`steam${r.loop}`] ?? 0) / 2, RATED.steamLine, PACE.steam * 0.5, 1.2);
    for (const l of plant.steamLines) {
      // what a loop sends divides between the turbines as they take it
      const flow = (): number => {
        const all = steamTo(7) + steamTo(8);
        return all > 1 ? ((o[`steam${l.loop}`] ?? 0) * steamTo(l.set)) / all : 0;
      };
      this.ride('steam', this.rounded(l), l.radius, 0.3, [FLOW.steam], flow, RATED.steamLine, PACE.steam);
    }
    // through a turbine the steam cools and thins on its way to the condenser
    for (const e of plant.expansion) this.ride('steam', this.rounded(e), 0.55, 0.3, [FLOW.steam, FLOW.steam, FLOW.steam, 0xcfd9e8, 0xa9bbdc], () => (o[`tg${e.set}Steam`] ?? 0) / 4, RATED.turbine / 4, PACE.steam, 1.5);
    // In the cylinders themselves: from the middle of each out to both ends through the blades,
    // and from the ends of the low-pressure ones down into the condensers.
    for (const s of plant.blading) {
      const points = [v3(T.hall.axis, T.shaft, s.from), v3(T.hall.axis, T.shaft, s.to)];
      const path = ctx.flows.addPath({ group: 'steam', points, straight: true, radius: s.tip[1], hollow: s.hub / s.tip[1], taper: [s.tip[0] / s.tip[1], 1], count: s.low ? 170 : 110, size: 0.24, colors: s.low ? [0xe3e9f1, 0xb9c8e2] : [FLOW.steam, 0xe3e9f1], fadeIn: 0.1, fadeOut: 0.1, sampleStep: 0.3 });
      this.driven.push({ path, flow: get(`tg${s.set}Steam`), rated: RATED.turbine, pace: PACE.steam * 0.45 });
    }
    for (const x of plant.exhaust) {
      const path = ctx.flows.addPath({ group: 'steam', points: x.path, radius: x.radius, taper: [0.9, 1.6], count: 90, size: 0.26, colors: [0xb9c8e2, 0x9db3d8], fadeIn: 0.15, fadeOut: 0.2 });
      this.driven.push({ path, flow: get(`tg${x.set}Steam`), rated: RATED.turbine, pace: PACE.steam * 0.4 });
    }
    for (const y of plant.bypass) this.ride('steam', this.rounded(y), y.radius, 0.26, [FLOW.steam], get(`tg${y.set}Bypass`), RATED.bypass, PACE.steam);

    // ---------------------------------------------------------------- condensate and feedwater
    for (const c of plant.condensate) this.ride('feed', this.rounded(c), c.radius, 0.26, [FLOW.condensate], () => steamTo(c.set) / 2, RATED.turbine / 2, PACE.water, 1.6);
    for (const t of plant.toFeedPumps) this.ride('feed', this.rounded(t), t.radius, 0.26, [FLOW.condensate, FLOW.feedwater], () => (o.feedFlow ?? 0) / 4, RATED.loop / 14, PACE.water, 1.4);
    for (const p of plant.feedPumps) this.ride('feed', p.path, p.radius, 0.22, [FLOW.feedwater], get(`fpFlow${p.n}`), RATED.feedPump, PACE.water, 1.2);
    for (const f of plant.feed) this.ride('feed', this.rounded(f), f.radius, 0.24, [FLOW.feedwater], () => (o[`feed${f.loop}`] ?? 0) / 2, CIRCUIT.steamFlow / 4, PACE.water, 1.6);

    // ---------------------------------------------------------------- cooling water and electricity
    // the circulating-water pumps are not modelled: the water of the pond is always there
    for (const c of plant.cooling) this.ride('cooling', this.rounded(c), c.radius, 0.42, [FLOW.cooling, FLOW.cooling, 0x8fe6c4, 0x8fe6c4], () => 1, 1, PACE.cooling);
    for (const p of plant.power) this.ride('electricity', p.path, 0.5, 0.36, [FLOW.electricity], get(`tg${p.set}Output`), RATED.output, PACE.electricity);
  }

  private rounded(route: Route): THREE.Vector3[] {
    return filleted(route.path, Math.max(0.6, route.radius * 2.2), 4);
  }

  /** A path whose particles ride along the outside of a pipe of the given radius. */
  private add(group: string, points: THREE.Vector3[], pipe: number, size: number, colors: number[], spacing = 1): FlowPath {
    const radius = pipe + 0.55 * size;
    const count = Math.max(4, Math.round(lengthOf(points) / (size * 2.4 * spacing + 0.25 * spacing)));
    return this.ctx.flows.addPath({ group, points, straight: true, radius, hollow: (pipe + 0.3 * size) / radius, count, size, colors, fadeIn: 0.03, fadeOut: 0.03, sampleStep: Math.max(0.12, pipe * 0.6) });
  }

  private ride(group: string, points: THREE.Vector3[], pipe: number, size: number, colors: number[], flow: () => number, rated: number, pace: number, spacing = 1): void {
    this.driven.push({ path: this.add(group, points, pipe, size, colors, spacing), flow, rated, pace });
  }

  /** Nothing moves any more (false), or everything moves as the simulation says. */
  setRunning(on: boolean): void {
    this.running = on;
    if (on) return;
    for (const d of this.driven) pacePath(d.path, 0, d.pace);
    for (const ch of this.channels) for (const path of [ch.lower, ch.inside, ch.upper]) if (path) pacePath(path, 0, PACE.water);
  }

  update(): void {
    if (!this.running) return;
    for (const d of this.driven) pacePath(d.path, d.flow() / d.rated, d.pace);

    const picture = this.sim.picture;
    const fresh = picture.serial !== this.serial;
    this.serial = picture.serial;
    const { coreBottom, coreTop, channelBottom, outlet } = REACTOR;
    const cut = this.ctx.cutaway;
    for (const ch of this.channels) {
      const share = (picture.flowIn[ch.fuel] ?? 0) / RATED.channel;
      const top = picture.void[ch.fuel * LAYERS + LAYERS - 1] ?? 0;
      if (ch.lower) pacePath(ch.lower, share, PACE.water);
      // steam takes far more room than the water it came from: the mixture leaves faster than the water came
      if (ch.upper) pacePath(ch.upper, share, PACE.water + (PACE.mixture - PACE.water) * top);
      if (ch.inside) {
        // there is water to see only while a section has the tube open: one half of it gone, the other standing
        const open = cut.isRemoved(ch.other) && !cut.isRemoved(ch.shown);
        pacePath(ch.inside, open ? share : 0, PACE.water + 0.5 * (PACE.mixture - PACE.water) * top);
      }
      if (!fresh) continue;
      if (ch.upper) ch.upper.colors[0]!.copy(this.water).lerp(this.steam, top);
      if (ch.inside) {
        const stops = ch.inside.colors;
        for (let i = 0; i < stops.length; i++) {
          const y = channelBottom + ((outlet - channelBottom) * i) / (stops.length - 1);
          const layer = Math.min(LAYERS - 1, Math.floor(((y - coreBottom) / (coreTop - coreBottom)) * LAYERS));
          const steam = layer < 0 ? 0 : (picture.void[ch.fuel * LAYERS + layer] ?? 0);
          stops[i]!.copy(this.water).lerp(this.steam, steam);
        }
      }
    }
  }
}

/** A path at a share of its rated flow: its particles go slower and there are fewer of them; backwards if the flow has turned. */
function pacePath(path: FlowPath, share: number, pace: number): void {
  const size = Math.abs(share);
  if (!(size > 0.004)) {
    path.density = 0;
    path.speed = 0;
    return;
  }
  path.density = Math.min(1, 0.2 + 0.8 * size);
  path.speed = Math.sign(share) * pace * Math.min(1.8, 0.12 + 0.88 * size);
}
