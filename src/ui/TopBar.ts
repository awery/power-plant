import type { Workbench } from '../core/Workbench';
import type { Checklist, PlantSim } from '../core/types';
import { formatClock } from '../core/units';
import { h, icon, ICONS, setText, toggleClass } from './dom';

const SPEEDS: { scale: number; label: string; title: string }[] = [
  { scale: 0.01, label: '1/100', title: 'One hundredth speed: follow what happens within a second' },
  { scale: 0.1, label: '1/10', title: 'One tenth speed' },
  { scale: 1, label: '1×', title: 'Real time' },
  { scale: 10, label: '10×', title: 'Ten times faster: for pumps running up and valves travelling' },
  { scale: 60, label: '60×', title: 'A minute every second: for heating up and for changes of load' },
  { scale: 600, label: '600×', title: 'Ten minutes every second: for the slow things, which in a reactor take hours' },
];

export interface TopBarActions {
  openPlants(): void;
  toggleSide(): void;
  toggleInstruments(): void;
  toggleSound(): void;
  toggleUnits(): void;
}

/** A clock rate as the operator would say it. */
function rateText(rate: number): string {
  if (rate >= 9.5) return `${Math.round(rate)}×`;
  if (rate >= 0.95) return `${rate.toFixed(1)}×`;
  if (rate >= 0.095) return `${rate.toFixed(2)}×`;
  return `1/${Math.round(1 / Math.max(rate, 1e-4))}`;
}

/** The bar across the top: which plant, time controls, one-click start, units and sound. */
export class TopBar {
  readonly el: HTMLElement;
  private plantName = h('span', { class: 'engine-button-name', text: 'No plant' });
  private pause = h('button', { class: 'icon-button', attrs: { type: 'button' } });
  private step = h('button', { class: 'icon-button', title: 'Advance by a moment (.)', attrs: { type: 'button', 'aria-label': 'Step' } }, icon(ICONS.step));
  private speedButtons = new Map<number, HTMLButtonElement>();
  private time = h('span', { class: 'sim-clock', title: 'The plant clock' });
  private lag = h('span', { class: 'sim-lag' });
  private quick = h('button', { class: 'button primary quick', attrs: { type: 'button' } });
  private quickLabel = '';
  private units = h('button', { class: 'button', title: 'Switch between metric and US customary units', attrs: { type: 'button' } });
  private sound = h('button', { class: 'icon-button', attrs: { type: 'button' } });
  private soundState = '';

  constructor(
    private bench: Workbench,
    private actions: TopBarActions,
  ) {
    this.pause.addEventListener('click', () => bench.setPaused(!bench.paused));
    this.step.addEventListener('click', () => bench.stepFine());
    const speeds = h('div', { class: 'segmented', attrs: { role: 'radiogroup', 'aria-label': 'Speed of time' } });
    for (const s of SPEEDS) {
      const b = h('button', { class: 'segment', text: s.label, title: s.title, attrs: { type: 'button', role: 'radio' }, on: { click: () => bench.setTimeScale(s.scale) } });
      this.speedButtons.set(s.scale, b);
      speeds.append(b);
    }
    this.quick.addEventListener('click', () => this.runQuick());
    this.units.addEventListener('click', () => actions.toggleUnits());
    this.sound.addEventListener('click', () => actions.toggleSound());
    const reset = h('button', { class: 'button', title: 'Back to the state the plant was last put in', attrs: { type: 'button' }, on: { click: () => bench.reset() } }, icon(ICONS.reset, 14), h('span', { text: 'Reset' }));

    this.el = h(
      'header',
      { class: 'topbar' },
      h('button', { class: 'icon-button', title: 'Show or hide the settings panel', attrs: { type: 'button', 'aria-label': 'Settings panel' }, on: { click: () => actions.toggleSide() } }, icon(ICONS.panel)),
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark', attrs: { 'aria-hidden': 'true' } }), h('span', { class: 'brand-name', text: 'Power Plant Workbench' })),
      h('button', { class: 'engine-button', title: 'About this plant, and the other plants', attrs: { type: 'button' }, on: { click: () => actions.openPlants() } }, this.plantName, icon(ICONS.chevron, 14)),
      h('div', { class: 'topbar-group time' }, this.pause, this.step, speeds, this.time, this.lag),
      h('div', { class: 'topbar-spacer' }),
      h('div', { class: 'topbar-group' }, this.quick, reset, this.units, this.sound),
      h('button', { class: 'icon-button flip', title: 'Show or hide the instruments', attrs: { type: 'button', 'aria-label': 'Instrument panel' }, on: { click: () => actions.toggleInstruments() } }, icon(ICONS.panel)),
    );
    this.refresh();
  }

