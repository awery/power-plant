// `npm run build:states`: find the states the app and the tests start from, which take too long to find at
// page load, and save them under public/rbmk.
//  - reference.bin: the reference core (full power, xenon and graphite in balance, fuel arranged to suit)
//  - full-power.bin: the whole plant round that core, run until it has settled
//  - half-power.bin: that plant taken down to 1,600 MW by its own procedure, and left there until the xenon has settled
//  - 1986-1.bin to 1986-6.bin: the plant at the opening of each chapter of the April 1986 scenario
// Takes an hour or two, most of it the night of April 1986. One of them alone: npm run build:states -- -t "half power". Needed again whenever params.ts or the models change; tests say so.
//   STATES_DIR=<dir>: read and write the states there instead of public/rbmk (with TUNE, see tune.ts: a candidate set of figures tried without touching the app's own states)
import './tune';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import { CHECKLISTS } from '../src/plants/rbmk/checklists';
import { CHAPTER_FILES, EPOCH_1986, chernobyl1986 } from '../src/plants/rbmk/scenarios/chernobyl1986';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { RbmkCore } from '../src/plants/rbmk/sim/core';

const DIR = process.env.STATES_DIR ? pathToFileURL(resolve(process.env.STATES_DIR) + '/') : new URL('../public/rbmk/', import.meta.url);
const WHERE = process.env.STATES_DIR ?? 'public/rbmk';
const file = (name: string): URL => new URL(name, DIR);
const read = (name: string): ArrayBuffer => {
  const bytes = readFileSync(file(name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

it('reference core', () => {
  const core = new RbmkCore();
  core.setRegulatorsNominal();
  const t0 = performance.now();
  let line = 0;
  const r = core.designReference({ trace: (l) => { if (line++ % 10 === 0) console.log(l.slice(0, 150)); } });
  console.log(`reference core in ${((performance.now() - t0) / 1000).toFixed(0)} s: ${r.passes} passes, converged ${r.converged}, k ${r.k.toFixed(6)}, manual rods in ${r.rodsIn.toFixed(1)}`);
  if (!r.converged) throw new Error('the reference core did not settle');
  const data = core.save();
  writeFileSync(file('reference.bin'), new Uint8Array(data));
  console.log(`saved ${WHERE}/reference.bin, ${(data.byteLength / 1024).toFixed(0)} kB`);
});

/** Seconds the plant is run to settle round the reference core. */
const SETTLE = 600;

it('plant at full power', () => {
  const reference = read('reference.bin');
  const sim = new RbmkSim({ reference });
  const said: string[] = [];
  const t0 = performance.now();
  while (sim.time < SETTLE - 1e-6) {
    sim.step(1);
    for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(`${sim.time.toFixed(0)} s: ${e.text}`);
  }
  const o = sim.outputs;
  console.log(
    `plant settled in ${((performance.now() - t0) / 1000).toFixed(0)} s: ${(o.power! / 1e6).toFixed(0)} MW, steam ${(o.steamFlow! * 3.6).toFixed(0)} t/h, feed ${(o.feedFlow! * 3.6).toFixed(0)} t/h, ` +
      `gross ${(o.gross! / 1e6).toFixed(0)} MW, drums ${(o.drumPressure1! / 1e6).toFixed(2)} MPa, level ${(o.level1! * 1000).toFixed(0)} mm, margin ${o.margin!.toFixed(1)} rods`,
  );
  if (said.length) throw new Error(`the plant did not settle quietly:\n${said.join('\n')}`);
  if (o.scram || Math.abs(o.neutronPower! - 1) > 0.01) throw new Error('the plant is not at full power');
  // the app's clock starts from here
  sim.restartClock();
  const data = sim.save();
  writeFileSync(file('full-power.bin'), new Uint8Array(data));
  console.log(`saved ${WHERE}/full-power.bin, ${(data.byteLength / 1024).toFixed(0)} kB`);
});

/** Hours at half power before the xenon counts as settled (its peak comes after three, and it is back within a few percent after a day and a half). */
const HALF_POWER_HOURS = 36;

it('plant at half power', async () => {
  const start = read('full-power.bin');
  const sim = new RbmkSim({ start });
  const said: string[] = [];
  const t0 = performance.now();
  const report = (): string => {
    const o = sim.outputs;
    return `${(sim.time / 3600).toFixed(2).padStart(6)} h  ${(o.neutronPower! * 100).toFixed(1)} %  margin ${o.margin!.toFixed(1)} rods  xenon ${o.rhoXenon!.toFixed(2)} beta (${(o.xenon! * 100).toFixed(1)} %, ${(o.xenonTrend! * 100).toFixed(2)} %/h)  graphite ${o.rhoGraphite!.toFixed(2)}  top-bottom ${(o.axialOffset! * 100).toFixed(1)} %  peak x${o.peaking!.toFixed(2)}  x${o.warp!.toFixed(0)}`;
  };
  const listen = (): void => {
    for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(`${(sim.time / 3600).toFixed(2)} h: ${e.text}`);
  };
  // down, and through the xenon's peak, as the procedure has it
  const list = CHECKLISTS.find((c) => c.id === 'half-power')!;
  let next = 0;
  const failed = await runChecklistHeadless(sim, list, {
    dt: 0.5,
    maxDt: 300,
    each: () => {
      if (sim.time >= next) {
        if (process.env.LOG) appendFileSync(process.env.LOG, report() + '\n');
        console.log(report());
        next = sim.time + 1800;
      }
    },
  });
  if (failed >= 0) throw new Error(`the reduction to half power stopped at step ${failed + 1}: ${list.steps[failed]!.text}\n${report()}`);
  console.log(`through the xenon's peak: ${report()}`);
  // and on, until the xenon has settled
  sim.timeLapse = 600;
  while (sim.time < HALF_POWER_HOURS * 3600) {
    sim.step(300);
    listen();
    if (sim.protection.scram) throw new Error(`AZ-5 at ${(sim.time / 3600).toFixed(2)} h: ${sim.protection.cause}`);
    if (sim.time >= next) {
      if (process.env.LOG) appendFileSync(process.env.LOG, report() + '\n');
      console.log(report());
      next = sim.time + 3600;
    }
  }
  sim.timeLapse = 1;
  for (let i = 0; i < 60; i++) sim.step(1);
  listen();
  console.log(`plant at half power in ${((performance.now() - t0) / 1000).toFixed(0)} s: ${report()}`);
  const trouble = said.filter((t) => /AZ-|tripped|dead|Safety/.test(t));
  if (trouble.length) throw new Error(`the plant did not get there quietly:\n${trouble.join('\n')}`);
  if (Math.abs(sim.outputs.neutronPower! - 0.5) > 0.01) throw new Error('the plant is not at half power');
  if (Math.abs(sim.outputs.xenonTrend!) > 0.008) throw new Error('the xenon has not settled');
  sim.restartClock();
  const data = sim.save();
  writeFileSync(file('half-power.bin'), new Uint8Array(data));
  console.log(`saved ${WHERE}/half-power.bin, ${(data.byteLength / 1024).toFixed(0)} kB`);
}, 5_400_000);

// ---------------------------------------------------------------------------------------------
// 25 and 26 April 1986: the plant at the opening of each chapter of the scenario, found by playing
// the scenario itself from full power. About an hour of computing.
//   LOG=<file>: the lines below are also appended to that file as they come (the runner shows them only at the end)

it(
  'April 1986',
  async () => {
    const log = (text: string): void => {
      if (process.env.LOG) appendFileSync(process.env.LOG, text + '\n');
      console.log(text);
    };
    const sim = new RbmkSim({ start: read('full-power.bin') });
    sim.epoch = EPOCH_1986;
    sim.setInput('liveMargin', 0);
    const clock = (): string => new Date(EPOCH_1986 + sim.time * 1000).toISOString().slice(8, 19).replace('T', ' ');
    const report = (): string => {
      const o = sim.outputs;
      return (
        `${clock()}  ${(o.neutronPower! * 3200).toFixed(0).padStart(5)} MW  margin ${o.margin!.toFixed(1).padStart(5)}  manual rods in ${o.manualRods!.toFixed(1)}  xenon ${o.rhoXenon!.toFixed(2)}  AZ-5 first ${o.scramFirst!.toFixed(2)}  ` +
        `top-bottom ${(o.axialOffset! * 100).toFixed(0)} %  drums ${(o.drumPressure1! / 98066.5).toFixed(1)} kgf/cm2 ${(o.level1! * 1000).toFixed(0)}/${(o.level2! * 1000).toFixed(0)} mm  feed ${(o.feed1! * 3.6).toFixed(0)}/${(o.feed2! * 3.6).toFixed(0)} t/h  ` +
        `flow ${(((o.flow1! + o.flow2!) * 3.6) / 1000).toFixed(1)} kt/h  subcooling ${o.subcooling1!.toFixed(1)}/${o.subcooling2!.toFixed(1)}  x${o.warp!.toFixed(0)}`
      );
    };
    const scenario = chernobyl1986(async () => {
      throw new Error('the chapters are being made: none can be entered');
    });
    const t0 = performance.now();
    for (let k = 0; k < scenario.chapters.length; k++) {
      const chapter = scenario.chapters[k]!;
      const name = CHAPTER_FILES[k]!;
      const data = sim.save();
      writeFileSync(file(name), new Uint8Array(data));
      log(`\n=== ${chapter.opens}: ${chapter.title} (saved ${WHERE}/${name}, ${(data.byteLength / 1024).toFixed(0)} kB)\n${report()}`);
      let next = sim.time;
      const failed = await runChecklistHeadless(sim, chapter, {
        // steps of a minute in time-lapse, of a tenth of a second at the true rate
        dt: 0.1,
        maxDt: 60,
        each: (_, events) => {
          for (const e of events) if (e.kind === 'message') log(`${clock()}  ** ${e.text}`);
          const pace = sim.outputs.warp! > 4 ? 1800 : k < 5 ? 60 : 2;
          if (sim.time >= next) {
            log(report());
            next = sim.time + pace;
          }
        },
      });
      log(`${report()}\n(${((performance.now() - t0) / 1000).toFixed(0)} s of computing so far)`);
      const last = k === scenario.chapters.length - 1;
      if (failed >= 0) throw new Error(`chapter ${k + 1} stopped at step ${failed + 1}: ${chapter.steps[failed]!.text}`);
      if (!last && sim.protection.scram) throw new Error(`AZ-5 in chapter ${k + 1}: ${sim.protection.cause}`);
    }
    if (!scenario.ended!(sim)) throw new Error('the scenario did not reach its end');
  },
  10_800_000,
);
