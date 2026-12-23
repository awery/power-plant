// The overlay on the view: the reactor's own displays, one to a tab.

import type { FrameInfo, UnitSystem } from '../../../core/types';
import { h, icon, ICONS, smallScreen } from '../../../ui/dom';
import { Trends } from '../../../ui/Trends';
import type { RbmkPlant } from '../plant';
import { AxialPane } from './axial';
import { BalancePane } from './balance';
import { CoreMapPane } from './coreMap';
import { MimicPane } from './mimic';
import { trendCharts } from './trends';

interface Tab {
  id: string;
  label: string;
  hint: string;
  el: HTMLElement;
  update: (units: UnitSystem) => void;
}

/** Seconds of real time between redraws of the tab on show. */
const REDRAW = 0.2;

export class RbmkHud {
  readonly el: HTMLElement;
  private readonly tabs: Tab[];
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly body = h('div', { class: 'plant-hud-body' });
  private readonly trends: Trends;
  private current: Tab;
  private open = true;
  private since = REDRAW;
  private lost = false;

  constructor(private readonly sim: RbmkPlant) {
    const map = new CoreMapPane(sim);
    const axial = new AxialPane(sim);
    const balance = new BalancePane(sim);
    const mimic = new MimicPane(sim);
    this.trends = new Trends(trendCharts(sim));
    const trendPane = h('div', { class: 'hud-pane trends-pane' }, this.trends.el);
    this.tabs = [
      { id: 'plant', label: 'Plant', hint: 'The whole unit on one diagram', el: mimic.el, update: (u) => mimic.update(u) },
      { id: 'core', label: 'Core map', hint: 'The core from above: every channel and every rod', el: map.el, update: (u) => map.update(u) },
      { id: 'height', label: 'Height', hint: 'Power, steam and xenon along the height of the core, and where the rods stand', el: axial.el, update: () => axial.update() },
      { id: 'reactivity', label: 'Reactivity', hint: 'What adds to the chain reaction and what takes from it', el: balance.el, update: () => balance.update() },
      { id: 'trends', label: 'Trends', hint: 'The last minutes or hours', el: trendPane, update: () => this.trends.draw(this.sim.time) },
    ];
    this.current = this.tabs[0]!;
    const strip = h('div', { class: 'plant-hud-tabs', attrs: { role: 'tablist' } });
    for (const tab of this.tabs) {
      const b = h('button', { class: 'plant-hud-tab', text: tab.label, title: tab.hint, attrs: { type: 'button', role: 'tab' }, on: { click: () => this.show(tab) } });
      this.buttons.push(b);
      strip.append(b);
    }
    const fold = h('button', { class: 'icon-button plant-hud-fold', title: 'Fold the display away', attrs: { type: 'button', 'aria-label': 'Fold the display away' }, on: { click: () => this.setOpen(!this.open) } }, icon(ICONS.chevron, 14));
    this.el = h('div', { class: 'plant-hud' }, h('div', { class: 'plant-hud-head' }, strip, fold), this.body);
    this.show(this.current);
    // on a phone it would hide most of the plant: there it waits folded until one of its tabs is asked for
    if (smallScreen()) this.setOpen(false);
  }

  private show(tab: Tab): void {
    if (this.lost) return;
    this.current = tab;
    this.buttons.forEach((b, i) => {
      const on = this.tabs[i] === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    this.body.replaceChildren(tab.el);
    if (!this.open) this.setOpen(true);
    this.since = REDRAW;
  }

  private setOpen(open: boolean): void {
    this.open = open;
    this.el.classList.toggle('folded', !open);
  }

  /** The reactor is gone, and its displays with it (true); or it stands again. */
  setLost(lost: boolean): void {
    if (lost === this.lost) return;
    this.lost = lost;
    this.el.classList.toggle('lost', lost);
    if (lost) this.body.replaceChildren(h('div', { class: 'hud-pane hud-lost' }, h('p', { class: 'hud-lost-title', text: 'No readings' }), h('p', { class: 'note', text: 'The reactor is destroyed. Nothing here measures anything any more.' })));
    else this.show(this.current);
  }

  update(frame: FrameInfo): void {
    if (this.lost) return;
    this.trends.sample(this.sim.time);
    this.since += frame.dtReal;
    if (!this.open || this.since < REDRAW) return;
    this.since = 0;
    this.current.update(frame.units);
  }
}
