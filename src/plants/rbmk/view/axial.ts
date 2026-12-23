// The core from the side: how the power, the steam and the xenon are spread over its seven
// metres, and where the rods' absorbers, displacers and water columns stand against them. The
// 1986 rods are drawn as they were: with the rod withdrawn the graphite displacer sits in the
// middle of the core and leaves a column of water under it, which the rod pushes out on its
// way in.

import { h } from '../../../ui/dom';
import { AR, AZ, KIND_SHORT, LAR, RR, USP } from '../layout';
import { CORE, LAYERS } from '../params';
import type { RbmkPlant } from '../plant';
import { ROD_COLORS } from './coreMap';

const W = 384;
const HEIGHT = 300;
const TOP = 26; // room above and below the core for the parts of rods that stand outside it
const BOTTOM = 50;
const BELOW = 18; // of which this much is drawn in, the rest being for the columns' names
const PLOT = 190; // width of the profile plot
const COLORS = { power: '#ff9d3c', peak: '#ffd9ae', steam: '#6fc3ff', xenon: '#b58cff', water: '#2f7fd0', graphite: '#8f949c', absorber: '#1a1a1c', link: '#5d6168' };

export class AxialPane {
  readonly el: HTMLElement;
  private readonly canvas = h('canvas', { class: 'axial-canvas' });
  private readonly caption = h('p', { class: 'note' });
  private readonly span = new Float64Array(4);

  constructor(private readonly sim: RbmkPlant) {
    // its full size where there is the room, and smaller in the same shape where there is not
    this.canvas.style.width = `${W}px`;
    this.canvas.style.maxWidth = '100%';
    this.canvas.style.aspectRatio = `${W} / ${HEIGHT}`;
    const key = (color: string, text: string, title: string, edge = color): HTMLElement => h('span', { class: 'coremap-key', title }, h('i', { style: { background: color, borderColor: edge } }), text);
    const legend = h(
      'div',
      { class: 'coremap-legend' },
      key(COLORS.power, 'Power', 'Power made at each height, over the mean: all channels together'),
      key(COLORS.peak, 'Hottest channel', 'The same for the channel making most power'),
      key(COLORS.steam, 'Steam', 'Share of the coolant volume that is steam at each height, 0 to 100 % across the plot'),
      key(COLORS.xenon, 'Xenon', 'Xenon-135 at each height, over the mean'),
    );
    const parts = h(
      'div',
      { class: 'coremap-legend' },
      key(COLORS.absorber, 'Absorber', 'Boron carbide', '#d9d9d9'),
      key(COLORS.graphite, 'Displacer', 'Graphite: absorbs far less than the water it keeps out of the channel'),
      key(COLORS.water, 'Water', 'Cooling water of the rod channel: absorbs neutrons'),
    );
    this.el = h('div', { class: 'hud-pane axial-pane' }, this.canvas, legend, parts, this.caption);
  }

