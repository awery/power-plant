import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { ADDITION, Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';

/**
 * Geometry helpers for building plant parts procedurally.
 *
 * Every solid made here is closed (watertight) with outward-facing triangles.
 * That matters: the cutaway fills section faces by drawing back faces, which
 * only looks right on closed meshes.
 */

export type V3 = THREE.Vector3;
export const v3 = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Strip a geometry down to position + normal, non-indexed, so any two can be merged. */
export function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) {
    if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  }
  if (!out.attributes.normal) out.computeVertexNormals();
  out.clearGroups();
  return out;
}

/** Merge closed solids into one geometry (they may touch but should not interpenetrate deeply). */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts.map(plain), false);
  if (!g) throw new Error('merge failed');
  return g;
}

/** A copy of the geometry moved, turned and scaled. Rotation is applied in XYZ order. */
export function placed(
  g: THREE.BufferGeometry,
  pos: [number, number, number] = [0, 0, 0],
  rot: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] | number = 1,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4();
  const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
  m.compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), s);
  return g.clone().applyMatrix4(m);
}

function signedArea(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/**
 * Solid of revolution about the X axis.
 * @param profile points as [x along the axis, radius]. A closed loop that stays
 *   off the axis makes a ring or sleeve; a profile whose first and last points
 *   lie on the axis makes a solid body.
 */
export function latheX(profile: [number, number][], segments = 48): THREE.BufferGeometry {
  let pts = profile.map(([x, r]) => [Math.max(0, r), x] as [number, number]);
  const first = pts[0];
  const last = pts[pts.length - 1];
  const onAxis = first[0] < 1e-9 && last[0] < 1e-9;
  if (!onAxis && (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9)) pts.push([first[0], first[1]]);
  // outward faces need the loop to run anticlockwise in the (radius, axis) plane
  const loop = onAxis ? pts : pts.slice(0, -1);
  if (signedArea(loop) < 0) pts = pts.slice().reverse();
  const g = new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
  g.rotateZ(-Math.PI / 2);
  return dropDegenerate(g);
}

/**
 * Give a solid back its edges. A lathe blends the normals of neighbouring
 * faces even across a square corner, which on a large part makes a drum look
 * like a ball; this keeps the blending only where faces meet at less than
 * `angle` (rad).
 */
export function crisp(g: THREE.BufferGeometry, angle = 0.6): THREE.BufferGeometry {
  return toCreasedNormals(g, angle);
}

/** Remove zero-area triangles (they appear where a lathe profile touches its axis). */
export function dropDegenerate(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!g.index) return g;
  const pos = g.attributes.position;
  const idx = g.index.array;
  const keep: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    a.fromBufferAttribute(pos, idx[i]);
    b.fromBufferAttribute(pos, idx[i + 1]);
    c.fromBufferAttribute(pos, idx[i + 2]);
    b.sub(a);
    c.sub(a);
    if (b.cross(c).lengthSq() > 1e-20) keep.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  g.setIndex(keep);
  return g;
}

export type RadiusFn = (t: number) => number;

interface Frames {
  points: THREE.Vector3[];
  normals: THREE.Vector3[];
  binormals: THREE.Vector3[];
  tangents: THREE.Vector3[];
}

function framesOf(curve: THREE.Curve<THREE.Vector3>, segments: number): Frames {
  const f = curve.computeFrenetFrames(segments, false);
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) points.push(curve.getPointAt(i / segments));
  return { points, normals: f.normals, binormals: f.binormals, tangents: f.tangents };
}

export function curveThrough(points: THREE.Vector3[], straight = false): THREE.Curve<THREE.Vector3> {
  if (points.length === 2) return new THREE.LineCurve3(points[0], points[1]);
  if (straight) {
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 0; i < points.length - 1; i++) path.add(new THREE.LineCurve3(points[i], points[i + 1]));
    return path;
  }
  return new THREE.CatmullRomCurve3(points, false, 'centripetal');
}

