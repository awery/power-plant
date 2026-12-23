import type { Workbench } from '../core/Workbench';
import type { ControlGroupSpec, ControlSpec, PlantDefinition, PlantSim, UnitSystem } from '../core/types';
import { formatValue } from '../core/units';
import { h, setText, toggleClass } from './dom';

/** One operator control on screen. */
interface Widget {
  spec: ControlSpec;
  el: HTMLElement;
  /** re-read the simulation and redraw */
  sync(sim: PlantSim, units: UnitSystem): void;
}

function valueText(spec: ControlSpec, value: number, sim: PlantSim, units: UnitSystem): string {
  if (spec.format) return spec.format(value, sim, units);
  if (spec.quantity) return formatValue(value, spec.quantity, units, spec.decimals);
  return value.toFixed(spec.decimals ?? 2);
}

/** A lever that slides in a vertical slot. */
function lever(spec: ControlSpec, bench: Workbench): Widget {
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  const knob = h('div', { class: 'lever-knob', style: { background: spec.color ?? '#444' } });
  const fill = h('div', { class: 'lever-fill' });
  const track = h('div', { class: 'lever-track', attrs: { role: 'slider', tabindex: '0', 'aria-label': spec.label, 'aria-orientation': 'vertical', 'aria-valuemin': String(min), 'aria-valuemax': String(max) } }, fill, knob);
  const value = h('div', { class: 'control-value' });
  const el = h(
    'div',
    { class: 'control lever', title: spec.hint ?? '', attrs: { 'data-control': spec.id } },
    h('div', { class: 'lever-end', text: spec.ends?.[0] ?? '' }),
    track,
    h('div', { class: 'lever-end', text: spec.ends?.[1] ?? '' }),
    h('div', { class: 'control-label', text: spec.label }),
    value,
  );
  let current = spec.default;
  const step = spec.step ?? 0.01;
  // a lever with a few detents moves one detent at a time
  const nudge = Math.max(step, (max - min) / 50);
  const set = (v: number) => {
    v = Math.min(max, Math.max(min, Math.round(v / step) * step));
    current = v;
    bench.setInput(spec.id, v);
  };
  const fromPointer = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    const pad = 9;
    const f = 1 - (e.clientY - r.top - pad) / (r.height - 2 * pad);
    set(min + (max - min) * Math.min(1, Math.max(0, f)));
  };
  track.addEventListener('pointerdown', (e) => {
    track.setPointerCapture(e.pointerId);
    fromPointer(e);
    e.preventDefault();
    track.focus();
  });
  track.addEventListener('pointermove', (e) => {
    if (track.hasPointerCapture(e.pointerId)) fromPointer(e);
  });
  track.addEventListener('keydown', (e) => {
    const big = Math.max(step, (max - min) / 10);
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(current + nudge);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(current - nudge);
    else if (e.key === 'PageUp') set(current + big);
    else if (e.key === 'PageDown') set(current - big);
    else if (e.key === 'Home') set(min);
    else if (e.key === 'End') set(max);
    else return;
    e.preventDefault();
  });
  track.addEventListener(
    'wheel',
    (e) => {
      set(current - Math.sign(e.deltaY) * nudge);
      e.preventDefault();
    },
    { passive: false },
  );
  return {
    spec,
    el,
    sync(sim, units) {
      current = sim.inputs[spec.id] ?? spec.default;
      const f = (current - min) / (max - min);
      knob.style.bottom = `calc(${(f * 100).toFixed(1)}% - ${(f * 18).toFixed(1)}px)`;
      fill.style.height = `${(f * 100).toFixed(1)}%`;
      track.setAttribute('aria-valuenow', current.toFixed(3));
      setText(value, valueText(spec, current, sim, units));
    },
  };
}

function toggle(spec: ControlSpec, bench: Workbench): Widget {
  const state = h('span', { class: 'switch-state' });
  const button = h(
    'button',
    {
      class: 'switch',
      attrs: { type: 'button', role: 'switch', 'aria-label': spec.label },
      on: {
        click: () => {
          const sim = bench.instance?.sim;
          if (sim) bench.setInput(spec.id, (sim.inputs[spec.id] ?? 0) > 0.5 ? 0 : 1);
        },
      },
    },
    h('span', { class: 'switch-track' }, h('span', { class: 'switch-thumb' })),
    state,
  );
  const el = h('div', { class: 'control toggle', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'control-label', text: spec.label }), button);
  return {
    spec,
    el,
    sync(sim) {
      const on = (sim.inputs[spec.id] ?? 0) > 0.5;
      button.setAttribute('aria-checked', String(on));
      toggleClass(button, 'on', on);
      setText(state, spec.states ? spec.states[on ? 1 : 0] : on ? 'ON' : 'OFF');
    },
  };
}

