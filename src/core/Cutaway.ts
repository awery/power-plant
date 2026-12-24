import * as THREE from 'three';
import type { CutPreset } from './types';

/**
 * Section planes shared by every material on the bench.
 *
 * Housings ("casings") are cut by the planes. Their cut faces are filled by
 * drawing the back faces of the remaining shell in a flat section colour: for a
 * closed mesh, any line of sight that passes through solid material at the cut
 * meets a back face first, so the fill has exactly the shape of the section.
 * This costs nothing extra to draw and works for any number of planes.
 *
 * Moving parts ("internals") stay whole by default, as in a museum cutaway,
 * and can optionally be sectioned too. Fluids are cut with the casings so the
 * view into a chamber stays open. "Fixtures" (the test stand and whatever else
 * would only get in the way of a section, such as a propeller) are left alone
 * unless a preset asks for them to be cut away.
 */

export type CutKind = 'casing' | 'internal' | 'fluid' | 'fixture';

interface Entry {
  material: THREE.Material;
  kind: CutKind;
  /** opacity the material was created with */
  baseOpacity: number;
  baseTransparent: boolean;
  baseSide: THREE.Side;
  baseDepthWrite: boolean;
}

const FAR = 1e5;

/**
 * How far in front of its true place a face seen from behind is drawn, as a share of the depth
 * buffer's whole range (about sixteen of its steps), and the most that may come to, in metres.
 *
 * A cut face is the inside of a solid's far faces. Where two solids touch, such a face lies in
 * the very plane of the other solid's outside: a wall standing on a floor has its underside in
 * the floor's top. The depth buffer cannot tell the two apart, and gives each pixel to one or
 * the other as its rounding falls, in patches that change with every move of the camera. The
 * cut face is the one to show: the line of sight has not left solid material when it reaches
 * the pair. So the faces seen from behind are moved into their solid, along their own normals,
 * by what the share comes to at their distance: a few millimetres where the camera looks, more
 * further off, where the buffer is coarser. Moved that way, and not simply towards the eye, a
 * face stays behind the faces it shares an edge with, and nothing of it shows at an outline.
 *
 * A quarter of this share was enough on the graphics card it was tried on. It is kept small
 * because a solid thinner than the move would show its cut colour all over: hence the limit
 * too, for what is far behind a part looked at from a hand's breadth.
 */
const CUT_FACE_LEAD = 2e-6;
const CUT_FACE_LEAD_MAX = 0.01;
const CUT_FACE_PARS = /* glsl */ `
uniform float uCutFill;
`;
// Which way a face looks is known here only by its normal, which for the flat faces that touch
// one another is the same thing. The depth buffer's steps are even in 1/z: one of them is worth
// z squared over the matrix's term (twice the near distance, all but) in metres.
const CUT_FACE_VERTEX = /* glsl */ `
if (uCutFill > 0.5 && dot(transformedNormal, mvPosition.xyz) > 0.0) {
  float cutFaceLead = min(${CUT_FACE_LEAD.toExponential()} * mvPosition.z * mvPosition.z / abs(projectionMatrix[3][2]), ${CUT_FACE_LEAD_MAX.toFixed(4)});
  mvPosition.xyz -= normalize(transformedNormal) * cutFaceLead;
  gl_Position = projectionMatrix * mvPosition;
}
`;

/**
 * Width of one light and one dark stripe of the hatching on a cut face, in pixels of the
 * screen; and the least it may be in the pixels the scene is drawn in, under which the stripes
 * run into one another.
 */
const HATCH_PERIOD = 7;
const HATCH_LEAST = 5.5;
/**
 * The hatching, for a fragment shader: drawing-office stripes at 45 degrees, in screen space.
 * `cutHatch()` is 0 in a dark stripe and 1 in a light one. The stripes are counted in the
 * pixels the scene is drawn in, which are not always those of the screen (see Stage.pace), so
 * their width comes as a uniform, `uCutHatch` (this object's `hatch`), and they keep their
 * width on the screen when the resolution changes, as far as HATCH_LEAST lets them. Their
 * edges are a pixel soft, which a coarse picture needs.
 */
export const HATCH_GLSL = /* glsl */ `
uniform float uCutHatch;
float cutHatch() {
  float across = abs(fract((gl_FragCoord.x + gl_FragCoord.y) / uCutHatch) - 0.5);
  return clamp((across - 0.25) * uCutHatch * 0.7071 + 0.5, 0.0, 1.0);
}
`;

