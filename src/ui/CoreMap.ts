import { h } from './dom';

/**
 * A core seen from above: one square for each position of the lattice,
 * coloured by whatever the plant chooses to show, with the control rods marked
 * and filled as far as they are in. Hovering tells what a position holds;
 * clicking picks it.
 *
 * The plant owns the meaning: it writes the colours and the rods' state into
 * `frame` and calls draw().
 */

export interface CoreMapSpec {
  /** lattice positions across and down, and the position of every cell */
  nx: number;
  ny: number;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** CSS colour of the outline of each marker style; style 0 means no marker */
  markerColors: string[];
  /** width on screen, CSS pixels */
  width: number;
}

export interface CoreMapFrame {
  /** colour of each cell, 0xRRGGBB; negative leaves the cell dark */
  colors: Int32Array;
  /** marker style of each cell; 0 for none */
  marker: Uint8Array;
  /** how much of the marker is filled, 0 to 1 (a rod's insertion, from the top of the square down) */
  fill: Float32Array;
  /** 1 where the cell is picked */
  picked: Uint8Array;
  /** 1 where the marker is to be shown as moving */
  moving: Int8Array;
}

export class CoreMap {
  readonly el: HTMLElement;
  readonly frame: CoreMapFrame;
  /** Text for the tip shown beside the pointer, or null for none; lines are separated by '\n'. */
  describe: (cell: number) => string | null = () => null;
  /** A click on a cell. `more` is true when a modifier key asks to add to what is picked. */
  pick: (cell: number, more: boolean) => void = () => {};
  /** The cell under the pointer, or -1. */
  hovered = -1;

  private readonly canvas = h('canvas', { class: 'coremap-canvas' });
  private readonly tip = h('div', { class: 'coremap-tip' });
  private readonly cellAt: Int32Array;
  private readonly size: number;
  private readonly count: number;

