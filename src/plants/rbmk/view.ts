// What the bench shows of the RBMK-1000: for now a few plain shapes at true size and in their
// true places, standing in for the model of the unit, and the reactor's own displays over them.

import * as THREE from 'three';
import { box, cylinder, rodBetween, v3 } from '../../core/geom';
import type { FlowPath } from '../../core/FlowSystem';
import { MaterialKit } from '../../core/materials';
import type { BenchContext, CutPreset, FlowGroupSpec, FrameInfo, PlantView } from '../../core/types';
import { formatValue } from '../../core/units';
import { css, FLOW, type PartText, RigKit } from '../shared/rigkit';
import { CORE } from './params';
import type { RbmkPlant } from './plant';
import { RbmkHud } from './view/hud';

const TEXT: Record<string, PartText> = {
  core: {
    name: 'Reactor core',
    system: 'Reactor',
    description: 'A stack of graphite blocks 11.8 m across and 7 m high, pierced by 1,884 vertical channels: 1,661 hold fuel in pressure tubes with boiling water flowing up them, 211 hold control and protection rods.',
  },
  upperShield: { name: 'Upper biological shield', system: 'Reactor', description: 'A steel drum 17 m across and 3 m thick filled with serpentinite, through which every channel passes. It carries the weight of the fuel channels and closes the reactor space from above.' },
  lowerShield: { name: 'Lower biological shield', system: 'Reactor', description: 'The plate the graphite stack stands on, 14.5 m across and 2 m thick, with the feeder pipes of every channel coming up through it.' },
  drum: { name: 'Drum separators', system: 'Circulation', description: 'Horizontal vessels 30 m long, two to each loop, where the mixture from the channels parts into steam for the turbines and water for the pumps. Their level is the hardest thing in the plant to hold at low power.' },
  pump: { name: 'Main circulation pumps', system: 'Circulation', description: 'Eight vertical pumps of 8,000 m3/h, four to a loop. Three of a loop run at power and the fourth stands by.' },
  riser: { name: 'Steam-water pipes', system: 'Circulation', description: 'One pipe from the top of every fuel channel to a drum separator: 1,661 of them, shown here as one.' },
  feeder: { name: 'Pressure headers and feeder pipes', system: 'Circulation', description: 'From the pumps to 22 group headers a loop, and from those one pipe to the bottom of every channel.' },
  turbine: { name: 'Turbogenerator', system: 'Steam', description: 'A K-500-65/3000 turbine and its 500 MW generator: saturated steam at 6.5 MPa, 3,000 rpm. Two to a reactor.' },
  condenser: { name: 'Condensers', system: 'Steam', description: 'Under each turbine, cooled by water from the pond. The steam turns back to water here, at a hundredth of an atmosphere.' },
  steamLine: { name: 'Steam lines', system: 'Steam', description: 'From the drum separators to the turbines.' },
};

const HALF = CORE.height / 2;
/** Outer radius of the graphite stack with its side reflector, m: the core's 11.8 m equivalent diameter and the reflector round it. */
const STACK_RADIUS = 5.9 + CORE.sideReflector;

