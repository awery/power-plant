import type * as THREE from 'three';
import type { Cutaway } from './Cutaway';
import type { FlowSystem } from './FlowSystem';
import type { PartRegistry } from './Parts';
import type { Stage } from './Stage';
import type { AudioBus } from './AudioBus';

/**
 * The contract between the workbench and a power plant.
 *
 * The workbench knows nothing about reactors, boilers or turbines. A plant
 * plugs in by describing itself with data (controls, gauges, faults,
 * procedures, scenarios) and by supplying three objects: a simulation, a 3D
 * view and, optionally, a sound model. Everything the UI shows is generated
 * from the specs below, so a new kind of plant needs no UI code of its own.
 */

// ───────────────────────────────── units ──────────────────────────────────

export type UnitSystem = 'metric' | 'imperial';

/**
 * Physical quantity of a value. Simulations always publish SI values
 * (see `units.ts` for the base unit of each quantity); the UI converts.
 */
export type Quantity =
  | 'none'
  | 'rpm'
  | 'temperature'
  | 'pressure'
  | 'smallPressure'
  | 'power'
  | 'megawatt'
  | 'torque'
  | 'velocity'
  | 'massFlow'
  | 'tonneFlow'
  | 'volumeFlow'
  | 'mass'
  | 'length'
  | 'level'
  | 'voltage'
  | 'current'
  | 'frequency'
  | 'percent'
  | 'angle'
  | 'ratio'
  | 'reactivity'
  | 'seconds'
  | 'enthalpy';

// ─────────────────────────────── simulation ───────────────────────────────

export type MessageLevel = 'info' | 'good' | 'warn' | 'alert';

export interface SimMessage {
  kind: 'message';
  level: MessageLevel;
  text: string;
  /** messages with the same key are rate-limited as a group */
  key?: string;
}

/** Plant-specific event (a relay, a valve lifting, ...) for audio and effects. */
export interface SimSignal {
  kind: string;
  /** simulation time of the event, seconds */
  t: number;
  [extra: string]: number | string;
}

export type SimEvent = SimMessage | SimSignal;

export interface PlantSim {
  /** Operator inputs by id. Booleans are 0/1. The UI reads and writes these. */
  readonly inputs: Record<string, number>;
  /** Telemetry by key, in SI units. Gauges and procedures read these. */
  readonly outputs: Record<string, number>;
  /** Active faults by id. */
  readonly faults: Record<string, boolean>;
  /** Simulation time in seconds. */
  readonly time: number;
  /**
   * The wall-clock moment that simulation time zero stands for, in
   * milliseconds since 1970 (UTC fields are read as plant-local time).
   * Absent: the bench shows elapsed time.
   */
  readonly epoch?: number;

  setInput(id: string, value: number): void;
  /** Fire a momentary action (one press of a button). */
  trigger(id: string): void;
  setFault(id: string, active: boolean): void;
  /**
   * Advance the simulation by `dt` seconds of simulated time, or by as much of
   * it as can be computed within `budgetMs` of real time. A plant covers
   * milliseconds and hours: asked for a large step while it is in a steady
   * state it may take it in one stride; in the middle of a fast transient it
   * integrates finely and may cover only part of what was asked.
   *
   * `timeScale` is the rate the bench is running at, for a plant that treats
   * time-lapse differently from a transient (it may, for instance, hurry only
   * its slow processes); left out, the plant decides for itself.
   *
   * @returns the simulated seconds actually covered
   */
  step(dt: number, budgetMs?: number, timeScale?: number): number;
  /** Take the events produced since the last call. */
  drainEvents(): SimEvent[];
  /** Back to the initial condition the plant was last put in. */
  reset(): void;
  /** Put the plant in one of the states its definition lists. */
  setInitialCondition?(id: string): void;
  /** id of the initial condition a reset returns to */
  readonly initialCondition?: string;
  /** Everything needed to come back to this exact moment. */
  save?(): unknown;
  load?(snapshot: unknown): void;
}

// ───────────────────────────────── UI specs ───────────────────────────────

export interface SelectorOption {
  value: number;
  label: string;
  /** spring-loaded: returns to `returnsTo` on release */
  momentary?: boolean;
  returnsTo?: number;
}

export interface ControlSpec {
  /** input id on the simulation (or action id for `kind: 'action'` and `'guarded'`) */
  id: string;
  label: string;
  /**
   * `guarded` is a push-button under a cover: the first press lifts the
   * cover, the second fires the action.
   */
  kind: 'lever' | 'toggle' | 'selector' | 'slider' | 'action' | 'guarded';
  /** controls with the same group are laid out together */
  group: string;
  default: number;
  min?: number;
  max?: number;
  step?: number;
  /** knob colour for levers (CSS colour) */
  color?: string;
  /** labels at the two ends of a lever, top first */
  ends?: [string, string];
  options?: SelectorOption[];
  quantity?: Quantity;
  /** number of decimals when the value is shown */
  decimals?: number;
  /** custom value text; overrides quantity formatting */
  format?: (value: number, sim: PlantSim, units: UnitSystem) => string;
  /** one-line explanation shown as a tooltip */
  hint?: string;
  /** for toggles: labels for off / on */
  states?: [string, string];
}