/**
 * The fill of a cut face, for a fragment shader: takes the place of its
 * `#include <clipping_planes_fragment>`, before the shader goes through `Cutaway.sectionShader`.
 * `color` is an expression for the colour of the face. The face is painted before any light is
 * worked out, and the shader stops there: in a plant cut open a good part of what is drawn is
 * faces seen from behind, and their light would be thrown away.
 */
export function cutFaceFirst(color: string): string {
  return /* glsl */ `
#include <clipping_planes_fragment>
if (uCutFill > 0.5 && !gl_FrontFacing) {
  #ifdef OPAQUE
    diffuseColor.a = 1.0;
  #endif
  gl_FragColor = vec4(${color}, diffuseColor.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
  return;
}
`;
}

// The planes are given to the fragment shader by three.js; the vertex shader needs them too.
const HARD_CLIP_PARS = /* glsl */ `
#if defined(USE_CLIP_DISTANCE) && NUM_CLIPPING_PLANES > 0
  uniform vec4 clippingPlanes[NUM_CLIPPING_PLANES];
#endif
`;
// Distance of the vertex from each plane, positive on the side that is kept. Where either plane
// removes, the card cuts at both. A wedge is removed only where both planes cut, and what is
// kept of it is not the meeting of two half-spaces, so it is drawn in two goes (see `watch`):
// what the first plane keeps (distance 0), then what it cuts but the second keeps (1 and 2).
const HARD_CLIP_VERTEX = /* glsl */ `
#if defined(USE_CLIP_DISTANCE) && NUM_CLIPPING_PLANES > 0
  float hardClip0 = clippingPlanes[0].w - dot(vClipPosition, clippingPlanes[0].xyz);
  #if NUM_CLIPPING_PLANES > 1
    float hardClip1 = clippingPlanes[1].w - dot(vClipPosition, clippingPlanes[1].xyz);
  #else
    float hardClip1 = 1.0;
  #endif
  gl_ClipDistance[0] = hardClip0;
  #if UNION_CLIPPING_PLANES == NUM_CLIPPING_PLANES
    gl_ClipDistance[1] = hardClip1;
  #else
    gl_ClipDistance[1] = -hardClip0;
    gl_ClipDistance[2] = hardClip1;
  #endif
#endif
`;
// ...and then nothing is left for the fragment shader to throw away
const HARD_CLIP_FRAGMENT = /* glsl */ `
#ifndef HARD_CLIP
  #include <clipping_planes_fragment>
#endif
`;

