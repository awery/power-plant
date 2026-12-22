// What every part of the model is built with: the bench's tools, the two groups things are
// hung in (the plant itself, and the buildings round it, which can be put away), the materials
// they share, and the temperatures those materials follow in the thermal view.

import * as THREE from 'three';
import type { CutKind } from '../../../core/Cutaway';
import type { MatParams } from '../../../core/materials';
import type { BenchContext } from '../../../core/types';
import { saturationTemperature } from '../../../physics/thermal/water';
import type { RigKit } from '../../shared/rigkit';
import type { RbmkPlant } from '../plant';

export type Temp = (sim: RbmkPlant) => number;

/** Loops are numbered 1 and 2 in the readings; loop 1 is the half of the core with x < 0. */
export type Loop = 1 | 2;

export const TEMP = {
  ambient: (): number => 28,
  /** water in the drums, the downcomers and the steam above it */
  saturation:
    (loop: Loop): Temp =>
    (s) => {
      const p = s.outputs[`drumPressure${loop}`] ?? 0;
      return p > 1.2e5 ? saturationTemperature(p) : 60;
    },
  /** water from the pumps to the bottom of the channels */
  inlet:
    (loop: Loop): Temp =>
    (s) =>
      s.outputs[`inletT${loop}`] ?? 60,
  /** the graphite and what stands in it, as a whole */
  graphite: (s: RbmkPlant): number => {
    const pic = s.picture;
    const n = pic.graphiteT.length;
    if (!n) return 60;
    // a sample is enough for the colour of a casing
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i += 97) {
      sum += pic.graphiteT[i]!;
      count++;
    }
    return sum / count;
  },
  feed: (s: RbmkPlant): number => s.outputs.feedTemperature ?? 60,
  /** steam on its way to the turbines */
  steam: (s: RbmkPlant): number => {
    const p = s.outputs.steamHeader ?? 0;
    return p > 1.2e5 ? saturationTemperature(p) : 40;
  },
  condenser:
    (set: 7 | 8): Temp =>
    (s) => {
      const p = s.outputs[`tg${set}Vacuum`] ?? 0;
      return p > 1500 ? Math.min(100, saturationTemperature(p)) : 25;
    },
  deaerator: (s: RbmkPlant): number => {
    const p = s.outputs.deaeratorPressure ?? 0;
    return p > 1.2e5 ? saturationTemperature(p) : 60;
  },
};

/** Colours of concrete and of what is cut through it. */
const CONCRETE: MatParams = { color: 0xa5a29a, metalness: 0, roughness: 0.94, cut: 0xc9c2b2, envMapIntensity: 0.35 };

export class Build {
  /** the plant's own parts */
  readonly plant = new THREE.Group();
  /** walls, floors and roofs, which a switch puts away */
  readonly buildings = new THREE.Group();
  private readonly shared = new Map<string, THREE.MeshPhysicalMaterial>();

  constructor(
    readonly ctx: BenchContext,
    readonly rig: RigKit<RbmkPlant>,
    readonly sim: RbmkPlant,
  ) {
    this.plant.name = 'plant';
    this.buildings.name = 'buildings';
    rig.root.add(this.plant, this.buildings);
  }

  /** A material made once and shared by every part that asks for it by the same name. */
  mat(name: string, make: () => THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
    let m = this.shared.get(name);
    if (!m) {
      m = make();
      this.shared.set(name, m);
    }
    return m;
  }

  concrete(tone = 0): THREE.MeshPhysicalMaterial {
    return this.mat(`concrete${tone}`, () => {
      const c = new THREE.Color(CONCRETE.color).offsetHSL(0, 0, tone);
      return this.rig.M('paintGrey', 'casing', TEMP.ambient, { ...CONCRETE, clearcoat: 0, color: c.getHex() });
    });
  }

  /** Painted or bare steel that follows a temperature. */
  steel(name: string, temp: Temp, overrides: Partial<MatParams> = {}, kind: CutKind = 'casing'): THREE.MeshPhysicalMaterial {
    return this.mat(name, () => this.rig.M('steel', kind, temp, { color: 0x8d949c, metalness: 0.75, roughness: 0.45, ...overrides }));
  }

  /**
   * Water lying in a vessel: drawn on a shape that fills the vessel, whose top is pressed flat
   * at the level (a height in the model, which may change every frame).
   */
  levelWater(name: string, level: { value: number }, temp: Temp): THREE.MeshPhysicalMaterial {
    return this.mat(name, () => {
      // a body like any other, so that a section through the vessel shows the water it cuts
      const m = this.rig.M('paintBlue', 'casing', temp, { color: 0x2f7fd0, metalness: 0, roughness: 0.15, clearcoat: 0, cut: 0x3f86c9 });
      const before = m.onBeforeCompile;
      m.onBeforeCompile = (shader, renderer) => {
        before.call(m, shader, renderer);
        shader.uniforms.uLevel = level;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uLevel;')
          .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nif (position.y > uLevel) objectNormal = vec3(0.0, 1.0, 0.0);')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y = min(transformed.y, uLevel);');
      };
      m.customProgramCacheKey = () => 'level';
      return m;
    });
  }

  /** A mesh in the plant, cut and shaded like everything else. */
  add(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.plant, shadow = true): THREE.Mesh {
    return this.rig.mesh(geo, mat, parent, shadow);
  }

  /** A mesh that is part of the buildings. Drawn before the plant, so that what a wall hides costs nothing. */
  wall(geo: THREE.BufferGeometry, mat: THREE.Material = this.concrete()): THREE.Mesh {
    const mesh = this.rig.mesh(geo, mat, this.buildings);
    mesh.renderOrder = -1;
    return mesh;
  }
}
