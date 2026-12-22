import * as THREE from 'three';
import type { CutKind } from '../../core/Cutaway';
import type { MaterialKit, MatParams, PresetName } from '../../core/materials';
import { incandescence, thermalColor, thermalPosition } from '../../core/thermal';
import type { BenchContext, UnitSystem } from '../../core/types';
import { formatValue } from '../../core/units';

/** What the operator is told about a part when pointing at it. */
export interface PartText {
  name: string;
  system: string;
  description: string;
}

/** Ties a material to the temperature of the part it is on, for the thermal view and for the glow of hot metal. */
export interface ThermalBinding<S> {
  mat: THREE.MeshPhysicalMaterial;
  /** temperature of the part in deg C, read from the simulation */
  temp: (sim: S) => number;
  metalness: number;
  roughness: number;
  /** glows when hot in the normal view too */
  glows: boolean;
}

const tmp = new THREE.Color();

/**
 * The small tools every plant model is put together with: materials that
 * know the temperature of their part, meshes that cast shadows, parts that can
 * be pointed at, and name tags.
 */
export class RigKit<S> {
  readonly thermal: ThermalBinding<S>[] = [];
  private thermalOn = false;

  constructor(
    readonly ctx: BenchContext,
    readonly kit: MaterialKit,
    readonly sim: S,
    readonly root: THREE.Object3D,
    private text: Record<string, PartText>,
    private ambient: (sim: S) => number,
  ) {}

  /** A material from the library, bound to a temperature. */
  M = (preset: PresetName, kind: CutKind = 'casing', temp: (sim: S) => number = this.ambient, overrides: Partial<MatParams> = {}, glows = false): THREE.MeshPhysicalMaterial => {
    const mat = this.kit.make(preset, kind, overrides);
    this.thermal.push({ mat, temp, metalness: mat.metalness, roughness: mat.roughness, glows });
    return mat;
  };

  mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.root, shadow = true): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    parent.add(m);
    return m;
  };

  /** Declare that an object is the part described under `key`. */
  part = (object: THREE.Object3D, key: string, id: string = key, extra: { name?: string; live?: (u: UnitSystem) => string } = {}): THREE.Object3D => {
    const t = this.text[key];
    if (!t) throw new Error(`no part text for "${key}"`);
    this.ctx.parts.add(object, { id, name: extra.name ?? t.name, system: t.system, description: t.description, live: extra.live });
    return object;
  };

  tag = (pos: THREE.Vector3, key: string, id: string = key, text?: string): void => {
    this.ctx.parts.addLabel(this.root, pos, text ?? this.text[key].name, id);
  };

  liveTemp =
    (label: string, fn: (sim: S) => number) =>
    (u: UnitSystem): string =>
      `${label} ${formatValue(fn(this.sim), 'temperature', u)}`;

  setThermalView(on: boolean): void {
    if (this.thermalOn === on) return;
    this.thermalOn = on;
    if (on) return;
    for (const b of this.thermal) {
      const m = b.mat;
      m.color.copy(m.userData.baseColor as THREE.Color);
      m.emissive.copy(m.userData.baseEmissive as THREE.Color);
      m.emissiveIntensity = m.userData.baseEmissiveIntensity as number;
      m.metalness = b.metalness;
      m.roughness = b.roughness;
    }
  }

  /** Colour every part by its temperature, or just let the hot ones glow. Call once per frame. */
  updateThermal(range: [number, number]): void {
    const sim = this.sim;
    if (this.thermalOn) {
      const [lo, hi] = range;
      for (const b of this.thermal) {
        thermalColor(thermalPosition(b.temp(sim), lo, hi), tmp);
        b.mat.color.copy(tmp);
        b.mat.emissive.copy(tmp).multiplyScalar(0.5);
        b.mat.emissiveIntensity = 1;
        b.mat.metalness = 0;
        b.mat.roughness = 0.9;
      }
    } else {
      for (const b of this.thermal) {
        if (!b.glows) continue;
        incandescence(b.temp(sim), b.mat.emissive);
        b.mat.emissiveIntensity = 1.6;
      }
    }
  }
}

/**
 * Flow colours common to every plant, so that water is always blue, steam
 * always pale and electricity always yellow, whichever plant is on the bench.
 */
export const FLOW = {
  /** water circulating through the core or the boiler */
  coolant: 0x38c6e8,
  /** water and steam together, on the way to the separators */
  mixture: 0x9fe3f5,
  steam: 0xf2f4f6,
  feedwater: 0x4da3ff,
  condensate: 0x6f8fe0,
  /** water from the river, the pond or the sea */
  cooling: 0x2fd6a0,
  /** emergency injection */
  emergency: 0xff7a3d,
  /** water of a separate circuit, such as the one that cools the control rods */
  auxiliary: 0xb39cff,
  electricity: 0xf2c84b,
  gas: 0xe6a817,
};

export const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
