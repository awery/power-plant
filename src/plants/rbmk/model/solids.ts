// Shapes the unit is put together from, each a closed solid so that a section through it shows
// a clean cut face. All in the model's axes: y up, metres.

import * as THREE from 'three';
import { merge } from '../../../core/geom';

/** A box between two corners. */
export function boxAt(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** A vertical cylinder standing between two heights. */
export function drumAt(radius: number, y0: number, y1: number, x = 0, z = 0, radial = 48): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radius, radius, y1 - y0, radial).translate(x, (y0 + y1) / 2, z);
}

/** A vertical ring (a thick-walled tube) between two heights. */
export function ringAt(inner: number, outer: number, y0: number, y1: number, x = 0, z = 0, radial = 64): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], na: number[], nb = na): void => {
    const pts = [a, b, c, a, c, d];
    const ns = [na, nb, nb, na, nb, na];
    for (let i = 0; i < 6; i++) {
      pos.push(pts[i]![0]! + x, pts[i]![1]!, pts[i]![2]! + z);
      nor.push(...ns[i]!);
    }
  };
  for (let k = 0; k < radial; k++) {
    const t0 = (k / radial) * Math.PI * 2;
    const t1 = ((k + 1) / radial) * Math.PI * 2;
    const c0 = Math.cos(t0);
    const s0 = Math.sin(t0);
    const c1 = Math.cos(t1);
    const s1 = Math.sin(t1);
    // outside, inside, top, bottom
    quad([outer * c0, y0, outer * s0], [outer * c0, y1, outer * s0], [outer * c1, y1, outer * s1], [outer * c1, y0, outer * s1], [c0, 0, s0], [c1, 0, s1]);
    quad([inner * c0, y0, inner * s0], [inner * c1, y0, inner * s1], [inner * c1, y1, inner * s1], [inner * c0, y1, inner * s0], [-c0, 0, -s0], [-c0, 0, -s0]);
    quad([inner * c0, y1, inner * s0], [inner * c1, y1, inner * s1], [outer * c1, y1, outer * s1], [outer * c0, y1, outer * s0], [0, 1, 0]);
    quad([inner * c0, y0, inner * s0], [outer * c0, y0, outer * s0], [outer * c1, y0, outer * s1], [inner * c1, y0, inner * s1], [0, -1, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/** A horizontal slab with round holes through it (centre x, centre z, radius). */
export function slabAt(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, holes: [number, number, number][] = [], rectHoles: [number, number, number, number][] = []): THREE.BufferGeometry {
  // drawn in a plane with z turned over, so that standing the shape up keeps its handedness
  const shape = new THREE.Shape();
  shape.moveTo(x0, -z0);
  shape.lineTo(x1, -z0);
  shape.lineTo(x1, -z1);
  shape.lineTo(x0, -z1);
  shape.closePath();
  for (const [cx, cz, r] of holes) {
    const hole = new THREE.Path();
    hole.absarc(cx, -cz, r, 0, Math.PI * 2, false);
    shape.holes.push(hole);
  }
  for (const [hx0, hx1, hz0, hz1] of rectHoles) {
    const hole = new THREE.Path();
    hole.moveTo(hx0, -hz0);
    hole.lineTo(hx0, -hz1);
    hole.lineTo(hx1, -hz1);
    hole.lineTo(hx1, -hz0);
    hole.closePath();
    shape.holes.push(hole);
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, curveSegments: 24 });
  // the shape lies in x and y and is pushed out along z: turn it so that it lies in x and z and rises along y
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

/**
 * The walls of a rectangular building or room: four walls of the given thickness inside the
 * outline, with a floor and a roof if wanted. `open` leaves walls out: any of 'x0', 'x1', 'z0', 'z1'.
 */
export function shellAt(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  wall: number,
  options: { floor?: number; roof?: number; open?: string[] } = {},
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const open = options.open ?? [];
  const bottom = y0 + (options.floor ?? 0);
  const top = y1 - (options.roof ?? 0);
  if (!open.includes('x0')) parts.push(boxAt(x0, x0 + wall, bottom, top, z0, z1));
  if (!open.includes('x1')) parts.push(boxAt(x1 - wall, x1, bottom, top, z0, z1));
  const ix0 = open.includes('x0') ? x0 : x0 + wall;
  const ix1 = open.includes('x1') ? x1 : x1 - wall;
  if (!open.includes('z0')) parts.push(boxAt(ix0, ix1, bottom, top, z0, z0 + wall));
  if (!open.includes('z1')) parts.push(boxAt(ix0, ix1, bottom, top, z1 - wall, z1));
  if (options.floor) parts.push(boxAt(x0, x1, y0, bottom, z0, z1));
  if (options.roof) parts.push(boxAt(x0, x1, top, y1, z0, z1));
  return merge(parts);
}

/** A vessel with dished ends, lying along z or x or standing along y, as a closed solid about the point given. */
export function vesselAt(radius: number, length: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'z', radial = 32): THREE.BufferGeometry {
  // profile from one end to the other: [distance along the axis, radius]
  const dish = radius * 0.5;
  const steps = 6;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(radius * Math.sin(a), -length / 2 + dish * (1 - Math.cos(a))));
  }
  for (let i = steps; i >= 0; i--) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(radius * Math.sin(a), length / 2 - dish * (1 - Math.cos(a))));
  }
  const g = new THREE.LatheGeometry(pts, radial);
  // the lathe turns about y: lay it down unless it is to stand
  if (axis === 'z') g.rotateX(Math.PI / 2);
  else if (axis === 'x') g.rotateZ(-Math.PI / 2);
  return g.translate(x, y, z);
}

