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

export class Cutaway {
  /** three.js keeps the positive side of each plane */
  readonly planes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), FAR), new THREE.Plane(new THREE.Vector3(0, -1, 0), FAR)];
  /** shared uniform: 1 while a cut is active, so back faces are filled */
  readonly fill = { value: 0 };
  wedge = false;
  active = false;
  cutInternals = false;
  ghost = 1;
  preset: CutPreset | null = null;
  offset = 0;

  private entries: Entry[] = [];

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
