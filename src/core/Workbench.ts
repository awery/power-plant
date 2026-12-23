import * as THREE from 'three';
import { AudioBus } from './AudioBus';
import { Cutaway } from './Cutaway';
import { FlowSystem } from './FlowSystem';
import { type PartInfo, PartRegistry } from './Parts';
import { Stage } from './Stage';
import { Cancelled, runSteps, ScriptRunner } from './script';
import type { BenchContext, Checklist, CutPreset, FrameInfo, MessageLevel, PlantDefinition, PlantInstance, Scenario, SimEvent, SimMessage, UnitSystem } from './types';

/** State of an automatic run of a procedure. */
export interface ScriptState {
  checklist: Checklist | null;
  step: number;
}

/** The scenario being played, if any. It stays current after the operator takes over. */
export interface ScenarioState {
  scenario: Scenario | null;
  /** index of the chapter the plant is in */
  chapter: number;
  /** the scenario has reached its end */
  ended: boolean;
}

/** A line of the event log. */
export interface LogEntry {
  /** simulation time, seconds */
  time: number;
  level: MessageLevel;
  text: string;
}

export interface WorkbenchEvents {
  loading: PlantDefinition;
  progress: string;
  loaded: PlantInstance;
  unloaded: null;
  message: SimMessage;
  log: LogEntry;
  frame: FrameInfo;
  /** an input was changed by a script or a reset: controls should re-read the simulation */
  inputs: null;
  hover: { info: PartInfo | null; x: number; y: number };
  select: PartInfo | null;
  script: ScriptState;
  scenario: ScenarioState;
  /** a display or time setting changed */
  settings: null;
}

type Handler<K extends keyof WorkbenchEvents> = (payload: WorkbenchEvents[K]) => void;

/** Real milliseconds the simulation may spend on one frame. */
const STEP_BUDGET_MS = 9;
const LOG_LENGTH = 400;

/**
 * The bench itself: owns the 3D stage and the services plants use, loads a
 * plant, and runs the loop that advances its simulation and redraws it.
 * It knows nothing about any particular kind of plant.
 */
export class Workbench {
  readonly stage: Stage;
  readonly cutaway = new Cutaway();
  readonly flows = new FlowSystem();
  readonly parts: PartRegistry;
  readonly audio = new AudioBus();

  definition: PlantDefinition | null = null;
  instance: PlantInstance | null = null;

  /** simulated seconds per real second the operator asked for */
  timeScale = 1;
  /** simulated seconds per real second the simulation is managing, smoothed */
  rate = 1;
  paused = false;
  units: UnitSystem = 'metric';
  thermal = false;
  labels = false;
  cut: CutPreset | null = null;
  private cutPoint = new THREE.Vector3();
  readonly flowOn = new Map<string, boolean>();
  script: ScriptState = { checklist: null, step: 0 };
  scenario: ScenarioState = { scenario: null, chapter: 0, ended: false };
  readonly log: LogEntry[] = [];

  private runner: ScriptRunner | null = null;
  /** the operator's clock, kept while a run has asked for another */
  private ownTimeScale: number | null = null;
  private scenarioToken = 0;
  private handlers = new Map<string, Set<(payload: never) => void>>();
  private last = performance.now();
  private raf = 0;
  private pointer = { x: 0, y: 0, inside: false, moved: false, down: false, downX: 0, downY: 0 };
  private hovered: PartInfo | null = null;
  private selected: PartInfo | null = null;
  private loadToken = 0;
  private labelTick = 0;

  constructor(container: HTMLElement) {
    this.stage = new Stage(container);
    this.cutaway.useRenderer(this.stage.renderer);
    this.stage.onResolution = (share) => this.cutaway.setResolution(share);
    // the shadows are drawn first, by shaders that know nothing of clip distances
    this.stage.scene.onBeforeRender = () => this.cutaway.plain();
    this.parts = new PartRegistry(this.cutaway);
    this.stage.scene.add(this.flows.object);
    this.bindPointer(this.stage.renderer.domElement);
    this.raf = requestAnimationFrame(this.frame);
  }

