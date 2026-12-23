// What the bench shows of the RBMK-1000: the unit at its true size, from the graphite of the
// core to the turbine hall, and the reactor's own displays over it.

import * as THREE from 'three';
import { MaterialKit } from '../../core/materials';
import type { BenchContext, CutPreset, FlowGroupSpec, FrameInfo, PlantView, ViewChoice, ViewOption } from '../../core/types';
import { css, FLOW, RigKit } from '../shared/rigkit';
import { RR } from './layout';
import { Build, TEMP } from './model/build';
import { buildBuildings, type Buildings } from './model/buildings';
import { buildCircuit, type Circuit } from './model/circuit';
import { buildReactor } from './model/reactor';
import { Wreck } from './model/wreck';
import { CIRCUIT, GROUND, REACTOR, SITE, TURBINE_HALL } from './model/site';
import { buildSteamPlant, type SteamPlant } from './model/steam';
import { DRUMS, PUMPS } from './params';
import { PARTS } from './partsInfo';
import type { RbmkPlant } from './plant';
import { CORE_FIELDS, Core3d, type CoreField, PLUG_FLOOR_RADIUS } from './view/core3d';
import { PlantFlows } from './view/flows';
import { RbmkHud } from './view/hud';

/** The white at the end: seconds it holds, and seconds it takes to clear. */
const WHITE = { hold: 0.7, fade: 3.5 };

