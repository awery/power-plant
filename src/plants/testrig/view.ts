import * as THREE from 'three';
import { box, cylinder, hollow, rodBetween, v3 } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import type { BenchContext, CutPreset, FlowGroupSpec, FrameInfo, PlantView } from '../../core/types';
import type { FlowPath } from '../../core/FlowSystem';
import { formatValue } from '../../core/units';
import { figureGeometry } from '../shared/figure';
import { css, FLOW, type PartText, RigKit } from '../shared/rigkit';
import { type TestRigSim, VESSEL_HEIGHT } from './sim';

const TEXT: Record<string, PartText> = {
  vessel: { name: 'Vessel', system: 'Boiler', description: 'A steel pressure vessel, part full of water. Heated, the water boils and the steam above it comes under pressure.' },
  heater: { name: 'Heating element', system: 'Boiler', description: 'An electric element near the bottom of the vessel. It must stay under water: uncovered, it burns out.' },
  steamPipe: { name: 'Steam pipe and valve', system: 'Steam', description: 'Takes the steam from the top of the vessel. The valve sets how much leaves.' },
  feedPipe: { name: 'Feed pipe', system: 'Feedwater', description: 'The feed pump pushes cold water into the vessel through this pipe.' },
  relief: { name: 'Relief valve', system: 'Safety', description: 'Lifts by itself at 10 bar and lets steam out until the pressure is back under its setting.' },
  stand: { name: 'Stand', system: 'Structure', description: 'Carries the vessel.' },
};

const R = 0.28; // inner radius of the vessel, m
const WALL = 0.02;
const BASE = 0.5; // height of the vessel's bottom above the floor

