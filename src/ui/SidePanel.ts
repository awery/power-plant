import type { ScriptState, Workbench } from '../core/Workbench';
import { CATEGORY_LABELS, type Checklist, type PlantCategory, type PlantDefinition, type PlantInstance, type PlantSim, type Scenario, type UnitSystem } from '../core/types';
import { ControlsPanel } from './Controls';
import { h, icon, ICONS, setText, toggleClass } from './dom';

export type TabId = 'view' | 'procedures' | 'scenarios' | 'conditions' | 'plant';

const TABS: { id: TabId; label: string }[] = [
  { id: 'view', label: 'View' },
  { id: 'procedures', label: 'Procedures' },
  { id: 'scenarios', label: 'Scenarios' },
  { id: 'conditions', label: 'Conditions' },
  { id: 'plant', label: 'Plant' },
];

/** Backdrops for the hall, from the dark studio the bench starts with to full daylight. */
const BACKDROPS: { name: string; color: string }[] = [
  { name: 'Night', color: '#12161b' },
  { name: 'Slate', color: '#2b333d' },
  { name: 'Steel', color: '#5b6672' },
  { name: 'Mist', color: '#aab4be' },
  { name: 'Daylight', color: '#dfe5ea' },
  { name: 'Paper', color: '#f1eee8' },
];

interface Check {
  el: HTMLElement;
  input: HTMLInputElement;
}

/** A labelled checkbox. `swatch` adds a colour chip, for legends. */
function check(label: string, hint: string | undefined, onChange: (on: boolean) => void, swatch?: string): Check {
  const input = h('input', { attrs: { type: 'checkbox' } });
  input.addEventListener('change', () => onChange(input.checked));
  const el = h('label', { class: 'check', title: hint ?? '' }, input, h('span', { class: 'check-box' }, icon(ICONS.check, 12)), swatch ? h('i', { class: 'swatch', style: { background: swatch } }) : null, h('span', { class: 'check-label', text: label }));
  return { el, input };
}

function section(title: string, ...children: (Node | null)[]): HTMLElement {
  return h('section', { class: 'panel-section' }, h('h3', { class: 'group-title', text: title }), ...children);
}

/**
 * The steps of a procedure as a list that ticks itself off.
 *
 * A procedure is worked through in order: a step is ticked once it and all
 * the steps before it have been satisfied, and it stays ticked afterwards.
 */
class StepList {
  readonly el = h('ol', { class: 'steps' });
  readonly complete = h('p', { class: 'note procedure-complete' }, icon(ICONS.good, 14), h('span', { text: 'Complete.' }));
  list: Checklist | null = null;
  private stepEls: HTMLElement[] = [];
  private opened = -1;
  /** steps completed so far, in order */
  private progress = 0;
  private lastSimTime = 0;
  private state = '';

  set(list: Checklist | null): void {
    this.list = list;
    this.el.replaceChildren();
    this.stepEls = [];
    this.opened = -1;
    this.progress = 0;
    this.state = '';
    this.complete.hidden = true;
    if (!list) return;
    list.steps.forEach((step, k) => {
      const marker = h('span', { class: 'step-marker' }, h('span', { class: 'step-number', text: String(k + 1) }), icon(ICONS.check, 12));
      const text = h('div', { class: 'step-text' }, step.at ? h('span', { class: 'step-at', text: step.at }) : null, h('span', { text: step.text }), step.detail ? h('p', { class: 'step-detail', text: step.detail }) : null);
      const li = h('li', { class: 'step' }, marker, text);
      if (step.detail) {
        li.classList.add('has-detail');
        li.addEventListener('click', () => {
          this.opened = this.opened === k ? -1 : k;
          this.state = '';
        });
      }
      this.stepEls.push(li);
      this.el.append(li);
    });
  }

  /** Start the list from the top again. */
  restart(): void {
    this.progress = 0;
    this.state = '';
  }

  /** Redraw on the next sync whatever has or has not changed. */
  touch(): void {
    this.state = '';
  }