export class RbmkView implements PlantView {
  readonly root = new THREE.Group();
  readonly extent = 62;
  readonly floorY = -15;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'coolant', label: 'Circulation water', color: css(FLOW.coolant), defaultOn: true },
    { id: 'steam', label: 'Steam', color: css(FLOW.steam), defaultOn: true },
    { id: 'feed', label: 'Feedwater', color: css(FLOW.feedwater), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'section',
      label: 'Section through the reactor',
      description: 'Everything in front of a vertical plane through the reactor removed.',
      planes: [{ normal: [0, 0, 1], offset: 0 }],
      range: [-12, 12],
      camera: { position: [18, 14, 62], target: [12, 3, 0] },
    },
  ];
  readonly cameraHome = { position: [58, 34, 66] as [number, number, number], target: [14, 2, 0] as [number, number, number] };
  readonly thermalRange: [number, number] = [20, 650];
  readonly hud: HTMLElement;

  private readonly kit: MaterialKit;
  private readonly rig: RigKit<RbmkPlant>;
  private readonly overlay: RbmkHud;
  private readonly coolant: FlowPath[] = [];
  private readonly steam: FlowPath[] = [];
  private readonly feed: FlowPath[] = [];

  constructor(
    ctx: BenchContext,
    private readonly sim: RbmkPlant,
    /** stops the simulation's thread when the plant is put away */
    private readonly stop: () => void = () => {},
  ) {
    this.kit = new MaterialKit(ctx.cutaway);
    const rig = (this.rig = new RigKit(ctx, this.kit, sim, this.root, TEXT, () => 25));
    const o = sim.outputs;
    const graphiteT = (): number => 270 + 330 * Math.min(1.2, (o.power ?? 0) / CORE.thermalPower);
    const waterT = (s: RbmkPlant): number => s.outputs.inletT1 ?? 25;
    const steamT = (s: RbmkPlant): number => ((s.outputs.drumPressure1 ?? 0) > 2e5 ? 284 : 30);

    // --- reactor
    const core = rig.mesh(cylinder(STACK_RADIUS, CORE.height + 2 * CORE.endReflector, 'y', 64), rig.M('blackOxide', 'internal', graphiteT, { color: 0x3a3d42 }));
    rig.part(core, 'core', 'core', { live: (u) => `${formatValue(o.power ?? 0, 'megawatt', u)} · ${((o.neutronPower ?? 0) * 100).toFixed(1)} %` });
    rig.tag(v3(0, HALF + 5.2, 0), 'core');
    const upper = rig.mesh(cylinder(8.5, 3, 'y', 64), rig.M('paintGrey', 'casing', steamT));
    upper.position.y = HALF + 0.5 + 1.6;
    rig.part(upper, 'upperShield');
    const lower = rig.mesh(cylinder(7.25, 2, 'y', 64), rig.M('paintGrey', 'casing', waterT));
    lower.position.y = -HALF - 0.5 - 1.1;
    rig.part(lower, 'lowerShield');

    // --- two loops, one either side: two drums above, four pumps beside
    const drumMat = rig.M('stainless', 'casing', steamT);
    const pumpMat = rig.M('paintBlue', 'casing', waterT);
    const pipeMat = rig.M('steel', 'casing', waterT);
    for (const side of [-1, 1]) {
      for (const dx of [11.5, 15.5]) {
        const drum = rig.mesh(cylinder(1.45, 30, 'z', 40), drumMat);
        drum.position.set(side * dx, 15, 0);
        rig.part(drum, 'drum', `drum${side}${dx}`, { live: (u) => `${formatValue(o[side < 0 ? 'drumPressure1' : 'drumPressure2'] ?? 0, 'pressure', u)} · level ${formatValue(o[side < 0 ? 'level1' : 'level2'] ?? 0, 'level', u)}` });
      }
      [-9, -3, 3, 9].forEach((z, i) => {
        const pump = rig.mesh(cylinder(1.1, 7, 'y', 28), pumpMat);
        pump.position.set(side * 23, -4, z);
        const n = `${side < 0 ? 1 : 2}${i + 1}`;
        rig.part(pump, 'pump', `pump${n}`, { name: `Main circulation pump ${n}`, live: (u) => formatValue(o[`mcpFlow${n}`] ?? 0, 'volumeFlow', u) });
      });
      const riser = rig.mesh(rodBetween(v3(side * 4, HALF + 3.6, 0), v3(side * 12, 13.6, 0), 0.9), pipeMat);
      rig.part(riser, 'riser', `riser${side}`);
      const feeder = rig.mesh(rodBetween(v3(side * 23, -8.4, 0), v3(side * 4, -HALF - 2.7, 0), 0.7), pipeMat);
      rig.part(feeder, 'feeder', `feeder${side}`);
      rig.mesh(rodBetween(v3(side * 15.5, 13.6, 0), v3(side * 23, -0.4, 0), 0.6), pipeMat, feeder);
      this.coolant.push(
        ctx.flows.addPath({
          group: 'coolant',
          points: [v3(side * 15.5, 13.6, 0), v3(side * 23, -0.4, 0), v3(side * 23, -8.4, 0), v3(side * 4, -HALF - 2.7, 0), v3(side * 3, 0, 0), v3(side * 4, HALF + 3.6, 0), v3(side * 12, 13.6, 0)],
          radius: 0.5,
          count: 220,
          size: 0.45,
          colors: [FLOW.coolant, FLOW.coolant, FLOW.mixture],
        }),
      );
      const steamLine = rig.mesh(rodBetween(v3(side * 12, 16.5, 0), v3(45, 9, side * 15), 0.45), rig.M('paintWhite', 'casing', steamT));
      rig.part(steamLine, 'steamLine', `steamLine${side}`);
      this.steam.push(ctx.flows.addPath({ group: 'steam', points: [v3(side * 12, 16.5, 0), v3(45, 9, side * 15), v3(45, 3, side * 15)], radius: 0.35, count: 160, size: 0.5, colors: [FLOW.steam] }));
      this.feed.push(ctx.flows.addPath({ group: 'feed', points: [v3(45, -5.5, side * 15), v3(30, -9, side * 15), v3(side * 19, -9, side * 4), v3(side * 13.5, 14, side * 4)], radius: 0.3, count: 120, size: 0.4, colors: [FLOW.condensate, FLOW.feedwater] }));
    }
    rig.tag(v3(-13.5, 18, 0), 'drum', 'drum-1');
    rig.tag(v3(-23, 1, 0), 'pump', 'pump11');

    // --- turbine hall: two machines end to end
    [-15, 15].forEach((z, i) => {
      const n = 7 + i;
      const set = new THREE.Group();
      this.root.add(set);
      set.position.set(45, 1.5, z);
      const turbine = rig.mesh(cylinder(2.4, 15, 'z', 40), rig.M('paintGrey', 'casing', steamT), set);
      turbine.position.z = -4;
      const generator = rig.mesh(cylinder(1.9, 9, 'z', 40), rig.M('paintRed', 'casing', () => 45), set);
      generator.position.z = 8.5;
      rig.part(set, 'turbine', `tg${n}`, { name: `Turbogenerator ${n}`, live: (u) => `${formatValue(o[`tg${n}Output`] ?? 0, 'megawatt', u)} · ${formatValue(o[`tg${n}Rpm`] ?? 0, 'rpm', u)}` });
      const condenser = rig.mesh(box(8, 6, 14), rig.M('darkSteel', 'casing', () => 35));
      condenser.position.set(45, -5.5, z - 4);
      rig.part(condenser, 'condenser', `condenser${n}`);
    });
    rig.tag(v3(45, 5.5, -15), 'turbine', 'tg7');

    this.overlay = new RbmkHud(sim);
    this.hud = this.overlay.el;
  }

  statusText(): string {
    return 'Stand-in model: the unit in 3D follows.';
  }

  update(frame: FrameInfo): void {
    const o = this.sim.outputs;
    [o.flow1 ?? 0, o.flow2 ?? 0].forEach((flow, i) => {
      const share = flow / 5200;
      this.coolant[i]!.speed = 1 + 9 * share;
      this.coolant[i]!.density = Math.min(1, share * 1.1);
      const steam = (o[`steam${i + 1}`] ?? 0) / 780;
      this.steam[i]!.speed = 4 + 14 * steam;
      this.steam[i]!.density = Math.min(1, steam);
      const feed = (o[`feed${i + 1}`] ?? 0) / 780;
      this.feed[i]!.speed = 1 + 4 * feed;
      this.feed[i]!.density = Math.min(1, feed);
    });
    this.rig.updateThermal(this.thermalRange);
    this.overlay.update(frame);
  }

  setThermalView(on: boolean): void {
    this.rig.setThermalView(on);
  }

  dispose(): void {
    this.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.kit.dispose();
    this.stop();
  }
}