/** A rotary-style selector drawn as a row of positions; spring-loaded ones act while held. */
function selector(spec: ControlSpec, bench: Workbench): Widget {
  const buttons = new Map<number, HTMLButtonElement>();
  const row = h('div', { class: 'selector-row', attrs: { role: 'radiogroup', 'aria-label': spec.label } });
  for (const opt of spec.options ?? []) {
    const b = h('button', { class: 'selector-option' + (opt.momentary ? ' momentary' : ''), text: opt.label, attrs: { type: 'button', role: 'radio' } });
    if (opt.momentary) {
      const release = () => {
        const sim = bench.instance?.sim;
        if (sim && sim.inputs[spec.id] === opt.value) bench.setInput(spec.id, opt.returnsTo ?? spec.default);
      };
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        bench.setInput(spec.id, opt.value);
      });
      b.addEventListener('pointerup', release);
      b.addEventListener('pointercancel', release);
      b.addEventListener('keydown', (e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) bench.setInput(spec.id, opt.value);
      });
      b.addEventListener('keyup', (e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      });
      b.title = 'Hold to operate';
    } else {
      b.addEventListener('click', () => bench.setInput(spec.id, opt.value));
    }
    buttons.set(opt.value, b);
    row.append(b);
  }
  const el = h('div', { class: 'control selector', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'control-label', text: spec.label }), row);
  return {
    spec,
    el,
    sync(sim) {
      const v = sim.inputs[spec.id];
      for (const [value, b] of buttons) {
        const on = value === v;
        toggleClass(b, 'on', on);
        b.setAttribute('aria-checked', String(on));
      }
    },
  };
}

function slider(spec: ControlSpec, bench: Workbench): Widget {
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  const input = h('input', { class: 'slider', attrs: { type: 'range', min: String(min), max: String(max), step: String(spec.step ?? 0.01), 'aria-label': spec.label } });
  input.addEventListener('input', () => bench.setInput(spec.id, Number(input.value)));
  const value = h('span', { class: 'control-value' });
  const el = h('div', { class: 'control slider-control', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: spec.label }), value), input);
  return {
    spec,
    el,
    sync(sim, units) {
      const v = sim.inputs[spec.id] ?? spec.default;
      if (document.activeElement !== input || Math.abs(Number(input.value) - v) > (spec.step ?? 0.01) * 0.6) input.value = String(v);
      input.style.setProperty('--fill', `${(((v - min) / (max - min)) * 100).toFixed(1)}%`);
      setText(value, valueText(spec, v, sim, units));
    },
  };
}

function action(spec: ControlSpec, bench: Workbench): Widget {
  const value = h('div', { class: 'control-value' });
  const button = h('button', { class: 'action-button', text: spec.label, attrs: { type: 'button' }, on: { click: () => bench.trigger(spec.id) } });
  const el = h('div', { class: 'control action', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'control-label', text: spec.label }), button, value);
  return {
    spec,
    el,
    sync(sim, units) {
      setText(value, spec.format ? spec.format(0, sim, units) : '');
    },
  };
}

/** How long a guarded button stays uncovered before its cover drops again, ms. */
const GUARD_OPEN_MS = 6000;

/**
 * A push-button under a hinged cover, for the actions nobody should take by
 * brushing against the desk. The first press lifts the cover; the second,
 * within a few seconds, is the action.
 */