/** The 3D picture of the test rig: a vessel that can be cut open, its water, and its steam. */
export class TestRigView implements PlantView {
  readonly root = new THREE.Group();
  readonly extent = 2.4;
  readonly floorY = 0;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'steam', label: 'Steam', color: css(FLOW.steam), defaultOn: true },
    { id: 'feed', label: 'Feedwater', color: css(FLOW.feedwater), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'half',
      label: 'Vessel cut in half',
      description: 'The front half of the vessel removed: the water, its level and the heating element stand in the open.',
      planes: [{ normal: [0, 0, 1], offset: 0 }],
      range: [-0.3, 0.3],
      camera: { position: [1.9, 1.7, 3.2], target: [0, 1.25, 0] },
    },
  ];
  readonly cameraHome = { position: [2.6, 1.9, 3.4] as [number, number, number], target: [0, 1.2, 0] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 400];

  private kit: MaterialKit;
  private rig: RigKit<TestRigSim>;
  private waterMesh: THREE.Mesh;
  private steam: FlowPath;
  private reliefSteam: FlowPath;
  private feed: FlowPath;

  constructor(
    private ctx: BenchContext,
    private sim: TestRigSim,
  ) {
    this.kit = new MaterialKit(ctx.cutaway);
    const rig = (this.rig = new RigKit(ctx, this.kit, sim, this.root, TEXT, (s) => s.inputs.room));
    const hot = (s: TestRigSim) => s.temp;

    // the vessel: a closed shell, so the cut fills its wall
    const shell = hollow(cylinder(R + WALL, VESSEL_HEIGHT + 2 * WALL, 'y', 48), cylinder(R, VESSEL_HEIGHT, 'y', 48));
    const vessel = rig.mesh(shell, rig.M('paintGrey', 'casing', hot));
    vessel.position.y = BASE + WALL + VESSEL_HEIGHT / 2;
    rig.part(vessel, 'vessel', 'vessel', { live: (u) => `${formatValue(sim.outputs.pressure, 'pressure', u)} · ${formatValue(sim.temp, 'temperature', u)}` });
    rig.tag(v3(0, BASE + VESSEL_HEIGHT + 0.25, 0), 'vessel');

    // water: a cylinder scaled to the level
    const waterMat = this.kit.custom({ color: 0x2f8fd0, metalness: 0, roughness: 0.25, opacity: 0.7, cut: 0x2f8fd0 }, 'fluid');
    this.waterMesh = rig.mesh(cylinder(R - 0.004, 1, 'y', 40).translate(0, 0.5, 0), waterMat, this.root, false);
    this.waterMesh.position.y = BASE + WALL;

    const element = rig.mesh(cylinder(0.02, 0.4, 'x', 16), rig.M('copper', 'internal', (s) => s.temp + (s.outputs.heat > 0 ? 250 * s.inputs.heater : 0), {}, true));
    element.position.set(0, BASE + WALL + 0.12, 0);
    rig.part(element, 'heater');

    const pipeMat = rig.M('stainless', 'casing', hot);
    const top = BASE + 2 * WALL + VESSEL_HEIGHT;
    const steamPipe = rig.mesh(rodBetween(v3(0, top, 0), v3(0, top + 0.3, 0), 0.03), pipeMat);
    rig.mesh(rodBetween(v3(0, top + 0.3, 0), v3(0.9, top + 0.3, 0), 0.03), pipeMat, steamPipe);
    rig.part(steamPipe, 'steamPipe');
    const relief = rig.mesh(cylinder(0.04, 0.16, 'y', 20), rig.M('brass', 'casing', hot));
    relief.position.set(-0.16, top + 0.08, 0);
    rig.part(relief, 'relief');
    const feedPipe = rig.mesh(rodBetween(v3(-1.0, BASE + 0.3, 0), v3(-R - WALL, BASE + 0.3, 0), 0.025), rig.M('paintBlue', 'casing'));
    rig.part(feedPipe, 'feedPipe');

    const stand = rig.mesh(box(0.9, BASE, 0.9), rig.M('standSteel', 'fixture'));
    stand.position.y = BASE / 2;
    rig.part(stand, 'stand');

    const figure = figureGeometry();
    const person = new THREE.Group();
    rig.mesh(figure.body, this.kit.make('plastic', 'fixture', { color: 0x4a5560 }), person);
    rig.mesh(figure.helmet, this.kit.make('paintYellow', 'fixture'), person);
    person.position.set(1.2, 0, 0.5);
    person.rotation.y = -0.6;
    this.root.add(person);

    this.steam = ctx.flows.addPath({ group: 'steam', points: [v3(0, top - 0.1, 0), v3(0, top + 0.3, 0), v3(0.9, top + 0.3, 0), v3(1.5, top + 0.5, 0)], radius: 0.02, count: 90, size: 0.03, colors: [FLOW.steam], straight: false, taper: [1, 4] });
    this.reliefSteam = ctx.flows.addPath({ group: 'steam', points: [v3(-0.16, top + 0.16, 0), v3(-0.2, top + 0.9, 0)], radius: 0.03, count: 60, size: 0.035, colors: [FLOW.steam], taper: [1, 5] });
    this.feed = ctx.flows.addPath({ group: 'feed', points: [v3(-1.0, BASE + 0.3, 0), v3(-R, BASE + 0.3, 0), v3(-0.1, BASE + 0.25, 0)], radius: 0.012, count: 40, size: 0.025, colors: [FLOW.feedwater] });
  }

  update(_frame: FrameInfo): void {
    const s = this.sim;
    this.waterMesh.scale.y = Math.max(0.001, s.level * VESSEL_HEIGHT);
    this.waterMesh.visible = s.level > 0.002;
    this.steam.speed = 0.6 + 40 * s.steamFlow;
    this.steam.density = Math.min(1, s.steamFlow * 60);
    this.reliefSteam.speed = 2.5;
    this.reliefSteam.density = s.reliefFlow > 0 ? 1 : 0;
    const feeding = s.inputs.feed > 0.5 && !s.faults.feed && s.level < 0.98;
    this.feed.speed = 0.8;
    this.feed.density = feeding ? 1 : 0;
    this.rig.updateThermal(this.thermalRange);
  }

  setThermalView(on: boolean): void {
    this.rig.setThermalView(on);
  }

  dispose(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.kit.dispose();
  }
}
