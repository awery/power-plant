// The faults of the reactor itself (rods, regulators, detectors, one fuel channel), and the
// switches that make the plant other than it was in April 1986: redesigned rods, faster
// protection, shortened rods joining AZ-5, the margin shown live or as the computer printed it.
import { describe, expect, it } from 'vitest';
import { AZ, LAR, RR, USP } from '../src/plants/rbmk/layout';
import { CORE, MARGIN_PRINTOUT, MODIFICATIONS, RODS } from '../src/plants/rbmk/params';
import { FAULT_AT } from '../src/plants/rbmk/faults';
import { LONG, plantAtFullPower, run } from './support/plant';

describe('RBMK faults: rods, regulators and channels', () => {
  it('eight rods stick: they stay where they are on AZ-5, and the shutdown is shallower', () => {
    const sound = plantAtFullPower();
    sound.trigger('az5');
    run(sound, 24);

    const sim = plantAtFullPower();
    sim.setFault('rodsStuck', true);
    run(sim, 1);
    const rods = sim.core.rods;
    const lat = sim.core.layout.lattice;
    const stuck = Array.from(rods.stuck, (v, r) => (v ? r : -1)).filter((r) => r >= 0);
    expect(stuck.length).toBe(FAULT_AT.stuckCount);
    for (const r of stuck) {
      expect([RR, AZ]).toContain(rods.kind[r]);
      expect(Math.hypot(lat.x(rods.column[r]!) - FAULT_AT.stuckAt[0], lat.y(rods.column[r]!) - FAULT_AT.stuckAt[1])).toBeLessThan(1.5);
    }
    const where = stuck.map((r) => rods.position[r]!);
    sim.trigger('az5');
    run(sim, 23);
    stuck.forEach((r, i) => expect(rods.position[r]).toBe(where[i]));
    for (let r = 0; r < rods.count; r++) if (!rods.stuck[r] && rods.scrams(r)) expect(rods.position[r]!).toBeCloseTo(rods.travel(r), 6);
    expect(where.some((p) => p < 0.1)).toBe(true);
    // shut down all the same, by a good deal less
    expect(sim.outputs.neutronPower!).toBeLessThan(0.02);
    expect(sim.outputs.reactivity!).toBeLessThan(-10);
    expect(sim.outputs.reactivity!).toBeGreaterThan(sound.outputs.reactivity! + 1.5);
    // freed, they follow the others in
    sim.setFault('rodsStuck', false);
    run(sim, 19);
    for (const r of stuck) expect(rods.position[r]!).toBeCloseTo(rods.travel(r), 6);
  }, LONG);

  it('the regulator runs away: its rods drive out, and the overpower protection ends it', () => {
    const sim = plantAtFullPower();
    const rods = sim.core.rods;
    const local = rods.ofKind(LAR);
    const before = local.map((r) => rods.position[r]!);
    sim.setFault('regulatorRunaway', true);
    let peak = 0;
    const said = run(sim, 6, (s) => (peak = Math.max(peak, s.outputs.neutronPower!)), 0.1);
    expect(peak).toBeGreaterThan(1.08);
    expect(peak).toBeLessThan(1.5);
    expect(sim.protection.scram).toBe(true);
    expect(said.filter((t) => t.startsWith('AZ-5'))).toEqual(['AZ-5: Power above setpoint']);
    expect(local.some((r, i) => rods.position[r]! !== before[i])).toBe(true);
  }, LONG);

  it('detectors of one zone read low: absorber is pulled out of it, and the power there really rises', () => {
    const sim = plantAtFullPower();
    const rods = sim.core.rods;
    const rod = rods.ofKind(LAR)[FAULT_AT.zone]!;
    const zoneOf = (r: number): number => sim.core.layout.zone[rods.column[r]!]!;
    // absorber standing in the zone: its regulator rod and its manual rods, m of insertion
    const inZone = (): number => {
      let sum = rods.position[rod]!;
      for (const r of rods.ofKind(RR)) if (zoneOf(r) === FAULT_AT.zone) sum += rods.position[r]!;
      return sum;
    };
    const before = { inZone: inZone(), peaking: sim.outputs.peaking! };
    const signals = sim.core.zoneSignals(new Float64Array(12));
    const was = signals[FAULT_AT.zone]!;
    sim.setFault('detectorsFailed', true);
    run(sim, 0.5, undefined, 0.1);
    // what the regulators see: one zone short by about what the detectors have lost
    expect(sim.outputs.zoneError!).toBeGreaterThan(0.8 * (1 - FAULT_AT.zoneReads));
    run(sim, 30);
    // the regulator has pulled its rod, and the hand on the manual rods has pulled some of those to give it its travel back
    expect(before.inZone - inZone()).toBeGreaterThan(0.5);
    sim.core.zoneSignals(signals);
    expect(signals[FAULT_AT.zone]! / was).toBeGreaterThan(1.1);
    expect(sim.outputs.peaking!).toBeGreaterThan(before.peaking + 0.05);
    // the regulators are content again: they see what they wanted to see
    expect(sim.outputs.zoneError!).toBeLessThan(0.1);
    expect(Math.abs(sim.outputs.neutronPower! - 1)).toBeLessThan(0.02);
    expect(sim.protection.scram).toBe(false);

    // with no hand on the manual rods, the regulator's own rod runs out alone
    const alone = plantAtFullPower();
    alone.setInput('assist', 0);
    const start = alone.core.rods.position[rod]!;
    alone.setFault('detectorsFailed', true);
    run(alone, 12);
    expect(start - alone.core.rods.position[rod]!).toBeGreaterThan(0.4);
  }, LONG);

  it('a fuel channel is blocked: one channel in 1,661 dries out, and the main instruments show nothing', () => {
    const sim = plantAtFullPower();
    const core = sim.core;
    const before = { ...sim.outputs };
    const hottest = core.peakChannel;
    const flow = sim.picture.flowIn[hottest]!;
    const sound = core.inletLoss(hottest);
    sim.setFault('channelBlocked', true);
    run(sim, 30);
    const c = sim.blockedChannel;
    expect(c).toBe(hottest);
    const bank = core.banks[core.layout.loop[c]!]!;
    const j = core.layout.bankIndex[c]!;
    expect(sim.picture.flowIn[c]! / flow).toBeLessThan(0.45);
    expect(sim.picture.exitQuality[c]!).toBeGreaterThan(0.6);
    expect(bank.dryoutMargin[j]!).toBeLessThan(1);
    // a state saved now is that of a sound core
    expect(core.inletLoss(c)).toBe(sound);
    expect(Math.abs(sim.outputs.coreFlow! / before.coreFlow! - 1)).toBeLessThan(0.003);
    expect(Math.abs(sim.outputs.neutronPower! - 1)).toBeLessThan(0.012);
    expect(sim.protection.scram).toBe(false);
    sim.setFault('channelBlocked', false);
    run(sim, 15);
    expect(sim.blockedChannel).toBe(-1);
    expect(sim.picture.flowIn[c]! / flow).toBeGreaterThan(0.9);
  }, LONG);
});