function guarded(spec: ControlSpec, bench: Workbench): Widget {
  const value = h('div', { class: 'control-value' });
  const cover = h('span', { class: 'guard-cover', text: 'LIFT' });
  const button = h('button', { class: 'guard-button', attrs: { type: 'button', 'aria-label': spec.label } }, h('span', { class: 'guard-cap', text: spec.label }), cover);
  let open = false;
  let timer = 0;
  const setOpen = (on: boolean) => {
    open = on;
    window.clearTimeout(timer);
    toggleClass(button, 'open', on);
    button.title = on ? 'Press again to act' : 'Press once to lift the cover, then again to act';
    if (on) timer = window.setTimeout(() => setOpen(false), GUARD_OPEN_MS);
  };
  setOpen(false);
  button.addEventListener('click', () => {
    if (!open) {
      setOpen(true);
      return;
    }
    bench.trigger(spec.id);
    setOpen(false);
  });
  const el = h('div', { class: 'control guarded', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, button, value);
  return {
    spec,
    el,
    sync(sim, units) {
      setText(value, spec.format ? spec.format(0, sim, units) : '');
    },
  };
}

function makeWidget(spec: ControlSpec, bench: Workbench): Widget {
  switch (spec.kind) {
    case 'lever':
      return lever(spec, bench);
    case 'toggle':
      return toggle(spec, bench);
    case 'selector':
      return selector(spec, bench);
    case 'slider':
      return slider(spec, bench);
    case 'action':
      return action(spec, bench);
    case 'guarded':
      return guarded(spec, bench);
  }
}

/**
 * Builds the operator's controls of a plant from its specs. One instance per
 * dock: the console under the viewport, or the conditions list in the side
 * panel. A plant with more controls than fit side by side spreads them over
 * panels, and the console shows one panel at a time.
 */
export class ControlsPanel {
  readonly el: HTMLElement;
  private widgets: Widget[] = [];
  private tabs = new Map<string, HTMLButtonElement>();
  /** the sections that stand on a panel, by panel id */
  private sections: { panel: string | undefined; el: HTMLElement }[] = [];
  /** which panel each control stands on */
  private panelOf = new Map<string, string | undefined>();
  private panel = '';
  private hinted = '';
  /** called when the operator, or a procedure, turns to another panel */
  onPanel: (id: string) => void = () => {};

  constructor(
    private bench: Workbench,
    private dock: ControlGroupSpec['dock'],
    className: string,
  ) {
    this.el = h('div', { class: className });
  }

  build(def: PlantDefinition, panel?: string): void {
    this.el.replaceChildren();
    this.widgets = [];
    this.tabs.clear();
    this.sections = [];
    this.panelOf.clear();
    this.hinted = '';

    const groups = (def.controlGroups ?? []).filter((g) => g.dock === this.dock);
    const used = new Set(groups.map((g) => g.panel).filter((p): p is string => !!p));
    const panels = this.dock === 'main' ? (def.panels ?? []).filter((p) => used.has(p.id)) : [];
    const body = h('div', { class: 'console-body' });
    if (panels.length > 1) {
      const strip = h('div', { class: 'console-tabs', attrs: { role: 'tablist', 'aria-label': 'Console panels' } });
      for (const p of panels) {
        const b = h('button', { class: 'console-tab', text: p.label, attrs: { type: 'button', role: 'tab' }, on: { click: () => this.showPanel(p.id, true) } });
        this.tabs.set(p.id, b);
        strip.append(b);
      }
      this.el.append(strip);
    }
    this.el.classList.toggle('has-panels', panels.length > 1);

    for (const group of groups) {
      const specs = (def.controls ?? []).filter((c) => c.group === group.id);
      if (!specs.length) continue;
      // Levers stand side by side; the smaller controls between them are piled
      // into stacks. (Explicit stacks, because browsers disagree on how wide a
      // wrapping flex column is.)
      const groupBody = h('div', { class: 'control-group-body' });
      let stack: HTMLElement | null = null;
      for (const spec of specs) {
        const w = makeWidget(spec, this.bench);
        this.widgets.push(w);
        this.panelOf.set(spec.id, panels.length > 1 ? group.panel : undefined);
        if (spec.kind === 'lever') {
          stack = null;
          groupBody.append(w.el);
        } else {
          if (!stack) {
            stack = h('div', { class: 'control-stack' });
            groupBody.append(stack);
          }
          stack.append(w.el);
        }
      }
      const section = h('section', { class: `control-group group-${group.id}` }, h('h3', { class: 'group-title', text: group.label }), groupBody);
      this.sections.push({ panel: panels.length > 1 ? group.panel : undefined, el: section });
      body.append(section);
    }
    this.el.append(body);
    if (panels.length > 1) this.showPanel(panels.find((p) => p.id === panel)?.id ?? panels[0].id, false);
  }

  /** Turn the console to one of its panels. */
  showPanel(id: string, byHand: boolean): void {
    if (!this.tabs.has(id)) return;
    this.panel = id;
    for (const [pid, b] of this.tabs) {
      const on = pid === id;
      toggleClass(b, 'on', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const s of this.sections) s.el.hidden = s.panel !== undefined && s.panel !== id;
    if (byHand) this.onPanel(id);
  }

  sync(sim: PlantSim, units: UnitSystem): void {
    for (const w of this.widgets) w.sync(sim, units);
  }

  /**
   * Mark the controls a procedure step is about. When the step moves on to
   * controls that stand on another panel, the console turns to it. True if any
   * of them is here.
   */
  highlight(ids: string[]): boolean {
    for (const w of this.widgets) toggleClass(w.el, 'hinted', ids.includes(w.spec.id));
    const here = ids.filter((id) => this.panelOf.has(id));
    const key = here.join('|');
    for (const [pid, b] of this.tabs) toggleClass(b, 'hinted', here.some((id) => this.panelOf.get(id) === pid));
    if (key === this.hinted) return here.length > 0;
    this.hinted = key;
    if (!here.length || here.some((id) => this.panelOf.get(id) === this.panel || this.panelOf.get(id) === undefined)) return here.length > 0;
    const next = this.panelOf.get(here[0]);
    if (next) {
      this.showPanel(next, false);
      this.onPanel(next);
    }
    return true;
  }
}