export class RbmkView implements PlantView {
  readonly root = new THREE.Group();
  readonly extent = SITE.extent;
  // the stage floor lies a little under the slab of ground, so that the two are never drawn in the same place
  readonly floorY = -GROUND.depth - 0.6;
  readonly staticShadows = true;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'coolant', label: 'Circulation water', color: css(FLOW.coolant), defaultOn: true },
    { id: 'steam', label: 'Steam', color: css(FLOW.steam), defaultOn: true },
    { id: 'feed', label: 'Feedwater and condensate', color: css(FLOW.feedwater), defaultOn: true },
    { id: 'cooling', label: 'Cooling water', color: css(FLOW.cooling), defaultOn: true },
    { id: 'electricity', label: 'Electricity', color: css(FLOW.electricity), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[];
  readonly cameraHome = { position: [228, 128, 196] as [number, number, number], target: [30, 30, -34] as [number, number, number] };
  readonly thermalRange: [number, number] = [20, 700];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];
  readonly choices: ViewChoice[];

  private readonly kit: MaterialKit;
  private readonly rig: RigKit<RbmkPlant>;
  private readonly build: Build;
  private readonly core: Core3d;
  private readonly circuit: Circuit;
  private readonly steam: SteamPlant;
  private readonly buildings: Buildings;
  private readonly overlay: RbmkHud;
  private readonly flows: PlantFlows;
  private readonly wreck: Wreck;
  /** a sheet of white over the page for the moment the reactor is lost */
  private readonly flash = document.createElement('div');
  /** seconds of real time since it was lost; -1 while it stands */
  private sinceLost = -1;
  /** how far each pump and each turbine has turned, rad */
  private readonly pumpAngle: number[];
  private readonly turbineAngle: number[];
  private white = 0;
  /** `?wreck` in the address shows the unit wrecked from the start: for looking at the model of the wreck */
  private readonly preview = new URLSearchParams(location.search).has('wreck');

  constructor(
    ctx: BenchContext,
    private readonly sim: RbmkPlant,
    /** stops the simulation's thread when the plant is put away */
    private readonly stop: () => void = () => {},
  ) {
    this.kit = new MaterialKit(ctx.cutaway);
    const rig = (this.rig = new RigKit(ctx, this.kit, sim, this.root, PARTS, TEMP.ambient));
    const b = (this.build = new Build(ctx, rig, sim));

    this.core = new Core3d(ctx, sim);
    this.core.thermalRange = this.thermalRange;
    b.plant.add(this.core.group);
    const reactor = buildReactor(b);
    this.circuit = buildCircuit(b);
    this.steam = buildSteamPlant(b);
    this.buildings = buildBuildings(b, PLUG_FLOOR_RADIUS - 0.1, this.steam.turbines);
    this.wreck = new Wreck(b, {
      upperPlate: reactor.upperPlate,
      shroud: reactor.shroud,
      core: this.core.group,
      hall: this.buildings.hall,
      machine: this.buildings.machine,
      bridge: this.buildings.bridge,
      steamWaterLines: this.circuit.steamWaterLines,
    });

    const where = sections(sim);
    this.cutPresets = presets(where);
    this.flows = new PlantFlows(ctx, sim, this.circuit, this.steam, { row: where.row, column: where.row, closeRow: where.rodZ, closeX: where.rodX });
    this.pumpAngle = this.circuit.pumps.map(() => 0);
    this.turbineAngle = this.steam.turbines.map(() => 0);
    this.options = [
      {
        id: 'buildings',
        label: 'Buildings',
        hint: 'Walls, floors and roofs. Without them the plant stands in the open.',
        get: () => b.buildings.visible,
        set: (on) => {
          b.buildings.visible = on;
          ctx.stage.shadowsChanged();
        },
      },
    ];
    this.choices = [
      {
        id: 'coreField',
        label: 'Core colours',
        hint: 'What the colours of the fuel channels show, along the height of each.',
        options: CORE_FIELDS,
        get: () => this.core.field,
        set: (value) => this.core.setField(value as CoreField),
      },
    ];

    this.overlay = new RbmkHud(sim);
    this.hud = this.overlay.el;
    this.flash.className = 'whiteout';
    document.body.append(this.flash);
  }

  update(frame: FrameInfo): void {
    const o = this.sim.outputs;
    // --- the reactor destroyed: a moment of white, and then what was left
    const lost = (o.destroyed ?? 0) > 0 || this.preview;
    if (lost !== this.sinceLost >= 0) {
      // (a state loaded as lost, or one put back, changes without the white)
      const seen = lost && !frame.paused && this.sim.time - (o.destroyedAt ?? -1e9) < 5;
      this.sinceLost = lost ? (seen ? 0 : WHITE.hold + WHITE.fade) : -1;
      if (!seen) this.wreck.set(lost);
      this.flows.setRunning(!lost);
      this.overlay.setLost(lost);
    }
    if (this.sinceLost >= 0 && this.sinceLost < WHITE.hold + WHITE.fade) {
      this.sinceLost += frame.dtReal;
      if (this.sinceLost >= WHITE.hold) this.wreck.set(true);
    }
    const white = this.sinceLost < 0 ? 0 : this.sinceLost < WHITE.hold ? 1 : Math.max(0, 1 - (this.sinceLost - WHITE.hold) / WHITE.fade);
    if (white !== this.white) {
      this.white = white;
      this.flash.style.opacity = white.toFixed(3);
      this.flash.style.display = white > 0 ? 'block' : 'none';
    }
    if (lost) return;
    this.core.units = frame.units;
    this.core.update();
    this.flows.update();

    // What turns is shown turning far slower than it does: a pump at 1,000 and a turbine at
    // 3,000 revolutions a minute would be a blur. At speed each makes about one turn a second.
    const dt = frame.paused ? 0 : frame.dtReal * Math.min(1, Math.max(0.05, frame.rate));
    this.circuit.pumps.forEach((pump, i) => {
      this.pumpAngle[i] = (this.pumpAngle[i]! + dt * 2 * Math.PI * 1.1 * ((o[`mcpSpeed${pump.loop}${pump.n}`] ?? 0) / PUMPS.speed)) % (2 * Math.PI);
      pump.rotor.rotation.y = -this.pumpAngle[i]!;
    });
    this.steam.turbines.forEach((turbine, i) => {
      this.turbineAngle[i] = (this.turbineAngle[i]! + dt * 2 * Math.PI * 0.9 * ((o[`tg${turbine.set}Rpm`] ?? 0) / 3000)) % (2 * Math.PI);
      turbine.rotor.rotation.z = this.turbineAngle[i]!;
    });
    // the water in the drums stands where the level gauges say
    for (const drum of this.circuit.drums) drum.level.value = CIRCUIT.drum.y - DRUMS.radius + DRUMS.zeroLevel + (o[`level${drum.loop}`] ?? 0);
    this.rig.updateThermal(this.thermalRange);
    this.overlay.update(frame);
  }

  lost(): boolean {
    return (this.sim.outputs.destroyed ?? 0) > 0;
  }

  statusText(): string {
    const o = this.sim.outputs;
    if ((o.destroyed ?? 0) > 0) return 'The reactor is destroyed';
    return `${((o.power ?? 0) / 1e6).toFixed(0)} MW thermal · ${((o.gross ?? 0) / 1e6).toFixed(0)} MW electric`;
  }

  setThermalView(on: boolean): void {
    this.rig.setThermalView(on);
    this.core.setThermal(on);
  }

  dispose(): void {
    this.core.dispose();
    this.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.kit.dispose();
    this.flash.remove();
    this.stop();
  }
}

/** Where the sections pass: through the axes of a row of channels, and through a manual rod near the middle. */
interface Sections {
  row: number;
  rodX: number;
  rodZ: number;
}

