// The core from above: every channel coloured by what is going on in it, every rod shown as far
// as it is in. The plant's own cartogram, which the operators had on the SKALA computer's display
// and as a printout. Rods are picked here to be moved by hand.

import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { CoreMap, HEAT_GRADIENT, heatColor } from '../../../ui/CoreMap';
import { h, setText } from '../../../ui/dom';
import { AR, AZ, DETECTOR, FUEL, KIND_NAMES, LAR, RR, USP } from '../layout';
import { LAYERS } from '../params';
import type { RbmkPlant } from '../plant';

export const ROD_COLORS: Record<number, string> = {
  [RR]: '#d9d9d9',
  [AR]: '#ef5350',
  [LAR]: '#4fa8f7',
  [AZ]: '#b58cff',
  [USP]: '#f2c84b',
};
const MARKER_COLORS = ['', ROD_COLORS[RR]!, ROD_COLORS[AR]!, ROD_COLORS[LAR]!, ROD_COLORS[AZ]!, ROD_COLORS[USP]!];
const ROD_LEGEND: [number, string, string][] = [
  [RR, 'RR', 'Manual rods: 139'],
  [AR, 'AR', 'Automatic regulators: three groups of four'],
  [LAR, 'LAR', 'Local automatic regulators: one in each of twelve zones'],
  [AZ, 'AZ', 'Emergency rods: 24, held out of the core'],
  [USP, 'USP', 'Shortened rods: 24, entering from below'],
];

interface Field {
  id: string;
  label: string;
  /** scale limits, and how a value on the scale is written */
  min: number;
  max: number;
  format: (v: number, units: UnitSystem) => string;
  hint: string;
}

const times = (v: number): string => `${v.toFixed(2)} ×`;
const FIELDS: Field[] = [
  { id: 'power', label: 'Power', min: 0, max: 2, format: times, hint: 'Power of each fuel channel over the mean of all, as it is now.' },
  { id: 'steam', label: 'Steam', min: 0, max: 0.4, format: (v) => `${(v * 100).toFixed(0)} %`, hint: 'Share of steam, by mass, in what leaves each channel.' },
  { id: 'fuel', label: 'Fuel', min: 250, max: 1000, format: (v, u) => formatValue(v, 'temperature', u), hint: 'Mean fuel temperature at the hottest height of each channel.' },
  { id: 'graphite', label: 'Graphite', min: 250, max: 750, format: (v, u) => formatValue(v, 'temperature', u), hint: 'Graphite temperature at the hottest height of each column.' },
  { id: 'xenon', label: 'Xenon', min: 0, max: 2, format: times, hint: 'Xenon-135 in each channel over the mean of all, as it is now.' },
  { id: 'burnup', label: 'Burn-up', min: 0, max: 22, format: (v) => `${v.toFixed(0)} MWd/kg`, hint: 'How far the fuel of each channel is spent.' },
];

export class CoreMapPane {
  readonly el: HTMLElement;
  private readonly map: CoreMap;
  private field: Field = FIELDS[0]!;
  private readonly fieldButtons: HTMLButtonElement[] = [];
  private readonly scaleLow = h('span');
  private readonly scaleHigh = h('span');
  private readonly picked = h('span', { class: 'coremap-picked' });
  private readonly values: Float32Array;
  private units: UnitSystem = 'metric';

  constructor(private readonly sim: RbmkPlant) {
    const { layout } = sim;
    const lat = layout.lattice;
    // the lattice is larger than the core: show the square the core fills
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let c = 0; c < lat.columns; c++) {
      x0 = Math.min(x0, lat.colX[c]!);
      x1 = Math.max(x1, lat.colX[c]!);
      y0 = Math.min(y0, lat.colY[c]!);
      y1 = Math.max(y1, lat.colY[c]!);
    }
    const x = Int32Array.from(lat.colX, (v) => v - x0);
    const y = Int32Array.from(lat.colY, (v) => v - y0);
    this.values = new Float32Array(lat.columns);
    this.map = new CoreMap({ nx: x1 - x0 + 1, ny: y1 - y0 + 1, x, y, markerColors: MARKER_COLORS, width: 384 });
    this.map.describe = (cell) => this.describe(cell);
    this.map.pick = (cell, more) => this.pick(cell, more);