  /**
   * @param visible the list is on screen
   * @returns the controls the current step is about
   */
  sync(sim: PlantSim, script: ScriptState, visible: boolean): string[] {
    const list = this.list;
    if (!list) return [];
    const auto = script.checklist === list;
    // the plant was reset: start again
    if (sim.time < this.lastSimTime) this.progress = 0;
    this.lastSimTime = sim.time;
    if (auto) this.progress = Math.max(this.progress, script.step);
    const limit = auto ? script.step + 1 : list.steps.length;
    while (this.progress < Math.min(limit, list.steps.length) && list.steps[this.progress].done(sim)) this.progress++;
    const n = list.steps.length;
    const current = this.progress < n ? this.progress : -1;
    const shown = visible || auto;
    const state = `${this.progress}|${this.opened}|${shown}|${auto}`;
    if (state !== this.state) {
      this.state = state;
      this.stepEls.forEach((li, k) => {
        toggleClass(li, 'done', k < this.progress);
        toggleClass(li, 'current', k === current);
        toggleClass(li, 'open', k === current || k === this.opened);
        if (k === current) li.setAttribute('aria-current', 'step');
        else li.removeAttribute('aria-current');
      });
      this.complete.hidden = current !== -1;
      // keep the step being carried out in sight
      if (auto && visible && current >= 0) this.stepEls[current].scrollIntoView({ block: 'nearest' });
    }
    return shown && current >= 0 ? (list.steps[current].controls ?? []) : [];
  }
}

/**
 * The panel beside the viewport: how the plant is shown, its procedures, the
 * scenarios that can be played on it, the conditions and faults, and the
 * plant itself.
 */
export class SidePanel {
  readonly el: HTMLElement;
  /** the conditions, built from the plant's control specs */
  readonly environment: ControlsPanel;
  /** called with the control ids the current procedure step is about */
  onHighlight: (ids: string[]) => void = () => {};

  private tab: TabId = 'view';
  private tabButtons = new Map<TabId, HTMLButtonElement>();
  private pages = new Map<TabId, HTMLElement>();
  private def: PlantDefinition | null = null;

  // view page
  private cutButtons = new Map<string, HTMLButtonElement>();
  private cutDescription = h('p', { class: 'note' });
  private cutSlider = h('input', { class: 'slider', attrs: { type: 'range', 'aria-label': 'Position of the cut' } });
  private cutSliderRow = h('div', { class: 'slider-control' });
  private cutValue = h('span', { class: 'control-value' });
  private internals: Check;
  private ghost = h('input', { class: 'slider', attrs: { type: 'range', min: '0.06', max: '1', step: '0.01', 'aria-label': 'Opacity of the casings' } });
  private ghostValue = h('span', { class: 'control-value' });
  private thermal: Check;
  private labels: Check;
  private usUnits: Check;
  private flowChecks = new Map<string, Check>();
  private optionChecks: { get: () => boolean; check: Check }[] = [];
  private choiceRows: { get: () => string; buttons: Map<string, HTMLButtonElement> }[] = [];
  private flowList = h('div', { class: 'check-list' });
  private optionList = h('div', { class: 'check-list' });
  private choiceList = h('div', { class: 'choice-list' });
  private cutList = h('div', { class: 'option-list', attrs: { role: 'radiogroup', 'aria-label': 'Cutaway' } });
  private backdropButtons = new Map<string, HTMLButtonElement>();
  private backdropName = h('span', { class: 'control-value' });
  private backdropCustom = h('input', { attrs: { type: 'color', 'aria-label': 'Custom backdrop colour' } });
  private backdropCustomWrap = h('label', { class: 'backdrop-swatch custom', title: 'Pick any colour' }, this.backdropCustom, icon(ICONS.plus, 12));

  // procedures page
  private procedure = new StepList();
  private listButtons = new Map<string, HTMLButtonElement>();
  private listPicker = h('div', { class: 'chips', attrs: { role: 'radiogroup', 'aria-label': 'Procedure' } });
  private listDescription = h('p', { class: 'note' });
  private runButton = h('button', { class: 'button primary', attrs: { type: 'button' } });
  private autoRunning = false;

