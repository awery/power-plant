import { h, setText } from './dom';

/**
 * Strip charts: what a quantity has been doing over the last minutes or hours.
 *
 * A plant covers milliseconds and days, so the history is kept at three
 * densities at once: every second for the last quarter of an hour, every
 * quarter of a minute for some hours, every few minutes for days. A chart
 * draws from the finest one that reaches back far enough.
 */

export interface TrendPen {
  id: string;
  label: string;
  /** CSS colour of the trace */
  color: string;
  /** the value now */
  read: () => number;
  /** how a value is written in the legend and on the scale */
  format: (value: number) => string;
}

export interface TrendChartSpec {
  id: string;
  title: string;
  pens: TrendPen[];
  /** fixed scale; left out, the scale follows the traces over the window shown */
  range?: [number, number];
  /** logarithmic scale: values at or below `floor` are drawn at the floor */
  log?: { floor: number };
  /** least span of a scale that follows the traces */
  minSpan?: number;
}

export interface TrendWindow {
  label: string;
  seconds: number;
}

const TIERS = [
  { step: 1, keep: 1000 },
  { step: 15, keep: 1500 },
  { step: 240, keep: 1500 },
];

export const TREND_WINDOWS: TrendWindow[] = [
  { label: '2 min', seconds: 120 },
  { label: '10 min', seconds: 600 },
  { label: '1 h', seconds: 3600 },
  { label: '6 h', seconds: 6 * 3600 },
  { label: '24 h', seconds: 24 * 3600 },
];

class Tier {
  readonly times: Float64Array;
  readonly values: Float32Array;
  head = 0;
  count = 0;
  last = -Infinity;

  constructor(
    readonly step: number,
    readonly keep: number,
    readonly pens: number,
  ) {
    this.times = new Float64Array(keep);
    this.values = new Float32Array(keep * pens);
  }

  push(time: number, values: Float32Array): void {
    this.times[this.head] = time;
    this.values.set(values, this.head * this.pens);
    this.head = (this.head + 1) % this.keep;
    if (this.count < this.keep) this.count++;
    this.last = time;
  }

  /** Index in the ring of the k-th oldest sample. */
  at(k: number): number {
    return (this.head - this.count + k + this.keep) % this.keep;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.last = -Infinity;
  }
}

/** One chart: a canvas with its legend. */
class Chart {
  readonly el: HTMLElement;
  private readonly canvas = h('canvas', { class: 'trend-canvas' });
  private readonly values: HTMLElement[] = [];
  private readonly scaleTop = h('span', { class: 'trend-scale top' });
  private readonly scaleBottom = h('span', { class: 'trend-scale bottom' });

  constructor(
    readonly spec: TrendChartSpec,
    readonly offset: number,
  ) {
    const legend = h('div', { class: 'trend-legend' }, h('span', { class: 'trend-title', text: spec.title }));
    for (const pen of spec.pens) {
      const value = h('span', { class: 'trend-value' });
      this.values.push(value);
      legend.append(h('span', { class: 'trend-pen' }, h('i', { style: { background: pen.color } }), h('span', { text: pen.label }), value));
    }
    this.el = h('div', { class: 'trend-chart' }, legend, h('div', { class: 'trend-plot' }, this.canvas, this.scaleTop, this.scaleBottom));
  }

