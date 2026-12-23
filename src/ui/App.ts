import type { PartInfo } from '../core/Parts';
import { DEFAULT_BACKDROP } from '../core/Stage';
import { thermalGradientCss, thermalPosition } from '../core/thermal';
import type { MessageLevel, PlantDefinition, SimMessage, UnitSystem } from '../core/types';
import { formatValue } from '../core/units';
import { Workbench } from '../core/Workbench';
import { AlarmLog } from './AlarmLog';
import { ControlsPanel } from './Controls';
import { coarsePointer, h, icon, ICONS, setText, SMALL_SCREEN, toggleClass } from './dom';
import { GaugesPanel } from './Gauges';
import { SidePanel, type TabId } from './SidePanel';
import { TopBar, type PanelId } from './TopBar';

const STORE_KEY = 'power-plant-workbench';

interface Saved {
  units?: UnitSystem;
  sound?: boolean;
  backdrop?: string;
  /** id of the plant that was on the bench last */
  plant?: string;
  /** the console panel that was showing, by plant id */
  panels?: Record<string, string>;
}

function loadSaved(): Saved {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

/** The class on the page that puts each panel away. */
const HIDDEN: Record<PanelId, string> = { side: 'side-hidden', inst: 'inst-hidden', dock: 'dock-hidden' };
const PANELS = Object.keys(HIDDEN) as PanelId[];

const TOAST_ICON: Record<MessageLevel, string> = { info: ICONS.info, good: ICONS.good, warn: ICONS.warn, alert: ICONS.alert };

/** Temperatures marked on the thermal legend, deg C. */
const LEGEND_MARKS = [0, 100, 300, 600, 1000, 2000];

/**
 * The page: lays out the viewport, panels and overlays, and connects them to
 * the workbench. Everything plant-specific on screen is generated from the
 * plant's definition.
 */
export class App {
  readonly bench: Workbench;
  private root: HTMLElement;
  private saved = loadSaved();

  private topbar: TopBar;
  private side: SidePanel;
  private gauges = new GaugesPanel();
  private controls: ControlsPanel;
  private log: AlarmLog;

  private hudSlot = h('div', { class: 'hud-slot' });
  private status = h('div', { class: 'status-text' });
  private legend = h('div', { class: 'thermal-legend' });
  private toasts = h('div', { class: 'toasts', attrs: { role: 'log', 'aria-live': 'polite' } });
  private tooltip = h('div', { class: 'tooltip' });
  private card = h('div', { class: 'part-card' });
  private cardLive = h('div', { class: 'part-live' });
  private selected: PartInfo | null = null;
  private loading = h('div', { class: 'loading' });
  private loadingLabel = h('div', { class: 'loading-step' });
  private loadingName = h('div', { class: 'loading-name' });
  private hint = h('div', { class: 'hint', text: coarsePointer() ? 'Drag to turn  ·  pinch to zoom  ·  two fingers to move  ·  tap a part to learn about it' : 'Drag to turn  ·  scroll to zoom  ·  right-drag to move  ·  click a part to learn about it' });
  /** a phone: the panels open one at a time, and the view keeps the rest of the screen */
  private small = matchMedia(SMALL_SCREEN);
  /** the panel opened last, which is the one a screen turned small keeps */
  private lastPanel: PanelId | null = null;
  private legendUnits: UnitSystem | null = null;
  private frameCount = 0;

  constructor(
    root: HTMLElement,
    private plants: PlantDefinition[],
  ) {
    this.root = root;
    root.classList.add('app');

    const stageEl = h('div', { class: 'stage' });
    this.bench = new Workbench(stageEl);
    const bench = this.bench;
    if (this.saved.units) bench.units = this.saved.units;
    if (this.saved.sound === false) bench.audio.wanted = false;
    if (this.saved.backdrop) bench.setBackdrop(this.saved.backdrop);

    this.controls = new ControlsPanel(bench, 'main', 'dock-controls');
    this.controls.onPanel = (id) => {
      const plant = bench.definition?.id;
      if (plant) this.save({ panels: { ...this.saved.panels, [plant]: id } });
    };
    this.side = new SidePanel(bench, plants, (def) => void bench.load(def));
    this.side.onHighlight = (ids) => {
      // with the console put away, its button says that the step in hand is about something on it
      toggleClass(root, 'console-wanted', this.controls.highlight(ids));
      this.side.environment.highlight(ids);
    };
    this.gauges.onNote = (text) => this.toast({ kind: 'message', level: 'info', text });
    this.log = new AlarmLog(bench);
    this.topbar = new TopBar(bench, {
      openPlants: () => {
        this.setPanel('side', true);
        this.side.showTab('plant');
      },
      togglePanel: (id) => this.setPanel(id, !this.panelOpen(id)),
      toggleSound: () => {
        const on = !bench.audio.wanted;
        bench.audio.setWanted(on);
        if (on) void bench.audio.start();
        this.save({ sound: on });
        this.topbar.refreshSound();
      },
      toggleUnits: () => {
        bench.setUnits(bench.units === 'metric' ? 'imperial' : 'metric');
      },
    });

    this.loading.append(h('div', { class: 'loading-box' }, this.loadingName, this.loadingLabel, h('div', { class: 'loading-bar' }, h('i'))));
    this.card.hidden = true;
    this.legend.hidden = true;

    const viewport = h(
      'main',
      { class: 'viewport' },
      stageEl,
      h('div', { class: 'overlay top-strip' }, this.hudSlot, h('div', { class: 'warnings-slot' }, this.gauges.warnings)),
      this.card,
      h('div', { class: 'overlay bottom-left' }, this.legend, this.status),
      this.hint,
      this.toasts,
      this.tooltip,
      this.loading,
    );
    const instruments = h('aside', { class: 'instruments', attrs: { 'aria-label': 'Instruments' } }, this.gauges.el, this.log.el);
    const dock = h('footer', { class: 'dock', attrs: { 'aria-label': 'Plant controls' } }, this.controls.el);
    root.append(this.topbar.el, this.side.el, viewport, instruments, dock);
    this.arrangePanels();
    this.small.addEventListener('change', () => this.arrangePanels());

    stageEl.addEventListener('pointerdown', () => this.hint.classList.add('gone'), { once: true });
    setTimeout(() => this.hint.classList.add('gone'), 20000);
    // browsers only allow sound after a gesture: take the first one, wherever it lands
    const wake = () => void bench.audio.start();
    window.addEventListener('pointerdown', wake, { capture: true });
    window.addEventListener('keydown', wake, { capture: true });
    bench.audio.onChange(() => this.topbar.refreshSound());
    window.addEventListener('keydown', (e) => this.onKey(e));

    bench.on('loading', (def) => {
      setText(this.loadingName, def.name);
      setText(this.loadingLabel, 'Clearing the bench');
      this.loading.classList.remove('gone');
    });
    bench.on('progress', (label) => setText(this.loadingLabel, label));
    bench.on('loaded', (instance) => {
      const def = bench.definition!;
      this.controls.build(def, this.saved.panels?.[def.id]);
      this.gauges.build(def);
      this.side.build(def, instance);
      this.hudSlot.replaceChildren();
      if (instance.view.hud) this.hudSlot.append(instance.view.hud);
      this.legendUnits = null;
      this.controls.sync(instance.sim, bench.units);
      this.topbar.refresh();
      this.topbar.tick(instance.sim);
      this.refreshSettings();
      this.loading.classList.add('gone');
      document.title = `${def.name} · Power Plant Workbench`;
      if (this.saved.plant !== def.id && !def.hidden) this.save({ plant: def.id });
      this.applyAddress();
    });
    bench.on('unloaded', () => {
      this.side.build(null, null);
      this.hudSlot.replaceChildren();
      this.showCard(null);
      this.toasts.replaceChildren();
    });
    bench.on('message', (m) => this.toast(m));
    bench.on('inputs', () => {
      const sim = bench.instance?.sim;
      if (sim) this.controls.sync(sim, bench.units);
    });
    bench.on('hover', ({ info, x, y }) => this.showTooltip(info, x, y));
    bench.on('select', (info) => this.showCard(info));
    bench.on('script', () => {
      this.side.scriptChanged();
      this.topbar.refresh();
      if (bench.instance) this.topbar.tick(bench.instance.sim);
    });
    bench.on('scenario', () => {
      this.side.scenarioChanged();
      // the end of a scenario is told in the side panel: bring it forward
      if (bench.scenario.ended) {
        this.setPanel('side', true);
        this.side.showTab('scenarios');
      }
    });
    bench.on('settings', () => {
      this.topbar.refresh();
      if (bench.instance) this.topbar.tick(bench.instance.sim);
      this.side.refresh();
      this.refreshSettings();
      if (bench.backdrop !== (this.saved.backdrop ?? DEFAULT_BACKDROP)) this.save({ backdrop: bench.backdrop });
      if (bench.units !== (this.saved.units ?? 'metric')) this.save({ units: bench.units });
    });
    bench.on('frame', () => this.onFrame());
  }

  /**
   * Put a plant on the bench: the one named in the address (`?plant=rbmk-1000`),
   * else the one that was there last time, else the first that can be loaded.
   */
  start(): void {
    const ready = this.plants.filter((e) => e.status === 'available' && e.create);
    const asked = new URLSearchParams(location.search).get('plant');
    const first = ready.find((e) => e.id === asked) ?? ready.find((e) => e.id === this.saved.plant && !e.hidden) ?? ready.find((e) => !e.hidden) ?? ready[0];
    if (first) void this.bench.load(first);
  }

  /**
   * The address can also name a state to open in, which is how a particular
   * view is linked to and how the bench is photographed for checking:
   * `ic` (initial condition), `cut`, `tab`, `panel`, `speed`, `ghost`,
   * `thermal`, `labels`, `paused`, and `side`, `inst`, `dock` (0 or 1) for
   * the panels round the view.
   */
  private applyAddress(): void {
    const q = new URLSearchParams(location.search);
    const bench = this.bench;
    const ic = q.get('ic');
    if (ic) bench.setInitialCondition(ic);
    // a link opens on its view: no flight to it
    if (q.has('cut')) bench.setCut(q.get('cut') || null, true, true);
    const tab = q.get('tab') as TabId | null;
    if (tab) this.side.showTab(tab);
    const panel = q.get('panel');
    if (panel) this.controls.showPanel(panel, false);
    const speed = Number(q.get('speed'));
    if (speed > 0) bench.setTimeScale(speed);
    const ghost = Number(q.get('ghost'));
    if (ghost > 0) {
      bench.setGhost(ghost);
      this.side.refresh();
    }
    if (q.has('thermal')) bench.setThermal(true);
    if (q.has('labels')) bench.setLabels(true);
    if (q.has('paused')) bench.setPaused(true);
    for (const id of PANELS) if (q.has(id)) this.setPanel(id, q.get(id) !== '0');
  }

  // ───────────────────────────── panels ─────────────────────────────

  private panelOpen(id: PanelId): boolean {
    return !this.root.classList.contains(HIDDEN[id]);
  }

  /** The top bar's buttons say which panels are showing. */
  private showPanels(): void {
    this.topbar.setPanels({ side: this.panelOpen('side'), inst: this.panelOpen('inst'), dock: this.panelOpen('dock') });
  }

  /** Show or put away one of the panels round the view. On a small screen opening one puts the others away. */
  private setPanel(id: PanelId, open: boolean): void {
    for (const p of PANELS) {
      if (p === id) this.root.classList.toggle(HIDDEN[p], !open);
      else if (open && this.small.matches) this.root.classList.add(HIDDEN[p]);
    }
    if (open) this.lastPanel = id;
    this.showPanels();
  }

  /**
   * The panels a screen of this size starts with, at first and when it changes
   * kind (a phone turned round stays a phone). A large one has the console and
   * the instruments, and the settings where there is the width; a small one
   * has the view to itself, or keeps the one panel that was opened last.
   */
  private arrangePanels(): void {
    const small = this.small.matches;
    const kept = small && this.lastPanel && this.panelOpen(this.lastPanel) ? this.lastPanel : null;
    for (const id of PANELS) this.root.classList.toggle(HIDDEN[id], small ? id !== kept : id === 'side' && window.innerWidth < 1180);
    this.showPanels();
  }

  // ───────────────────────────── per frame ─────────────────────────────

  private onFrame(): void {
    const bench = this.bench;
    const inst = bench.instance;
    if (!inst) return;
    const n = this.frameCount++;
    const sim = inst.sim;
    if (n % 2 === 0) this.gauges.update(sim, bench.units);
    if (n % 4 === 1) this.controls.sync(sim, bench.units);
    if (n % 8 === 3) {
      toggleClass(this.root, 'plant-lost', !!inst.view.lost?.());
      // the plant's overlay stands over the top left of the view: the picture moves out from under it
      const hud = inst.view.hud;
      bench.stage.setCover(hud ? hud.offsetLeft + hud.offsetWidth : 0, hud ? hud.offsetTop + hud.offsetHeight : 0);
      this.side.sync(sim, bench.units);
      this.topbar.tick(sim);
      this.refreshStatus();
      if (this.selected?.live) setText(this.cardLive, this.selected.live(bench.units));
    }
  }

  private refreshStatus(): void {
    const bench = this.bench;
    const parts: string[] = [];
    if (bench.paused) parts.push('Paused');
    else if (bench.timeScale < 1) parts.push(`Slow motion, 1/${Math.round(1 / bench.timeScale)} speed`);
    else if (bench.timeScale > 1) parts.push(`Time running ${bench.timeScale}× faster`);
    const s = bench.instance?.view.statusText?.() ?? '';
    if (s && !bench.paused) parts.push(s);
    setText(this.status, parts.join('  ·  '));
    toggleClass(this.status, 'empty', parts.length === 0);
  }

  private refreshSettings(): void {
    const bench = this.bench;
    const view = bench.instance?.view;
    this.legend.hidden = !bench.thermal || !view;
    if (view && bench.thermal && this.legendUnits !== bench.units) {
      this.legendUnits = bench.units;
      const [lo, hi] = view.thermalRange;
      const bar = h('div', { class: 'legend-bar', style: { background: thermalGradientCss() } });
      const marks = h('div', { class: 'legend-marks' });
      for (const t of LEGEND_MARKS) {
        if (t < lo || t > hi) continue;
        marks.append(h('span', { text: formatValue(t, 'temperature', bench.units, 0), style: { left: `${(thermalPosition(t, lo, hi) * 100).toFixed(1)}%` } }));
      }
      this.legend.replaceChildren(h('div', { class: 'legend-title', text: 'Temperature' }), bar, marks);
    }
    this.refreshStatus();
    if (this.selected?.live) setText(this.cardLive, this.selected.live(bench.units));
  }

  // ───────────────────────────── overlays ─────────────────────────────

  private showTooltip(info: PartInfo | null, x: number, y: number): void {
    const tip = this.tooltip;
    if (!info) {
      tip.classList.remove('on');
      return;
    }
    if (tip.dataset.part !== info.id) {
      tip.dataset.part = info.id;
      tip.replaceChildren(h('b', { text: info.name }), h('span', { text: info.system }));
    }
    const host = tip.parentElement!;
    const w = tip.offsetWidth || 160;
    const left = Math.min(host.clientWidth - w - 8, x + 16);
    const top = Math.min(host.clientHeight - 48, y + 18);
    tip.style.transform = `translate(${Math.max(8, left).toFixed(0)}px, ${Math.max(8, top).toFixed(0)}px)`;
    tip.classList.add('on');
  }

  private showCard(info: PartInfo | null): void {
    this.selected = info;
    const card = this.card;
    card.hidden = !info;
    if (!info) return;
    setText(this.cardLive, info.live ? info.live(this.bench.units) : '');
    this.cardLive.hidden = !info.live;
    card.replaceChildren(
      h('div', { class: 'part-head' }, h('div', {}, h('div', { class: 'part-system', text: info.system }), h('h2', { class: 'part-name', text: info.name })), h('button', { class: 'icon-button', title: 'Close', attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: () => this.bench.select(null) } }, icon(ICONS.close, 14))),
      h('p', { class: 'part-text', text: info.description }),
      this.cardLive,
    );
  }

  private toast(m: SimMessage): void {
    for (const old of Array.from(this.toasts.children) as HTMLElement[]) {
      if (old.dataset.text === m.text) old.remove();
    }
    const el = h('div', { class: `toast ${m.level}`, attrs: { 'data-text': m.text }, title: 'Click to dismiss' }, icon(TOAST_ICON[m.level], 16), h('span', { text: m.text }));
    const remove = () => {
      el.classList.add('gone');
      setTimeout(() => el.remove(), 250);
    };
    el.addEventListener('click', remove);
    setTimeout(remove, m.level === 'alert' ? 12000 : m.level === 'warn' ? 9000 : 6500);
    this.toasts.append(el);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild!.remove();
  }

  // ───────────────────────────── misc ─────────────────────────────

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || t?.getAttribute('role') === 'slider') return;
    if (e.key === ' ') {
      this.bench.setPaused(!this.bench.paused);
      e.preventDefault();
    } else if (e.key === '.') {
      this.bench.stepFine();
      e.preventDefault();
    }
  }

  private save(patch: Saved): void {
    this.saved = { ...this.saved, ...patch };
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.saved));
    } catch {
      // private browsing: settings just do not persist
    }
  }
}
