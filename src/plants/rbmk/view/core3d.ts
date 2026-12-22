// The core in the model: every graphite column, every channel and every rod, drawn as instances
// of a few shapes. The fuel columns are coloured along their height by what is going on in them
// (power, steam, temperatures, xenon), from the picture the simulation sends; the rods stand
// where the simulation has them, absorber, link and displacer each in its place, so that a
// section through the core shows the columns of water under the withdrawn rods.

import * as THREE from 'three';
import { Cutaway, type CutKind } from '../../../core/Cutaway';
import { thermalColor, thermalPosition } from '../../../core/thermal';
import type { PartInfo } from '../../../core/Parts';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { heatColor } from '../../../ui/CoreMap';
import { AR, AZ, DETECTOR, FUEL, LAR, RR, USP } from '../layout';
import { REACTOR } from '../model/site';
import { CORE, LAYERS } from '../params';
import type { RbmkPlant } from '../plant';
import { describeColumn } from './describe';

export type CoreField = 'power' | 'steam' | 'fuel' | 'graphite' | 'xenon' | 'plain';

export const CORE_FIELDS: { value: CoreField; label: string; hint: string }[] = [
  { value: 'power', label: 'Power', hint: 'Power made at each height of each channel, over the mean of the whole core as it is now. Dark blue: none; green: the mean; white: 2.5 times the mean.' },
  { value: 'steam', label: 'Steam', hint: 'Share of the coolant volume that is steam, from none (dark blue) to all (white).' },
  { value: 'fuel', label: 'Fuel temperature', hint: 'Mean fuel temperature, 250 to 1,200 °C.' },
  { value: 'graphite', label: 'Graphite temperature', hint: 'Graphite temperature, 250 to 750 °C.' },
  { value: 'xenon', label: 'Xenon', hint: 'Xenon-135, over the mean of the whole core as it is now, up to 2.5 times.' },
  { value: 'plain', label: 'None', hint: 'The graphite as it looks.' },
];

/** Colours of the rods by kind, as on the core map. */
const KIND_COLOR: Record<number, number> = { [RR]: 0xd9d9d9, [AR]: 0xef5350, [LAR]: 0x4fa8f7, [AZ]: 0xb58cff, [USP]: 0xf2c84b };

const GRAPHITE = 0x34373c;
const GRAPHITE_CUT = 0x4a4e55;
/** How far the graphite of a fuel channel takes the channel's colour; in the thermal view it takes it wholly. */
const GRAPHITE_SHARE = 0.38;

interface Uniforms {
  uField: { value: THREE.DataTexture };
  uFieldOn: { value: number };
  uGlow: { value: number };
  uCoreSpan: { value: THREE.Vector2 };
}

/**
 * A material for instances that may carry the core's colours: an instance with a channel number
 * (attribute aChannel, -1 for none) is coloured between the bottom and the top of the fuel from
 * the field texture, on its faces and where it is cut.
 */
