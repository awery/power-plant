// The mesh the neutron flux is computed on: a square lattice of vertical columns, cut into layers.
//
// A reactor core is an array of identical cells standing side by side (fuel assemblies, or the
// graphite columns of a channel reactor), so the natural mesh has one column per lattice position.
// Every column has the same layers. A node is one layer of one column; node = column * nz + layer,
// layers counted from the bottom.

export interface LatticeSpec {
  /** Lattice positions along x and y. */
  nx: number;
  ny: number;
  /** Distance between column centres, m. */
  pitch: number;
  /** Thickness of each layer from the bottom up, m. */
  dz: ArrayLike<number>;
  /** Whether the lattice position (ix, iy) holds a column. */
  active: (ix: number, iy: number) => boolean;
}

export class Lattice {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly pitch: number;
  /** Layer thickness, m. */
  readonly dz: Float64Array;
  /** Height of each layer's centre above the bottom of the mesh, m. */
  readonly zc: Float64Array;
  /** Total height, m. */
  readonly height: number;
  /** Number of columns, and of nodes (columns * nz). */
  readonly columns: number;
  readonly n: number;
  /** Lattice position of each column. */
  readonly colX: Int32Array;
  readonly colY: Int32Array;
  /** Column at lattice position ix + iy * nx, or -1. */
  readonly columnAt: Int32Array;
  /** The four neighbours of each column, in the order -x, +x, -y, +y; -1 where there is none. */
  readonly neighbour: Int32Array;

  constructor(spec: LatticeSpec) {
    this.nx = spec.nx;
    this.ny = spec.ny;
    this.pitch = spec.pitch;
    this.nz = spec.dz.length;
    this.dz = Float64Array.from(spec.dz as ArrayLike<number>);
    this.zc = new Float64Array(this.nz);
    let z = 0;
    for (let k = 0; k < this.nz; k++) {
      this.zc[k] = z + this.dz[k]! / 2;
      z += this.dz[k]!;
    }
    this.height = z;

    this.columnAt = new Int32Array(this.nx * this.ny).fill(-1);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let iy = 0; iy < this.ny; iy++) {
      for (let ix = 0; ix < this.nx; ix++) {
        if (!spec.active(ix, iy)) continue;
        this.columnAt[ix + iy * this.nx] = xs.length;
        xs.push(ix);
        ys.push(iy);
      }
    }
    this.columns = xs.length;
    this.n = this.columns * this.nz;
    this.colX = Int32Array.from(xs);
    this.colY = Int32Array.from(ys);
    this.neighbour = new Int32Array(this.columns * 4);
    for (let c = 0; c < this.columns; c++) {
      const ix = xs[c]!;
      const iy = ys[c]!;
      this.neighbour[c * 4] = this.at(ix - 1, iy);
      this.neighbour[c * 4 + 1] = this.at(ix + 1, iy);
      this.neighbour[c * 4 + 2] = this.at(ix, iy - 1);
      this.neighbour[c * 4 + 3] = this.at(ix, iy + 1);
    }
  }

  /** Column at a lattice position, -1 if none or outside. */
  at(ix: number, iy: number): number {
    if (ix < 0 || iy < 0 || ix >= this.nx || iy >= this.ny) return -1;
    return this.columnAt[ix + iy * this.nx]!;
  }

  /** Centre of a column, m, measured from the centre of the lattice. */
  x(c: number): number {
    return (this.colX[c]! - (this.nx - 1) / 2) * this.pitch;
  }

  y(c: number): number {
    return (this.colY[c]! - (this.ny - 1) / 2) * this.pitch;
  }

  /** Volume of a node in layer k, m3. */
  volume(k: number): number {
    return this.pitch * this.pitch * this.dz[k]!;
  }

  /** A zeroed field with one value per node. */
  field(): Float64Array {
    return new Float64Array(this.n);
  }
}

/** A lattice filling a disc of the given radius (m): the usual shape of a core seen from above. */
export function discLattice(radius: number, pitch: number, dz: ArrayLike<number>): Lattice {
  const across = Math.ceil((2 * radius) / pitch - 1e-9);
  const mid = (across - 1) / 2;
  return new Lattice({
    nx: across,
    ny: across,
    pitch,
    dz,
    active: (ix, iy) => Math.hypot((ix - mid) * pitch, (iy - mid) * pitch) <= radius,
  });
}

/** Equal layers. */
export function layers(height: number, count: number): Float64Array {
  return new Float64Array(count).fill(height / count);
}
