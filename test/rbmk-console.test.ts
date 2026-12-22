// The RBMK-1000's console as data: every control, gauge and light must be wired to something the
// simulation really has, and a plant standing at full power must show a quiet board.
import { beforeAll, describe, expect, it } from 'vitest';
import { PLANTS } from '../src/plants';
import { rbmk1000 } from '../src/plants/rbmk';
import { INPUT_DEFAULTS } from '../src/plants/rbmk/inputs';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { trendCharts } from '../src/plants/rbmk/view/trends';
import { fullPowerData } from './support/reference';

let sim: RbmkSim;
let loaded: Record<string, number>;
let current = false;
let loadedAt = -1;
const said: string[] = [];
/** The definition with the lists the console is made from, which this plant always has. */
const def = rbmk1000 as Required<typeof rbmk1000>;

beforeAll(() => {
  sim = new RbmkSim({ 'full-power': fullPowerData() });
  loaded = { ...sim.outputs };
  loadedAt = sim.time;
  current = sim.report.current;
  for (let i = 0; i < 30; i++) {
    sim.step(1);
    for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(String(e.text));
  }
}, 240_000);

const unique = (ids: string[]): string[] => ids.filter((id, i) => ids.indexOf(id) !== i);

describe('RBMK as the app opens it', () => {
  it('starts from a saved plant that belongs to the present figures', () => {
    expect(current, 'public/rbmk/full-power.bin does not belong to the figures now in params.ts: run `npm run build:states`').toBe(true);
    expect(loadedAt).toBe(0);
    // the instruments read from the first moment, before any step is taken
    expect(loaded.steamFlow).toBeGreaterThan(1400);
    expect(loaded.gross).toBeGreaterThan(900e6);
  });

  it('stands still: half a minute on, nothing has moved and nothing was said', () => {
    const o = sim.outputs;
    expect(said).toEqual([]);
    expect(o.neutronPower).toBeCloseTo(1, 2);
    expect(Math.abs(o.power! / loaded.power! - 1)).toBeLessThan(0.01);
    expect(Math.abs(o.steamFlow! / loaded.steamFlow! - 1)).toBeLessThan(0.02);
    expect(Math.abs(o.feedFlow! / o.steamFlow! - 1)).toBeLessThan(0.02);
    expect(Math.abs(o.gross! / loaded.gross! - 1)).toBeLessThan(0.01);
    expect(Math.abs(o.drumPressure1! - loaded.drumPressure1!)).toBeLessThan(2e4);
    expect(Math.abs(o.level1!)).toBeLessThan(0.02);
    expect(Math.abs(o.level2!)).toBeLessThan(0.02);
    expect(Math.abs(o.margin! - loaded.margin!)).toBeLessThan(0.5);
    expect(o.period).toBe(999);
  });
});

describe('RBMK console', () => {
  it('is on the list of plants', () => {
    expect(PLANTS.find((p) => p.id === 'rbmk-1000')).toBe(rbmk1000);
    expect(rbmk1000.status).toBe('available');
    expect(rbmk1000.initialConditions?.[0]?.id).toBe('full-power');
  });

  it('has every control on a group, and every group on a panel', () => {
    const panels = new Set((rbmk1000.panels ?? []).map((p) => p.id));
    const groups = new Map(def.controlGroups.map((g) => [g.id, g]));
    expect(unique(def.controls.map((c) => c.id))).toEqual([]);
    expect(unique([...groups.keys()])).toEqual([]);
    for (const g of groups.values()) if (g.panel) expect(panels.has(g.panel), `panel of group ${g.id}`).toBe(true);
    const used = new Set<string>();
    for (const c of def.controls) {
      expect(groups.has(c.group), `group of control ${c.id}`).toBe(true);
      used.add(c.group);
    }
    for (const id of groups.keys()) expect(used.has(id), `group ${id} has controls`).toBe(true);
    for (const p of panels) expect([...groups.values()].some((g) => g.panel === p), `panel ${p} has groups`).toBe(true);
  });

  it('drives inputs the simulation has, from the positions it starts in', () => {
    for (const c of def.controls) {
      if (c.kind === 'action' || c.kind === 'guarded') continue;
      expect(c.id in sim.inputs, `input ${c.id}`).toBe(true);
      expect(c.default, `default of ${c.id}`).toBeCloseTo(INPUT_DEFAULTS[c.id as keyof typeof INPUT_DEFAULTS] as number, 9);
      if (c.kind === 'slider' || c.kind === 'lever') {
        expect(c.min, `range of ${c.id}`).toBeLessThanOrEqual(c.default);
        expect(c.max, `range of ${c.id}`).toBeGreaterThanOrEqual(c.default);
      }
      if (c.kind === 'selector') expect(c.options?.some((o) => o.value === c.default), `option of ${c.id}`).toBe(true);
    }
  });

  it('reads outputs the simulation gives', () => {
    const groups = new Set(def.gaugeGroups.map((g) => g.id));
    expect(unique(def.gauges.map((g) => g.id))).toEqual([]);
    for (const g of def.gauges) {
      expect(groups.has(g.group), `group of gauge ${g.id}`).toBe(true);
      for (const key of [g.source].flat()) {
        const v = sim.outputs[key];
        expect(Number.isFinite(v), `output ${key} of gauge ${g.id}`).toBe(true);
        // at full power every instrument should be on its scale
        expect(v!, `${g.id} on scale`).toBeGreaterThanOrEqual(g.min - 1e-9);
        expect(v!, `${g.id} on scale`).toBeLessThanOrEqual(g.max + 1e-9);
        // ...and the scale should be one made for it: nothing left reading a thousandth of full scale by a slip of units
        if (v! > 0 && g.min >= 0 && g.kind !== 'readout') expect(v! / g.max, `${g.id} uses its scale`).toBeGreaterThan(0.02);
      }
    }
  });

  it('shows a quiet board at full power', () => {
    expect(unique(def.annunciators.map((a) => a.id))).toEqual([]);
    const lit = def.annunciators.filter((a) => a.active(sim.outputs, sim));
    expect(lit.filter((a) => a.level === 'alert' || a.level === 'warn').map((a) => a.id)).toEqual([]);
  });

  it('has trend pens that read finite values', () => {
    for (const chart of trendCharts(sim)) {
      expect(chart.pens.length).toBeGreaterThan(0);
      for (const pen of chart.pens) {
        const v = pen.read();
        expect(Number.isFinite(v), `pen ${pen.id}`).toBe(true);
        expect(typeof pen.format(v)).toBe('string');
      }
    }
  });
});
