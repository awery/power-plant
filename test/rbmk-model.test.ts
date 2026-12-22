// The shapes the unit's model is made of: each must be a closed solid facing outwards, or a
// section through it shows nonsense.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import { boxAt, drumAt, filleted, PipeBundle, ringAt, shellAt, slabAt, vesselAt } from '../src/plants/rbmk/model/solids';
import { columnGeometry } from '../src/plants/rbmk/view/core3d';

/** Edges that an odd number of faces meet at: none in a closed surface, however its solids touch. */
function unpairedEdges(g: THREE.BufferGeometry, tolerance = 1e-4): number {
  const pos = g.attributes.position!;
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  const key = (i: number): string => {
    const k = idx ? idx.getX(i) : i;
    return `${Math.round(pos.getX(k) / tolerance)},${Math.round(pos.getY(k) / tolerance)},${Math.round(pos.getZ(k) / tolerance)}`;
  };
  const edges = new Map<string, number>();
  for (let i = 0; i < n; i += 3) {
    const k = [key(i), key(i + 1), key(i + 2)];
    for (let e = 0; e < 3; e++) {
      const a = k[e]!;
      const b = k[(e + 1) % 3]!;
      if (a === b) continue;
      const id = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(id, (edges.get(id) ?? 0) + 1);
    }
  }
  let odd = 0;
  for (const c of edges.values()) if (c % 2) odd++;
  return odd;
}

/** A solid in one piece is held to the stricter rule: every edge shared by exactly two faces. */
const closed = (g: THREE.BufferGeometry, volume: number, tolerance = 0.02, pieces = 1): void => {
  if (pieces === 1) expect(openEdges(g, 1e-4)).toBe(0);
  expect(unpairedEdges(g)).toBe(0);
  const v = signedVolume(g);
  expect(v).toBeGreaterThan(0);
  expect(Math.abs(v / volume - 1)).toBeLessThan(tolerance);
};

describe('solids of the RBMK model', () => {
  it('makes closed boxes, drums and rings', () => {
    closed(boxAt(1, 3, 0, 5, -2, 2), 2 * 5 * 4);
    closed(drumAt(2, 1, 4), Math.PI * 4 * 3);
    closed(ringAt(8.3, 9.5, 16, 27), Math.PI * (9.5 ** 2 - 8.3 ** 2) * 11);
  });

  it('makes slabs with holes through them', () => {
    closed(slabAt(-10, 10, 34, 35, -8, 8, [[0, 0, 6]]), 20 * 16 - Math.PI * 36);
    closed(slabAt(-10, 10, 0, 2, -8, 8, [], [[-5, 5, -2, 2]]), (20 * 16 - 40) * 2, 1e-6);
    // where it was asked to be
    const g = slabAt(2, 6, 10, 11, 20, 30);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect([b.min.x, b.max.x, b.min.y, b.max.y, b.min.z, b.max.z].map((v) => +v.toFixed(6))).toEqual([2, 6, 10, 11, 20, 30]);
  });

  it('makes shells of walls, floor and roof', () => {
    const outer = 20 * 10 * 30;
    const inner = 18 * 8 * 28;
    closed(shellAt(0, 20, 0, 10, 0, 30, 1, { floor: 1, roof: 1 }), outer - inner, 1e-6, 6);
  });

  it('makes vessels with dished ends', () => {
    const g = vesselAt(1.4, 31, 17, 40.3, 0);
    // the faces that close on the axis are slivers there, which share their edge twice over
    expect(unpairedEdges(g)).toBe(0);
    const v = signedVolume(g);
    expect(v).toBeGreaterThan(Math.PI * 1.4 ** 2 * 29.5);
    expect(v).toBeLessThan(Math.PI * 1.4 ** 2 * 31);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.z).toBeCloseTo(-15.5, 3);
    expect(g.boundingBox!.max.y).toBeCloseTo(41.7, 2);
  });

  it('makes a graphite column with its bore', () => {
    closed(columnGeometry(0.25, 0.057), 0.25 ** 2 - Math.PI * 0.057 ** 2, 0.03);
  });

  it('lays pipes through the points given', () => {
    const bundle = new PipeBundle(0.04, 8);
    bundle.add([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 2, 0), new THREE.Vector3(3, 2, 0)]);
    const g = bundle.build();
    expect(g.attributes.position!.count).toBe(2 * 8 * 6);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(3, 6);
    // a mitred corner: the outside of the bend reaches the pipe's radius beyond both legs
    expect(g.boundingBox!.max.y).toBeCloseTo(2.04, 3);
    expect(g.boundingBox!.min.x).toBeCloseTo(-0.04, 3);
  });

  it('makes pipes with closed ends into solids, bends and all', () => {
    const line = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 4, 0), new THREE.Vector3(5, 4, 0), new THREE.Vector3(5, 4, 3)];
    const length = 4 + 5 + 3;
    const rod = new PipeBundle(0.3, 24, 'closed');
    rod.add(line);
    closed(rod.build(), Math.PI * 0.3 ** 2 * length, 0.02);
    const tube = new PipeBundle(0.3, 24, 'closed', 0.25);
    tube.add(line);
    closed(tube.build(), Math.PI * (0.3 ** 2 - 0.25 ** 2) * length, 0.02);
    // with rounded corners the pipe is a little shorter, and still closed
    const round = new PipeBundle(0.3, 24, 'closed', 0.25);
    const path = filleted(line, 0.9, 5);
    expect(path.length).toBe(2 + 2 * 6);
    round.add(path);
    const g = round.build();
    expect(openEdges(g, 1e-4)).toBe(0);
    const arcs = 2 * ((Math.PI / 2) * 0.9 - 2 * 0.9);
    expect(signedVolume(g) / (Math.PI * (0.3 ** 2 - 0.25 ** 2) * (length + arcs))).toBeCloseTo(1, 1);
  });
});