  update(): void {
    const { canvas, sim } = this;
    const core = sim.picture;
    const NZ = LAYERS;
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * ratio)) {
      canvas.width = Math.round(W * ratio);
      canvas.height = Math.round(HEIGHT * ratio);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, W, HEIGHT);
    const H = CORE.height;
    const coreH = HEIGHT - TOP - BOTTOM;
    const yOf = (z: number): number => TOP + (1 - z / H) * coreH;

    // --- profiles
    const power = new Float64Array(NZ);
    const peak = new Float64Array(NZ);
    const steam = new Float64Array(NZ);
    const xenon = new Float64Array(NZ);
    const hot = core.peakChannel;
    for (let f = 0; f < core.fuelCount; f++) {
      const o = f * NZ;
      for (let k = 0; k < NZ; k++) {
        power[k]! += core.fission[o + k]!;
        steam[k]! += core.void[o + k]!;
        xenon[k]! += core.xenon[o + k]!;
      }
    }
    let total = 0;
    let xenonTotal = 0;
    let peakTotal = 0;
    for (let k = 0; k < NZ; k++) {
      total += power[k]!;
      xenonTotal += xenon[k]!;
      peak[k] = core.fission[hot * NZ + k]!;
      peakTotal += peak[k]!;
    }
    const scale = 2.2; // relative power at the right-hand edge
    const xOf = (v: number): number => 34 + (Math.min(v, scale) / scale) * (PLOT - 40);
    // frame, and a grid at mean power and at every metre
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(34, TOP, PLOT - 40, coreH);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let m = 0; m <= 7; m++) {
      const y = Math.round(yOf(m)) + 0.5;
      ctx.moveTo(30, y);
      ctx.lineTo(PLOT - 6, y);
    }
    for (const v of [1, 2]) {
      const x = Math.round(xOf(v)) + 0.5;
      ctx.moveTo(x, TOP);
      ctx.lineTo(x, TOP + coreH);
    }
    ctx.stroke();
    ctx.fillStyle = '#9c9c9c';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let m = 0; m <= 7; m++) ctx.fillText(`${m} m`, 28, yOf(m));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('mean', xOf(1), TOP + coreH + 4);
    ctx.fillText('2 ×', xOf(2), TOP + coreH + 4);
    ctx.fillText('0', xOf(0), TOP + coreH + 4);

    const trace = (values: Float64Array, norm: number, color: string, fill: boolean, width: number): void => {
      ctx.beginPath();
      for (let k = 0; k < NZ; k++) {
        const x = xOf(norm > 0 ? values[k]! / norm : 0);
        const y = yOf(((k + 0.5) * H) / NZ);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      if (fill) {
        ctx.lineTo(xOf(0), yOf(((NZ - 0.5) * H) / NZ));
        ctx.lineTo(xOf(0), yOf((0.5 * H) / NZ));
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,157,60,0.22)';
        ctx.fill();
        ctx.beginPath();
        for (let k = 0; k < NZ; k++) {
          const x = xOf(norm > 0 ? values[k]! / norm : 0);
          const y = yOf(((k + 0.5) * H) / NZ);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    trace(steam, core.fuelCount / scale, COLORS.steam, false, 1.2); // 0..1 across the whole plot
    trace(xenon, xenonTotal / NZ, COLORS.xenon, false, 1.2);
    trace(peak, peakTotal / NZ, COLORS.peak, false, 1);
    trace(power, total / NZ, COLORS.power, true, 2);

    // --- rods: one column for each kind, at the mean position of those of that kind that are in, and one for a withdrawn manual rod
    const rods = sim.rods;
    const columns: { label: string; rod: number; at: number; count: string; color: string }[] = [];
    const mean = (kind: number, test: (at: number) => boolean): { rod: number; at: number; n: number } => {
      let n = 0;
      let sum = 0;
      let first = -1;
      for (let r = 0; r < rods.count; r++) {
        if (rods.kind[r] !== kind || !test(rods.position[r]!)) continue;
        if (first < 0) first = r;
        sum += rods.position[r]!;
        n++;
      }
      return { rod: first, at: n ? sum / n : 0, n };
    };
    const add = (kind: number, label: string, test: (at: number) => boolean): void => {
      const m = mean(kind, test);
      if (m.n) columns.push({ label, rod: m.rod, at: m.at, count: `×${m.n}`, color: ROD_COLORS[kind]! });
    };
    add(RR, 'RR in', (at) => at > 0.05);
    add(RR, 'RR out', (at) => at <= 0.05);
    add(AR, KIND_SHORT[AR]!, () => true);
    add(LAR, KIND_SHORT[LAR]!, () => true);
    add(AZ, KIND_SHORT[AZ]!, () => true);
    add(USP, KIND_SHORT[USP]!, () => true);
    const x0 = PLOT + 8;
    const pitch = (W - x0 - 2) / Math.max(1, columns.length);
    const wide = Math.min(16, pitch - 12);
    const top = 2;
    const bottom = yOf(0) + BELOW;
    // the core's top and bottom, across the rod columns
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x0 - 4, Math.round(yOf(H)) + 0.5);
    ctx.lineTo(W, Math.round(yOf(H)) + 0.5);
    ctx.moveTo(x0 - 4, Math.round(yOf(0)) + 0.5);
    ctx.lineTo(W, Math.round(yOf(0)) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    columns.forEach((col, i) => {
      const x = x0 + i * pitch + (pitch - wide) / 2;
      const [a0, a1, d0, d1] = rods.spans(col.rod, col.at, this.span) as unknown as [number, number, number, number];
      const clip = (z: number): number => Math.min(bottom, Math.max(top, yOf(z)));
      // the channel, full of water where nothing else is
      ctx.fillStyle = COLORS.water;
      ctx.fillRect(x, yOf(H), wide, yOf(0) - yOf(H));
      const part = (z0: number, z1: number, color: string, inset = 0): void => {
        const ya = clip(z1);
        const yb = clip(z0);
        if (yb - ya < 0.5) return;
        ctx.fillStyle = color;
        ctx.fillRect(x + inset, ya, wide - 2 * inset, yb - ya);
      };
      if (d1 > d0) {
        part(d0, d1, COLORS.graphite);
        part(d1, a0, COLORS.link, wide / 2 - 1.5); // the link between displacer and absorber
      }
      part(a0, a1, COLORS.absorber);
      ctx.strokeStyle = col.color;
      ctx.lineWidth = 1;
      if (clip(a0) - clip(a1) > 1.5) ctx.strokeRect(x + 0.5, clip(a1) + 0.5, wide - 1, clip(a0) - clip(a1) - 1);
      ctx.fillStyle = col.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = '9.5px system-ui, sans-serif';
      ctx.fillText(col.label, x + wide / 2, HEIGHT - 25);
      ctx.fillStyle = '#9c9c9c';
      ctx.fillText(col.count, x + wide / 2, HEIGHT - 12);
    });

    const offset = sim.outputs.axialOffset ?? 0;
    const text = `Upper half ${(50 + 50 * offset).toFixed(0)} % of the power, lower half ${(50 - 50 * offset).toFixed(0)} %. Rods are drawn at the mean depth of their kind; dashed lines mark the top and bottom of the core.`;
    if (this.caption.textContent !== text) this.caption.textContent = text;
  }
}