export interface ControlGroupSpec {
  id: string;
  label: string;
  /** where the group is docked */
  dock: 'main' | 'environment';
  /** the console panel (tab) the group stands on; groups without one are always shown */
  panel?: string;
}

/** One tab of the operator's console. */
export interface ConsolePanelSpec {
  id: string;
  label: string;
}

export type RangeStatus = 'good' | 'warning' | 'critical';

export interface GaugeRange {
  from: number;
  to: number;
  status: RangeStatus;
}

export interface GaugeSpec {
  id: string;
  label: string;
  kind: 'dial' | 'bars' | 'readout';
  /** output key, or several keys for `bars` */
  source: string | string[];
  quantity: Quantity;
  /** scale limits in SI */
  min: number;
  max: number;
  ranges?: GaugeRange[];
  /** a hard limit drawn as a red radial line */
  redline?: number;
  size?: 'large' | 'small';
  group: string;
  barLabels?: string[];
  decimals?: number;
  /** for a readout: the whole text, in place of the number and its unit */
  format?: (value: number, units: UnitSystem) => string;
  /** what the figure means, shown as a tooltip */
  note?: string;
}

export interface GaugeGroupSpec {
  id: string;
  /** heading of the group; leave empty to continue the group above */
  label: string;
  /** gauges per row (default 2) */
  columns?: number;
}

export interface AnnunciatorSpec {
  id: string;
  label: string;
  level: 'warn' | 'alert' | 'good' | 'info';
  /** what the light means, shown as a tooltip */
  hint: string;
  active: (out: Record<string, number>, sim: PlantSim) => boolean;
}

export interface FaultSpec {
  id: string;
  label: string;
  description: string;
  /** what the operator should observe when the fault is active */
  symptoms: string;
}

/** What an automatic run of a procedure may do. Waits are in simulated time. */
export interface ScriptApi {
  sim: PlantSim;
  set(id: string, value: number, rampSeconds?: number): Promise<void>;
  trigger(id: string): void;
  wait(seconds: number): Promise<void>;
  until(predicate: () => boolean, timeoutSeconds: number): Promise<boolean>;
  /**
   * Ask for a faster or slower clock while the run goes on (1 = real time).
   * The operator's own setting comes back when the run ends.
   */
  pace(scale: number): void;
  /** Tell the operator something. */
  say(text: string, level?: MessageLevel): void;
}

export interface ChecklistStep {
  text: string;
  /** the why behind the step */
  detail?: string;
  /** control ids to highlight while this step is current */
  controls?: string[];
  /** true once the step is satisfied */
  done: (sim: PlantSim) => boolean;
  /** performs the step during an automatic run */
  auto?: (api: ScriptApi) => Promise<void> | void;
  /** simulated seconds an automatic run waits for the step to take effect once it has acted (default 25) */
  timeout?: number;
  /** the time on the clock at which this was done, for a historical sequence */
  at?: string;
}

export interface Checklist {
  id: string;
  title: string;
  description: string;
  steps: ChecklistStep[];
}

/** A state the plant can be put in directly. */
export interface InitialConditionSpec {
  id: string;
  label: string;
  description: string;
}

/**
 * A stretch of a scenario: where the plant stands when it begins, and what
 * was done in it. The steps are a procedure like any other, so a chapter can
 * be watched, or carried out by hand.
 */
export interface ScenarioChapter extends Checklist {
  /** the time on the clock when the chapter opens, as text */
  opens: string;
  /** Put the plant in the state this chapter starts from. */
  enter: (sim: PlantSim) => Promise<void> | void;
}

/** A paragraph of the text that closes a scenario. */
export interface EpilogueSection {
  heading: string;
  /** a blank line starts a new paragraph */
  text: string;
}

export interface Scenario {
  id: string;
  title: string;
  description: string;
  chapters: ScenarioChapter[];
  /** true once the scenario has reached its end, whichever way */
  ended?: (sim: PlantSim) => boolean;
  /** what is told once it has ended */
  epilogue?: EpilogueSection[];
  /** where the account comes from */
  sources?: string[];
}

// ─────────────────────────────────── view ─────────────────────────────────

export interface FlowGroupSpec {
  id: string;
  label: string;
  /** CSS colour of the legend swatch */
  color: string;
  defaultOn: boolean;
}

export interface CutPlaneSpec {
  /** unit normal pointing toward the side that is REMOVED */
  normal: [number, number, number];
  /** signed distance of the plane from the origin along the normal */
  offset: number;
}

