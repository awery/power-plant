// The plan of the core: which lattice position holds what.
//
// An RBMK core is a stack of graphite columns on a 250 mm square lattice, each with a vertical hole
// for a channel. 1,661 hold fuel. The control and protection system (CPS) has its own channels on
// a sparser lattice of its own, every second diagonal position (a square lattice of 707 mm turned
// 45 degrees), so that every rod stands among fuel channels and no two are neighbours.
//
// The outline and the CPS lattice below reproduce the real counts exactly: a disc on the 56 x 56
// grid of the stack holds 1,884 positions, of which 235 fall on the CPS lattice; the 12 outermost
// of those carry fuel, 12 carry axial flux detectors and 211 carry rods.
//
// What is NOT taken from the plant's own cartogram is which rod of the 211 is of which kind. The
// counts per kind are the real ones; the positions are laid out here symmetrically, by the role
// each kind plays (see `place`). Coordinates are given the way the plant gives them, as two octal
// numbers, row then column.

import { Lattice } from '../../physics/kinetics/lattice';
import { CORE } from './params';

/** What stands in a lattice position. */
export const FUEL = 0;
/** RR: manual control rods, moved by the operator. */
export const RR = 1;
/** AR: the automatic regulator's rods, three groups of four. */
export const AR = 2;
/** LAR: local automatic regulators, one per zone of the core. */
export const LAR = 3;
/** AZ: emergency protection rods, kept fully withdrawn in operation. */
export const AZ = 4;
/** USP: shortened absorber rods entering from below, for shaping the power along the height. */
export const USP = 5;
/** A channel with a string of flux detectors along the height. */
export const DETECTOR = 6;
/** An additional absorber in a fuel position (boron steel, to hold down a fresh core). */
export const ABSORBER = 7;

export const KIND_NAMES = ['Fuel channel', 'Manual rod (RR)', 'Automatic regulator rod (AR)', 'Local automatic regulator rod (LAR)', 'Emergency rod (AZ)', 'Shortened rod (USP)', 'Axial detector channel', 'Additional absorber'];
export const KIND_SHORT = ['FC', 'RR', 'AR', 'LAR', 'AZ', 'USP', 'DET', 'DP'];

export interface RodInfo {
  /** Index in the rod arrays. */
  index: number;
  column: number;
  kind: number;
  /** AR: regulator group 1 to 3. LAR: zone 1 to 12. Otherwise 0. */
  group: number;
  /** Plant-style coordinates. */
  label: string;
}

export interface CoreLayout {
  lattice: Lattice;
  /** Kind of every column. */
  kind: Uint8Array;
  rods: RodInfo[];
  /** Rod index of a column, or -1. */
  rodAt: Int32Array;
  /** Column of each fuel channel, and the fuel channel of each column (or -1). */
  fuel: Int32Array;
  fuelAt: Int32Array;
  /** Circulation loop feeding each fuel channel: 0 for one half of the core, 1 for the other. */
  loop: Uint8Array;
  /** Position of each fuel channel within its loop's bank. */
  bankIndex: Int32Array;
  loopChannels: [Int32Array, Int32Array];
  /** Columns of the axial detector channels. */
  detectors: Int32Array;
  /** LAR zone (0 to 11) each column belongs to: the nearest LAR rod. */
  zone: Uint8Array;
  /** Distance of each column from the axis, m. */
  radius: Float64Array;
  /** Plant-style coordinates of every column. */
  label: (column: number) => string;
}

const octal = (v: number): string => v.toString(8).padStart(2, '0');

/** [radius m, number equally spaced round the circle, angle of the first in degrees] */
type Ring = [number, number, number];

/**
 * Where each kind of rod goes. Each is spread evenly, by what it is for: regulators at mid-radius
 * where they are worth most, zone regulators at the centre of twelve zones of roughly equal area,
 * emergency rods everywhere, shortened rods where the axial shape matters most.
 */
const PLACEMENT: { kind: number; rings: Ring[] }[] = [
  { kind: LAR, rings: [[2.3, 4, 45], [4.6, 8, 22.5]] },
  { kind: AR, rings: [[1.4, 4, 0], [3.4, 4, 0], [3.4, 4, 45]] },
  { kind: DETECTOR, rings: [[1.9, 4, 22.5], [4.0, 8, 0]] },
  { kind: AZ, rings: [[1.0, 4, 45], [3.0, 8, 22.5], [5.2, 12, 15]] },
  { kind: USP, rings: [[2.7, 8, 0], [4.3, 16, 11.25]] },
];