/** Assemble a swept solid. The rings run anticlockwise about the tangent, so triangles are flipped to face outward. */
function build(pos: number[], nor: number[], idx: number[]): THREE.BufferGeometry {
  for (let i = 0; i < idx.length; i += 3) {
    const t = idx[i + 1];
    idx[i + 1] = idx[i + 2];
    idx[i + 2] = t;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function ring(fr: Frames, i: number, radius: number, radial: number, positions: number[], normals: number[], flip: boolean): void {
  const P = fr.points[i];
  const N = fr.normals[i];
  const B = fr.binormals[i];
  for (let j = 0; j < radial; j++) {
    const a = (j / radial) * Math.PI * 2;
    const cs = Math.cos(a);
    const sn = Math.sin(a);
    const nx = cs * N.x + sn * B.x;
    const ny = cs * N.y + sn * B.y;
    const nz = cs * N.z + sn * B.z;
    positions.push(P.x + radius * nx, P.y + radius * ny, P.z + radius * nz);
    if (flip) normals.push(-nx, -ny, -nz);
    else normals.push(nx, ny, nz);
  }
}

/**
 * A solid rod swept along a curve, closed at both ends.
 * Used for rods, wires and, as a cutter, for ports and drillings.
 */
export function sweepRod(
  path: THREE.Curve<THREE.Vector3> | THREE.Vector3[],
  radius: number | RadiusFn,
  tubular = 24,
  radial = 12,
): THREE.BufferGeometry {
  const curve = Array.isArray(path) ? curveThrough(path) : path;
  const fr = framesOf(curve, tubular);
  const rf: RadiusFn = typeof radius === 'number' ? () => radius : radius;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= tubular; i++) ring(fr, i, rf(i / tubular), radial, pos, nor, false);
  for (let i = 0; i < tubular; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      const c = (i + 1) * radial + j;
      const d = (i + 1) * radial + ((j + 1) % radial);
      idx.push(a, c, b, b, c, d);
    }
  }
  // end caps as fans, with their own vertices so the edge stays crisp
  const cap = (i: number, sign: number) => {
    const base = pos.length / 3;
    const P = fr.points[i];
    const T = fr.tangents[i];
    pos.push(P.x, P.y, P.z);
    nor.push(sign * T.x, sign * T.y, sign * T.z);
    const r = rf(i / tubular);
    const N = fr.normals[i];
    const B = fr.binormals[i];
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const cs = Math.cos(a);
      const sn = Math.sin(a);
      pos.push(P.x + r * (cs * N.x + sn * B.x), P.y + r * (cs * N.y + sn * B.y), P.z + r * (cs * N.z + sn * B.z));
      nor.push(sign * T.x, sign * T.y, sign * T.z);
    }
    for (let j = 0; j < radial; j++) {
      const a = base + 1 + j;
      const b = base + 1 + ((j + 1) % radial);
      if (sign < 0) idx.push(base, a, b);
      else idx.push(base, b, a);
    }
  };
  cap(0, -1);
  cap(tubular, 1);
  return build(pos, nor, idx);
}