  // scenarios page
  private scenarioPage = h('div', { class: 'panel-page' });
  private scenario: Scenario | null = null;
  private chapterIndex = 0;
  private chapter = new StepList();
  private chapterButtons: HTMLButtonElement[] = [];
  private chapterDescription = h('p', { class: 'note' });
  private playButton = h('button', { class: 'button primary', attrs: { type: 'button' } });
  private gotoButton = h('button', { class: 'button', attrs: { type: 'button' } }, h('span', { text: 'Go to this moment' }));
  private scenarioStatus = h('p', { class: 'note scenario-status' });
  private epilogue = h('div', { class: 'epilogue' });

  // conditions page
  private icButtons = new Map<string, HTMLButtonElement>();
  private icList = h('div', { class: 'option-list', attrs: { role: 'radiogroup', 'aria-label': 'State of the plant' } });
  private icDescription = h('p', { class: 'note' });
  private icSection: HTMLElement;
  private faultRows = new Map<string, { row: HTMLElement; check: Check }>();
  private faultList = h('div', { class: 'faults' });

  // plant page
  private plantPage = h('div', { class: 'panel-page' });

  constructor(
    private bench: Workbench,
    private plants: PlantDefinition[],
    private onPickPlant: (def: PlantDefinition) => void,
  ) {
    this.environment = new ControlsPanel(bench, 'environment', 'environment-controls');

    const tablist = h('div', { class: 'tabs', attrs: { role: 'tablist' } });
    for (const t of TABS) {
      const b = h('button', { class: 'tab', text: t.label, attrs: { type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': `page-${t.id}` }, on: { click: () => this.showTab(t.id) } });
      this.tabButtons.set(t.id, b);
      tablist.append(b);
    }

    // ── view ──
    this.internals = check('Cut through the internals too', 'Section what stands inside the casings along with them.', (on) => bench.setCutInternals(on));
    this.thermal = check('Temperature colours', 'Colour every part by its temperature instead of its material.', (on) => bench.setThermal(on));
    this.labels = check('Part names', 'Label the main parts in the view.', (on) => bench.setLabels(on));
    // the top bar's units button, for a bar too narrow to hold it (styles.css shows the one or the other)
    this.usUnits = check('US customary units', 'Show figures in US customary units instead of metric ones.', (on) => bench.setUnits(on ? 'imperial' : 'metric'));
    this.usUnits.el.classList.add('narrow-only');
    this.cutSlider.addEventListener('input', () => {
      bench.setCutOffset(Number(this.cutSlider.value));
      this.syncCutSlider();
    });
    this.cutSliderRow.append(h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: 'Move the cut' }), this.cutValue), this.cutSlider);
    this.ghost.value = '1';
    this.ghost.addEventListener('input', () => {
      bench.setGhost(Number(this.ghost.value));
      this.syncGhost();
    });
    const xray = check('Show flows hidden behind walls', 'Draw the particles faintly where something is in the way, so a flow can be followed through the plant.', (on) => bench.setXray(on));
    xray.input.checked = bench.flows.xray;
    const backdropRow = h('div', { class: 'backdrop-swatches', attrs: { role: 'radiogroup', 'aria-label': 'Backdrop' } });
    for (const b of BACKDROPS) {
      const button = h('button', {
        class: 'backdrop-swatch',
        title: b.name,
        style: { background: b.color },
        attrs: { type: 'button', role: 'radio', 'aria-label': b.name },
        on: { click: () => bench.setBackdrop(b.color) },
      });
      this.backdropButtons.set(b.color, button);
      backdropRow.append(button);
    }
    this.backdropCustom.addEventListener('input', () => bench.setBackdrop(this.backdropCustom.value));
    backdropRow.append(this.backdropCustomWrap);
    const backdrop = h(
      'div',
      { class: 'slider-control', title: 'The colour of the hall behind the plant. A paler one also lights the plant more.' },
      h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: 'Backdrop' }), this.backdropName),
      backdropRow,
    );
    const viewPage = h(
      'div',
      { class: 'panel-page' },
      section(
        'Cutaway',
        this.cutList,
        this.cutDescription,
        this.cutSliderRow,
        this.internals.el,
        h('div', { class: 'slider-control', title: 'Turn the casings and walls to glass to see everything at once.' }, h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: 'Casing opacity' }), this.ghostValue), this.ghost),
        h('button', { class: 'button', attrs: { type: 'button' }, on: { click: () => bench.resetCamera() } }, icon(ICONS.camera, 14), h('span', { text: 'Reset the camera' })),
      ),
      section('Flows', this.flowList, xray.el),
      section('Display', this.choiceList, backdrop, this.thermal.el, this.labels.el, this.optionList, this.usUnits.el),
    );

    // ── procedures ──
    this.runButton.addEventListener('click', () => {
      if (this.bench.script.checklist) this.bench.stopScript();
      else if (this.procedure.list) void this.bench.runChecklist(this.procedure.list);
    });
    const procPage = h(
      'div',
      { class: 'panel-page' },
      section(
        'Procedures',
        this.listPicker,
        this.listDescription,
        this.procedure.el,
        this.procedure.complete,
        h('div', { class: 'button-row' }, this.runButton),
        h('p', { class: 'note', text: 'Or work through the steps yourself: the control for the next step is outlined on the console below.' }),
      ),
    );

    // ── scenarios ──
    this.playButton.addEventListener('click', () => {
      const s = this.scenario;
      if (!s) return;
      if (this.bench.script.checklist) this.bench.stopScript();
      else void this.bench.playScenario(s, this.chapterIndex, !this.isLive(this.chapterIndex));
    });
    this.gotoButton.addEventListener('click', () => {
      if (this.scenario) void this.bench.enterChapter(this.scenario, this.chapterIndex);
    });

    // ── conditions ──
    const clearFaults = h('button', {
      class: 'button',
      text: 'Clear all faults',
      attrs: { type: 'button' },
      on: {
        click: () => {
          for (const id of this.faultRows.keys()) this.bench.setFault(id, false);
          this.syncFaults();
        },
      },
    });
    this.icSection = section('State of the plant', this.icList, this.icDescription);
    const condPage = h(
      'div',
      { class: 'panel-page' },
      this.icSection,
      section('Conditions', this.environment.el),
      section('Faults', h('p', { class: 'note', text: 'Break something, then find it from the instruments and from how the plant behaves.' }), this.faultList, h('div', { class: 'button-row' }, clearFaults)),
    );

    const pages: [TabId, HTMLElement][] = [
      ['view', viewPage],
      ['procedures', procPage],
      ['scenarios', this.scenarioPage],
      ['conditions', condPage],
      ['plant', this.plantPage],
    ];
    const body = h('div', { class: 'side-body' });
    for (const [id, page] of pages) {
      page.id = `page-${id}`;
      page.setAttribute('role', 'tabpanel');
      page.setAttribute('aria-labelledby', `tab-${id}`);
      this.pages.set(id, page);
      body.append(page);
    }
    this.el = h('aside', { class: 'side', attrs: { 'aria-label': 'Workbench settings' } }, tablist, body);
    this.showTab('view');
    this.buildPlantPage(null);
  }

  showTab(id: TabId): void {
    this.tab = id;
    for (const [tid, b] of this.tabButtons) {
      const on = tid === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const [tid, page] of this.pages) page.hidden = tid !== id;
    this.procedure.touch();
    this.chapter.touch();
  }

  /** Rebuild everything that depends on the plant on the bench. */
  build(def: PlantDefinition | null, instance: PlantInstance | null): void {
    const bench = this.bench;
    this.def = def;
    this.buildPlantPage(def);
    this.cutButtons.clear();
    this.cutList.replaceChildren();
    this.flowChecks.clear();
    this.flowList.replaceChildren();
    this.optionChecks = [];
    this.optionList.replaceChildren();
    this.choiceRows = [];
    this.choiceList.replaceChildren();
    this.listButtons.clear();
    this.listPicker.replaceChildren();
    this.icButtons.clear();
    this.icList.replaceChildren();
    this.faultRows.clear();
    this.faultList.replaceChildren();
    this.procedure.set(null);
    this.chapter.set(null);
    this.scenario = null;
    this.scenarioPage.replaceChildren();
    this.tabButtons.get('scenarios')!.hidden = !def?.scenarios?.length;
    this.tabButtons.get('procedures')!.hidden = !!def && !def.checklists?.length;
    if ((this.tab === 'scenarios' && !def?.scenarios?.length) || (this.tab === 'procedures' && def && !def.checklists?.length)) this.showTab('view');
    if (!def || !instance) return;

    // cutaway presets
    const addCut = (id: string, label: string) => {
      const b = h('button', { class: 'option', text: label, attrs: { type: 'button', role: 'radio' }, on: { click: () => bench.setCut(id || null) } });
      this.cutButtons.set(id, b);
      this.cutList.append(b);
    };
    addCut('', 'Whole plant');
    for (const p of instance.view.cutPresets) addCut(p.id, p.label);

    // flows
    for (const g of instance.view.flowGroups) {
      const c = check(g.label, undefined, (on) => bench.setFlowGroup(g.id, on), g.color);
      c.input.checked = bench.flowOn.get(g.id) ?? g.defaultOn;
      this.flowChecks.set(g.id, c);
      this.flowList.append(c.el);
    }

    // plant-specific ways of colouring the model, and display switches
    for (const choice of instance.view.choices ?? []) {
      const buttons = new Map<string, HTMLButtonElement>();
      const row = h('div', { class: 'chips', attrs: { role: 'radiogroup', 'aria-label': choice.label } });
      for (const o of choice.options) {
        const b = h('button', {
          class: 'chip',
          text: o.label,
          title: o.hint ?? '',
          attrs: { type: 'button', role: 'radio' },
          on: {
            click: () => {
              choice.set(o.value);
              this.refresh();
            },
          },
        });
        buttons.set(o.value, b);
        row.append(b);
      }
      this.choiceRows.push({ get: choice.get, buttons });
      this.choiceList.append(h('div', { class: 'slider-control', title: choice.hint ?? '' }, h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: choice.label })), row));
    }
    for (const o of instance.view.options ?? []) {
      const c = check(o.label, o.hint, (on) => o.set(on));
      this.optionChecks.push({ get: o.get, check: c });
      this.optionList.append(c.el);
    }

    // procedures
    for (const list of def.checklists ?? []) {
      const b = h('button', { class: 'chip', text: list.title, attrs: { type: 'button', role: 'radio' }, on: { click: () => this.pickChecklist(list) } });
      this.listButtons.set(list.id, b);
      this.listPicker.append(b);
    }
    if (def.checklists?.length) this.pickChecklist(def.checklists[0]);

    // scenarios
    if (def.scenarios?.length) this.pickScenario(def.scenarios[0]);

    // states, conditions and faults
    this.icSection.hidden = !def.initialConditions?.length;
    for (const ic of def.initialConditions ?? []) {
      const b = h('button', { class: 'option', text: ic.label, title: ic.description, attrs: { type: 'button', role: 'radio' }, on: { click: () => bench.setInitialCondition(ic.id) } });
      this.icButtons.set(ic.id, b);
      this.icList.append(b);
    }
    this.environment.build(def);
    for (const f of def.faults ?? []) {
      const c = check(f.label, undefined, (on) => {
        bench.setFault(f.id, on);
        this.syncFaults();
      });
      const row = h('div', { class: 'fault' }, c.el, h('p', { class: 'fault-text', text: f.description }), h('p', { class: 'fault-symptoms' }, h('b', { text: 'What to look for: ' }), f.symptoms));
      this.faultRows.set(f.id, { row, check: c });
      this.faultList.append(row);
    }
    this.refresh();
  }

  /** Bring the switches in line with the bench (after a preset, a reset, ...). */
  refresh(): void {
    const bench = this.bench;
    const cutId = bench.cut?.id ?? '';
    for (const [id, b] of this.cutButtons) {
      const on = id === cutId;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    setText(this.cutDescription, bench.cut?.description ?? 'The plant as it stands. Pick a cut to open it up.');
    const preset = bench.cut;
    this.cutSliderRow.hidden = !preset;
    this.internals.el.hidden = !preset;
    if (preset) {
      const base = preset.planes[0].offset;
      const [lo, hi] = preset.range ?? [base - 0.2, base + 0.2];
      this.cutSlider.min = String(lo);
      this.cutSlider.max = String(hi);
      this.cutSlider.step = String((hi - lo) / 500);
      this.cutSlider.value = String(bench.cutaway.offset);
      this.syncCutSlider();
    }
    this.internals.input.checked = bench.cutaway.cutInternals;
    this.ghost.value = String(bench.cutaway.ghost);
    this.syncGhost();
    this.thermal.input.checked = bench.thermal;
    this.labels.input.checked = bench.labels;
    this.usUnits.input.checked = bench.units === 'imperial';
    const named = BACKDROPS.find((b) => b.color === bench.backdrop);
    for (const [color, b] of this.backdropButtons) {
      const on = color === bench.backdrop;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    this.backdropCustomWrap.classList.toggle('on', !named);
    this.backdropCustomWrap.style.background = named ? '' : bench.backdrop;
    this.backdropCustomWrap.style.color = named ? '' : bench.stage.lightness > 0.5 ? '#20242a' : '#efefef';
    if (this.backdropCustom.value !== bench.backdrop) this.backdropCustom.value = bench.backdrop;
    setText(this.backdropName, named ? named.name : `Custom ${bench.backdrop}`);
    for (const [id, c] of this.flowChecks) c.input.checked = bench.flowOn.get(id) ?? false;
    for (const o of this.optionChecks) o.check.input.checked = o.get();
    for (const row of this.choiceRows) {
      const value = row.get();
      for (const [v, b] of row.buttons) {
        const on = v === value;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      }
    }
    this.syncInitialCondition();
    this.syncFaults();
    this.syncRunButtons();
  }

  /** Called a few times a second with the running simulation. */
  sync(sim: PlantSim, units: UnitSystem): void {
    if (this.tab === 'conditions') this.environment.sync(sim, units);
    const script = this.bench.script;
    const a = this.procedure.sync(sim, script, this.tab === 'procedures');
    const b = this.chapter.sync(sim, script, this.tab === 'scenarios');
    this.onHighlight(a.length ? a : b);
  }

  /** The automatic run started, moved on or ended. */
  scriptChanged(): void {
    const running = this.bench.script.checklist;
    if (running && running !== this.procedure.list && this.def?.checklists?.includes(running)) this.pickChecklist(running);
    // an automatic run starts the list from the top
    if (running && !this.autoRunning) {
      if (running === this.procedure.list) this.procedure.restart();
      if (running === this.chapter.list) this.chapter.restart();
    }
    this.autoRunning = !!running;
    this.procedure.touch();
    this.chapter.touch();
    this.syncRunButtons();
  }

  /** The scenario moved to another chapter, was entered, left or ended. */
  scenarioChanged(): void {
    const state = this.bench.scenario;
    if (state.scenario) {
      if (state.scenario !== this.scenario) this.pickScenario(state.scenario);
      if (state.chapter !== this.chapterIndex || this.chapter.list !== state.scenario.chapters[state.chapter]) this.pickChapter(state.chapter);
    }
    this.syncScenario();
  }

  // ───────────────────────────── internals ─────────────────────────────

  private syncCutSlider(): void {
    const preset = this.bench.cut;
    if (!preset) return;
    const v = Number(this.cutSlider.value);
    const lo = Number(this.cutSlider.min);
    const hi = Number(this.cutSlider.max);
    this.cutSlider.style.setProperty('--fill', `${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`);
    const d = v - preset.planes[0].offset;
    // metres for a plant, millimetres for something that stands on a table
    const small = hi - lo < 2;
    const n = small ? Math.round(d * 1000) : Math.round(d * 10) / 10;
    setText(this.cutValue, `${n > 0 ? '+' : n < 0 ? '−' : ''}${small ? Math.abs(n) : Math.abs(n).toFixed(1)} ${small ? 'mm' : 'm'}`);
  }

  private syncGhost(): void {
    const v = Number(this.ghost.value);
    this.ghost.style.setProperty('--fill', `${(((v - 0.06) / 0.94) * 100).toFixed(1)}%`);
    setText(this.ghostValue, v >= 0.995 ? 'Solid' : `${Math.round(v * 100)}%`);
  }

  private syncInitialCondition(): void {
    const sim = this.bench.instance?.sim;
    const current = this.bench.scenario.scenario ? '' : (sim?.initialCondition ?? '');
    for (const [id, b] of this.icButtons) {
      const on = id === current;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    const spec = this.def?.initialConditions?.find((c) => c.id === current);
    setText(this.icDescription, spec?.description ?? (this.bench.scenario.scenario ? 'The plant is in a scenario. Picking a state here leaves it.' : ''));
  }

  private syncFaults(): void {
    const sim = this.bench.instance?.sim;
    for (const [id, f] of this.faultRows) {
      const on = !!sim?.faults[id];
      f.check.input.checked = on;
      toggleClass(f.row, 'on', on);
    }
  }

  private syncRunButtons(): void {
    const running = !!this.bench.script.checklist;
    this.runButton.replaceChildren(icon(running ? ICONS.stop : ICONS.play, 14), h('span', { text: running ? 'Stop the automatic run' : 'Do it for me' }));
    toggleClass(this.runButton, 'primary', !running);
    this.syncScenario();
  }

  private pickChecklist(list: Checklist): void {
    this.procedure.set(list);
    for (const [id, b] of this.listButtons) {
      const on = id === list.id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    setText(this.listDescription, list.description);
  }

  // ── scenarios ──

  /** The plant stands in this chapter of the scenario shown. */
  private isLive(chapter: number): boolean {
    const s = this.bench.scenario;
    return !!this.scenario && s.scenario === this.scenario && s.chapter === chapter;
  }

  private pickScenario(scenario: Scenario): void {
    this.scenario = scenario;
    this.chapterButtons = [];
    const page = this.scenarioPage;
    page.replaceChildren();
    this.epilogue.replaceChildren();
    const all = this.def?.scenarios ?? [];
    const picker = h('div', { class: 'chips', attrs: { role: 'radiogroup', 'aria-label': 'Scenario' } });
    if (all.length > 1) {
      for (const s of all) {
        const b = h('button', { class: `chip${s === scenario ? ' on' : ''}`, text: s.title, attrs: { type: 'button', role: 'radio', 'aria-checked': String(s === scenario) }, on: { click: () => this.pickScenario(s) } });
        picker.append(b);
      }
    }
    const chapters = h('div', { class: 'option-list chapters', attrs: { role: 'radiogroup', 'aria-label': 'Chapter' } });
    scenario.chapters.forEach((c, k) => {
      const b = h('button', { class: 'option chapter', attrs: { type: 'button', role: 'radio' }, on: { click: () => this.pickChapter(k) } }, h('span', { class: 'chapter-opens', text: c.opens }), h('span', { class: 'chapter-title', text: c.title }));
      this.chapterButtons.push(b);
      chapters.append(b);
    });
    page.append(
      section(
        scenario.title,
        all.length > 1 ? picker : null,
        h('p', { class: 'note', text: scenario.description }),
        chapters,
        this.chapterDescription,
        this.scenarioStatus,
        h('div', { class: 'button-row' }, this.playButton, this.gotoButton),
        this.chapter.el,
        this.chapter.complete,
        h('p', { class: 'note', text: 'A scenario plays by itself. Stop it at any step and the plant is yours: what happens next is then up to you and to the plant.' }),
      ),
      this.epilogue,
    );
    const live = this.bench.scenario;
    this.pickChapter(live.scenario === scenario ? live.chapter : 0);
  }

  private pickChapter(k: number): void {
    const s = this.scenario;
    if (!s) return;
    this.chapterIndex = k;
    this.chapter.set(s.chapters[k]);
    this.chapterButtons.forEach((b, i) => {
      const on = i === k;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    setText(this.chapterDescription, s.chapters[k].description);
    this.syncScenario();
  }

  private syncScenario(): void {
    const s = this.scenario;
    if (!s) return;
    const state = this.bench.scenario;
    const mine = state.scenario === s;
    this.chapterButtons.forEach((b, i) => toggleClass(b, 'live', mine && state.chapter === i));
    const running = !!this.bench.script.checklist && mine;
    const live = this.isLive(this.chapterIndex);
    this.playButton.replaceChildren(icon(running ? ICONS.stop : ICONS.play, 14), h('span', { text: running ? 'Stop and take over' : live ? 'Carry on from here' : 'Play from here' }));
    toggleClass(this.playButton, 'primary', !running);
    this.gotoButton.hidden = running;
    setText(this.scenarioStatus, !mine ? '' : running ? 'Playing. Every action below is being carried out for you.' : state.ended ? 'The scenario has reached its end.' : 'The plant is in this scenario, in your hands.');
    this.scenarioStatus.hidden = !mine;

    const ended = mine && state.ended && !!s.epilogue?.length;
    if (ended && !this.epilogue.childElementCount) {
      const parts: HTMLElement[] = [];
      for (const e of s.epilogue ?? []) {
        parts.push(h('h4', { class: 'epilogue-heading', text: e.heading }));
        // a blank line in the text starts a new paragraph
        for (const paragraph of e.text.split(/\n\s*\n/)) parts.push(h('p', { class: 'note', text: paragraph }));
      }
      if (s.sources?.length) {
        const list = h('ul', { class: 'sources' });
        for (const src of s.sources) list.append(h('li', { text: src }));
        parts.push(h('h4', { class: 'epilogue-heading', text: 'Sources' }), list);
      }
      this.epilogue.replaceChildren(section('What followed', ...parts));
    } else if (!ended && this.epilogue.childElementCount) {
      this.epilogue.replaceChildren();
    }
    this.syncInitialCondition();
  }

  // ── plant ──

  private buildPlantPage(current: PlantDefinition | null): void {
    const page = this.plantPage;
    page.replaceChildren();
    if (current) {
      const specs = h('dl', { class: 'specs' });
      for (const s of current.specs) specs.append(h('dt', { text: s.label }), h('dd', { text: s.value }));
      page.append(section('On the bench', h('h2', { class: 'engine-name', text: current.name }), h('p', { class: 'note', text: current.summary }), specs));
    }
    const groups = new Map<PlantCategory, PlantDefinition[]>();
    for (const e of this.plants) {
      if (e.hidden && e.id !== current?.id) continue;
      const g = groups.get(e.category) ?? [];
      g.push(e);
      groups.set(e.category, g);
    }
    const list = h('div', { class: 'engine-list' });
    for (const [category, defs] of groups) {
      list.append(h('h4', { class: 'engine-category', text: CATEGORY_LABELS[category] }));
      // the ones that can be put on the bench first, each lot in the order of the registry
      const ordered = [...defs.filter((d) => d.status !== 'planned'), ...defs.filter((d) => d.status === 'planned')];
      for (const def of ordered) {
        const isCurrent = def.id === current?.id;
        const badge = isCurrent ? 'On the bench' : def.status === 'planned' ? 'Planned' : 'Available';
        const card = h('div', { class: `engine-card ${def.status}${isCurrent ? ' current' : ''}` }, h('div', { class: 'engine-card-head' }, h('span', { class: 'engine-card-name', text: def.name }), h('span', { class: 'badge', text: badge })), h('p', { class: 'note', text: def.summary }));
        if (def.status === 'planned') {
          const explore = def.specs.find((s) => s.label === 'To explore');
          if (explore) card.append(h('p', { class: 'note explore' }, h('b', { text: 'To explore: ' }), explore.value));
        } else if (!isCurrent) {
          card.append(h('button', { class: 'button', text: 'Put it on the bench', attrs: { type: 'button' }, on: { click: () => this.onPickPlant(def) } }));
        }
        list.append(card);
      }
    }
    page.append(section('Plants', h('p', { class: 'note', text: 'The bench is built to take any kind of power plant. These are the ones it is laid out for.' }), list));
  }
}