export class Cutaway {
  /** three.js keeps the positive side of each plane */
  readonly planes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), FAR), new THREE.Plane(new THREE.Vector3(0, -1, 0), FAR)];
  /** shared uniform: 1 while a cut is active, so back faces are filled */
  readonly fill = { value: 0 };
  /** shared uniform: the width of the hatching in the pixels the scene is drawn in (see HATCH_GLSL) */
  readonly hatch = { value: HATCH_PERIOD };
  wedge = false;
  active = false;
  cutInternals = false;
  ghost = 1;
  preset: CutPreset | null = null;
  offset = 0;

  private entries: Entry[] = [];

  /**
   * Whether the graphics card can cut at the planes while it is still dealing with triangles
   * (clip distances), rather than by throwing fragments away afterwards. It matters a great
   * deal for a large model: a shader that may throw a fragment away cannot have its hidden
   * surfaces rejected before they are shaded, so a section through a building full of rooms
   * shades every wall behind every wall.
   */
  hardClip = false;
  private gl: WebGL2RenderingContext | null = null;
  private clip0 = 0;
  /** the clip distances switched on at the moment, as bits */
  private enabled = 0;
  private twins: { twin: THREE.Mesh; material: THREE.Material }[] = [];

  /** Find out what the graphics card can do. Call once, before any material is made. */
  useRenderer(renderer: THREE.WebGLRenderer): void {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    // `?clip=soft` in the address falls back on cutting fragment by fragment, should a graphics driver make a mess of this
    const soft = typeof location !== 'undefined' && new URLSearchParams(location.search).get('clip') === 'soft';
    const ext = !soft && renderer.extensions.has('WEBGL_clip_cull_distance') ? (gl.getExtension('WEBGL_clip_cull_distance') as { CLIP_DISTANCE0_WEBGL: number } | null) : null;
    this.hardClip = !!ext;
    this.gl = ext ? gl : null;
    this.clip0 = ext ? ext.CLIP_DISTANCE0_WEBGL : 0;
    // Whatever else is drawn must find the distances switched off. three.js tells every object
    // that it is about to be drawn through a hook that does nothing until it is replaced: here
    // it is replaced for all of them at once, and `watch` replaces it again for the meshes
    // that are cut by the card.
    if (ext) THREE.Object3D.prototype.onBeforeRender = () => this.want(0);
  }

  /**
   * What the shader of a material that can be cut needs beyond its colours: its cut faces win
   * over whatever lies in their plane (see CUT_FACE_LEAD), and it is cut at the planes in the
   * vertex stage where that is possible. To be called from the material's onBeforeCompile, after
   * any other changes to the shader, which must have been given the uniform `uCutFill` (this
   * object's `fill`); the material must have been through `prepare` first.
   */
  static sectionShader(shader: { vertexShader: string; fragmentShader: string }): void {
    shader.vertexShader = shader.vertexShader
      .replace('#include <clipping_planes_pars_vertex>', `#include <clipping_planes_pars_vertex>\n${CUT_FACE_PARS}${HARD_CLIP_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${CUT_FACE_VERTEX}`)
      .replace('#include <clipping_planes_vertex>', `#include <clipping_planes_vertex>\n${HARD_CLIP_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', HARD_CLIP_FRAGMENT);
  }

  /** Mark a material as one whose shader has been through `sectionShader`. */
  prepare(material: THREE.Material): void {
    if (!this.hardClip) return;
    (material as THREE.Material & { extensions?: object }).extensions = { clipCullDistance: true };
    material.defines = { ...(material.defines ?? {}), HARD_CLIP: '' };
    material.userData.hardClip = true;
  }

  /**
   * The clip distances have to be switched on for exactly the draws whose shaders write them.
   * Every mesh under `root` whose material does is made to ask for them as it is drawn; every
   * other object asks for none (see `useRenderer`). Switching them costs the graphics card far
   * more than the call suggests, so it is done only when what is asked for changes: the meshes
   * that are cut alike are drawn one after another, and a frame has a handful of changes.
   *
   * Each mesh that can be cut is also given a twin, drawn only while a wedge is removed: the
   * second of the two goes a wedge takes. The twin shares the mesh's shape and material and
   * hangs from it, so it follows whatever the mesh does.
   */
  watch(root: THREE.Object3D): void {
    if (!this.hardClip) return;
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    for (const mesh of meshes) {
      const material = mesh.material;
      if (Array.isArray(material) || !material.userData.hardClip) continue;
      mesh.onBeforeRender = this.first;
      const many = mesh as THREE.InstancedMesh;
      let twin: THREE.Mesh;
      if (many.isInstancedMesh) {
        const copy = new THREE.InstancedMesh(mesh.geometry, material, many.count);
        copy.instanceMatrix = many.instanceMatrix;
        copy.instanceColor = many.instanceColor;
        copy.boundingSphere = many.boundingSphere;
        copy.boundingBox = many.boundingBox;
        twin = copy;
      } else twin = new THREE.Mesh(mesh.geometry, material);
      twin.castShadow = false;
      twin.receiveShadow = mesh.receiveShadow;
      twin.renderOrder = mesh.renderOrder;
      twin.frustumCulled = mesh.frustumCulled;
      twin.visible = false;
      // never pointed at: the mesh itself is
      twin.raycast = () => {};
      twin.onBeforeRender = (_r, _s, _c, _g, mat) => {
        if (many.isInstancedMesh) (twin as THREE.InstancedMesh).count = many.count;
        this.second(mat);
      };
      mesh.add(twin);
      this.twins.push({ twin, material });
    }
    this.showTwins();
  }

  private showTwins(): void {
    for (const { twin, material } of this.twins) twin.visible = this.active && this.wedge && material.clippingPlanes !== null;
  }

  /** Nothing is cut by the card from here on, until a mesh asks otherwise. Call before each frame is drawn. */
  plain(): void {
    this.want(0);
  }

  /** Which of the three distances the next draw needs, as bits. */
  private want(mask: number): void {
    if (mask === this.enabled || !this.gl) return;
    const gl = this.gl;
    for (let i = 0; i < 3; i++) {
      const bit = 1 << i;
      if ((mask & bit) === (this.enabled & bit)) continue;
      if (mask & bit) gl.enable(this.clip0 + i);
      else gl.disable(this.clip0 + i);
    }
    this.enabled = mask;
  }

  // a section removes where either plane does: both distances; of a wedge, this go keeps what the first plane keeps
  private first = (_r: unknown, _s: unknown, _c: unknown, _g: unknown, material: THREE.Material): void => {
    this.want(material.userData.hardClip && material.clippingPlanes ? (material.clipIntersection ? 1 : 3) : 0);
  };

  // ...and this one what the first plane removes but the second keeps
  private second(material: THREE.Material): void {
    this.want(material.clippingPlanes ? 6 : 0);
  }

  register<T extends THREE.Material>(material: T, kind: CutKind): T {
    this.entries.push({
      material,
      kind,
      baseOpacity: material.opacity,
      baseTransparent: material.transparent,
      baseSide: material.side,
      baseDepthWrite: material.depthWrite,
    });
    this.configure(this.entries[this.entries.length - 1]);
    return material;
  }

  unregisterAll(): void {
    this.entries = [];
    this.twins = [];
  }

  /** The scene is now drawn at this share of the screen's resolution: the hatching keeps its width on the screen. */
  setResolution(share: number): void {
    this.hatch.value = Math.max(HATCH_LEAST, HATCH_PERIOD * share);
  }

  /** Select a preset (or none) and optionally move its first plane. */
  apply(preset: CutPreset | null, offset?: number): void {
    this.preset = preset;
    if (!preset) {
      this.active = false;
      this.wedge = false;
      for (const p of this.planes) {
        p.normal.set(0, -1, 0);
        p.constant = FAR;
      }
    } else {
      this.active = true;
      this.wedge = !!preset.wedge;
      this.offset = offset ?? preset.planes[0].offset;
      for (let i = 0; i < this.planes.length; i++) {
        const spec = preset.planes[i];
        const p = this.planes[i];
        if (!spec) {
          // an unused plane must never cut: far away for a union, everywhere for a wedge
          p.normal.set(0, -1, 0);
          p.constant = this.wedge ? -FAR : FAR;
          continue;
        }
        p.normal.set(-spec.normal[0], -spec.normal[1], -spec.normal[2]).normalize();
        p.constant = i === 0 ? this.offset : spec.offset;
      }
    }
    this.fill.value = this.active && this.ghost >= 0.999 ? 1 : 0;
    this.reconfigure();
  }

  setOffset(offset: number): void {
    if (!this.preset) return;
    this.offset = offset;
    this.planes[0].constant = offset;
  }

  setCutInternals(on: boolean): void {
    if (this.cutInternals === on) return;
    this.cutInternals = on;
    this.reconfigure();
  }

  /** Opacity of the casings: 1 is solid, lower values turn them to glass. */
  setGhost(opacity: number): void {
    const was = this.ghost;
    this.ghost = opacity;
    this.fill.value = this.active && opacity >= 0.999 ? 1 : 0;
    const crossing = was >= 0.999 !== opacity >= 0.999;
    for (const e of this.entries) {
      if (e.kind !== 'casing') continue;
      if (crossing) this.configure(e);
      else if (opacity < 0.999) e.material.opacity = e.baseOpacity * opacity;
    }
  }

  /** True if a world-space point lies in the region removed by the cut. */
  isRemoved(point: THREE.Vector3): boolean {
    if (!this.active) return false;
    const a = this.planes[0].distanceToPoint(point) < 0;
    const b = this.planes[1].distanceToPoint(point) < 0;
    return this.wedge ? a && b : a || b;
  }

  /** Whether a material of this kind is currently being cut. */
  cuts(kind: CutKind): boolean {
    if (!this.active) return false;
    if (kind === 'fixture') return !!this.preset?.cutFixtures;
    return kind === 'internal' ? this.cutInternals : true;
  }

  private reconfigure(): void {
    for (const e of this.entries) this.configure(e);
    this.showTwins();
  }

  private configure(e: Entry): void {
    const m = e.material;
    const clip = e.kind === 'internal' ? this.active && this.cutInternals : e.kind === 'fixture' ? this.active && !!this.preset?.cutFixtures : this.active;
    m.clippingPlanes = clip ? this.planes : null;
    m.clipIntersection = this.wedge;
    m.clipShadows = true;
    if (e.kind === 'fixture') {
      m.side = clip ? THREE.DoubleSide : e.baseSide;
    } else if (e.kind === 'casing') {
      const ghost = this.ghost < 0.999;
      m.transparent = ghost || e.baseTransparent;
      m.opacity = ghost ? e.baseOpacity * this.ghost : e.baseOpacity;
      m.depthWrite = ghost ? false : e.baseDepthWrite;
      // glass casings show only their outside; solid ones need back faces for the section fill
      m.side = ghost ? THREE.FrontSide : clip ? THREE.DoubleSide : e.baseSide;
    } else if (e.kind === 'internal') {
      m.side = clip ? THREE.DoubleSide : e.baseSide;
    }
    m.needsUpdate = true;
  }
}
