// 25 and 26 April 1986: the scenario's saved chapters against the record, and its last chapter
// played through. The whole night is played when the chapters are made (npm run build:states),
// which fails if a chapter does not go through; here the earlier chapters are judged by the
// plants they left, and only the last minutes are run again.
import { describe, expect, it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { PlantSim, Scenario, SimEvent } from '../src/core/types';
import { AR } from '../src/plants/rbmk/layout';
import { CONTROLS } from '../src/plants/rbmk/spec';
import { CHAPTER_FILES, EPOCH_1986, at, chernobyl1986, whatIfs1986 } from '../src/plants/rbmk/scenarios/chernobyl1986';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { stateData } from './support/reference';

const load = async (file: string): Promise<ArrayBuffer> => stateData(file.replace(/\.bin$/, ''));
const scenario = chernobyl1986(load);
const others = whatIfs1986(load);

/** A plant standing at the opening of a chapter. */
async function opened(sc: Scenario, chapter: number): Promise<RbmkSim> {
  const sim = new RbmkSim({ start: stateData('full-power') });
  await sc.chapters[chapter]!.enter(sim);
  return sim;
}

/** The rods that enter from above: how many stand at the top, and the metres in altogether. */
function rodsFromAbove(sim: RbmkSim): { top: number; deep: number; metres: number; count: number } {
  const rods = sim.core.rods;
  let top = 0;
  let deep = 0;
  let metres = 0;
  let count = 0;
  for (let r = 0; r < rods.count; r++) {
    if (rods.travel(r) < 6) continue;
    count++;
    if (rods.position[r]! < 0.01) top++;
    if (rods.position[r]! >= 1) deep++;
    metres += rods.position[r]!;
  }
  return { top, deep, metres, count };
}

/** Power along the height, bottom to top, against its mean. */
function axial(sim: RbmkSim): number[] {
  const core = sim.core;
  const nz = core.fission.length / core.fuelCount;
  const layer = new Array<number>(nz).fill(0);
  for (let f = 0; f < core.fuelCount; f++) for (let k = 0; k < nz; k++) layer[k]! += core.fission[f * nz + k]!;
  const mean = layer.reduce((x, y) => x + y, 0) / nz;
  return layer.map((v) => v / mean);
}

const MW = 3200;

describe('April 1986: the scenario as written', () => {
  it('has six chapters in order of time, and every control it points at exists', () => {
    expect(scenario.chapters).toHaveLength(6);
    expect(CHAPTER_FILES).toHaveLength(6);
    const known = new Set(CONTROLS.map((c) => c.id));
    for (const sc of [scenario, ...others]) {
      expect(sc.epilogue!.length).toBeGreaterThan(0);
      expect(sc.sources!.length).toBeGreaterThan(0);
      for (const chapter of sc.chapters) {
        expect(chapter.steps.length).toBeGreaterThan(1);
        for (const step of chapter.steps) {
          expect(step.detail, step.text).toBeTruthy();
          expect(step.auto, step.text).toBeTypeOf('function');
          for (const id of step.controls ?? []) expect(known.has(id), `${step.text}: ${id}`).toBe(true);
        }
      }
    }
    expect(at(25, 1, 6)).toBe(0);
    expect(at(26, 1, 23, 40)).toBe(24 * 3600 + 17 * 60 + 40);
    expect(new Date(EPOCH_1986 + at(26, 1, 23, 40) * 1000).toISOString()).toBe('1986-04-26T01:23:40.000Z');
  });
});

describe('April 1986: the plants the chapters open from', () => {
  it('were made with the present model, and stand at their times', async () => {
    const opens = [at(25, 1, 6), at(25, 3, 47), at(25, 23, 10), at(26, 0, 28), at(26, 1, 0), at(26, 1, 23, 0)];
    for (let k = 0; k < 6; k++) {
      const sim = await opened(scenario, k);
      expect(sim.report.current, `${CHAPTER_FILES[k]} is out of date: npm run build:states`).toBe(true);
      expect(sim.epoch).toBe(EPOCH_1986);
      // a chapter opens when the one before it has finished its last step: within moments of its time
      // (minutes, where that chapter was played in time-lapse, a minute to the step)
      expect(sim.time).toBeGreaterThanOrEqual(opens[k]!);
      expect(sim.time).toBeLessThan(opens[k]! + 180);
      expect(sim.outputs.scram, `chapter ${k + 1}`).toBe(0);
      expect(sim.outputs.destroyed).toBe(0);
      // the unit as built, with the margin as its computer gave it
      for (const id of ['modRods', 'modFast', 'modShort', 'liveMargin']) expect(sim.inputs[id]).toBe(0);
    }
  });

  it('stand near the record where the record has figures', async () => {
    // 01:06: full power, margin 31
    let sim = await opened(scenario, 0);
    expect(sim.outputs.neutronPower! * MW).toBeGreaterThan(3150);
    expect(Math.abs(sim.outputs.margin! - 31)).toBeLessThan(2);
    // 03:47: 1,600 MW
    sim = await opened(scenario, 1);
    expect(Math.abs(sim.outputs.neutronPower! * MW - 1600)).toBeLessThan(40);
    expect(sim.outputs.margin!).toBeLessThan(26);
    // 23:10: still 1,600 MW, one turbine, the pumps regrouped, the margin well back from its low of the morning
    sim = await opened(scenario, 2);
    expect(Math.abs(sim.outputs.neutronPower! * MW - 1600)).toBeLessThan(40);
    expect(sim.outputs.tg7Output).toBe(0);
    expect(sim.outputs.tg8Output! / 1e6).toBeGreaterThan(450);
    expect(sim.inputs.mcp14).toBe(1);
    expect(sim.inputs.mcp12).toBe(0);
    expect(sim.outputs.margin!).toBeGreaterThan(MARGIN.at2310[0]);
    expect(sim.outputs.margin!).toBeLessThan(MARGIN.at2310[1]);
    // 00:28: about 500 MW, the local regulators still in charge
    sim = await opened(scenario, 3);
    expect(Math.abs(sim.outputs.neutronPower! * MW - 500)).toBeLessThan(40);
    expect(sim.inputs.regulator).toBe(1);
    // 01:00: 200 MW on the automatic regulator, generator 8 idling, most of the manual rods out
    sim = await opened(scenario, 4);
    expect(Math.abs(sim.outputs.neutronPower! * MW - 200)).toBeLessThan(25);
    expect(sim.inputs.regulator).toBe(2);
    expect(sim.outputs.tg8Output).toBe(0);
    expect(sim.outputs.tg8Rpm!).toBeGreaterThan(2900);
    expect(sim.outputs.margin!).toBeLessThan(15);
  });

  it('the last one is the core of 01:23: nearly every rod out, the power spread along the whole height, water close to boiling', async () => {
    const sim = await opened(scenario, 5);
    const o = sim.outputs;
    expect(Math.abs(o.neutronPower! * MW - 200)).toBeLessThan(25);
    // on record: a margin of 6 to 8 rods (1.9 counted with the standard curve for the power along the height),
    // about 141 of 187 rods at the top, some 35 m in altogether, the automatic regulator's rods 1.4 and 1.6 m in
    expect(o.margin!).toBeGreaterThan(MARGIN.at0123[0]);
    expect(o.margin!).toBeLessThan(MARGIN.at0123[1]);
    const rods = rodsFromAbove(sim);
    expect(rods.count).toBe(187);
    expect(rods.top).toBeGreaterThan(130);
    expect(rods.metres).toBeLessThan(50);
    expect(rods.metres).toBeGreaterThan(15);
    // no reactivity to spare: the regulator's rods stand in the upper third of their travel
    const regulator = sim.core.rods.ofKind(AR, 1).map((r) => sim.core.rods.position[r]!);
    const second = sim.core.rods.ofKind(AR, 2).map((r) => sim.core.rods.position[r]!);
    const mean = (v: number[]): number => v.reduce((x, y) => x + y, 0) / v.length;
    // (the figures the README gives for the model's core of 01:23)
    console.log(
      `01:23:04: ${(o.neutronPower! * MW).toFixed(0)} MW, margin ${o.margin!.toFixed(1)} rods; of ${rods.count} rods from above ${rods.top} at the top, ${rods.deep} a metre or more in, ${rods.metres.toFixed(1)} m in altogether; ` +
        `AR-1 ${mean(regulator).toFixed(2)} m, AR-2 ${mean(second).toFixed(2)} m; flow ${(((o.flow1! + o.flow2!) * 3.6) / 1000).toFixed(1)} kt/h, subcooling ${o.subcooling1!.toFixed(1)}/${o.subcooling2!.toFixed(1)} C; ` +
        `first 1.25 m of AZ-5 ${o.scramFirst!.toFixed(2)} beta; power by layer from the bottom ${axial(sim).map((x) => x.toFixed(2)).join(' ')}`,
    );
    expect(Math.max(...regulator)).toBeLessThan(2.6);
    // eight pumps, 56,000 to 58,000 m3/h on record; water entering within a few degrees of boiling (3 C on record)
    for (const n of [11, 12, 13, 14, 21, 22, 23, 24]) expect(sim.inputs[`mcp${n}`]).toBe(1);
    expect(((o.flow1! + o.flow2!) * 3.6) / 1000).toBeGreaterThan(40);
    expect(Math.max(o.subcooling1!, o.subcooling2!)).toBeLessThan(6);
    // the record has two humps along the height with the poisoned middle between them. The model does not make the dip:
    // its power is spread nearly level from end to end, which is as loosely held together
    const a = axial(sim);
    for (let k = 1; k < a.length - 1; k++) {
      expect(a[k]!, `layer ${k}`).toBeGreaterThan(0.8);
      expect(a[k]!, `layer ${k}`).toBeLessThan(1.25);
    }
    // and the protection begins by adding reactivity: more than the delayed neutrons' share
    expect(o.scramFirst!).toBeGreaterThan(1);
  });
});

/** Bounds the model's margin is held to where the record has one (rods). */
const MARGIN = {
  at2310: [14, 30] as [number, number],
  at0123: [2, 9] as [number, number],
};

/** Play a chapter on a bare plant; returns the index of the step it stopped at, or -1. */
function play(sim: PlantSim, sc: Scenario, chapter: number, each?: (sim: PlantSim, events: SimEvent[]) => void): Promise<number> {
  return runChecklistHeadless(sim, sc.chapters[chapter]!, { dt: 0.02, maxDt: 0.02, limit: 300, each });
}

describe('April 1986: the test', () => {
  it(
    'nothing happens for 36 seconds; AZ-5 raises the power, and the reactor is destroyed',
    async () => {
      const sim = await opened(scenario, 5);
      const pressed = at(26, 1, 23, 40);
      let before = { power: 0, scram: 0, trips: 0 };
      let peak = 0;
      let at3 = 0;
      let crossed = 0;
      const said: string[] = [];
      const failed = await play(sim, scenario, 5, (_, events) => {
        const o = sim.outputs;
        for (const e of events) if (e.kind === 'message') said.push(`${(sim.time - pressed).toFixed(2)} s: ${e.text}`);
        if (sim.time < pressed - 0.05) before = { power: o.neutronPower! * MW, scram: o.scram!, trips: Math.max(o['trip.power']!, o['trip.period']!) };
        else if (!o.destroyed) {
          peak = Math.max(peak, o.neutronPower! * MW);
          if (sim.time <= pressed + 3) at3 = o.neutronPower! * MW;
          if (!crossed && o.neutronPower! * MW > 530) crossed = sim.time - pressed;
        }
      });
      const log = said.join('\n');
      const d = sim.damage;
      // (the figures the README gives for the model's last seconds)
      console.log(
        `at the button ${before.power.toFixed(0)} MW; past 530 MW ${crossed.toFixed(2)} s after it, ${(at3 || 0).toFixed(0)} MW after three seconds; plate lifted after ${(d.liftedAt - pressed).toFixed(2)} s, destroyed after ${(d.destroyedAt - pressed).toFixed(2)} s; ` +
          `peak ${(d.peakPower / 1e9).toFixed(0)} GW, ${(d.burstEnergy / 1e9).toFixed(0)} GJ above full power, hottest fuel ${d.peakEnthalpy.toFixed(0)} cal/g, ${d.burstTubes} tubes; rods stopped ${(rodsFromAbove(sim).metres / 187).toFixed(2)} m in on average\n${log}`,
      );
      expect(failed, log).toBe(-1);
      // the rundown itself asked for nobody's intervention: no protection, the power where it was
      expect(before.scram).toBe(0);
      expect(before.trips).toBe(0);
      expect(Math.abs(before.power - 200)).toBeLessThan(40);
      // the button, on the second
      expect(log).toMatch(/AZ-5/);
      // the power goes up through the protection's own setting (530 MW on record, three seconds after the button) ...
      expect(peak).toBeGreaterThan(530);
      // ... and the plant goes the way the record's last lines have it
      const o = sim.outputs;
      expect(o.destroyed).toBe(1);
      expect(o.plateLifted).toBe(1);
      expect(o.burstTubes!).toBeGreaterThan(3);
      expect(sim.core.rods.frozen).toBe(true);
      const took = o.destroyedAt! - pressed;
      expect(took).toBeGreaterThan(2);
      expect(took).toBeLessThan(40);
      expect(scenario.ended!(sim)).toBe(true);
      // the rods were stopped on their way: not at the top, not at the bottom
      const rods = rodsFromAbove(sim);
      expect(rods.metres / rods.count).toBeGreaterThan(0.5);
      expect(rods.metres / rods.count).toBeLessThan(6.5);
    },
    900_000,
  );

  it(
    'with the rods as rebuilt after 1986 the same button shuts the same core down',
    async () => {
      const rebuilt = others.find((s) => s.id === 'whatif-rods')!;
      const sim = await opened(rebuilt, 0);
      expect(sim.inputs.modRods).toBe(1);
      expect(sim.outputs.scramFirst!).toBeLessThan(0);
      let peak = 0;
      const failed = await play(sim, rebuilt, 0, () => (peak = Math.max(peak, sim.outputs.neutronPower! * MW)));
      expect(failed).toBe(-1);
      expect(sim.outputs.destroyed).toBe(0);
      expect(sim.outputs.burstTubes).toBe(0);
      expect(sim.outputs.brokenFuel).toBe(0);
      expect(peak).toBeLessThan(400);
      expect(sim.outputs.neutronPower! * MW).toBeLessThan(32);
      expect(rebuilt.ended!(sim)).toBe(true);
    },
    900_000,
  );

  it(
    'with the trip on the loss of both turbines left in, the protection presses the button itself, and the outcome is the same',
    async () => {
      const trip = others.find((s) => s.id === 'whatif-trip')!;
      const sim = await opened(trip, 0);
      expect(sim.inputs.bypassTurbines).toBe(1);
      const failed = await play(sim, trip, 0);
      expect(failed).toBe(-1);
      expect(sim.inputs.bypassTurbines).toBe(0);
      expect(sim.protection.cause).toMatch(/turbines/i);
      // INSAG-7: the trip "might well have caused the destruction of the reactor at the time of turbine trip"
      expect(sim.outputs.destroyed).toBe(1);
      expect(sim.outputs.destroyedAt! - at(26, 1, 23, 4)).toBeLessThan(30);
      expect(trip.ended!(sim)).toBe(true);
    },
    900_000,
  );

  it(
    'shut down at 00:33 instead of raised, the reactor goes down quietly',
    async () => {
      const early = others.find((s) => s.id === 'whatif-shutdown')!;
      const sim = await opened(early, 0);
      const failed = await runChecklistHeadless(sim, early.chapters[0]!, { dt: 0.25, maxDt: 1, limit: 900 });
      expect(failed).toBe(-1);
      expect(sim.outputs.destroyed).toBe(0);
      expect(sim.outputs.brokenFuel).toBe(0);
      expect(sim.outputs.scram).toBe(1);
      expect(early.ended!(sim)).toBe(true);
    },
    900_000,
  );
});
