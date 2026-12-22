// The link between the page and a simulation on a thread of its own, tried without the thread:
// the two ends are joined by queues, and every message is copied as a real one would be.
import { beforeAll, describe, expect, it } from 'vitest';
import { PagedRbmk } from '../src/plants/rbmk/paged';
import { RemoteRbmk } from '../src/plants/rbmk/remote';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { SimHost } from '../src/plants/shared/remote/host';
import type { FromSim, ToSim } from '../src/plants/shared/remote/protocol';
import { fullPowerData, referenceData } from './support/reference';

class Link {
  readonly toPage: FromSim[] = [];
  readonly turns: (() => void)[] = [];
  readonly host = new SimHost<RbmkSim>({
    make: (states, initial) => new RbmkSim(states, initial),
    post: (m) => this.toPage.push(structuredClone(m)),
    soon: (turn) => this.turns.push(turn),
  });
  readonly page = new RemoteRbmk((m: ToSim) => this.host.receive(structuredClone(m)));

  /** Let the simulation's side take its turns. */
  work(): void {
    while (this.turns.length) this.turns.shift()!();
  }

  /** Hand the page what has been sent to it. */
  deliver(): void {
    while (this.toPage.length) this.page.receive(this.toPage.shift()!);
  }

  /** Run the page's clock: frames of 1/60 s. */
  run(seconds: number, scale = 1): number {
    let covered = 0;
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      covered += this.page.step(scale / 60, 9, scale);
      this.work();
      this.deliver();
    }
    return covered;
  }

  get sim(): RbmkSim {
    return this.host.sim!;
  }
}

let link: Link;

beforeAll(async () => {
  link = new Link();
  link.page.init({ 'full-power': referenceData() }, 'full-power');
  link.work();
  link.deliver();
  await link.page.ready;
}, 240_000);