    const fields = h('div', { class: 'segmented coremap-fields' });
    for (const f of FIELDS) {
      const b = h('button', { class: 'segment', text: f.label, title: f.hint, attrs: { type: 'button' }, on: { click: () => this.setField(f) } });
      this.fieldButtons.push(b);
      fields.append(b);
    }
    const scale = h('div', { class: 'coremap-scale' }, this.scaleLow, h('i', { class: 'coremap-ramp', style: { background: HEAT_GRADIENT } }), this.scaleHigh);
    const legend = h('div', { class: 'coremap-legend' });
    for (const [kind, short, text] of ROD_LEGEND) legend.append(h('span', { class: 'coremap-key', title: text }, h('i', { style: { borderColor: ROD_COLORS[kind]!, background: `linear-gradient(${ROD_COLORS[kind]} 50%, #0b0b0c 50%)` } }), short));
    const drive = (label: string, value: number, hint: string): HTMLButtonElement => h('button', { class: 'button small', text: label, title: hint, attrs: { type: 'button' }, on: { click: () => this.drive(value) } });
    const actions = h(
      'div',
      { class: 'coremap-actions' },
      this.picked,
      drive('Out', -1, 'Withdraw the picked rods'),
      drive('Stop', 0, 'Stop them'),
      drive('In', 1, 'Insert the picked rods'),
      h('button', { class: 'button small', text: 'Clear', title: 'Pick nothing', attrs: { type: 'button' }, on: { click: () => this.clearPicked() } }),
    );
    this.el = h('div', { class: 'hud-pane coremap-pane' }, fields, this.map.el, scale, legend, actions, h('p', { class: 'note', text: 'A rod is filled as far as it is in. Click a rod to pick it, shift-click to pick several; picked rods move with Out and In.' }));
    this.setField(this.field);
  }

  private setField(f: Field): void {
    this.field = f;
    this.fieldButtons.forEach((b, i) => {
      b.classList.toggle('on', FIELDS[i] === f);
      b.setAttribute('aria-pressed', String(FIELDS[i] === f));
    });
    this.update(this.units);
  }

  /** The chosen quantity for every fuel channel. */
  private read(): void {
    const core = this.sim.picture;
    const { layout } = this.sim;
    const NZ = LAYERS;
    const values = this.values;
    const id = this.field.id;
    let meanPower = 0;
    let meanXenon = 0;
    if (id === 'power') meanPower = core.channelPower.reduce((a, b) => a + b, 0) / core.fuelCount;
    if (id === 'xenon') meanXenon = (core.xenon.reduce((a, b) => a + b, 0) / core.fuelCount) * 1;
    for (let f = 0; f < core.fuelCount; f++) {
      const o = f * NZ;
      let v = 0;
      if (id === 'power') v = meanPower > 0 ? core.channelPower[f]! / meanPower : 0;
      else if (id === 'steam') v = core.exitQuality[f]!;
      else if (id === 'fuel') for (let k = 0; k < NZ; k++) v = Math.max(v, core.fuelT[o + k]!);
      else if (id === 'graphite') for (let k = 0; k < NZ; k++) v = Math.max(v, core.graphiteT[o + k]!);
      else if (id === 'xenon') {
        for (let k = 0; k < NZ; k++) v += core.xenon[o + k]!;
        v = meanXenon > 0 ? v / meanXenon : 0;
      } else {
        for (let k = 0; k < NZ; k++) v += core.burnup[o + k]!;
        v /= NZ;
      }
      values[layout.fuel[f]!] = v;
    }
  }

  update(units: UnitSystem): void {
    this.units = units;
    const { sim, map, field } = this;
    const core = sim.picture;
    const { layout, rods } = sim;
    const frame = map.frame;
    this.read();
    const span = field.max - field.min;
    for (let c = 0; c < layout.kind.length; c++) {
      const kind = layout.kind[c]!;
      if (kind === FUEL) {
        frame.colors[c] = core.absorberIn[layout.fuelAt[c]!] ? 0x2a2c30 : heatColor((this.values[c]! - field.min) / span);
        frame.marker[c] = 0;
      } else if (kind === DETECTOR) {
        frame.colors[c] = 0x3d4046;
        frame.marker[c] = 0;
      } else {
        const r = layout.rodAt[c]!;
        frame.marker[c] = kind; // RR..USP are 1..5
        frame.fill[c] = rods.inserted(r);
        frame.picked[c] = rods.selected[r]!;
        const going = rods.scram && rods.scrams(r) && rods.inserted(r) < 1 ? 1 : rods.drive[r]!;
        frame.moving[c] = going > 0 ? 1 : going < 0 ? -1 : 0;
      }
    }
    setText(this.scaleLow, field.format(field.min, units));
    setText(this.scaleHigh, field.format(field.max, units));
    let n = 0;
    for (let r = 0; r < rods.count; r++) n += rods.selected[r]!;
    setText(this.picked, n === 0 ? 'No rod picked' : n === 1 ? '1 rod picked' : `${n} rods picked`);
    map.draw();
    map.refreshTip();
  }

  private describe(c: number): string | null {
    const core = this.sim.picture;
    const { layout, rods } = this.sim;
    const kind = layout.kind[c]!;
    const where = layout.label(c);
    const u = this.units;
    if (kind === FUEL) {
      const f = layout.fuelAt[c]!;
      if (core.absorberIn[f]) return `Additional absorber ${where}\nA steel absorber in place of fuel, holding down the reactivity of fresh fuel.`;
      const NZ = LAYERS;
      let fuel = 0;
      let graphite = 0;
      let burnup = 0;
      for (let k = 0; k < NZ; k++) {
        fuel = Math.max(fuel, core.fuelT[f * NZ + k]!);
        graphite = Math.max(graphite, core.graphiteT[f * NZ + k]!);
        burnup += core.burnup[f * NZ + k]! / NZ;
      }
      const mean = core.thermalPower / core.fuelCount;
      return (
        `Fuel channel ${where} · loop ${layout.loop[f]! + 1}\n` +
        `${(core.channelPower[f]! / 1e6).toFixed(2)} MW · ${mean > 0 ? (core.channelPower[f]! / mean).toFixed(2) : '0'} × mean\n` +
        `water ${formatValue(core.flowIn[f]!, 'tonneFlow', u, 1)} · steam at outlet ${(core.exitQuality[f]! * 100).toFixed(1)} %\n` +
        `fuel ${formatValue(fuel, 'temperature', u)} · graphite ${formatValue(graphite, 'temperature', u)}\n` +
        `burn-up ${burnup.toFixed(1)} MWd/kg`
      );
    }
    if (kind === DETECTOR) return `Axial detector channel ${where}\nSeven detectors along the height: what the operator knows of the power's shape from top to bottom.`;
    const r = layout.rodAt[c]!;
    const at = rods.position[r]!;
    const travel = rods.travel(r);
    const state = rods.stuck[r] ? 'stuck' : rods.scram && rods.scrams(r) && at < travel ? 'driving in on AZ-5' : rods.drive[r]! > 0 ? 'going in' : rods.drive[r]! < 0 ? 'coming out' : at <= 0 ? 'withdrawn' : at >= travel ? 'fully in' : 'standing';
    const from = kind === USP ? 'from below' : 'from above';
    return `${KIND_NAMES[kind]} ${where} · zone ${layout.zone[c]! + 1}\n${at.toFixed(2)} m in of ${travel.toFixed(1)} m, ${from} · ${state}${rods.selected[r] ? '\npicked' : ''}`;
  }

  private pick(c: number, more: boolean): void {
    const { layout, rods } = this.sim;
    const r = layout.rodAt[c]!;
    if (r < 0) return;
    this.sim.command('pickRod', [r, more ? 1 : 0]);
    // shown at once; the simulation's own word follows with its next picture
    const was = rods.selected[r]!;
    if (!more) rods.selected.fill(0);
    rods.selected[r] = more ? (was ? 0 : 1) : 1;
    this.update(this.units);
  }

  private clearPicked(): void {
    this.sim.command('clearPicked');
    this.sim.rods.selected.fill(0);
    this.update(this.units);
  }

  private drive(direction: number): void {
    this.sim.setInput('rodDrive', direction);
    // the same switch position pressed again still means "go"
    this.sim.command('driveSelected', [direction]);
  }
}