function sections(sim: RbmkPlant): Sections {
  const { layout } = sim;
  const lat = layout.lattice;
  // a manual rod near the axis, for the close view of a rod beside a fuel channel
  let near = layout.rods[0]!.column;
  let best = Infinity;
  layout.rods.forEach((rod, r) => {
    if (sim.rods.kind[r] !== RR) return;
    const d = Math.hypot(lat.x(rod.column) - 1.5, lat.y(rod.column) + 1.5);
    if (d < best) {
      best = d;
      near = rod.column;
    }
  });
  // a row of the lattice through the middle of the core: the plane passes through the axes of its channels
  return { row: -lat.pitch / 2, rodX: lat.x(near), rodZ: lat.y(near) };
}

/** The sections on offer, each with the place to look at it from. */
function presets(where: Sections): CutPreset[] {
  const { row, rodX: rx, rodZ: rz } = where;
  const mid = (REACTOR.coreBottom + REACTOR.coreTop) / 2;
  const pumpZ = CIRCUIT.pump.z[2];
  const drumX = CIRCUIT.drum.x[0];
  const T = TURBINE_HALL;
  const tg = T.sets[1];
  return [
    {
      id: 'section',
      label: 'Section through the unit',
      description: 'The classic cross-section: reactor hall, drum separators and pumps either side of the reactor, deaerator bay and turbine hall. Everything towards the neighbouring unit is removed.',
      planes: [{ normal: [0, 0, 1], offset: row }],
      range: [-26, 26],
      cutInternals: true,
      cutFixtures: true,
      camera: { position: [26, 36, 132], target: [30, 21, 0] },
    },
    {
      id: 'reactor',
      label: 'Reactor, quarter removed',
      description: 'A quarter of the reactor and of everything round it lifted out, down to the axis.',
      planes: [
        { normal: [0, 0, 1], offset: row },
        { normal: [-1, 0, 0], offset: -row },
      ],
      wedge: true,
      range: [-10, 10],
      cutInternals: true,
      cutFixtures: true,
      camera: { position: [-34, 50, 40], target: [0, 24, 0] },
    },
    {
      id: 'plan',
      label: 'Plan through the core',
      description: 'Everything above a level removed: slide it through the height of the core to see how the power is spread at each level.',
      planes: [{ normal: [0, 1, 0], offset: mid }],
      range: [REACTOR.channelBottom, REACTOR.floor + 1],
      cutInternals: true,
      cutFixtures: true,
      camera: { position: [0.5, 62, 17], target: [0, mid, 0] },
    },
    {
      id: 'channel',
      label: 'A control rod among fuel channels',
      description: 'Close to the middle of the core, cut through a row with a manual rod in it: absorber above, graphite displacer below, and the column of water under that.',
      planes: [{ normal: [0, 0, 1], offset: rz }],
      range: [rz - 3, rz + 3],
      cutInternals: true,
      cutFixtures: true,
      camera: { position: [rx + 0.6, mid + 1.2, rz + 6.5], target: [rx, mid - 0.4, rz] },
    },
    {
      id: 'loop',
      label: 'One circulation loop',
      description: 'Cut through a main circulation pump of the loop on the turbine side: drum separators above, downcomers to the suction header, the pump in its tank under the motor floor, and the pressure header that feeds the channels.',
      planes: [{ normal: [0, 0, 1], offset: pumpZ }],
      range: [-14, 14],
      cutInternals: true,
      cutFixtures: true,
      camera: { position: [50, 33, 47], target: [22, 21, 0] },
    },
    {
      id: 'drum',
      label: 'Drum separator, along its length',
      description: 'One of the four drums cut along its axis: water in its lower half, steam above; the steam-water lines come in underneath, steam leaves from the top, feedwater arrives at one end and the downcomers take the water away.',
      planes: [{ normal: [1, 0, 0], offset: drumX }],
      range: [10, 34],
      cutInternals: true,
      cutFixtures: true,
      camera: { position: [50, 46, 15], target: [drumX, 37.5, -1] },
    },
    {
      id: 'turbine',
      label: 'Turbine 8, along the shaft',
      description: 'Turbogenerator 8, the machine of the rundown test, cut along its shaft: two double-flow low-pressure cylinders, the high-pressure cylinder, two more low-pressure cylinders, the generator and its exciter, with a condenser under each low-pressure cylinder.',
      planes: [{ normal: [1, 0, 0], offset: T.hall.axis }],
      range: [T.hall.x0 + 2, T.hall.x1 - 2],
      camera: { position: [T.hall.axis + 84, 36, tg.z + 2], target: [T.hall.axis, 8, tg.z - 0.5] },
    },
  ];
}