  /** Settings, the plant or the script changed. */
  refresh(): void {
    const bench = this.bench;
    setText(this.plantName, bench.definition?.name ?? 'No plant');
    this.pause.replaceChildren(icon(bench.paused ? ICONS.play : ICONS.pause));
    this.pause.title = bench.paused ? 'Run (space)' : 'Pause (space)';
    this.pause.setAttribute('aria-label', bench.paused ? 'Run' : 'Pause');
    toggleClass(this.pause, 'on', bench.paused);
    for (const [scale, b] of this.speedButtons) {
      const on = Math.abs(scale - bench.timeScale) < 1e-6 * Math.max(1, scale);
      toggleClass(b, 'on', on);
      b.setAttribute('aria-checked', String(on));
    }
    setText(this.units, bench.units === 'metric' ? 'Metric units' : 'US units');
    this.quick.hidden = !bench.definition?.quick;
    this.quickLabel = '';
    this.refreshSound();
  }

  refreshSound(): void {
    const bus = this.bench.audio;
    const state = !bus.wanted ? 'off' : bus.audible ? 'on' : 'waiting';
    if (state === this.soundState) return;
    this.soundState = state;
    this.sound.replaceChildren(icon(bus.wanted ? ICONS.sound : ICONS.mute));
    this.sound.title = state === 'off' ? 'Sound is off. Click to turn it on.' : state === 'on' ? 'Sound is on. Click to mute.' : 'Sound starts with your first click on the page.';
    this.sound.setAttribute('aria-label', bus.wanted ? 'Mute' : 'Unmute');
    this.sound.setAttribute('aria-pressed', String(bus.wanted));
  }

  /** Called a few times a second. */
  tick(sim: PlantSim): void {
    const bench = this.bench;
    setText(this.time, formatClock(sim.time, sim.epoch));
    // the simulation is not keeping up with the clock that was asked for: say what it manages
    const behind = !bench.paused && bench.rate < bench.timeScale * 0.8;
    setText(this.lag, behind ? `running at ${rateText(bench.rate)}` : '');
    this.lag.title = behind ? 'Something fast is happening in the plant, and it is being followed step by step: the clock runs slower than asked until it is over.' : '';
    toggleClass(this.lag, 'on', behind);
    const quick = bench.definition?.quick;
    if (!quick) return;
    const startLabel = quick.startLabel ?? 'Auto-start';
    const stopLabel = quick.stopLabel ?? 'Shut down';
    const label = bench.script.checklist ? 'Stop procedure' : quick.stop && quick.running(sim) ? stopLabel : startLabel;
    if (label !== this.quickLabel) {
      this.quickLabel = label;
      this.quick.replaceChildren(icon(label === startLabel ? ICONS.play : ICONS.stop, 14), h('span', { text: label }));
      this.quick.title = label === startLabel ? 'Run the whole start procedure automatically' : label === stopLabel ? 'Run the shutdown procedure automatically' : 'Stop the automatic procedure and take over';
      toggleClass(this.quick, 'primary', label === startLabel);
    }
  }

  private runQuick(): void {
    const bench = this.bench;
    const def = bench.definition;
    const sim = bench.instance?.sim;
    if (!def?.quick || !sim) return;
    if (bench.script.checklist) {
      bench.stopScript();
      return;
    }
    const id = def.quick.stop && def.quick.running(sim) ? def.quick.stop : def.quick.start;
    const list: Checklist | undefined = def.checklists?.find((c) => c.id === id);
    if (list) void bench.runChecklist(list);
  }
}