function fieldMaterial(
  ctx: BenchContext,
  shared: Uniforms,
  params: THREE.MeshLambertMaterialParameters,
  cut: number,
  /** how a section treats it; null for the twin that draws the instances no section plane touches */
  kind: CutKind | null,
  twinOf?: THREE.Material,
): THREE.MeshLambertMaterial {
  // Plain shading, and no shadows on it: a section through the core looks into fifty rows of
  // columns one behind the other, and every one of them is drawn.
  const mat = new THREE.MeshLambertMaterial(params);
  const cutColor = { value: new THREE.Color(cut) };
  // in the thermal view, what carries no colours of the core takes one colour: that of its temperature
  const flat = (twinOf?.userData.flat as { value: THREE.Vector4 } | undefined) ?? { value: new THREE.Vector4(0, 0, 0, 0) };
  mat.userData.flat = flat;
  // how much of the core's colour the part takes: all of it for the fuel, a tint for the graphite round it
  const share = (twinOf?.userData.share as { value: number } | undefined) ?? { value: 1 };
  mat.userData.share = share;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uCutColor: cutColor, uCutFill: ctx.cutaway.fill, uFlat: flat, uShare: share });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aChannel;\nvarying float vChannel;\nvarying vec3 vWorld;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vec4 fieldAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fieldAt = instanceMatrix * fieldAt;
        #endif
        vChannel = aChannel;
        vWorld = (modelMatrix * fieldAt).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform highp sampler2D uField;
        uniform float uFieldOn;
        uniform float uGlow;
        uniform vec2 uCoreSpan;
        uniform vec3 uCutColor;
        uniform float uCutFill;
        uniform vec4 uFlat;
        uniform float uShare;
        varying float vChannel;
        varying vec3 vWorld;`,
      )
      .replace(
        '#include <clipping_planes_pars_fragment>',
        /* glsl */ `#include <clipping_planes_pars_fragment>
        // The colour of the core at a height of this instance's channel.
        vec4 fieldColor(float y) {
          float at = (y - uCoreSpan.x) * uCoreSpan.y;
          if (uFieldOn < 0.5 || vChannel < -0.5 || at < 0.0 || at > 1.0) return uFlat;
          float h = at * ${LAYERS}.0 - 0.5;
          float k = floor(h);
          int channel = int(vChannel + 0.5);
          vec3 a = texelFetch(uField, ivec2(channel, int(clamp(k, 0.0, ${LAYERS - 1}.0))), 0).rgb;
          vec3 b = texelFetch(uField, ivec2(channel, int(clamp(k + 1.0, 0.0, ${LAYERS - 1}.0))), 0).rgb;
          return vec4(mix(a, b, h - k), uShare);
        }
        // Where the line of sight to this fragment passes through the section: as a share of the way
        // from the eye. A cut face is drawn on the far wall of the solid, and must show what is at
        // the section, not what is at that wall.
        float sectionAlong() {
          float t = 1.0;
          #if NUM_CLIPPING_PLANES == 2
            float d0 = dot(vClipPosition, clippingPlanes[0].xyz);
            float d1 = dot(vClipPosition, clippingPlanes[1].xyz);
            float t0 = abs(d0) > 1e-6 ? clippingPlanes[0].w / d0 : -1.0;
            float t1 = abs(d1) > 1e-6 ? clippingPlanes[1].w / d1 : -1.0;
            bool in0 = t0 > 0.0 && t0 < 1.0;
            bool in1 = t1 > 0.0 && t1 < 1.0;
            #if UNION_CLIPPING_PLANES < NUM_CLIPPING_PLANES
              // a wedge is removed: the nearer plane, unless the other one alone keeps this fragment
              bool cut0 = d0 > clippingPlanes[0].w;
              bool cut1 = d1 > clippingPlanes[1].w;
              if (cut1 && in0) t = t0;
              else if (cut0 && in1) t = t1;
              else if (in0 && in1) t = min(t0, t1);
              else if (in0) t = t0;
              else if (in1) t = t1;
            #else
              if (in0) t = t0;
              if (in1) t = in0 ? max(t0, t1) : t1;
            #endif
          #endif
          return t;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        bool cutFace = uCutFill > 0.5 && !gl_FrontFacing;
        vec4 field = fieldColor(cutFace ? mix(cameraPosition.y, vWorld.y, sectionAlong()) : vWorld.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, field.rgb, field.a);`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += field.rgb * field.a * uGlow;')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `#include <opaque_fragment>
        if (cutFace) {
          float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 7.0));
          gl_FragColor = vec4(mix(uCutColor * mix(0.8, 1.0, stripe), field.rgb, field.a), gl_FragColor.a);
        }`,
      );
    Cutaway.hardClipShader(shader);
  };
  mat.customProgramCacheKey = () => 'rbmk-field';
  if (kind) {
    ctx.cutaway.register(mat, kind);
    ctx.cutaway.prepare(mat);
  }
  return mat;
}

/** A graphite column standing on the origin: a square prism of unit height with a round bore. */
export function columnGeometry(size: number, bore: number): THREE.BufferGeometry {
  const N = 8;
  const half = size / 2;
  const pos: number[] = [];
  const nor: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[]): void => {
    for (const p of [a, b, c, a, c, d]) {
      pos.push(...p);
      nor.push(...n);
    }
  };
  const ring = (k: number): { c: [number, number]; s: [number, number] } => {
    const t = (k / N) * Math.PI * 2;
    const cx = Math.cos(t);
    const cz = Math.sin(t);
    const reach = half / Math.max(Math.abs(cx), Math.abs(cz));
    return { c: [cx * bore, cz * bore], s: [cx * reach, cz * reach] };
  };
  for (let k = 0; k < N; k++) {
    const a = ring(k);
    const b = ring(k + 1);
    // the bore's wall, facing inwards
    const nx = -(a.c[0] + b.c[0]) / (2 * bore);
    const nz = -(a.c[1] + b.c[1]) / (2 * bore);
    quad([a.c[0], 0, a.c[1]], [b.c[0], 0, b.c[1]], [b.c[0], 1, b.c[1]], [a.c[0], 1, a.c[1]], [nx, 0, nz]);
    // top and bottom, between the bore and the square
    quad([a.c[0], 1, a.c[1]], [b.c[0], 1, b.c[1]], [b.s[0], 1, b.s[1]], [a.s[0], 1, a.s[1]], [0, 1, 0]);
    quad([a.c[0], 0, a.c[1]], [a.s[0], 0, a.s[1]], [b.s[0], 0, b.s[1]], [b.c[0], 0, b.c[1]], [0, -1, 0]);
    // the side, in the same pieces as the top so that no edge ends in the middle of another
    const mx = a.s[0] + b.s[0];
    const mz = a.s[1] + b.s[1];
    const side = Math.abs(mx) > Math.abs(mz) ? [Math.sign(mx), 0, 0] : [0, 0, Math.sign(mz)];
    quad([a.s[0], 0, a.s[1]], [a.s[0], 1, a.s[1]], [b.s[0], 1, b.s[1]], [b.s[0], 0, b.s[1]], side);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/** A cylinder of unit height standing on the origin: closed, without its lower end where that is never seen, or a tube open at both. */
function stick(radius: number, radial = 8, ends: 'both' | 'top' | 'none' = 'both'): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, 1, radial, 1, ends === 'none').translate(0, 0.5, 0);
  if (ends === 'top') {
    // the groups are the side, the upper end and the lower end, in that order
    const lower = g.groups[2]!;
    g.setIndex(Array.from(g.index!.array).filter((_, i) => i < lower.start || i >= lower.start + lower.count));
  }
  g.clearGroups();
  return g;
}

const m4 = new THREE.Matrix4();
const color = new THREE.Color();

/**
 * Instances that stay where they are, drawn by two meshes of the same shape: one for those a
 * section plane passes through, which are clipped and get their cut faces filled, and one for
 * those left whole, which are drawn nearest first with nothing thrown away in the shader.
 */
interface Fixed {
  whole: THREE.InstancedMesh;
  cut: THREE.InstancedMesh;
  kind: CutKind;
  /** as the instances were first laid out */
  matrices: Float32Array;
  channels: Float32Array;
  colors: Float32Array | null;
  /** half the width of an instance, m */
  half: number;
  /** the instance that stands in each place of each mesh */
  wholeOrder: Uint16Array;
  cutOrder: Uint16Array;
  /** where each instance of the whole mesh ends, if a level section has shortened it (otherwise NaN) */
  wholeTop: Float32Array;
  /** scratch: the instances in order of distance */
  sorted: Uint16Array;
}

export class Core3d {
  readonly group = new THREE.Group();
  field: CoreField = 'power';
  /** Units for the figures given when a channel is pointed at. */
  units: UnitSystem = 'metric';

  private readonly texture: THREE.DataTexture;
  private readonly texels: Uint8Array;
  private readonly uniforms: Uniforms;
  private readonly materials: THREE.Material[] = [];
  private readonly temps: (() => number)[] = [];
  /** range of the thermal view's colours, deg C */
  thermalRange: [number, number] = [20, 700];
  private readonly graphite: THREE.Material;
  private readonly absorbers: THREE.InstancedMesh;
  private readonly displacers: THREE.InstancedMesh;
  private readonly links: THREE.InstancedMesh;
  private readonly water: THREE.InstancedMesh;
  private readonly fixed: Fixed[] = [];
  private readonly twins: THREE.Material[] = [];
  /** what the instances were last arranged for: side of the eye, and the section */
  private arranged = '';
  private readonly span = new Float64Array(4);
  private drawn = -1;
  private thermal = false;
  private readonly lastRod: Float32Array;

  constructor(
    private readonly ctx: BenchContext,
    private readonly plant: RbmkPlant,
  ) {
    const { layout, rods } = plant;
    const lat = layout.lattice;
    const R = REACTOR;
    const fuelCount = layout.fuel.length;

    this.texels = new Uint8Array(fuelCount * LAYERS * 4);
    this.texture = new THREE.DataTexture(this.texels, fuelCount, LAYERS, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.uniforms = {
      uField: { value: this.texture },
      uFieldOn: { value: 1 },
      uGlow: { value: 0.55 },
      uCoreSpan: { value: new THREE.Vector2(R.coreBottom, 1 / CORE.height) },
    };
    // the graphite and the floor over it are cut by a section; what stands in the channels is
    // left whole unless the internals are sectioned too. `temp` is what the part shows in the
    // thermal view where it carries no colours of the core.
    const material = (params: THREE.MeshLambertMaterialParameters, cut: number, kind: CutKind, temp: () => number): THREE.MeshLambertMaterial => {
      const mat = fieldMaterial(ctx, this.uniforms, params, cut, kind);
      this.materials.push(mat);
      this.temps.push(temp);
      return mat;
    };
    const o = plant.outputs;
    const graphiteT = (): number => meanOf(plant.picture.graphiteT, 60);
    const waterT = (): number => ((o.inletT1 ?? 60) + (o.inletT2 ?? 60)) / 2;
    const steamT = (): number => waterT() + 14 * Math.min(1, (o.neutronPower ?? 0) * 2);
    const sphere = new THREE.Sphere(new THREE.Vector3(0, (R.channelBottom + R.floor) / 2, 0), 14);
    const instanced = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number, channels?: Float32Array): THREE.InstancedMesh => {
      geo.setAttribute('aChannel', new THREE.InstancedBufferAttribute(channels ?? new Float32Array(count).fill(-1), 1));
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      // one sphere round the whole reactor does for all of them
      mesh.boundingSphere = sphere;
      this.group.add(mesh);
      return mesh;
    };
    // Instances that never move: once laid out, the mesh is doubled (see `arrange`), and what is
    // pointed at is found through the order the instances are drawn in.
    const fixed = (mesh: THREE.InstancedMesh, kind: CutKind, half: number, partOf: (i: number) => PartInfo): void => {
      const n = mesh.count;
      const clipped = mesh.material as THREE.MeshLambertMaterial;
      const twin = fieldMaterial(ctx, this.uniforms, { color: clipped.color, emissive: clipped.emissive }, 0, null, clipped);
      this.twins.push(twin);
      // the same shape, with buffers of its own for its instances
      const geo = mesh.geometry.clone();
      const whole = new THREE.InstancedMesh(geo, twin, n);
      whole.castShadow = whole.receiveShadow = false;
      whole.boundingSphere = sphere;
      // after everything else that is solid, so that walls and plates in front hide it for nothing
      whole.renderOrder = 2;
      mesh.renderOrder = 1;
      if (mesh.instanceColor) whole.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      this.group.add(whole);
      const entry: Fixed = {
        whole,
        cut: mesh,
        kind,
        matrices: (mesh.instanceMatrix.array as Float32Array).slice(),
        channels: (mesh.geometry.getAttribute('aChannel').array as Float32Array).slice(),
        colors: mesh.instanceColor ? (mesh.instanceColor.array as Float32Array).slice() : null,
        half,
        wholeOrder: new Uint16Array(n),
        cutOrder: new Uint16Array(n),
        wholeTop: new Float32Array(n),
        sorted: Uint16Array.from({ length: n }, (_, i) => i),
      };
      this.fixed.push(entry);
      ctx.parts.addInstanced(whole, (slot) => partOf(entry.wholeOrder[slot]!));
      ctx.parts.addInstanced(mesh, (slot) => partOf(entry.cutOrder[slot]!));
    };
    const stand = (mesh: THREE.InstancedMesh, i: number, x: number, z: number, y0: number, y1: number): void => {
      m4.makeScale(1, y1 - y0, 1).setPosition(x, y0, z);
      mesh.setMatrixAt(i, m4);
    };

    // --- the graphite: the core's columns with their bores, and the reflector's round them
    const half = (lat.nx - 1) / 2;
    const reach = Math.ceil(R.stackRadius / lat.pitch) + 1;
    const reflector: [number, number][] = [];
    for (let iy = -reach; iy < lat.ny + reach; iy++) {
      for (let ix = -reach; ix < lat.nx + reach; ix++) {
        const x = (ix - half) * lat.pitch;
        const z = (iy - (lat.ny - 1) / 2) * lat.pitch;
        if (Math.hypot(x, z) > R.stackRadius) continue;
        if (lat.at(ix, iy) < 0) reflector.push([x, z]);
      }
    }
    const columnChannel = new Float32Array(lat.columns).fill(-1);
    for (let c = 0; c < lat.columns; c++) if (layout.kind[c] === FUEL) columnChannel[c] = layout.fuelAt[c]!;
    const graphite = material({ color: GRAPHITE }, GRAPHITE_CUT, 'casing', graphiteT);
    (graphite.userData.share as { value: number }).value = GRAPHITE_SHARE;
    this.graphite = graphite;
    const size = R.blockSize - 0.004;
    const columns = instanced(columnGeometry(size, R.bore), graphite, lat.columns, columnChannel);
    for (let c = 0; c < lat.columns; c++) stand(columns, c, lat.x(c), lat.y(c), R.stackBottom, R.stackTop);
    const blocks = instanced(new THREE.BoxGeometry(size, 1, size).translate(0, 0.5, 0), graphite, reflector.length);
    reflector.forEach(([x, z], i) => stand(blocks, i, x, z, R.stackBottom, R.stackTop));
    const title = (c: number): { id: string; name: string; description: string; live: (u: UnitSystem) => string } => {
      const text = describeColumn(plant, c, this.units);
      return { id: `column${c}`, name: text.title, description: DESCRIPTION[layout.kind[c]!] ?? '', live: (u) => describeColumn(plant, c, u).lines.join(' · ') };
    };
    fixed(columns, 'casing', size / 2, (c) => ({ ...title(c), system: 'Reactor' }));
    fixed(blocks, 'casing', size / 2, () => ({ id: 'reflector', name: 'Side reflector', system: 'Reactor', description: REFLECTOR_TEXT }));

    // --- the channels: a tube through every column of the core, above and below the graphite...
    const upper = instanced(stick(R.tube, 8, 'none'), material({ color: 0x8d949c }, 0xaab0b6, 'internal', steamT), lat.columns);
    const lower = instanced(stick(R.tube, 8, 'none'), material({ color: 0x8d949c }, 0xaab0b6, 'internal', waterT), lat.columns);
    for (let c = 0; c < lat.columns; c++) {
      stand(upper, c, lat.x(c), lat.y(c), R.stackTop, R.channelTop);
      stand(lower, c, lat.x(c), lat.y(c), R.channelBottom, R.stackBottom);
    }
    fixed(upper, 'internal', R.tube, (i) => ({ ...title(i), system: 'Reactor' }));
    fixed(lower, 'internal', R.tube, (i) => ({ ...title(i), system: 'Reactor' }));

    // ...and the fuel inside it in the fuel channels, in the core's colours
    const fuelChannel = Float32Array.from({ length: fuelCount }, (_, f) => f);
    const fuel = instanced(stick(R.fuel, 8, 'top'), material({ color: 0x9aa0a6 }, 0xc9483a, 'internal', steamT), fuelCount, fuelChannel);
    layout.fuel.forEach((c, f) => stand(fuel, f, lat.x(c), lat.y(c), R.coreBottom, R.coreTop));
    fixed(fuel, 'internal', R.fuel, (f) => ({ ...title(layout.fuel[f]!), system: 'Reactor' }));

    // --- the rods: absorber, link and displacer of each, and the water that fills the rest of
    // its channel (up to three lengths of it: below, between and above the rod's parts)
    const rodPart = (r: number) => ({ ...title(layout.rods[r]!.column), system: 'Control and protection' });
    this.absorbers = instanced(stick(R.rod), material({ color: 0xffffff }, 0x18181a, 'internal', () => 70), rods.count);
    this.displacers = instanced(stick(R.rod), material({ color: 0x8f949c }, 0x9a9fa6, 'internal', () => 70), rods.count);
    this.links = instanced(stick(0.014, 6), material({ color: 0x5d6168 }, 0xc8ccd0, 'internal', () => 70), rods.count);
    this.water = instanced(stick(R.rod, 8), material({ color: 0x2f7fd0, emissive: 0x0b2a4d }, 0x2f7fd0, 'internal', () => 55), rods.count * 3);
    for (let r = 0; r < rods.count; r++) {
      // the absorber is dark, with a little of the colour its kind has on the core map
      color.setHex(KIND_COLOR[rods.kind[r]!] ?? 0xffffff).multiplyScalar(0.22).addScalar(0.02);
      this.absorbers.setColorAt(r, color);
    }
    for (const mesh of [this.absorbers, this.displacers, this.links]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      ctx.parts.addInstanced(mesh, rodPart);
    }
    this.water.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ctx.parts.addInstanced(this.water, (i) => rodPart(Math.floor(i / 3)));
    this.lastRod = new Float32Array(rods.count).fill(NaN);

    // --- the plugs over the channels: the floor of the central hall above the reactor, with
    // plain blocks round them out to the edge of the opening in the floor
    const fillers = reflector.filter(([x, z]) => Math.hypot(x, z) < PLUG_FLOOR_RADIUS + 0.18);
    const plugs = instanced(new THREE.BoxGeometry(R.blockSize - 0.012, 1, R.blockSize - 0.012).translate(0, 0.5, 0), material({ color: 0xffffff }, 0x9aa2ab, 'casing', () => 45), lat.columns + fillers.length);
    for (let c = 0; c < lat.columns; c++) {
      stand(plugs, c, lat.x(c), lat.y(c), R.floor - R.plug, R.floor);
      const kind = layout.kind[c]!;
      // fuel channels in two greys, in a chequer; rods in the colours of the core map
      if (kind === FUEL) color.setHex((lat.colX[c]! + lat.colY[c]!) % 2 ? 0x7b8189 : 0x6c7279);
      else if (kind === DETECTOR) color.setHex(0x3d4046);
      else color.setHex(KIND_COLOR[kind] ?? 0x777777).multiplyScalar(0.7);
      plugs.setColorAt(c, color);
    }
    fillers.forEach(([x, z], i) => {
      stand(plugs, lat.columns + i, x, z, R.floor - R.plug, R.floor);
      plugs.setColorAt(lat.columns + i, color.setHex(0x565b62));
    });
    fixed(plugs, 'casing', R.blockSize / 2, (i) => (i < lat.columns ? { ...title(i), system: 'Reactor' } : { id: 'plugFloor', name: 'Floor over the reactor', system: 'Reactor', description: PLUG_TEXT }));

    this.placeRods(true);
    this.paint();
    this.arrange();
  }

  /**
   * Share the fixed instances out between the mesh that is cut and the mesh that is not, and put
   * the latter in order, nearest the eye first.
   *
   * A section looks into some fifty rows of columns one behind the other. Drawn far to near, or
   * through a shader that throws fragments away (as cutting does), every one of them is shaded
   * only to be painted over, which is more than a modest graphics card can do in a frame. So the
   * instances wholly on the removed side are not drawn at all; only those a plane passes through
   * go to the clipped mesh; and the rest are drawn whole, near to far, so that the hidden ones
   * are thrown out before they cost anything.
   *
   * A level section passes through every column at once. But everything here stands upright
   * and has an upper end, so cutting it at a level is the same as standing it that much
   * shorter: those go to the whole mesh too, shortened. (Left to the graphics card, the cutting
   * of that many triangles takes a modest one longer than drawing them.)
   */
  private arrange(): void {
    const cutaway = this.ctx.cutaway;
    const eye = this.ctx.stage.camera.position;
    const side = Math.abs(eye.z) >= Math.abs(eye.x) ? (eye.z >= 0 ? 0 : 1) : eye.x >= 0 ? 2 : 3;
    const [p0, p1] = cutaway.planes as [THREE.Plane, THREE.Plane];
    const state = cutaway.active
      ? `${side}|${cutaway.wedge}|${cutaway.cutInternals}|${p0.normal.x},${p0.normal.y},${p0.normal.z},${p0.constant}|${p1.normal.x},${p1.normal.y},${p1.normal.z},${p1.constant}`
      : `${side}`;
    if (state === this.arranged) return;
    this.arranged = state;
    const key = side < 2 ? 14 : 12;
    const sign = side % 2 ? 1 : -1;
    for (const entry of this.fixed) {
      const { whole, cut, matrices, sorted, half } = entry;
      const n = sorted.length;
      sorted.sort((a, b) => sign * (matrices[a * 16 + key]! - matrices[b * 16 + key]!));
      const cutting = cutaway.cuts(entry.kind);
      let wholeCount = 0;
      let cutCount = 0;
      for (let i = 0; i < n; i++) {
        const from = sorted[i]!;
        let where = 1;
        let top = NaN;
        if (cutting) {
          const o = from * 16;
          const height = matrices[o + 5]!;
          const x = matrices[o + 12]!;
          const y = matrices[o + 13]! + height / 2;
          const z = matrices[o + 14]!;
          where = placeOf(p0, p1, cutaway.wedge, x, y, z, half, height / 2);
          if (where === 0 && !cutaway.wedge) {
            // through it pass only level planes that remove what is above them: it ends at the lowest
            const s0 = placeOf(p0, p0, false, x, y, z, half, height / 2);
            const s1 = placeOf(p1, p1, false, x, y, z, half, height / 2);
            if ((s0 === 1 || levelOf(p0) < Infinity) && (s1 === 1 || levelOf(p1) < Infinity)) {
              top = Math.min(s0 === 0 ? levelOf(p0) : Infinity, s1 === 0 ? levelOf(p1) : Infinity);
              where = 1;
            }
          }
        }
        if (where === 1) {
          entry.wholeTop[wholeCount] = top;
          entry.wholeOrder[wholeCount++] = from;
        } else if (where === 0) entry.cutOrder[cutCount++] = from;
      }
      fill(entry, whole, entry.wholeOrder, wholeCount, entry.wholeTop);
      fill(entry, cut, entry.cutOrder, cutCount);
    }
  }

  /** Stand every rod's parts where the simulation has them, and the water in what is left of its channel. */
  private placeRods(all = false): void {
    const { rods, layout } = this.plant;
    const lat = layout.lattice;
    const base = REACTOR.coreBottom;
    const bottom = REACTOR.stackBottom;
    const top = REACTOR.stackTop;
    let moved = false;
    for (let r = 0; r < rods.count; r++) {
      const at = rods.position[r]!;
      if (!all && at === this.lastRod[r]) continue;
      this.lastRod[r] = at;
      moved = true;
      const c = layout.rods[r]!.column;
      const x = lat.x(c);
      const z = lat.y(c);
      const [a0, a1, d0, d1] = rods.spans(r, at, this.span) as unknown as [number, number, number, number];
      // nothing reaches below the channel's end or above the floor
      const low = (v: number): number => Math.max(REACTOR.channelBottom + 0.05, base + v);
      const high = (v: number): number => Math.min(REACTOR.channelTop - 0.05, base + v);
      const part = (mesh: THREE.InstancedMesh, i: number, y0: number, y1: number): void => {
        if (y1 - y0 > 0.01) m4.makeScale(1, y1 - y0, 1).setPosition(x, y0, z);
        else m4.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, m4);
      };
      const hasDisplacer = d1 > d0;
      part(this.absorbers, r, low(a0), high(a1));
      part(this.displacers, r, low(d0), high(d1));
      part(this.links, r, hasDisplacer ? low(d1) : 0, hasDisplacer ? high(a0) : 0);
      // water within the graphite wherever neither absorber nor displacer stands: the two solid
      // lengths in order of height, and the three gaps they leave
      const first = hasDisplacer && d0 < a0 ? [base + d0, base + d1] : [base + a0, base + a1];
      const second = hasDisplacer ? (d0 < a0 ? [base + a0, base + a1] : [base + d0, base + d1]) : [top, top];
      const clampY = (v: number): number => Math.min(top, Math.max(bottom, v));
      part(this.water, r * 3, bottom, clampY(first[0]!));
      part(this.water, r * 3 + 1, clampY(first[1]!), clampY(second[0]!));
      part(this.water, r * 3 + 2, clampY(second[1]!), top);
    }
    if (moved) for (const mesh of [this.absorbers, this.displacers, this.links, this.water]) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Write the chosen quantity into the texture the columns are coloured from. */
  private paint(): void {
    const pic = this.plant.picture;
    const field: CoreField = this.thermal ? 'graphite' : this.field;
    this.uniforms.uFieldOn.value = field === 'plain' ? 0 : 1;
    this.uniforms.uGlow.value = this.thermal ? 0.5 : 0.55;
    if (field === 'plain') return;
    const n = pic.fuelCount * LAYERS;
    const source = field === 'power' ? pic.fission : field === 'steam' ? pic.void : field === 'fuel' ? pic.fuelT : field === 'graphite' ? pic.graphiteT : pic.xenon;
    let lo = 0;
    let span = 1;
    if (this.thermal) {
      lo = this.thermalRange[0];
      span = this.thermalRange[1] - lo;
    } else if (field === 'power' || field === 'xenon') {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += source[i]!;
      span = sum > 0 ? (2.5 * sum) / n : 1;
    } else if (field === 'fuel') {
      lo = 250;
      span = 950;
    } else if (field === 'graphite') {
      lo = 250;
      span = 500;
    }
    const texels = this.texels;
    for (let f = 0; f < pic.fuelCount; f++) {
      // a channel with an absorber in place of fuel makes no power: shown dark, except by temperature
      const absorber = pic.absorberIn[f]! > 0 && !this.thermal && field !== 'graphite' && field !== 'steam';
      for (let k = 0; k < LAYERS; k++) {
        const value = source[f * LAYERS + k]!;
        const rgb = absorber ? 0x2a2c30 : this.thermal ? thermalColor(thermalPosition(value, lo, lo + span), color).getHex() : heatColor((value - lo) / span);
        // the texture's rows are the layers, its columns the channels
        const o = (k * pic.fuelCount + f) * 4;
        texels[o] = rgb >> 16;
        texels[o + 1] = (rgb >> 8) & 255;
        texels[o + 2] = rgb & 255;
        texels[o + 3] = 255;
      }
    }
    this.texture.needsUpdate = true;
  }

  /** In the thermal view, give every part that has no colours of the core the colour of its temperature. */
  private tint(): void {
    const [lo, hi] = this.thermalRange;
    this.materials.forEach((mat, i) => {
      const flat = (mat.userData.flat as { value: THREE.Vector4 }).value;
      if (!this.thermal) {
        flat.set(0, 0, 0, 0);
        return;
      }
      thermalColor(thermalPosition(this.temps[i]!(), lo, hi), color);
      flat.set(color.r, color.g, color.b, 1);
    });
  }

  setField(field: CoreField): void {
    this.field = field;
    this.paint();
  }

  setThermal(on: boolean): void {
    if (this.thermal === on) return;
    this.thermal = on;
    (this.graphite.userData.share as { value: number }).value = on ? 1 : GRAPHITE_SHARE;
    this.tint();
    this.paint();
  }

  update(): void {
    this.arrange();
    // glass casings: the twins follow what the bench does to the materials it knows
    this.fixed.forEach((entry) => {
      const clipped = entry.cut.material as THREE.Material;
      const twin = entry.whole.material as THREE.Material;
      if (twin.transparent !== clipped.transparent) {
        twin.transparent = clipped.transparent;
        twin.depthWrite = clipped.depthWrite;
        twin.needsUpdate = true;
      }
      twin.opacity = clipped.opacity;
    });
    this.placeRods();
    const serial = this.plant.picture.serial;
    if (serial !== this.drawn) {
      this.drawn = serial;
      this.paint();
      if (this.thermal) this.tint();
    }
  }

  dispose(): void {
    this.texture.dispose();
    for (const m of [...this.materials, ...this.twins]) m.dispose();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }
}

/** Radius of the round opening in the hall floor that the plugs and the blocks round them fill, m. */
export const PLUG_FLOOR_RADIUS = 6.45;

/**
 * Where a box stands with respect to a section: 1 wholly kept, -1 wholly removed, 0 if a plane
 * passes through it. The planes keep their positive side; a wedge is removed only where both cut.
 */
function placeOf(p0: THREE.Plane, p1: THREE.Plane, wedge: boolean, x: number, y: number, z: number, half: number, halfHeight: number): number {
  let kept = 0;
  let removed = 0;
  for (const p of [p0, p1]) {
    const n = p.normal;
    const reach = Math.abs(n.x) * half + Math.abs(n.y) * halfHeight + Math.abs(n.z) * half;
    const at = n.x * x + n.y * y + n.z * z + p.constant;
    if (at - reach >= 0) kept++;
    else if (at + reach < 0) removed++;
  }
  if (wedge) return removed === 2 ? -1 : kept > 0 ? 1 : 0;
  return removed > 0 ? -1 : kept === 2 ? 1 : 0;
}

/** The height at which a level plane that removes what is above it cuts; infinite for any other plane. */
function levelOf(p: THREE.Plane): number {
  return p.normal.y < -0.99999 ? p.constant : Infinity;
}

/** Put the chosen instances, in their order, into a mesh; `tops` ends some of them lower than they were built. */
function fill(entry: Fixed, mesh: THREE.InstancedMesh, order: Uint16Array, count: number, tops?: Float32Array): void {
  const matrices = mesh.instanceMatrix.array as Float32Array;
  const channels = mesh.geometry.getAttribute('aChannel') as THREE.InstancedBufferAttribute;
  const colors = mesh.instanceColor;
  for (let slot = 0; slot < count; slot++) {
    const from = order[slot]!;
    matrices.set(entry.matrices.subarray(from * 16, from * 16 + 16), slot * 16);
    // an upright instance is a unit shape scaled to its height and stood on its foot
    if (tops && tops[slot]! === tops[slot]!) matrices[slot * 16 + 5] = tops[slot]! - matrices[slot * 16 + 13]!;
    (channels.array as Float32Array)[slot] = entry.channels[from]!;
    if (colors && entry.colors) (colors.array as Float32Array).set(entry.colors.subarray(from * 3, from * 3 + 3), slot * 3);
  }
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  channels.needsUpdate = true;
  if (colors) colors.needsUpdate = true;
}

function meanOf(values: Float32Array, otherwise: number): number {
  if (!values.length) return otherwise;
  let sum = 0;
  let count = 0;
  // a sample is enough for the colour of a part
  for (let i = 0; i < values.length; i += 89) {
    sum += values[i]!;
    count++;
  }
  return sum / count;
}

const PLUG_TEXT = 'Steel and concrete blocks over the heads of the channels, 890 mm deep: the floor the refuelling machine works over. Each can be lifted to reach the channel beneath.';

const REFLECTOR_TEXT = 'Graphite columns without fuel round the core, about a metre deep: they send back most of the neutrons that would otherwise leave it.';

const DESCRIPTION: Record<number, string> = {
  [FUEL]:
    'A zirconium pressure tube of 88 mm through a column of graphite blocks, with two fuel assemblies one above the other: 7 m of fuel. Water enters at the bottom at 270 °C and leaves the top as a mixture with about 14 % of steam. Each of the 1,661 channels has its own inlet valve and flow meter.',
  [RR]: 'A manual rod: 6.2 m of boron carbide absorber with a 4.5 m graphite displacer hanging under it. Withdrawn, the displacer stands in the middle of the core and keeps water out of the channel there; 1.25 m of water is left under it, which the rod pushes out on its way in.',
  [AR]: 'One of twelve automatic regulator rods, in three groups of four. The group in charge moves together to hold the power of the whole reactor at its setpoint. These rods have no displacer.',
  [LAR]: 'A local automatic regulator rod: twelve of them, each holding the power of its own zone of the core by the reading of the chambers round it.',
  [AZ]: 'An emergency protection rod: 24 of them, held out of the core at power, ready to be driven in. Like the manual rods, it carries a graphite displacer.',
  [USP]: 'A shortened absorber rod, entering from below: 24 of them, used to shape the power along the height of the core. In 1986 they did not take part in an emergency insertion.',
  [DETECTOR]: 'A channel holding seven detectors along the height of the core: the operator’s only direct reading of how the power is spread from top to bottom.',
};