describe('RBMK run from afar', () => {
  it('shows the plant as it was made', () => {
    const { page, sim } = link;
    expect(page.initialCondition).toBe('full-power');
    expect(Object.keys(page.outputs).length).toBe(Object.keys(sim.outputs).length);
    expect(page.outputs.power).toBeCloseTo(sim.outputs.power!, 3);
    expect(page.inputs).toEqual(sim.inputs);
    expect(page.picture.thermalPower).toBeGreaterThan(3000e6);
    for (let r = 0; r < page.rods.count; r++) expect(page.rods.position[r]).toBeCloseTo(sim.core.rods.position[r]!, 5);
    // the same core seen from both ends
    expect(page.layout.fuel.length).toBe(sim.core.fuelCount);
    expect(Array.from(page.rods.kind)).toEqual(Array.from(sim.core.rods.kind));
    expect(page.picture.channelPower[100]).toBeCloseTo(sim.core.channelPower[100]!, -1);
  });

  it('keeps the plant’s clock to the page’s, in whole steps', () => {
    const { page, sim } = link;
    const before = sim.time;
    const covered = link.run(2);
    expect(sim.time - before).toBeGreaterThan(1.9);
    expect(sim.time - before).toBeLessThan(2.01);
    // what the page was told adds up to what was done, less what it keeps in hand
    expect(covered).toBeGreaterThan(1.85);
    expect(covered).toBeLessThanOrEqual(2 + 1e-9);
    expect(page.time).toBeCloseTo(sim.time, 9);
    expect(page.outputs.power).toBeCloseTo(sim.outputs.power!, 3);
    // a step is taken every third frame, not every frame
    expect((sim.time - before) / 0.05).toBeCloseTo(Math.round((sim.time - before) / 0.05), 6);
  });

  it('holds an input changed on the page until the simulation has answered for it', () => {
    const { page, sim } = link;
    // a frame is on its way that knows nothing of the change
    page.step(0.1, 9, 1);
    link.work();
    expect(link.toPage.length).toBeGreaterThan(0);
    page.setInput('demand', 0.9);
    expect(sim.inputs.demand).toBeCloseTo(0.9, 9);
    link.deliver();
    expect(page.inputs.demand).toBeCloseTo(0.9, 9);
    link.work();
    link.deliver();
    expect(page.inputs.demand).toBeCloseTo(0.9, 9);
    page.setInput('demand', 1);
    link.run(0.2);
    expect(page.inputs.demand).toBeCloseTo(1, 9);
  });

  it('passes on commands, and shows what came of them', () => {
    const { page, sim } = link;
    page.command('pickRod', [5, 0]);
    page.command('pickRod', [9, 1]);
    link.work();
    link.deliver();
    expect(sim.core.rods.selected[5]).toBe(1);
    expect(Array.from(page.rods.selected).reduce((a, b) => a + b, 0)).toBe(2);
    expect(page.rods.selected[9]).toBe(1);
    page.command('clearPicked');
    link.work();
    link.deliver();
    expect(Array.from(page.rods.selected).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('saves on request, and what is saved can be loaded', async () => {
    const { page, sim } = link;
    const wait = page.saved();
    link.work();
    link.deliver();
    const buffer = await wait;
    const copy = new RbmkSim({ saved: buffer });
    expect(copy.time).toBeCloseTo(sim.time, 9);
    expect(copy.outputs.power).toBeCloseTo(sim.outputs.power!, 0);
  });

  it('lets the simulation have the last word on an input, and passes its messages on', () => {
    const { page, sim } = link;
    page.drainEvents();
    page.trigger('az5');
    link.run(0.5);
    expect(sim.core.rods.scram).toBe(true);
    expect(page.rods.scram).toBe(true);
    expect(page.outputs.scram).toBe(1);
    expect(page.drainEvents().some((e) => e.kind === 'message')).toBe(true);
    // regulators cannot be engaged under the emergency protection: the switch falls back
    page.setInput('regulator', 0);
    link.run(0.1);
    page.setInput('regulator', 1);
    expect(page.inputs.regulator).toBe(1);
    link.run(0.2);
    expect(sim.inputs.regulator).toBe(0);
    expect(page.inputs.regulator).toBe(0);
  });

  it('starts again from the initial condition', () => {
    const { page, sim } = link;
    page.reset();
    link.work();
    link.deliver();
    expect(sim.time).toBe(0);
    expect(page.time).toBe(0);
    expect(page.rods.scram).toBe(false);
    expect(page.outputs.scram).toBe(0);
    expect(page.inputs.regulator).toBe(sim.inputs.regulator);
  });

  it('says so when it cannot keep up', () => {
    // sixty times the clock without time-lapse to help: asked for a minute of plant in a second
    const { page, sim } = link;
    sim.timeLapse = 1;
    const before = sim.time;
    let covered = 0;
    for (let i = 0; i < 30; i++) {
      covered += page.step(4 / 60, 9, 4);
      link.work();
      link.deliver();
    }
    // nothing is owed for ever: the debt is let go, and the page is told what was really done
    expect(covered).toBeLessThanOrEqual(sim.time - before + 1e-9);
    expect(sim.time - before).toBeLessThanOrEqual(2 + 1e-6);
  });
});

describe('RBMK run on the page itself', () => {
  it('keeps what a frame asks for until it makes a whole step', () => {
    const sim = new PagedRbmk({ 'full-power': fullPowerData() });
    let told = 0;
    for (let i = 0; i < 120; i++) told += sim.step(1 / 60, 50, 1);
    expect(sim.time).toBeGreaterThan(1.94);
    expect(sim.time).toBeLessThanOrEqual(2 + 1e-9);
    expect(told).toBeCloseTo(2, 6);
    // slow motion: the steps shrink with the clock
    const before = sim.time;
    for (let i = 0; i < 60; i++) sim.step(0.01 / 60, 50, 0.01);
    expect(sim.time - before).toBeGreaterThan(0.009);
    expect(sim.time - before).toBeLessThanOrEqual(0.01 + 1e-9);
  });

  it('lets go of what it cannot compute in the time allowed', () => {
    const sim = new PagedRbmk({ 'full-power': fullPowerData() });
    // four seconds of plant asked of each frame, and next to no time to compute them in
    let told = 0;
    for (let i = 0; i < 10; i++) told += sim.step(4, 0.01, 4);
    expect(sim.time).toBeLessThan(2);
    expect(told).toBeLessThanOrEqual(sim.time + 0.05 + 1e-9);
  });
});