/** Round the corners of a line of points: each inner point is replaced by an arc of the given radius. */
export function filleted(points: THREE.Vector3[], radius: number, steps = 4): THREE.Vector3[] {
  if (points.length < 3 || radius <= 0) return points.slice();
  const out: THREE.Vector3[] = [points[0]!.clone()];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const a = points[i - 1]!.clone().sub(p);
    const b = points[i + 1]!.clone().sub(p);
    const la = a.length();
    const lb = b.length();
    a.divideScalar(la);
    b.divideScalar(lb);
    const cos = THREE.MathUtils.clamp(a.dot(b), -1, 1);
    const angle = Math.acos(cos);
    // a straight run, or a point where the line turns back on itself: left as it is
    if (angle > Math.PI - 0.02 || angle < 0.02) {
      out.push(p.clone());
      continue;
    }
    // how far back from the corner the arc begins, no more than a little under half of either leg
    const back = Math.min(radius / Math.tan(angle / 2), la * 0.45, lb * 0.45);
    const r = back * Math.tan(angle / 2);
    const centre = a.clone().add(b).normalize().multiplyScalar(r / Math.sin(angle / 2)).add(p);
    const from = a.clone().multiplyScalar(back).add(p).sub(centre);
    const to = b.clone().multiplyScalar(back).add(p).sub(centre);
    const sweep = Math.PI - angle;
    const axis = from.clone().cross(to).normalize();
    for (let k = 0; k <= steps; k++) out.push(from.clone().applyAxisAngle(axis, (sweep * k) / steps).add(centre));
  }
  out.push(points[points.length - 1]!.clone());
  return out;
}

/** How the ends of a pipe are finished. */
export type PipeEnds = 'open' | 'closed';

/**
 * Pipes as one mesh: each given as the points it runs through, joined by mitres. With closed
 * ends each pipe is a solid (a rod, or with an inner radius a tube with a bore), so that a
 * section through it shows a cut face. The thin lines that run to every channel are left open:
 * at this scale they are lines, and their ends are inside what they run into.
 */
export class PipeBundle {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly din = new THREE.Vector3();
  private readonly dout = new THREE.Vector3();
  private readonly u = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly r = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();

  constructor(
    private readonly radius: number,
    private readonly sides = 5,
    private readonly ends: PipeEnds = 'open',
    /** radius of the bore, for a pipe with closed ends; 0 for a solid rod */
    private readonly bore = 0,
  ) {}

  add(points: THREE.Vector3[]): void {
    const count = points.length;
    if (count < 2) return;
    const outer = this.rings(points, this.radius);
    this.skin(outer.rings, outer.normals, false);
    if (this.ends !== 'closed') return;
    if (this.bore > 0) {
      const inner = this.rings(points, this.bore);
      this.skin(inner.rings, inner.normals, true);
      this.annulus(outer.rings[0]!, inner.rings[0]!, points[0]!, points[1]!, true);
      this.annulus(outer.rings[count - 1]!, inner.rings[count - 1]!, points[count - 2]!, points[count - 1]!, false);
    } else {
      this.cap(outer.rings[0]!, points[0]!, points[1]!, true);
      this.cap(outer.rings[count - 1]!, points[count - 2]!, points[count - 1]!, false);
    }
  }