export interface CutPreset {
  id: string;
  label: string;
  description: string;
  planes: CutPlaneSpec[];
  /** remove only where ALL planes cut (a wedge) instead of where ANY cuts */
  wedge?: boolean;
  /** also cut away the fixtures: whatever stands round the plant and is normally left whole */
  cutFixtures?: boolean;
  /** section the internals too when this preset is chosen (the operator can still switch it) */
  cutInternals?: boolean;
  /** slider range for the offset of the first plane */
  range?: [number, number];
  /** camera placement that shows this cut well */
  camera?: { position: [number, number, number]; target: [number, number, number] };
}

export interface FrameInfo {
  /** wall-clock seconds since the previous frame */
  dtReal: number;
  /** simulated seconds per wall-clock second the operator asked for (1 = real time) */
  timeScale: number;
  /** simulated seconds per wall-clock second the simulation is managing */
  rate: number;
  paused: boolean;
  units: UnitSystem;
}

/** A plant-specific display switch, listed with the generic view settings. */
export interface ViewOption {
  id: string;
  label: string;
  hint?: string;
  get(): boolean;
  set(on: boolean): void;
}

/** A plant-specific choice between several ways of colouring the model. */
export interface ViewChoice {
  id: string;
  label: string;
  hint?: string;
  options: { value: string; label: string; hint?: string }[];
  get(): string;
  set(value: string): void;
}

export interface PlantView {
  /** everything the plant draws */
  readonly root: THREE.Object3D;
  /** radius of the scene in metres: the stage sizes its camera, lights and floor to it */
  readonly extent: number;
  /** height of the ground below the model's origin, metres (negative when the origin is above ground) */
  readonly floorY?: number;
  /** nothing large moves in the model: its shadows need not be drawn again every frame */
  readonly staticShadows?: boolean;
  readonly flowGroups: FlowGroupSpec[];
  readonly cutPresets: CutPreset[];
  readonly cameraHome: { position: [number, number, number]; target: [number, number, number] };
  /** optional plant-specific overlay shown over the viewport */
  readonly hud?: HTMLElement;
  /** optional plant-specific display switches */
  readonly options?: ViewOption[];
  /** optional plant-specific colouring choices */
  readonly choices?: ViewChoice[];
  /** short status text for the viewport */
  statusText?(): string;
  /** true once the plant is beyond operating: the bench greys its instruments and controls */
  lost?(): boolean;
  update(frame: FrameInfo): void;
  setThermalView(on: boolean): void;
  /** range of the thermal colour scale in deg C */
  readonly thermalRange: [number, number];
  dispose(): void;
}

export interface PlantAudio {
  update(frame: FrameInfo, events: SimEvent[]): void;
  dispose(): void;
}

/** Services the workbench hands to a plant when it is put on the bench. */
export interface BenchContext {
  stage: Stage;
  cutaway: Cutaway;
  flows: FlowSystem;
  parts: PartRegistry;
  audio: AudioBus;
  /** report what is being built while the plant loads; resolves after the screen has had a chance to update */
  progress(label: string): Promise<void>;
}

export interface PlantInstance {
  sim: PlantSim;
  view: PlantView;
  audio?: PlantAudio;
}

// ──────────────────────────────── definition ──────────────────────────────

export type PlantCategory = 'graphite' | 'pressurised-water' | 'boiling-water' | 'heavy-water' | 'test';

export interface PlantSpecLine {
  label: string;
  value: string;
}

export interface PlantDefinition {
  id: string;
  name: string;
  category: PlantCategory;
  /** one or two sentences for the plant picker */
  summary: string;
  specs: PlantSpecLine[];
  /** `planned` entries appear in the picker but cannot be loaded yet */
  status: 'available' | 'planned';
  /** kept out of the picker: reachable only by naming it in the address */
  hidden?: boolean;

  /** the tabs of the operator's console, in order */
  panels?: ConsolePanelSpec[];
  controlGroups?: ControlGroupSpec[];
  controls?: ControlSpec[];
  gaugeGroups?: GaugeGroupSpec[];
  gauges?: GaugeSpec[];
  annunciators?: AnnunciatorSpec[];
  faults?: FaultSpec[];
  checklists?: Checklist[];
  initialConditions?: InitialConditionSpec[];
  scenarios?: Scenario[];

  /**
   * What the one-click button in the top bar does: the procedures to run to
   * start and to stop the plant, and how to tell which of the two applies.
   */
  quick?: {
    start: string;
    stop?: string;
    running: (sim: PlantSim) => boolean;
    startLabel?: string;
    stopLabel?: string;
  };

  /** Build the simulation, view and audio. Loaded lazily so plants are code-split. */
  create?: (ctx: BenchContext) => Promise<PlantInstance>;
}

export const CATEGORY_LABELS: Record<PlantCategory, string> = {
  graphite: 'Graphite-moderated, water-cooled',
  'pressurised-water': 'Pressurised water reactors',
  'boiling-water': 'Boiling water reactors',
  'heavy-water': 'Heavy water reactors',
  test: 'Test rigs',
};
