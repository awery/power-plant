// `npm run sim:report -- scripts/history.report.ts`: 25 and 26 April 1986 on the bare plant,
// stage by stage, against the record.
//
//   STAGE=a|b|c|d|e|f   run only that stage, or those (d,e,f); default: all, in order
//   KEEP=<dir>          directory where the state at the end of each stage is kept, and read from
//                       when a later stage is run alone
//   FSTEP, ASTEP        in the last stage, the step before the button and after it, s (0.5 and 0.05)
//   FROM=<file>         a reference core to start from in place of the saved plant at full power: the plant
//                       is set up round it and given ten minutes to settle (stage s)
import './tune';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { stateData } from '../test/support/reference';

/** The plant's clock starts at 01:06 on 25 April, when the reduction began. Times below are hours since midnight of the 25th. */
const START = 1 + 6 / 60;
const at = (hours: number, minutes = 0, seconds = 0): number => (hours + minutes / 60 + seconds / 3600 - START) * 3600;
const clock = (t: number): string => {
  const s = Math.round(t + START * 3600);
  const day = s >= 86400 ? 26 : 25;
  const r = s % 86400;
  return `${day} ${String(Math.floor(r / 3600)).padStart(2, '0')}:${String(Math.floor((r % 3600) / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
};
const f = (v: number | undefined, d = 1): string => (v ?? NaN).toFixed(d);

// LOG=<file>: every line is also appended to that file as it is written (the test runner shows them only when a stage ends)
if (process.env.LOG) {
  const plain = console.log.bind(console);
  console.log = (...args: unknown[]) => {
    appendFileSync(process.env.LOG!, args.join(' ') + '\n');
    plain(...args);
  };
}

const keep = process.env.KEEP ?? '';
const only = process.env.STAGE ?? '';
const EVERY = Number(process.env.EVERY ?? 0);
const BRIEF = !!process.env.BRIEF;

function line(sim: RbmkSim): string {
  const o = sim.outputs;
  const t = (kgs: number | undefined): string => f((kgs ?? NaN) * 3.6, 0);
  if (BRIEF)
    return (
      `${clock(sim.time)} ${f(o.neutronPower! * 3200, 0).padStart(5)} MW (set ${f(o.setpoint! * 3200, 0)}) rho ${f(o.reactivity, 3)} margin ${f(o.margin, 1).padStart(5)} xe ${f(o.rhoXenon, 2)} steam ${f(o.rhoSteam, 2)} first ${f(o.scramFirst, 2)} tb ${f(o.axialOffset! * 100, 0)}% pk ${f(o.peaking, 2)} ` +
      `AR ${f(o.regulatorAt, 2)} man ${f(o.manualRods, 1)} | p ${f(o.drumPressure1! / 98066.5, 1)}/${f(o.drumPressure2! / 98066.5, 1)} lvl ${f(o.level1! * 1000, 0)}/${f(o.level2! * 1000, 0)} feed ${t(o.feed1)}/${t(o.feed2)} stm ${t(o.steamFlow)} byp ${t(o.bypassFlow)} ` +
      `flow ${f((o.flow1! + o.flow2!) * 3.6 / 1000, 1)} in ${f(o.inletT1, 1)}/${f(o.inletT2, 1)} sub ${f(o.subcooling1, 1)}/${f(o.subcooling2, 1)} void ${f(o.voidSeen! * 100, 1)}% TG8 ${f(o.tg8Output! / 1e6, 0)} MW ${f(o.tg8Rpm, 0)} v${f(o.tg8Valve, 3)} x${f(o.warp, 0)}`
    );
  return (
    `${clock(sim.time)}  ${f(o.neutronPower! * 3200, 0).padStart(5)} MW (set ${f(o.setpoint! * 3200, 0)})  margin ${f(o.margin, 1).padStart(5)}  xenon ${f(o.rhoXenon, 2)} (${f(o.xenon! * 100, 0)} % ${f(o.xenonTrend! * 100, 1)}/h)  ` +
    `rods ${f(o.rhoRods, 2)} steam ${f(o.rhoSteam, 2)} fuel ${f(o.rhoFuel, 2)} graph ${f(o.rhoGraphite, 2)}  first ${f(o.scramFirst, 2)}  top-bottom ${f(o.axialOffset! * 100, 0)} % peak x${f(o.peaking, 2)}  ` +
    `drums ${f(o.drumPressure1! / 1e6, 2)} level ${f(o.level1! * 1000, 0)}/${f(o.level2! * 1000, 0)} steam ${f(o.steamFlow! * 3.6, 0)} feed ${f(o.feedFlow! * 3.6, 0)} flow ${f(o.coreFlow! * 3.6, 0)} inlet ${f(o.inletT1, 1)}  TG ${f(o.tg7Output! / 1e6, 0)}+${f(o.tg8Output! / 1e6, 0)}  x${f(o.warp, 0)}`
  );
}


/** Run to a time on the plant's clock, doing `each` before every step; a line every `every` seconds. */
function runTo(sim: RbmkSim, until: number, every: number, each?: (t: number) => void, step = 60): void {
  let next = sim.time;
  while (sim.time < until - 1e-6) {
    each?.(sim.time);
    sim.step(Math.min(step, until - sim.time));
    for (const e of sim.drainEvents()) if (e.kind === 'message') console.log(`${clock(sim.time)}  ** ${e.text}`);
    if (sim.time >= next) {
      console.log(line(sim));
      next = sim.time + every;
    }
  }
}

/**
 * Feedwater to each half as the record has it, t/h (left, right), from the DREG printout as
 * reproduced in the research notes: the operators were working the valves by hand.
 */
const FEED_RECORD: [number, number, number][] = [
  [at(25, 0, 11), 144, 112],
  [at(25, 3, 0), 192, 392],
  [at(25, 5, 30), 250, 400],
  [at(25, 6, 14), 1232, 1152],
  [at(25, 6, 53), 1392, 936],
  [at(25, 8, 9), 1000, 464],
  [at(25, 9, 3), 104, 104],
  [at(25, 12, 0), 120, 90],
  [at(25, 18, 49), 200, 120],
  [at(25, 19, 21), 640, 560],
  [at(25, 21, 3), 714, 576],
  [at(25, 21, 27), 818, 720],
  [at(25, 21, 50), 818, 720],
  [at(25, 22, 24), 416, 320],
  [at(25, 22, 34), 256, 144],
  [at(25, 23, 4), 156, 73],
  [at(25, 23, 30), 138, 105],
];

/** A hand on each feed valve, turning it until the flow is the one wanted: returns what to call before each step. */
function feedByHand(sim: RbmkSim, record: [number, number, number][]): (t: number) => void {
  let last = -1;
  return (t) => {
    if (last < 0) last = t;
    const dt = Math.min(2, t - last);
    last = t;
    let i = 0;
    while (i < record.length - 1 && record[i + 1]![0] <= t) i++;
    const a = record[i]!;
    const b = record[Math.min(i + 1, record.length - 1)]!;
    const f = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 0;
    for (let side = 0; side < 2; side++) {
      const wanted = (a[side + 1]! + (b[side + 1]! - a[side + 1]!) * f) / 3.6;
      const flow = sim.outputs[`feed${side + 1}`]!;
      const id = `feedValve${side + 1}`;
      // the valve passes some 1,100 kg/s wide open
      sim.setInput(id, Math.min(1, Math.max(0, sim.inputs[id]! + (0.5 * dt * (wanted - flow)) / 1100)));
    }
  };
}

function axial(sim: RbmkSim): number[] {
  const core = sim.core;
  const nz = core.fission.length / core.fuelCount;
  const layer = new Array<number>(nz).fill(0);
  for (let f = 0; f < core.fuelCount; f++) for (let k = 0; k < nz; k++) layer[k]! += core.fission[f * nz + k]!;
  const mean = layer.reduce((x, y) => x + y, 0) / nz;
  return layer.map((v) => v / mean);
}

/** The state of the core as the record describes it for 01:22:30. */
function state(sim: RbmkSim): string {
  const o = sim.outputs;
  const rods = sim.core.rods;
  let top = 0;
  let length = 0;
  let deep = 0;
  let fromAbove = 0;
  let short = 0;
  for (let r = 0; r < rods.count; r++) {
    if (rods.travel(r) < 6) {
      if (rods.position[r]! > 0.01) short++;
      continue;
    }
    fromAbove++;
    if (rods.position[r]! < 0.01) top++;
    if (rods.position[r]! >= 1) deep++;
    length += rods.position[r]!;
  }
  return (
    `${f(o.neutronPower! * 3200, 0)} MW, margin ${f(o.margin, 1)}; of ${fromAbove} rods from above ${top} at the top, ${deep} in 1 m or more, ${f(length, 1)} m in all (record: 141, 19, about 35 m); shortened rods in ${short} of 24; ` +
    `AZ-5 first 1.25 m ${f(o.scramFirst, 2)} beta; power bottom to top ${axial(sim).map((v) => v.toFixed(2)).join(' ')}; ` +
    `xenon ${f(o.rhoXenon, 2)} steam ${f(o.rhoSteam, 2)} void ${f(o.voidSeen! * 100, 1)} % subcooling ${f(o.subcooling1, 1)}/${f(o.subcooling2, 1)} flow ${f(((o.flow1! + o.flow2!) * 3.6) / 1000, 1)} kt/h`
  );
}

/** A line for the last seconds. */
function fast(sim: RbmkSim): string {
  const o = sim.outputs;
  const core = sim.core;
  let hottest = 0;
  for (const bank of core.banks) for (let i = 0; i < bank.fuelT.length; i++) if (bank.fuelT[i]! > hottest) hottest = bank.fuelT[i]!;
  let rodsAt = 0;
  let n = 0;
  for (let r = 0; r < core.rods.count; r++)
    if (core.rods.scrams(r)) {
      rodsAt += core.rods.position[r]!;
      n++;
    }
  const a = axial(sim);
  return (
    `${f(o.neutronPower! * 3200, 0).padStart(8)} MW rho ${f(o.reactivity, 3)} rate ${f(core.kinetics.rate, 2)}/s rods ${f(rodsAt / n, 2)} m steam ${f(o.rhoSteam, 2)} fuel ${f(o.rhoFuel, 2)} void ${f(o.voidSeen! * 100, 1)}% hottest fuel ${f(hottest, 0)} C ` +
    `p ${f(o.drumPressure1! / 98066.5, 1)}/${f(o.drumPressure2! / 98066.5, 1)} flow ${f(((o.flow1! + o.flow2!) * 3.6) / 1000, 1)} pk ${f(o.peaking, 2)} bottom ${f((a[0]! + a[1]! + a[2]! + a[3]!) / 4, 2)} top ${f((a[10]! + a[11]! + a[12]! + a[13]!) / 4, 2)} ` +
    `| ${f(o.fuelEnthalpy, 0)} cal/g broken ${f(o.brokenFuel! * 100, 1)}% scattered ${f(o.scatteredFuel! * 100, 1)}% tubes ${f(o.burstTubes, 0)} space ${f(o.spacePressure! / 98066.5, 2)} kgf/cm2${o.plateLifted ? ' LIFTED' : ''}`
  );
}

/** Things done at set times: returns what to call before each step. */
function timeline(sim: RbmkSim, events: [number, () => unknown][]): (t: number) => void {
  let next = 0;
  events.sort((a, b) => a[0] - b[0]);
  return (t) => {
    while (next < events.length && t >= events[next]![0] - 1e-6) {
      console.log(`${clock(sim.time)}  -- step ${next + 1}`);
      events[next]![1]();
      next++;
    }
  };
}

const ramp = (sim: RbmkSim, t0: number, t1: number, from: number, to: number) => (t: number) => sim.setInput('demand', from + (to - from) * Math.min(1, Math.max(0, (t - t0) / (t1 - t0))));

interface Stage {
  id: string;
  title: string;
  run: (sim: RbmkSim) => void;
}

const STAGES: Stage[] = [
  {
    id: 's',
    title: 'the plant settling round a reference core',
    run: (sim) => {
      if (!process.env.FROM) return;
      sim.timeLapse = 1;
      runTo(sim, 600, 120, undefined, 1);
      sim.restartClock();
    },
  },
  {
    id: 'a',
    title: '25 April 01:06 to 03:47: down to 1,600 MW (record: margin 31 at the start, under 26 by about 03:00)',
    run: (sim) => {
      sim.setInput('liveMargin', 0);
      sim.timeLapse = 600;
      runTo(sim, at(3, 47), 900, ramp(sim, at(1, 6), at(3, 47), 1, 0.5));
    },
  },
  {
    id: 'b',
    title: '03:47 to 23:10: held at 1,600 MW (record: margin 13.2 at 07:10, 16.8 at 15:20, 26 at 23:10; turbine 7 off at 13:05)',
    run: (sim) => {
      sim.timeLapse = 600;
      runTo(sim, at(13, 5), 1800, undefined, 300);
      // turbine 7 off the grid; the pumps regrouped so that 13, 14, 23 and 24 hang on generator 8 and 12 and 22 stand by
      sim.timeLapse = 1;
      sim.setInput('mcp14', 1);
      sim.setInput('mcp24', 1);
      runTo(sim, sim.time + 60, 30, undefined, 1);
      sim.setInput('mcp12', 0);
      sim.setInput('mcp22', 0);
      runTo(sim, sim.time + 120, 60, undefined, 1);
      sim.setInput('tg7Stop', 0);
      runTo(sim, sim.time + 300, 60, undefined, 1);
      sim.timeLapse = 600;
      runTo(sim, at(23, 10), 1800, undefined, 300);
    },
  },
  {
    id: 'c',
    title: '23:10 to 00:28: down to 500 MW (record: 720 MW at 00:05)',
    run: (sim) => {
      // the -600 mm drum level protection was never switched in that night: it stayed at -1100 mm
      sim.setInput('keyLowLevel', 0);
      sim.timeLapse = 60;
      // experiment: a core that has this much less reactivity (in beta) by the end of the reduction
      const extra = Number(process.env.EXTRA ?? 0);
      const scale0 = sim.core.kinetics.productionScale;
      const poorer = (t: number): void => {
        const share = Math.min(1, Math.max(0, (t - at(23, 10)) / (at(24, 28) - at(23, 10))));
        sim.core.kinetics.productionScale = scale0 * (1 - extra * 0.0048 * share);
      };
      const down1 = ramp(sim, at(23, 10), at(24, 5), 0.5, 720 / 3200);
      runTo(sim, at(24, 5), 300, (t) => (poorer(t), down1(t)), 60);
      // two feed pumps are plenty from here: those on generator 8's sections stay
      sim.setInput('fp1', 0);
      sim.setInput('fp2', 0);
      const down2 = ramp(sim, at(24, 5), at(24, 28), 720 / 3200, 500 / 3200);
      runTo(sim, at(24, 28), 300, (t) => (poorer(t), down2(t)), 60);
    },
  },
  {
    id: 'd',
    title: '00:28 to 01:00: the power is lost at the change of regulators (to 30 MW), then raised to 200 MW',
    run: (sim) => {
      sim.timeLapse = 1;
      const KGF = 98066.5;
      const load = Number(process.env.LOAD ?? 0.08);
      const dump = Number(process.env.DUMP ?? 70);
      const events = timeline(sim, [
        // the automatic regulator takes over out of balance with the power: its setpoint stands far below it
        [at(24, 28), () => sim.setInput('regulator', 2)],
        // the turbine is kept on the grid at a small load; the steam pressure has to give
        // (what it does not take goes to the condensers: the bypass holds the pressure from here on)
        [at(24, 28), () => (sim.setInput('tg8Pressure', 0), sim.setInput('tg8Load', load), sim.setInput('bypassSet', dump * KGF))],
        // the drum levels ran low from here on (alarms at 00:34:03, 00:43:37, 00:52:27, 01:00:04; -505 and -168 mm on record at 01:00:11)
        [at(24, 31), () => (sim.setInput('levelSet1', -0.5), sim.setInput('levelSet2', -0.17))],
        [at(24, 36, 24), () => sim.setInput('lowPressureTrip', 50 * KGF)],
        // generator 8 off the grid for vibration measurements, idling; surplus steam to the condenser by hand
        [at(24, 41), () => sim.setInput('tg8Breaker', 0)],
        [at(24, 43, 27), () => sim.setInput('bypassTurbines', 1)],
      ]);
      // its setpoint runs down, quickly at first, and the power after it
      const fall1 = ramp(sim, at(24, 28), at(24, 28, 40), 500 / 3200, 200 / 3200);
      const fall2 = ramp(sim, at(24, 28, 40), at(24, 30, 40), 200 / 3200, 30 / 3200);
      const raise = ramp(sim, at(24, 33), at(24, 58), 30 / 3200, 200 / 3200);
      runTo(sim, at(25, 0), EVERY || 30, (t) => (events(t), t < at(24, 28, 40) ? fall1(t) : t < at(24, 33) ? fall2(t) : raise(t)), 1);
    },
  },
  {
    id: 'e',
    title: '01:00 to 01:23:04: eight pumps, the feedwater by hand, the last of the rods',
    run: (sim) => {
      sim.timeLapse = 1;
      const KGF = 98066.5;
      const feed = feedByHand(sim, FEED_RECORD);
      const events = timeline(sim, [
        [at(25, 0), () => (sim.setInput('feedAuto1', 0), sim.setInput('feedAuto2', 0))],
        [at(25, 3), () => sim.setInput('mcp12', 1)],
        [at(25, 7), () => sim.setInput('mcp22', 1)],
        // generator 8 back on the grid at a small load, its sections with it
        [at(25, 16), () => (sim.setInput('tg8Breaker', 1), sim.setInput('tg8Pressure', 0), sim.setInput('tg8Load', Number(process.env.LOAD2 ?? 0.05)))],
        [at(25, 16, 20), () => (sim.setInput('src8RA', 0), sim.setInput('src8RB', 0))],
        // the steam dump to the condensers closed
        [at(25, 19, 58), () => (sim.setInput('bypassAuto', 0), sim.setInput('bypassManual', 0))],
        [at(25, 22), () => process.env.HANDSOFF && sim.setInput('assist', 0)],
        [at(25, 22, 30), () => console.log(`${clock(sim.time)}  == state at 01:22:30: ${state(sim)}`)],
        [at(25, 23), () => sim.setInput('transfer8', 0)],
      ]);
      runTo(sim, at(25, 23, 4), EVERY || 20, (t) => (events(t), feed(t)), 1);
      console.log(`${clock(sim.time)}  == state at 01:23:04: ${state(sim)}`);
    },
  },
  {
    id: 'f',
    title: '01:23:04 to the end: the rundown, and AZ-5 at 01:23:40',
    run: (sim) => {
      sim.timeLapse = 1;
      const feed = feedByHand(sim, FEED_RECORD);
      // PRESS=<s>: the button that many seconds after 01:23:04 instead of 36 (what the trip on the loss of both turbines would have done: 0)
      const pressed = at(25, 23, 4) + Number(process.env.PRESS ?? 36);
      const events = timeline(sim, [
        // stop valves of turbine 8 closed; the generator, off the grid, is left with its own sections and four pumps
        [at(25, 23, 4), () => (sim.setInput('tg8Stop', 0), sim.setInput('tg8Breaker', 0))],
        [pressed, () => (console.log(`${clock(sim.time)}  == state at 01:23:40: ${state(sim)}`), sim.trigger('az5'))],
      ]);
      runTo(sim, pressed, 4, (t) => (events(t), feed(t)), Number(process.env.FSTEP ?? 0.5));
      const until = pressed + Number(process.env.AFTER ?? 20);
      let next = sim.time;
      while (sim.time < until) {
        events(sim.time);
        sim.step(Number(process.env.ASTEP ?? 0.05));
        for (const e of sim.drainEvents()) if (e.kind === 'message') console.log(`${clock(sim.time)}  ** ${e.text}`);
        if (sim.time >= next) {
          console.log(`+${(sim.time - pressed).toFixed(2)} s  ${fast(sim)}`);
          next = sim.time + (sim.core.kinetics.rate > 2 ? 0.02 : 0.25);
        }
        if (sim.outputs.destroyed) {
          const d = sim.damage;
          console.log(`destroyed ${(d.destroyedAt - pressed).toFixed(2)} s after AZ-5 (plate lifted at ${(d.liftedAt - pressed).toFixed(2)} s): peak power ${(d.peakPower / 1e9).toFixed(1)} GW, ${(d.burstEnergy / 1e9).toFixed(1)} GJ above full power, peak fuel enthalpy ${d.peakEnthalpy.toFixed(0)} cal/g, ${d.burstTubes} tubes burst`);
          break;
        }
      }
    },
  },
];

let sim: RbmkSim | null = null;
let previous = 'full-power';
for (const stage of STAGES) {
  const from = previous;
  previous = `h86-${stage.id}`;
  if (only && !only.split(',').includes(stage.id)) continue;
  it(`stage ${stage.id}`, () => {
    if (!sim) {
      const file = `${keep}/${from}.bin`;
      const read = (path: string): ArrayBuffer => {
        const bytes = readFileSync(path);
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      };
      const data = from === 'full-power' || (from === 'h86-s' && !existsSync(file)) ? (process.env.FROM ? read(process.env.FROM) : stateData('full-power')) : existsSync(file) ? read(file) : null;
      if (!data) throw new Error(`no state to start stage ${stage.id} from: run the stages before it with KEEP set`);
      sim = new RbmkSim({ start: data });
    }
    console.log(`\n=== ${stage.title}`);
    const t0 = performance.now();
    stage.run(sim);
    console.log(`${line(sim)}\n(${((performance.now() - t0) / 1000).toFixed(0)} s of computing)`);
    if (keep) writeFileSync(`${keep}/h86-${stage.id}.bin`, new Uint8Array(sim.save()));
  }, 1_800_000);
}