  draw(tier: Tier, pens: number, now: number, span: number, latest: Float32Array): void {
    const { canvas, spec } = this;
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const from = now - span;
    const scaleOf = spec.log ? (v: number): number => Math.log10(Math.max(v, spec.log!.floor)) : (v: number): number => v;

    // the scale: fixed, or what the traces need
    let lo = Infinity;
    let hi = -Infinity;
    if (spec.range) {
      lo = scaleOf(spec.range[0]);
      hi = scaleOf(spec.range[1]);
    } else {
      for (let k = 0; k < tier.count; k++) {
        const i = tier.at(k);
        if (tier.times[i]! < from) continue;
        for (let p = 0; p < spec.pens.length; p++) {
          const v = scaleOf(tier.values[i * pens + this.offset + p]!);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      for (let p = 0; p < spec.pens.length; p++) {
        const v = scaleOf(latest[this.offset + p]!);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!(hi >= lo)) {
        lo = 0;
        hi = 1;
      }
      const least = spec.log ? 0.5 : (spec.minSpan ?? 1e-6);
      if (hi - lo < least) {
        const mid = 0.5 * (hi + lo);
        lo = mid - 0.5 * least;
        hi = mid + 0.5 * least;
      }
      const pad = 0.08 * (hi - lo);
      lo -= pad;
      hi += pad;
    }
    const unscale = spec.log ? (v: number): number => 10 ** v : (v: number): number => v;
    setText(this.scaleTop, spec.pens[0]!.format(unscale(hi)));
    setText(this.scaleBottom, spec.pens[0]!.format(unscale(lo)));

    // grid: quarters of the window, thirds of the height
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let q = 1; q < 4; q++) {
      const x = Math.round((q / 4) * width) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let q = 1; q < 3; q++) {
      const y = Math.round((q / 3) * height) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    const xOf = (t: number): number => ((t - from) / span) * width;
    const yOf = (v: number): number => height - 2 - ((scaleOf(v) - lo) / (hi - lo)) * (height - 4);
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    for (let p = spec.pens.length - 1; p >= 0; p--) {
      const column = this.offset + p;
      ctx.strokeStyle = spec.pens[p]!.color;
      ctx.beginPath();
      let started = false;
      for (let k = 0; k < tier.count; k++) {
        const i = tier.at(k);
        const t = tier.times[i]!;
        if (t < from) continue;
        const x = xOf(t);
        const y = yOf(tier.values[i * pens + column]!);
        if (started) ctx.lineTo(x, y);
        else {
          ctx.moveTo(x, y);
          started = true;
        }
      }
      const y = yOf(latest[column]!);
      if (started) ctx.lineTo(width, y);
      else {
        ctx.moveTo(width - 1, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();
      setText(this.values[p]!, spec.pens[p]!.format(latest[column]!));
    }
  }
}

export class Trends {
  readonly el: HTMLElement;
  private readonly tiers: Tier[];
  private readonly pens: TrendPen[] = [];
  private readonly charts: Chart[] = [];
  private readonly latest: Float32Array;
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly span = h('span', { class: 'trend-span' });
  private window: TrendWindow;

  constructor(
    specs: TrendChartSpec[],
    private readonly windows: TrendWindow[] = TREND_WINDOWS,
    initial = 0,
  ) {
    for (const spec of specs) {
      this.charts.push(new Chart(spec, this.pens.length));
      this.pens.push(...spec.pens);
    }
    this.latest = new Float32Array(this.pens.length);
    this.tiers = TIERS.map((t) => new Tier(t.step, t.keep, this.pens.length));
    this.window = windows[initial] ?? windows[0]!;
    const bar = h('div', { class: 'trend-bar' }, h('span', { class: 'trend-bar-label', text: 'Last' }));
    for (const w of windows) {
      const button = h('button', { class: 'segment', text: w.label, attrs: { type: 'button' }, on: { click: () => this.setWindow(w) } });
      this.buttons.push(button);
      bar.append(button);
    }
    bar.append(this.span);
    this.el = h('div', { class: 'trends' }, bar, ...this.charts.map((c) => c.el));
    this.setWindow(this.window);
  }

  private setWindow(w: TrendWindow): void {
    this.window = w;
    this.buttons.forEach((b, i) => {
      const on = this.windows[i] === w;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  /** Read every pen and keep what is due to be kept. Call once a frame with the plant's time. */
  sample(time: number): void {
    const { tiers, latest, pens } = this;
    if (time < tiers[0]!.last - 1e-6) this.clear();
    for (let p = 0; p < pens.length; p++) latest[p] = pens[p]!.read();
    for (const tier of tiers) if (time - tier.last >= tier.step) tier.push(time, latest);
  }

  /** Redraw, with `time` at the right-hand edge. */
  draw(time: number): void {
    const span = this.window.seconds;
    let tier = this.tiers[this.tiers.length - 1]!;
    for (const t of this.tiers) {
      if (t.step * t.keep >= span) {
        tier = t;
        break;
      }
    }
    const held = tier.count ? time - tier.times[tier.at(0)]! : 0;
    setText(this.span, held < span * 0.98 ? `${formatSpan(Math.max(0, held))} recorded` : '');
    for (const chart of this.charts) chart.draw(tier, this.pens.length, time, span, this.latest);
  }

  clear(): void {
    for (const tier of this.tiers) tier.clear();
  }
}

function formatSpan(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}