/** A hollow pipe swept along a curve, with a wall thickness and flat annular ends. */
export function sweepPipe(
  path: THREE.Curve<THREE.Vector3> | THREE.Vector3[],
  rOuter: number | RadiusFn,
  rInner: number | RadiusFn,
  tubular = 24,
  radial = 16,
): THREE.BufferGeometry {
  const curve = Array.isArray(path) ? curveThrough(path) : path;
  const fr = framesOf(curve, tubular);
  const ro: RadiusFn = typeof rOuter === 'number' ? () => rOuter : rOuter;
  const ri: RadiusFn = typeof rInner === 'number' ? () => rInner : rInner;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= tubular; i++) ring(fr, i, ro(i / tubular), radial, pos, nor, false);
  const innerBase = pos.length / 3;
  for (let i = 0; i <= tubular; i++) ring(fr, i, ri(i / tubular), radial, pos, nor, true);
  for (let i = 0; i < tubular; i++) {
    for (let j = 0; j < radial; j++) {
      const j1 = (j + 1) % radial;
      const a = i * radial + j;
      const b = i * radial + j1;
      const c = (i + 1) * radial + j;
      const d = (i + 1) * radial + j1;
      idx.push(a, c, b, b, c, d);
      idx.push(innerBase + a, innerBase + b, innerBase + c, innerBase + b, innerBase + d, innerBase + c);
    }
  }
  const end = (i: number, sign: number) => {
    const base = pos.length / 3;
    const P = fr.points[i];
    const T = fr.tangents[i];
    const N = fr.normals[i];
    const B = fr.binormals[i];
    const t = i / tubular;
    for (const r of [ro(t), ri(t)]) {
      for (let j = 0; j < radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        pos.push(P.x + r * (cs * N.x + sn * B.x), P.y + r * (cs * N.y + sn * B.y), P.z + r * (cs * N.z + sn * B.z));
        nor.push(sign * T.x, sign * T.y, sign * T.z);
      }
    }
    for (let j = 0; j < radial; j++) {
      const j1 = (j + 1) % radial;
      const o0 = base + j;
      const o1 = base + j1;
      const i0 = base + radial + j;
      const i1 = base + radial + j1;
      if (sign < 0) idx.push(o0, o1, i0, o1, i1, i0);
      else idx.push(o0, i0, o1, o1, i0, i1);
    }
  };
  end(0, -1);
  end(tubular, 1);
  return build(pos, nor, idx);
}

/** Cylinder between two points (solid, capped). */
export function rodBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, radial = 16): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(radius, radius, len, radial);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  return g.applyMatrix4(m);
}

/** Cylinder along one of the main axes, centred on the origin. */
export function cylinder(radius: number, length: number, axis: 'x' | 'y' | 'z' = 'y', radial = 32, rTop?: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop ?? radius, radius, length, radial);
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}

export function box(w: number, h: number, d: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d);
}

/** Rounded rectangle outline centred on the origin. */
export function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  r = Math.min(r, w / 2, h / 2);
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

export function circleHole(cx: number, cy: number, r: number): THREE.Path {
  const p = new THREE.Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, true);
  return p;
}

/**
 * Extrude a 2D shape. The shape lies in the XY plane and is extruded along +Z,
 * starting at z = 0.
 */
export function extrude(shape: THREE.Shape, depth: number, bevel = 0, curveSegments = 20): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments,
  }).translate(0, 0, bevel);
}

/** Spur gear in the XY plane, centred, extruded symmetrically about z = 0. */
export function gear(teeth: number, pitchRadius: number, width: number, bore: number): THREE.BufferGeometry {
  const module = (2 * pitchRadius) / teeth;
  const ra = pitchRadius + module * 0.9;
  const rf = pitchRadius - module * 1.1;
  const s = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    // tooth centred on angle a; flanks narrow toward the tip
    const pts: [number, number][] = [
      [rf, a - step * 0.3],
      [ra, a - step * 0.13],
      [ra, a + step * 0.13],
      [rf, a + step * 0.3],
    ];
    for (let k = 0; k < pts.length; k++) {
      const [r, ang] = pts[k];
      const x = r * Math.cos(ang);
      const y = r * Math.sin(ang);
      if (i === 0 && k === 0) s.moveTo(x, y);
      else s.lineTo(x, y);
    }
  }
  s.closePath();
  if (bore > 0) s.holes.push(circleHole(0, 0, bore));
  return extrude(s, width, 0, 12).translate(0, 0, -width / 2);
}

/**
 * Angle of a driven gear so that its teeth mesh with the driving gear.
 * @param thetaA rotation of the driving gear
 * @param teethA teeth of the driving gear
 * @param teethB teeth of the driven gear
 * @param dir direction from the driving gear's centre to the driven gear's centre, rad
 */
export function meshAngle(thetaA: number, teethA: number, teethB: number, dir: number): number {
  return -((thetaA - dir) * teethA) / teethB + dir + Math.PI + Math.PI / teethB;
}

/** Coil spring along +X from x = 0 to x = length. Scale it along X to compress it. */
export function coilSpring(radius: number, wire: number, turns: number, length: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const n = Math.ceil(turns * 14);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(t * length, radius * Math.cos(a), radius * Math.sin(a)));
  }
  return sweepRod(new THREE.CatmullRomCurve3(pts), wire, n * 2, 6);
}