  constructor(private readonly spec: CoreMapSpec) {
    this.count = spec.x.length;
    this.frame = {
      colors: new Int32Array(this.count).fill(-1),
      marker: new Uint8Array(this.count),
      fill: new Float32Array(this.count),
      picked: new Uint8Array(this.count),
      moving: new Int8Array(this.count),
    };
    this.cellAt = new Int32Array(spec.nx * spec.ny).fill(-1);
    for (let i = 0; i < this.count; i++) this.cellAt[spec.x[i]! + spec.y[i]! * spec.nx] = i;
    this.size = spec.width / spec.nx;
    const height = this.size * spec.ny;
    // its full size where there is the room, and smaller in the same shape where there is not
    this.canvas.style.width = `${spec.width}px`;
    this.canvas.style.maxWidth = '100%';
    this.canvas.style.aspectRatio = `${spec.width} / ${height}`;
    this.tip.hidden = true;
    this.el = h('div', { class: 'coremap' }, this.canvas, this.tip);
    this.canvas.addEventListener('pointermove', (e) => this.onMove(e));
    // a finger shows by a tap what a mouse shows by hovering, and it stays until the next tap (on nothing, to clear it)
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') this.onMove(e);
    });
    this.canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.hovered = -1;
      this.tip.hidden = true;
    });
    this.canvas.addEventListener('click', (e) => {
      const cell = this.locate(e);
      // a finger has no shift key: each tap adds to what is picked, or takes away from it
      if (cell >= 0) this.pick(cell, e.shiftKey || e.ctrlKey || e.metaKey || ((e as PointerEvent).pointerType ?? 'mouse') !== 'mouse');
    });
  }

  private locate(e: MouseEvent): number {
    const box = this.canvas.getBoundingClientRect();
    const ix = Math.floor(((e.clientX - box.left) / box.width) * this.spec.nx);
    const iy = Math.floor(((e.clientY - box.top) / box.height) * this.spec.ny);
    if (ix < 0 || iy < 0 || ix >= this.spec.nx || iy >= this.spec.ny) return -1;
    return this.cellAt[ix + iy * this.spec.nx]!;
  }

  private onMove(e: PointerEvent): void {
    this.hovered = this.locate(e);
    this.refreshTip();
    if (this.hovered < 0) return;
    const box = this.el.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    // beside the pointer, on whichever side has the room
    this.tip.style.left = x < box.width / 2 ? `${x + 14}px` : '';
    this.tip.style.right = x < box.width / 2 ? '' : `${box.width - x + 14}px`;
    this.tip.style.top = `${Math.max(0, y - 10)}px`;
  }

  /** Bring the tip's text up to date (the figures under a still pointer go on changing). */
  refreshTip(): void {
    const text = this.hovered >= 0 ? this.describe(this.hovered) : null;
    this.tip.hidden = !text;
    if (text && this.tip.textContent !== text) this.tip.textContent = text;
  }

  draw(): void {
    const { canvas, spec, frame, size, count } = this;
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const width = Math.round(spec.width * ratio);
    const height = Math.round(size * spec.ny * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const s = size * ratio;
    const gap = s > 5 ? 1 : 0;

    // the cells, colour by colour as they come (runs of the same colour share a fill style)
    let last = -2;
    for (let i = 0; i < count; i++) {
      if (frame.marker[i]) continue;
      const c = frame.colors[i]!;
      if (c !== last) {
        ctx.fillStyle = c < 0 ? '#1d1e21' : `rgb(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255})`;
        last = c;
      }
      ctx.fillRect(Math.round(spec.x[i]! * s), Math.round(spec.y[i]! * s), Math.ceil(s) - gap, Math.ceil(s) - gap);
    }

    // the rods: a dark square outlined in the colour of its kind, filled from the top as far as the rod is in
    for (let i = 0; i < count; i++) {
      const m = frame.marker[i]!;
      if (!m) continue;
      const x = Math.round(spec.x[i]! * s);
      const y = Math.round(spec.y[i]! * s);
      const w = Math.ceil(s) - gap;
      const color = spec.markerColors[m] ?? '#fff';
      ctx.fillStyle = '#0b0b0c';
      ctx.fillRect(x, y, w, w);
      const f = Math.min(1, Math.max(0, frame.fill[i]!));
      if (f > 0) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w, Math.max(1, Math.round(w * f)));
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, w - 1);
      if (frame.moving[i]) {
        // a small tick on the side the rod is going to
        ctx.fillStyle = '#fff';
        const t = Math.max(2, Math.round(w / 3));
        ctx.fillRect(x + Math.round((w - t) / 2), frame.moving[i]! > 0 ? y + w - 2 : y, t, 2);
      }
    }
    // what is picked, and what the pointer is on
    ctx.lineWidth = Math.max(1.5, ratio * 1.5);
    for (let i = 0; i < count; i++) {
      if (!frame.picked[i] && i !== this.hovered) continue;
      const x = Math.round(spec.x[i]! * s);
      const y = Math.round(spec.y[i]! * s);
      const w = Math.ceil(s) - gap;
      ctx.strokeStyle = frame.picked[i] ? '#ffffff' : 'rgba(255,255,255,0.6)';
      ctx.strokeRect(x - 1, y - 1, w + 2, w + 2);
    }
  }
}

const HEAT_STOPS = [
  [18, 28, 68],
  [28, 96, 150],
  [52, 160, 96],
  [232, 190, 48],
  [255, 250, 232],
];
/** The same scale for a style sheet. */
export const HEAT_GRADIENT = `linear-gradient(90deg, ${HEAT_STOPS.map((c) => `rgb(${c.join(',')})`).join(', ')})`;

/** A colour scale from values 0..1: dark blue through green and yellow to white-hot. Returns 0xRRGGBB. */
export function heatColor(t: number): number {
  const v = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const stops = HEAT_STOPS;
  const f = v * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(f));
  const u = f - k;
  const a = stops[k]!;
  const b = stops[k + 1]!;
  const r = Math.round(a[0]! + (b[0]! - a[0]!) * u);
  const g = Math.round(a[1]! + (b[1]! - a[1]!) * u);
  const bl = Math.round(a[2]! + (b[2]! - a[2]!) * u);
  return (r << 16) | (g << 8) | bl;
}