export function buildLayout(layers: ArrayLike<number>): CoreLayout {
  const size = CORE.gridSize;
  const mid = (size - 1) / 2;
  const pitch = CORE.pitch;
  // The disc that holds exactly the right number of positions.
  const d2 = (ix: number, iy: number): number => (ix - mid) ** 2 + (iy - mid) ** 2;
  const all: number[] = [];
  for (let iy = 0; iy < size; iy++) for (let ix = 0; ix < size; ix++) all.push(d2(ix, iy));
  all.sort((a, b) => a - b);
  const total = CORE.fuelChannels + CORE.rods + CORE.detectorChannels;
  const limit = all[total - 1]!;
  if (all[total]! - limit < 1e-9) throw new Error(`no disc on the grid holds exactly ${total} positions`);

  const lattice = new Lattice({ nx: size, ny: size, pitch, dz: layers, active: (ix, iy) => d2(ix, iy) <= limit + 1e-9 });
  const columns = lattice.columns;
  const kind = new Uint8Array(columns).fill(FUEL);
  const radius = new Float64Array(columns);
  for (let c = 0; c < columns; c++) radius[c] = Math.hypot(lattice.x(c), lattice.y(c));

  // CPS lattice: positions (4m, 4n) and (4m + 2, 4n + 2).
  const onCps = (c: number): boolean => {
    const a = lattice.colX[c]! % 4;
    const b = lattice.colY[c]! % 4;
    return (a === 0 && b === 0) || (a === 2 && b === 2);
  };
  let cps: number[] = [];
  for (let c = 0; c < columns; c++) if (onCps(c)) cps.push(c);
  // the outermost ones carry fuel
  cps.sort((a, b) => radius[a]! - radius[b]! || a - b);
  cps = cps.slice(0, CORE.rods + CORE.detectorChannels);
  if (cps.length !== CORE.rods + CORE.detectorChannels) throw new Error('CPS lattice too small for the rod count');

  const free = new Set(cps);
  const rodKind = new Map<number, { kind: number; group: number }>();
  const take = (x: number, y: number): number => {
    let best = -1;
    let bestD = Infinity;
    for (const c of free) {
      const d = (lattice.x(c) - x) ** 2 + (lattice.y(c) - y) ** 2;
      if (d < bestD - 1e-9) {
        bestD = d;
        best = c;
      }
    }
    free.delete(best);
    return best;
  };
  const detectors: number[] = [];
  for (const { kind: k, rings } of PLACEMENT) {
    let n = 0;
    rings.forEach(([r, count, first], ringIndex) => {
      for (let i = 0; i < count; i++) {
        const angle = ((first + (360 * i) / count) * Math.PI) / 180;
        const c = take(r * Math.cos(angle), r * Math.sin(angle));
        n++;
        if (k === DETECTOR) {
          detectors.push(c);
          kind[c] = DETECTOR;
        } else {
          rodKind.set(c, { kind: k, group: k === AR ? ringIndex + 1 : k === LAR ? n : 0 });
          kind[c] = k;
        }
      }
    });
  }
  for (const c of free) {
    rodKind.set(c, { kind: RR, group: 0 });
    kind[c] = RR;
  }

  const label = (c: number): string => `${octal(lattice.colY[c]! + CORE.labelOffset)}-${octal(lattice.colX[c]! + CORE.labelOffset)}`;

  // Rods in a fixed order: by kind, then by position.
  const rodColumns = [...rodKind.keys()].sort((a, b) => rodKind.get(a)!.kind - rodKind.get(b)!.kind || rodKind.get(a)!.group - rodKind.get(b)!.group || a - b);
  const rodAt = new Int32Array(columns).fill(-1);
  const rods: RodInfo[] = rodColumns.map((column, index) => {
    rodAt[column] = index;
    const info = rodKind.get(column)!;
    return { index, column, kind: info.kind, group: info.group, label: label(column) };
  });

  const fuelColumns: number[] = [];
  for (let c = 0; c < columns; c++) if (kind[c] === FUEL) fuelColumns.push(c);
  const fuel = Int32Array.from(fuelColumns);
  const fuelAt = new Int32Array(columns).fill(-1);
  const loop = new Uint8Array(fuel.length);
  const bankIndex = new Int32Array(fuel.length);
  const halves: [number[], number[]] = [[], []];
  fuel.forEach((c, f) => {
    fuelAt[c] = f;
    const side = lattice.x(c) < 0 ? 0 : 1;
    loop[f] = side;
    bankIndex[f] = halves[side].length;
    halves[side].push(f);
  });

  // Zones of the local regulators: each column belongs to the nearest LAR rod.
  const lar = rods.filter((r) => r.kind === LAR);
  const zone = new Uint8Array(columns);
  for (let c = 0; c < columns; c++) {
    let best = 0;
    let bestD = Infinity;
    lar.forEach((r, z) => {
      const d = (lattice.x(c) - lattice.x(r.column)) ** 2 + (lattice.y(c) - lattice.y(r.column)) ** 2;
      if (d < bestD) {
        bestD = d;
        best = z;
      }
    });
    zone[c] = best;
  }

  return {
    lattice,
    kind,
    rods,
    rodAt,
    fuel,
    fuelAt,
    loop,
    bankIndex,
    loopChannels: [Int32Array.from(halves[0]), Int32Array.from(halves[1])],
    detectors: Int32Array.from(detectors),
    zone,
    radius,
    label,
  };
}