/** A ring of bolts or nuts, for flanges. Axis along X. */
export function boltCircle(count: number, circleRadius: number, boltRadius: number, height: number, x: number, phase = 0): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const a = phase + (i / count) * Math.PI * 2;
    parts.push(
      new THREE.CylinderGeometry(boltRadius, boltRadius, height, 6)
        .rotateZ(-Math.PI / 2)
        .translate(x, circleRadius * Math.cos(a), circleRadius * Math.sin(a)),
    );
  }
  return merge(parts);
}

// ───────────────────────────── boolean operations ─────────────────────────────

const evaluator = new Evaluator();
evaluator.attributes = ['position', 'normal'];
evaluator.useGroups = false;

function brush(g: THREE.BufferGeometry): Brush {
  let geom = g.clone();
  for (const name of Object.keys(geom.attributes)) {
    if (name !== 'position' && name !== 'normal') geom.deleteAttribute(name);
  }
  if (!geom.attributes.normal) geom.computeVertexNormals();
  geom.clearGroups();
  if (geom.index) geom = mergeVertices(geom, 1e-6);
  const b = new Brush(geom);
  b.updateMatrixWorld(true);
  return b;
}

/** `base` with every cutter removed from it. */
export function subtract(base: THREE.BufferGeometry, ...cutters: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let a = brush(base);
  for (const c of cutters) {
    const r = evaluator.evaluate(a, brush(c), SUBTRACTION);
    a = brush(r.geometry);
  }
  return a.geometry;
}

/** The union of several solids as one clean, closed surface. */
export function union(base: THREE.BufferGeometry, ...others: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let a = brush(base);
  for (const c of others) {
    const r = evaluator.evaluate(a, brush(c), ADDITION);
    a = brush(r.geometry);
  }
  return a.geometry;
}

/** Signed volume of a closed mesh: positive when the triangles face outward. */
export function signedVolume(g: THREE.BufferGeometry): number {
  const pos = g.attributes.position;
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(pos, idx ? idx.getX(i) : i);
    b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1);
    c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2);
    v += a.dot(b.cross(c)) / 6;
  }
  return v;
}

/** Number of edges that are not shared by exactly two triangles (0 for a watertight mesh). */
export function openEdges(g: THREE.BufferGeometry, tolerance = 1e-5): number {
  const pos = g.attributes.position;
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  const key = (i: number) => {
    const k = idx ? idx.getX(i) : i;
    return `${Math.round(pos.getX(k) / tolerance)},${Math.round(pos.getY(k) / tolerance)},${Math.round(pos.getZ(k) / tolerance)}`;
  };
  const edges = new Map<string, number>();
  for (let i = 0; i < n; i += 3) {
    const k = [key(i), key(i + 1), key(i + 2)];
    for (let e = 0; e < 3; e++) {
      const a = k[e];
      const b = k[(e + 1) % 3];
      if (a === b) continue;
      const id = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(id, (edges.get(id) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const c of edges.values()) if (c !== 2) open++;
  return open;
}

/** The same surface facing the other way: turns a solid into the wall of a cavity. */
export function inverted(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = plain(g).clone();
  const pos = out.attributes.position.array as Float32Array;
  const nor = out.attributes.normal.array as Float32Array;
  for (let i = 0; i < pos.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const a = pos[i + 3 + k];
      pos[i + 3 + k] = pos[i + 6 + k];
      pos[i + 6 + k] = a;
      const b = nor[i + 3 + k];
      nor[i + 3 + k] = nor[i + 6 + k];
      nor[i + 6 + k] = b;
    }
  }
  for (let i = 0; i < nor.length; i++) nor[i] = -nor[i];
  return out;
}

/** A closed vessel: `outer` with the cavity `inner` inside it. */
export function hollow(outer: THREE.BufferGeometry, inner: THREE.BufferGeometry): THREE.BufferGeometry {
  return merge([outer, inverted(inner)]);
}