  /** Rings of points round the line at each of its points, carried along without twisting. */
  private rings(points: THREE.Vector3[], radius: number): { rings: number[][]; normals: number[][] } {
    const { sides, din, dout, u, v, n, r, q } = this;
    const rings: number[][] = [];
    const normals: number[][] = [];
    // two directions across the first leg
    din.copy(points[1]!).sub(points[0]!).normalize();
    u.set(0, 1, 0);
    if (Math.abs(din.y) > 0.9) u.set(1, 0, 0);
    u.cross(din).normalize();
    // (u, v, leg) left-handed, so that the rings run clockwise seen along the pipe and the faces below turn outwards
    v.copy(u).cross(din).normalize();
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      const last = i === points.length - 1;
      if (!last) dout.copy(points[i + 1]!).sub(p).normalize();
      else dout.copy(din);
      // the plane of the joint: across the pipe at an end, the mitre at a bend
      n.copy(din).add(dout);
      if (n.lengthSq() < 1e-8) n.copy(din);
      n.normalize();
      const along = din.dot(n);
      const ring: number[] = [];
      const normal: number[] = [];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        r.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        normal.push(r.x, r.y, r.z);
        // slide the point along the incoming leg onto the plane of the joint
        const slide = along > 1e-6 ? -r.dot(n) / along : 0;
        ring.push(p.x + radius * (r.x + din.x * slide), p.y + radius * (r.y + din.y * slide), p.z + radius * (r.z + din.z * slide));
      }
      rings.push(ring);
      normals.push(normal);
      // turn the two directions with the pipe into the next leg
      if (!last) {
        q.setFromUnitVectors(din, dout);
        u.applyQuaternion(q);
        v.applyQuaternion(q);
        din.copy(dout);
      }
    }
    return { rings, normals };
  }

  private skin(rings: number[][], normals: number[][], inside: boolean): void {
    const sides = this.sides;
    const sign = inside ? -1 : 1;
    for (let i = 0; i < rings.length - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides;
        const corners: [number, number][] = inside
          ? [
              [i, k],
              [i + 1, k1],
              [i + 1, k],
              [i, k],
              [i, k1],
              [i + 1, k1],
            ]
          : [
              [i, k],
              [i + 1, k],
              [i + 1, k1],
              [i, k],
              [i + 1, k1],
              [i, k1],
            ];
        for (const [ri, rk] of corners) {
          this.pos.push(rings[ri]![rk * 3]!, rings[ri]![rk * 3 + 1]!, rings[ri]![rk * 3 + 2]!);
          this.nor.push(sign * normals[ri]![rk * 3]!, sign * normals[ri]![rk * 3 + 1]!, sign * normals[ri]![rk * 3 + 2]!);
        }
      }
    }
  }

  /** A flat end: a fan from the centre. `start` tells which end, and so which way it faces. */
  private cap(ring: number[], from: THREE.Vector3, to: THREE.Vector3, start: boolean): void {
    const sides = this.sides;
    const centre = start ? from : to;
    const d = this.n.copy(to).sub(from).normalize();
    if (start) d.negate();
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      const a = start ? k : k1;
      const b = start ? k1 : k;
      this.pos.push(centre.x, centre.y, centre.z, ring[a * 3]!, ring[a * 3 + 1]!, ring[a * 3 + 2]!, ring[b * 3]!, ring[b * 3 + 1]!, ring[b * 3 + 2]!);
      for (let j = 0; j < 3; j++) this.nor.push(d.x, d.y, d.z);
    }
  }

  /** The flat end of a pipe with a bore: the ring between its outer and inner walls. */
  private annulus(outer: number[], inner: number[], from: THREE.Vector3, to: THREE.Vector3, start: boolean): void {
    const sides = this.sides;
    const d = this.n.copy(to).sub(from).normalize();
    if (start) d.negate();
    const put = (ring: number[], k: number): void => {
      this.pos.push(ring[k * 3]!, ring[k * 3 + 1]!, ring[k * 3 + 2]!);
      this.nor.push(d.x, d.y, d.z);
    };
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      if (start) {
        put(outer, k);
        put(outer, k1);
        put(inner, k1);
        put(outer, k);
        put(inner, k1);
        put(inner, k);
      } else {
        put(outer, k);
        put(inner, k1);
        put(outer, k1);
        put(outer, k);
        put(inner, k);
        put(inner, k1);
      }
    }
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    return g;
  }
}
