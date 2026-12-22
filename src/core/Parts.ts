import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MeshBVH } from 'three-mesh-bvh';
import { acceleratedRaycast } from 'three-mesh-bvh';
import type { Cutaway, CutKind } from './Cutaway';
import type { UnitSystem } from './types';

// fast ray picking on dense meshes
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/**
 * Tells which part one instance of an instanced mesh is: a plant draws its
 * thousand-odd channels as one mesh, and each is still a part of its own.
 */
export type InstanceParts = (instance: number) => PartInfo | null;

/**
 * What the workbench knows about a named part: enough to explain it when the
 * operator points at it.
 */
export interface PartInfo {
  id: string;
  name: string;
  /** the system the part belongs to, e.g. "Lubrication" */
  system: string;
  /** what the part does, in a sentence or three */
  description: string;
  /** a live figure for the info card, e.g. the temperature of this drum */
  live?: (units: UnitSystem) => string;
}

interface PartEntry {
  info: PartInfo;
  objects: THREE.Object3D[];
  materials: THREE.MeshPhysicalMaterial[];
}

const HIGHLIGHT = new THREE.Color(0x2f7fe6);

export class PartRegistry {
  private parts = new Map<string, PartEntry>();
  private labels: CSS2DObject[] = [];
  private labelsVisible = false;
  private highlighted: PartEntry | null = null;
  private saved: { mat: THREE.MeshPhysicalMaterial; emissive: THREE.Color; intensity: number }[] = [];
  private raycaster = new THREE.Raycaster();
  private pickRoots: THREE.Object3D[] = [];

  constructor(private cutaway: Cutaway) {}

  /** Declare that `object` (and everything under it) is the given part. */
  add(object: THREE.Object3D, info: PartInfo): void {
    let entry = this.parts.get(info.id);
    if (!entry) {
      entry = { info, objects: [], materials: [] };
      this.parts.set(info.id, entry);
    }
    entry.objects.push(object);
    object.userData.partId = info.id;
    object.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const pm = m as THREE.MeshPhysicalMaterial;
        if (pm.isMeshPhysicalMaterial && !entry!.materials.includes(pm)) entry!.materials.push(pm);
      }
      const g = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
      if (!g.boundsTree && g.attributes.position && g.attributes.position.count > 600) {
        g.boundsTree = new MeshBVH(g);
      }
    });
  }

  /**
   * Declare that every instance of `mesh` is a part of its own, described on
   * demand. Such parts are told apart when pointed at, but are not lit up one
   * by one: they share a material.
   */
  addInstanced(mesh: THREE.InstancedMesh, partOf: InstanceParts): void {
    mesh.userData.partOf = partOf;
    const g = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
    if (!g.boundsTree && g.attributes.position && g.attributes.position.count > 600) g.boundsTree = new MeshBVH(g);
  }

  get(id: string): PartInfo | undefined {
    return this.parts.get(id)?.info;
  }

  setPickRoots(roots: THREE.Object3D[]): void {
    this.pickRoots = roots;
  }

  /** Attach a name tag to a point in space (given in the parent's coordinates). */
  addLabel(parent: THREE.Object3D, position: THREE.Vector3, text: string, partId?: string): void {
    const el = document.createElement('div');
    el.className = 'part-label';
    el.textContent = text;
    if (partId) el.dataset.part = partId;
    const label = new CSS2DObject(el);
    label.position.copy(position);
    label.center.set(0.5, 1.15);
    label.visible = this.labelsVisible;
    parent.add(label);
    this.labels.push(label);
  }

  /**
   * Hide name tags that would overlap a nearer one. Call now and then while
   * the labels are showing; the nearest tags win.
   */
  declutter(): void {
    if (!this.labelsVisible) return;
    const items: { el: HTMLElement; rect: DOMRect; z: number }[] = [];
    for (const l of this.labels) {
      const el = l.element;
      if (el.style.display === 'none') continue;
      items.push({ el, rect: el.getBoundingClientRect(), z: Number(el.style.zIndex) || 0 });
    }
    items.sort((a, b) => b.z - a.z);
    const placed: DOMRect[] = [];
    for (const it of items) {
      const r = it.rect;
      const hit = placed.some((p) => r.right + 6 > p.left && r.left - 6 < p.right && r.bottom + 3 > p.top && r.top - 3 < p.bottom);
      const want = hit ? 'hidden' : '';
      if (it.el.style.visibility !== want) it.el.style.visibility = want;
      if (!hit) placed.push(r);
    }
  }

  setLabelsVisible(on: boolean): void {
    this.labelsVisible = on;
    for (const l of this.labels) l.visible = on;
  }

  /** Find the part under a pointer position given in normalised device coordinates. */
  pick(ndc: THREE.Vector2, camera: THREE.Camera): { info: PartInfo; point: THREE.Vector3 } | null {
    this.raycaster.setFromCamera(ndc, camera);
    this.raycaster.firstHitOnly = false;
    const hits = this.raycaster.intersectObjects(this.pickRoots, true);
    for (const hit of hits) {
      const mesh = hit.object as THREE.Mesh;
      if (!mesh.isMesh || !this.isShown(mesh)) continue;
      const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
      const kind = mat.userData.kind as CutKind | undefined;
      if (kind === 'fluid') continue;
      if (kind && this.cutaway.cuts(kind) && this.cutaway.isRemoved(hit.point)) continue;
      // glass casings do not block the pointer
      if (kind === 'casing' && this.cutaway.ghost < 0.6) continue;
      if (mat.transparent && mat.opacity < 0.3) continue;
      const partOf = mesh.userData.partOf as InstanceParts | undefined;
      if (partOf && hit.instanceId !== undefined) {
        const info = partOf(hit.instanceId);
        if (info) return { info, point: hit.point };
      }
      let o: THREE.Object3D | null = mesh;
      while (o) {
        const id = o.userData.partId as string | undefined;
        if (id) {
          const e = this.parts.get(id);
          if (e) return { info: e.info, point: hit.point };
        }
        o = o.parent;
      }
      // an unnamed solid still hides what is behind it
      return null;
    }
    return null;
  }

  private isShown(o: THREE.Object3D): boolean {
    let p: THREE.Object3D | null = o;
    while (p) {
      if (!p.visible) return false;
      p = p.parent;
    }
    return true;
  }

  highlight(id: string | null): void {
    this.highlighted = id ? (this.parts.get(id) ?? null) : null;
  }

  /** Call before the plant view updates its materials. */
  beginFrame(): void {
    for (const s of this.saved) {
      s.mat.emissive.copy(s.emissive);
      s.mat.emissiveIntensity = s.intensity;
    }
    this.saved.length = 0;
  }

  /** Call after the plant view has updated its materials. */
  endFrame(): void {
    const h = this.highlighted;
    if (!h) return;
    for (const mat of h.materials) {
      this.saved.push({ mat, emissive: mat.emissive.clone(), intensity: mat.emissiveIntensity });
      mat.emissive.multiplyScalar(mat.emissiveIntensity).lerp(HIGHLIGHT, 0.55);
      mat.emissiveIntensity = 0.9;
    }
  }

  clear(): void {
    this.beginFrame();
    for (const l of this.labels) {
      l.parent?.remove(l);
      l.element.remove();
    }
    this.labels = [];
    this.parts.clear();
    this.highlighted = null;
    this.pickRoots = [];
  }
}

declare module 'three' {
  interface Raycaster {
    firstHitOnly?: boolean;
  }
}