describe('RBMK as changed after 1986', () => {
  it('exchanges the rods under a running reactor, and keeps them when a state is loaded', () => {
    const sim = plantAtFullPower();
    const rods = sim.core.rods;
    const bottom = (): number => {
      // water in the lowest 1.25 m of the manual rods' channels, as a share
      let water = 0;
      let cells = 0;
      const layers = rods.water.length / rods.count;
      const low = Math.floor(((CORE.height - RODS.displacer) / 2 / CORE.height) * layers);
      for (const r of rods.ofKind(RR)) {
        if (rods.position[r]! > 0.01) continue;
        for (let k = 0; k < low; k++) {
          water += rods.water[r * layers + k]!;
          cells++;
        }
      }
      return cells ? water / cells : -1;
    };
    const withdrawn = rods.ofKind(RR).filter((r) => rods.position[r]! <= 0.01).length;
    if (withdrawn) expect(bottom()).toBeGreaterThan(0.9);
    sim.setInput('modRods', 1);
    let low = 1;
    let high = 1;
    const said = run(sim, 20, (s) => {
      low = Math.min(low, s.outputs.neutronPower!);
      high = Math.max(high, s.outputs.neutronPower!);
    });
    expect(rods.design.noWaterColumn).toBe(true);
    expect(sim.picture.noWaterColumn).toBe(true);
    if (withdrawn) expect(bottom()).toBeLessThan(0.05);
    expect(said.filter((t) => t.startsWith('AZ-'))).toEqual([]);
    // the power sits differently in the core at once (all that water gone from under the rods, more of it above them):
    // a dip while the regulators catch up, and no protection called for
    expect(low).toBeGreaterThan(0.75);
    expect(high).toBeLessThan(1.07);
    expect(Math.abs(sim.outputs.neutronPower! - 1)).toBeLessThan(0.03);
    // loading a state leaves the plant's make-up alone, and settles the state round it
    sim.reset();
    expect(sim.inputs.modRods).toBe(1);
    expect(rods.design.noWaterColumn).toBe(true);
    expect(run(sim, 10).filter((t) => t.startsWith('AZ-'))).toEqual([]);
    // (ten seconds on, the regulators are still taking up the difference between the rods the state was saved with and these)
    expect(Math.abs(sim.outputs.neutronPower! - 1)).toBeLessThan(0.04);
    sim.setInput('modRods', 0);
    const back = run(sim, 10);
    expect(rods.design.noWaterColumn).toBe(false);
    // the way back is the rougher one: the water returns under the rods, where the power had moved to, and the power
    // falls by a fifth before the regulators have it. (Left to it at full power, their recovery overshoots a minute
    // later and the protection ends it: the console says as much on the switch.)
    expect(back.filter((t) => t.startsWith('AZ-'))).toEqual([]);
    expect(sim.outputs.neutronPower!).toBeGreaterThan(0.7);
    expect(sim.outputs.neutronPower!).toBeLessThan(1.03);
  }, LONG);

  it('drives the rods in faster, the 24 emergency rods fastest, and the shortened rods too if they are told to', () => {
    const slow = plantAtFullPower();
    const fast = plantAtFullPower();
    fast.setInput('modFast', 1);
    fast.setInput('modShort', 1);
    const shortRods = fast.core.rods.ofKind(USP);
    const emergency = fast.core.rods.ofKind(AZ);
    const manual = fast.core.rods.ofKind(RR);
    const start = shortRods.map((r) => fast.core.rods.position[r]!);
    for (const sim of [slow, fast]) sim.trigger('az5');
    run(slow, MODIFICATIONS.fastScramTime + 0.2, undefined, 0.1);
    run(fast, MODIFICATIONS.fastScramTime + 0.2, undefined, 0.1);
    for (const r of emergency) {
      expect(fast.core.rods.position[r]!).toBeCloseTo(RODS.travel, 6);
      expect(slow.core.rods.position[r]!).toBeLessThan(0.2 * RODS.travel);
    }
    expect(fast.outputs.reactivity!).toBeLessThan(slow.outputs.reactivity! - 1);
    // the first three seconds of the fast rods alone are worth more than two beta
    expect(fast.outputs.reactivity!).toBeLessThan(-2);
    run(slow, MODIFICATIONS.scramTime - MODIFICATIONS.fastScramTime, undefined, 0.5);
    run(fast, MODIFICATIONS.scramTime - MODIFICATIONS.fastScramTime, undefined, 0.5);
    for (const r of manual) expect(fast.core.rods.position[r]!).toBeCloseTo(RODS.travel, 6);
    expect(manual.some((r) => slow.core.rods.position[r]! < RODS.travel - 0.5)).toBe(true);
    // shortened rods: in from below on the changed plant, where they were on the plant of 1986
    shortRods.forEach((r, i) => {
      expect(fast.core.rods.position[r]!).toBeCloseTo(RODS.shortTravel, 6);
      expect(slow.core.rods.position[r]!).toBe(start[i]);
    });
  }, LONG);

  it('shows the margin live, or as the unit computer gave it in 1986: on request, ten minutes late', () => {
    const sim = plantAtFullPower();
    run(sim, 2);
    expect(sim.outputs.marginShown).toBe(sim.outputs.margin);
    expect(sim.outputs.marginAge).toBe(0);
    sim.setInput('liveMargin', 0);
    run(sim, 2);
    const first = sim.outputs.marginShown!;
    expect(Math.abs(first - sim.outputs.margin!)).toBeLessThan(0.5);
    // take the power down: rods move, the margin with them, and the figure on the panel stays
    sim.setInput('demand', 0.9);
    run(sim, 30);
    sim.trigger('printMargin');
    const asked = sim.outputs.margin!;
    run(sim, 1);
    expect(sim.outputs.marginPending).toBe(1);
    expect(sim.outputs.marginShown).toBe(first);
    sim.timeLapse = 60;
    const said = run(sim, MARGIN_PRINTOUT + 60, undefined, 30);
    expect(sim.outputs.marginPending).toBe(0);
    expect(said.some((t) => t.startsWith('Margin as calculated'))).toBe(true);
    expect(sim.outputs.marginShown!).toBeCloseTo(asked, 1);
    expect(sim.outputs.marginAge!).toBeGreaterThan(MARGIN_PRINTOUT);
    // and a saved plant remembers which figure was on the panel
    const again = plantAtFullPower();
    again.setInput('liveMargin', 0);
    again.addState('later', sim.save());
    again.setInitialCondition('later');
    expect(again.inputs.liveMargin).toBe(0);
    expect(again.outputs.marginShown!).toBeCloseTo(asked, 1);
    expect(again.outputs.marginAge!).toBeGreaterThan(MARGIN_PRINTOUT);
  }, LONG);

  it('reads off what AZ-5 would do first: at full power, take reactivity out from the start', () => {
    const sim = plantAtFullPower();
    run(sim, 1);
    const preview = sim.outputs.scramFirst!;
    expect(preview).toBeLessThan(-0.5);
    // and so it does: a quarter of the way through those first 1.25 m the reactivity is already well down, and it never rises
    // by more than a few hundredths of beta (the displacers start on the water below before the absorbers reach the core above)
    sim.trigger('az5');
    let last = sim.outputs.reactivity!;
    let rose = 0;
    const travel = (CORE.height - RODS.displacer) / 2;
    run(sim, travel / RODS.speed, (s) => {
      rose = Math.max(rose, s.outputs.reactivity! - last);
      last = s.outputs.reactivity!;
    }, 0.25);
    expect(rose).toBeLessThan(0.05);
    // the plant's own feedbacks have answered meanwhile (less steam, cooler fuel), so only the size is compared
    expect(last).toBeLessThan(0.3 * preview);
    expect(last).toBeGreaterThan(2.5 * preview);
  }, LONG);
});