  on<K extends keyof WorkbenchEvents>(event: K, handler: Handler<K>): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler as (payload: never) => void);
    return () => set!.delete(handler as (payload: never) => void);
  }

  private emit<K extends keyof WorkbenchEvents>(event: K, payload: WorkbenchEvents[K]): void {
    const set = this.handlers.get(event);
    if (set) for (const h of set) (h as Handler<K>)(payload);
  }

  // ───────────────────────────── plants ─────────────────────────────

  async load(def: PlantDefinition): Promise<void> {
    if (!def.create) return;
    const token = ++this.loadToken;
    this.unload();
    this.emit('loading', def);
    const ctx: BenchContext = {
      stage: this.stage,
      cutaway: this.cutaway,
      flows: this.flows,
      parts: this.parts,
      audio: this.audio,
      progress: (label) =>
        new Promise<void>((resolve) => {
          this.emit('progress', label);
          setTimeout(resolve, 20);
        }),
    };
    const instance = await def.create(ctx);
    if (token !== this.loadToken) {
      instance.view.dispose();
      instance.audio?.dispose();
      return;
    }
    this.definition = def;
    this.instance = instance;
    this.stage.setExtent(instance.view.extent, instance.view.floorY ?? 0);
    this.stage.staticShadows = !!instance.view.staticShadows;
    this.stage.shadowsChanged();
    this.stage.settle();
    this.flows.extent = instance.view.extent;
    this.stage.scene.add(instance.view.root);
    this.cutaway.watch(instance.view.root);
    this.parts.setPickRoots([instance.view.root]);
    this.parts.setLabelsVisible(this.labels);
    this.flowOn.clear();
    for (const g of instance.view.flowGroups) {
      this.flowOn.set(g.id, g.defaultOn);
      this.flows.setGroupVisible(g.id, g.defaultOn);
    }
    const first = instance.view.cutPresets[0] ?? null;
    this.applyCut(first);
    const cam = first?.camera ?? instance.view.cameraHome;
    this.stage.jumpTo(cam.position, cam.target);
    instance.view.setThermalView(this.thermal);
    this.last = performance.now();
    this.rate = this.timeScale;
    this.emit('loaded', instance);
  }

  unload(): void {
    this.stopScript();
    this.leaveScenario();
    const inst = this.instance;
    if (!inst) return;
    this.stage.scene.remove(inst.view.root);
    inst.view.dispose();
    inst.audio?.dispose();
    this.flows.clear();
    this.flows.removed = null;
    this.parts.clear();
    this.cutaway.apply(null);
    this.cutaway.unregisterAll();
    this.cut = null;
    this.instance = null;
    this.definition = null;
    this.hovered = this.selected = null;
    this.log.length = 0;
    this.emit('unloaded', null);
  }

  // ───────────────────────────── operating ─────────────────────────────

  setInput(id: string, value: number): void {
    this.instance?.sim.setInput(id, value);
  }

  trigger(id: string): void {
    this.instance?.sim.trigger(id);
  }

  setFault(id: string, active: boolean): void {
    this.instance?.sim.setFault(id, active);
  }

  /** Back to the state the plant was last put in. */
  reset(): void {
    if (!this.instance) return;
    this.stopScript();
    this.leaveScenario();
    this.instance.sim.reset();
    this.log.length = 0;
    this.emit('inputs', null);
    this.emit('settings', null);
  }

  /** Put the plant in one of the states its definition lists. */
  setInitialCondition(id: string): void {
    const sim = this.instance?.sim;
    if (!sim?.setInitialCondition) return;
    this.stopScript();
    this.leaveScenario();
    sim.setInitialCondition(id);
    this.log.length = 0;
    this.emit('inputs', null);
    this.emit('settings', null);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.emit('settings', null);
  }

  /** The operator picks a clock. A run that had asked for its own gives way. */
  setTimeScale(scale: number): void {
    this.timeScale = scale;
    this.ownTimeScale = null;
    this.emit('settings', null);
  }

  /** Advance by a moment while paused. */
  stepFine(): void {
    const sim = this.instance?.sim;
    if (!sim) return;
    if (!this.paused) this.setPaused(true);
    sim.step(0.05);
    this.runner?.tick();
  }

  setUnits(units: UnitSystem): void {
    this.units = units;
    this.emit('settings', null);
  }

  // ───────────────────────────── procedures ─────────────────────────────

  /**
   * Run a procedure automatically.
   * @returns true if it went through to the end
   */
  async runChecklist(list: Checklist): Promise<boolean> {
    // a procedure started by hand takes over from a scenario that was playing
    this.scenarioToken++;
    return this.runList(list);
  }

  private async runList(list: Checklist): Promise<boolean> {
    const sim = this.instance?.sim;
    if (!sim) return false;
    this.cancelRunner();
    const runner = new ScriptRunner(sim, () => this.emit('inputs', null));
    runner.onPace = (scale) => {
      if (this.ownTimeScale === null) this.ownTimeScale = this.timeScale;
      this.timeScale = scale;
      this.emit('settings', null);
    };
    runner.onSay = (text, level) => this.note({ kind: 'message', level, text });
    this.runner = runner;
    this.script = { checklist: list, step: 0 };
    this.emit('script', this.script);
    if (this.paused) this.setPaused(false);
    let complete = false;
    try {
      const failed = await runSteps(runner, list, (k) => {
        this.script = { checklist: list, step: k };
        this.emit('script', this.script);
      });
      if (failed >= 0) {
        this.note({ kind: 'message', level: 'warn', text: `Automatic run stopped at "${list.steps[failed].text}": the step did not complete. Carry on by hand.` });
      } else complete = true;
    } catch (err) {
      if (!(err instanceof Cancelled)) throw err;
    } finally {
      if (this.runner === runner) {
        this.runner = null;
        this.script = { checklist: null, step: 0 };
        this.restoreClock();
        this.emit('script', this.script);
      }
    }
    return complete;
  }

  /** Stop whatever is running automatically and hand the plant to the operator. */
  stopScript(): void {
    this.scenarioToken++;
    this.cancelRunner();
  }

  private cancelRunner(): void {
    if (!this.runner) return;
    const r = this.runner;
    this.runner = null;
    r.cancel();
    this.script = { checklist: null, step: 0 };
    this.restoreClock();
    this.emit('script', this.script);
  }

  private restoreClock(): void {
    if (this.ownTimeScale === null) return;
    this.timeScale = this.ownTimeScale;
    this.ownTimeScale = null;
    this.emit('settings', null);
  }

  // ───────────────────────────── scenarios ─────────────────────────────

  /**
   * Put the plant at the opening of a chapter and leave it to the operator.
   */
  async enterChapter(scenario: Scenario, chapter: number): Promise<void> {
    const sim = this.instance?.sim;
    if (!sim) return;
    this.stopScript();
    this.scenario = { scenario, chapter, ended: false };
    this.emit('scenario', this.scenario);
    await scenario.chapters[chapter].enter(sim);
    this.log.length = 0;
    this.emit('inputs', null);
    this.emit('settings', null);
  }

  /**
   * Play a scenario from a chapter onward: each chapter's steps are carried
   * out in turn, and the next chapter follows from wherever the plant then
   * stands. Stopping the run leaves the plant, and the scenario, where they are.
   *
   * @param enter put the plant at the opening of the chapter first; false carries on from its present state
   */
  async playScenario(scenario: Scenario, from = 0, enter = true): Promise<void> {
    if (!this.instance) return;
    if (enter || this.scenario.scenario !== scenario) await this.enterChapter(scenario, from);
    const token = ++this.scenarioToken;
    for (let k = from; k < scenario.chapters.length; k++) {
      if (this.scenario.chapter !== k) {
        this.scenario = { scenario, chapter: k, ended: this.scenario.ended };
        this.emit('scenario', this.scenario);
      }
      const complete = await this.runList(scenario.chapters[k]);
      if (!complete || token !== this.scenarioToken) return;
    }
  }

  leaveScenario(): void {
    if (!this.scenario.scenario) return;
    this.scenarioToken++;
    this.scenario = { scenario: null, chapter: 0, ended: false };
    this.emit('scenario', this.scenario);
  }

  // ───────────────────────────── display ─────────────────────────────

  /** Open the plant along one of its cuts (null: whole), and go to where that is seen from: in a flight, or at once. */
  setCut(id: string | null, moveCamera = true, atOnce = false): void {
    const view = this.instance?.view;
    if (!view) return;
    const preset = id ? (view.cutPresets.find((p) => p.id === id) ?? null) : null;
    this.applyCut(preset);
    if (moveCamera) {
      const cam = preset?.camera ?? view.cameraHome;
      if (atOnce) this.stage.jumpTo(cam.position, cam.target);
      else this.stage.flyTo(cam.position, cam.target);
    }
    this.emit('settings', null);
  }

  private applyCut(preset: CutPreset | null): void {
    this.cut = preset;
    this.cutaway.apply(preset);
    this.cutaway.setCutInternals(!!preset?.cutInternals);
    // a cut that clears the fixtures away clears the flows on that side with them
    const point = this.cutPoint;
    this.flows.removed = preset?.cutFixtures ? (x, y, z) => this.cutaway.isRemoved(point.set(x, y, z)) : null;
    this.stage.shadowsChanged();
  }

  setCutOffset(offset: number): void {
    this.cutaway.setOffset(offset);
    this.stage.shadowsChanged();
  }

  setCutInternals(on: boolean): void {
    this.cutaway.setCutInternals(on);
    this.stage.shadowsChanged();
    this.emit('settings', null);
  }

  setGhost(opacity: number): void {
    this.cutaway.setGhost(opacity);
    this.stage.shadowsChanged();
  }

  setThermal(on: boolean): void {
    this.thermal = on;
    this.instance?.view.setThermalView(on);
    this.emit('settings', null);
  }

  setLabels(on: boolean): void {
    this.labels = on;
    this.parts.setLabelsVisible(on);
    this.emit('settings', null);
  }

  setFlowGroup(id: string, on: boolean): void {
    this.flowOn.set(id, on);
    this.flows.setGroupVisible(id, on);
  }

  setXray(on: boolean): void {
    this.flows.xray = on;
  }

  /** The colour of the hall behind the plant, as '#rrggbb'. */
  get backdrop(): string {
    return this.stage.backdrop;
  }

  setBackdrop(color: string): void {
    this.stage.setBackdrop(color);
    // light-coloured particles need a firmer outline against a pale backdrop
    this.flows.contrast = (this.stage.lightness - 0.3) / 0.35;
    this.emit('settings', null);
  }

  resetCamera(): void {
    const view = this.instance?.view;
    if (!view) return;
    const cam = this.cut?.camera ?? view.cameraHome;
    this.stage.flyTo(cam.position, cam.target);
  }

  select(info: PartInfo | null): void {
    this.selected = info;
    this.parts.highlight(info?.id ?? this.hovered?.id ?? null);
    this.emit('select', info);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.unload();
    this.stage.dispose();
  }

  // ───────────────────────────── loop ─────────────────────────────

  private note(m: SimMessage): void {
    const entry: LogEntry = { time: this.instance?.sim.time ?? 0, level: m.level, text: m.text };
    this.log.push(entry);
    if (this.log.length > LOG_LENGTH) this.log.splice(0, this.log.length - LOG_LENGTH);
    this.emit('message', m);
    this.emit('log', entry);
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const dtReal = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const inst = this.instance;
    let covered = 0;
    if (inst && !this.paused && dtReal > 0) covered = inst.sim.step(dtReal * this.timeScale, STEP_BUDGET_MS, this.timeScale);
    if (dtReal > 0) {
      const k = Math.min(1, dtReal * 4);
      this.rate = this.paused ? 0 : this.rate + (covered / dtReal - this.rate) * k;
    }
    const info: FrameInfo = { dtReal, timeScale: this.timeScale, rate: this.rate, paused: this.paused, units: this.units };
    if (inst) {
      this.runner?.tick();
      const events: SimEvent[] = inst.sim.drainEvents();
      for (const e of events) if ('text' in e) this.note(e as SimMessage);
      const sc = this.scenario;
      if (sc.scenario && !sc.ended && sc.scenario.ended?.(inst.sim)) {
        this.scenario = { ...sc, ended: true };
        this.emit('scenario', this.scenario);
      }
      inst.audio?.update(info, events);
      this.parts.beginFrame();
      inst.view.update(info);
      this.parts.endFrame();
      // the particles drift at the pace of what they stand for, but never so fast that they blur
      const flowDt = this.paused ? 0 : dtReal * Math.min(1, Math.max(0.02, this.rate));
      this.flows.update(flowDt, this.stage.camera, this.stage.renderer.domElement.height);
      this.pick();
    }
    this.stage.render(dtReal);
    if (this.labels && ++this.labelTick % 5 === 0) this.parts.declutter();
    this.emit('frame', info);
  };

  // ───────────────────────────── pointing at parts ─────────────────────────────

  private bindPointer(el: HTMLElement): void {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      this.pointer.x = e.clientX - r.left;
      this.pointer.y = e.clientY - r.top;
      this.pointer.inside = true;
      this.pointer.moved = true;
    });
    el.addEventListener('pointerleave', () => {
      this.pointer.inside = false;
      this.pointer.moved = true;
    });
    el.addEventListener('pointerdown', (e) => {
      this.pointer.down = true;
      this.pointer.downX = e.clientX;
      this.pointer.downY = e.clientY;
      void this.audio.start();
    });
    el.addEventListener('pointerup', (e) => {
      const wasClick = this.pointer.down && Math.hypot(e.clientX - this.pointer.downX, e.clientY - this.pointer.downY) < (e.pointerType === 'mouse' ? 5 : 10);
      this.pointer.down = false;
      if (!wasClick || e.button !== 0) return;
      // a mouse was over the part before it clicked; a finger was not, and what it tapped is found now
      const r = el.getBoundingClientRect();
      const hit = e.pointerType === 'mouse' ? this.hovered : this.partAt(e.clientX - r.left, e.clientY - r.top);
      this.select(hit && hit.id !== this.selected?.id ? hit : null);
    });
  }

  /** The part drawn at a point of the view, in CSS pixels from its top left. */
  private partAt(x: number, y: number): PartInfo | null {
    const el = this.stage.renderer.domElement;
    const ndc = new THREE.Vector2((x / el.clientWidth) * 2 - 1, -(y / el.clientHeight) * 2 + 1);
    return this.parts.pick(ndc, this.stage.camera)?.info ?? null;
  }

  private pick(): void {
    const p = this.pointer;
    if (!p.moved || p.down) return;
    p.moved = false;
    const info = p.inside ? this.partAt(p.x, p.y) : null;
    if (info?.id !== this.hovered?.id) {
      this.hovered = info;
      this.parts.highlight(info?.id ?? this.selected?.id ?? null);
    }
    this.emit('hover', { info, x: p.x, y: p.y });
  }
}
