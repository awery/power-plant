// The hand on the manual rods.
//
// A regulator can only hold the power while its rods have somewhere to go. As xenon builds up or
// burns away and the graphite warms or cools, the regulators' rods creep towards one end of their
// travel, and somebody has to move manual rods to bring them back to the middle: in the zone
// where a local regulator has run deep in, a manual rod goes in to do its work for it; where one
// has run out, a manual rod comes out. In the plant this was the reactor operator's constant
// occupation, with the power map in front of him. This does it for him, the way he would: a few
// rods at a time at the drives' own speed, one in a zone, a rod going in where the power round it
// is highest and one coming out where it is lowest.
//
// With the automatic regulator (which sees only the total) the shape of the power is entirely
// the operator's: here the hand goes by the zones' readings themselves. The twelve rods of the
// local regulators, switched off, are then rods like any other, standing where their regulators
// left them, and the hand moves them with the manual ones.
//
// No regulator at all looks after the division of the power between the top and the bottom of
// the core, and left alone it wanders: steam makes the top the more reactive end, and xenon then
// burns away where the power has gone. The operator has two means. The shortened rods, which
// come in from below, take reactivity out of the bottom half; the hand moves them all together.
// And the depth to which the manual rods are put in: many rods a little way in hold the top down
// more than a few rods deep in. When the shortened rods have no travel left, the hand changes
// that depth, the more the further the power has gone towards one end, and rods are brought to
// it as they are moved. It is a weak means (the top two metres of the core count for little),
// so the division is then held only roughly: which is as it was, and one reason the margin of
// rods in the core mattered.

import { LAR, RR, USP } from '../layout';
import { OPERATION, REGULATION, RODS } from '../params';
import type { RbmkCore } from './core';
import type { Regulators } from './regulators';

/** A local regulator rod further than this fraction of travel from the middle of its range gets help, until it is back within the second figure. */
const START = 0.12;
const STOP = 0.03;
/** Without local regulators: a zone reading this far from its share gets a rod moved, until within the second figure. */
const ZONE_START = 0.025;
const ZONE_STOP = 0.008;
/** Most rods driven at once; in time-lapse, where a second stands for a minute of going from one rod to the next, more. */
const HANDS = 4;
const HANDS_LAPSE = 8;
/** The division of power between top and bottom is corrected when it is this far from where it should be, until within the second figure. */
const AXIAL_START = 0.015;
const AXIAL_STOP = 0.004;
/** The shortened rods are inched, not driven: this fraction of the drive's speed. */
const AXIAL_SPEED = 0.1;
/**
 * The common depth of the manual rods: its limits, m; how far it is taken from the usual depth
 * for each unit the division of power is off, beyond what is let pass, m; and how fast the hand
 * changes its mind about it, m/s.
 */
const DEPTH_MIN = 1.5;
const DEPTH_MAX = RODS.travel;
const DEPTH_GAIN = 50;
const DEPTH_SLACK = 0.015;
const DEPTH_RATE = 0.03;
/** A rod this far from the common depth is out of line, m. */
const OUT_OF_LINE = 0.2;
/**
 * The hand does not hold the switch down: a rod is moved in short steps, at this fraction of the
 * drive's speed on average, so that the zone's own regulator can follow without the power there
 * swinging; faster, up to the full speed, the further behind the need it is (at URGENT times the
 * need that starts a move, the full speed).
 */
const GENTLE = 0.25;
const URGENT = 3;
/**
 * Nor does it go on moving a rod while what the zone's regulator is answering is already this
 * far off in the direction the move pushes it: the regulator has not caught up, and is given
 * the time to.
 */
const HOLD = 0.03;
/** A zone with no manual rod of its own left to move borrows one from a neighbour, if there is one within this distance of its middle, m. */
const NEIGHBOUR_REACH = 4.5;

export class RodAssist {
  enabled = true;
  /** Whether the hand also minds the division of the power between top and bottom. */
  minding = true;
  /** Rods going in less rods coming out, just now. */
  moving = 0;
  /** Where the division of the power between top and bottom is to be kept (see RbmkCore.axialOffset), and where it is. */
  axialTarget = 0;
  axialOffset = 0;
  /** Depth to which manual rods are put in before any goes deeper, m; and the depth it starts from. */
  depth: number = OPERATION.shimDepth * RODS.travel;
  usualDepth: number = OPERATION.shimDepth * RODS.travel;

  private axialAction = 0;
  private sinceAxial = 1;
  /** The shortened rods are moving, or the depth of the manual rods is being changed, or rods are still to be brought to it. */
  private behind = false;
  private readonly short: number[];
  /** What each zone is having done to it (+1 a rod going in, -1 one coming out), which rod, and where it is to stop. */
  private readonly action = new Int8Array(12);
  private readonly rod = new Int32Array(12).fill(-1);
  private readonly target = new Float64Array(12);
  /** True for a move made only to bring a rod to the common depth. */
  private readonly levelling = new Uint8Array(12);
  /** True while a move is being held back for the zone's regulator to catch up. */
  private readonly held = new Uint8Array(12);
  /** Manual rods of each zone, in the order they go in. */
  private readonly zoneRods: number[][] = [];
  /** The same with the zone's local regulator rod after them: what the hand has to move when the local regulators are off. */
  private readonly zoneRodsAll: number[][] = [];
  private readonly local: number[];
  /** Manual rods of the neighbouring zones within reach of each zone's middle, nearest first: for when it has none of its own left to move. */
  private readonly nearRods: number[][] = [];
  /** True for a zone that needs a rod moved and has none, its own or a neighbour's, to move. */
  private readonly helpless = new Uint8Array(12);
  private readonly middle = 0.5 * (REGULATION.lower + REGULATION.upper);
  private readonly need = new Float64Array(12);

  constructor(
    private readonly core: RbmkCore,
    private readonly regulators: Regulators,
  ) {
    this.short = core.rods.ofKind(USP);
    this.local = core.rods.ofKind(LAR);
    for (let z = 0; z < 12; z++) this.zoneRods.push([]);
    for (const r of core.sequence) {
      if (core.rods.kind[r] !== RR) continue;
      this.zoneRods[core.layout.zone[core.rods.column[r]!]!]!.push(r);
    }
    for (let z = 0; z < 12; z++) this.zoneRodsAll.push([...this.zoneRods[z]!, this.local[z]!]);
    const lat = core.layout.lattice;
    for (let z = 0; z < 12; z++) {
      const own = this.zoneRods[z]!;
      let x = 0;
      let y = 0;
      for (const r of own) {
        x += lat.x(core.rods.column[r]!) / own.length;
        y += lat.y(core.rods.column[r]!) / own.length;
      }
      const others: [number, number][] = [];
      for (let q = 0; q < 12; q++) {
        if (q === z) continue;
        for (const r of this.zoneRods[q]!) {
          const d = Math.hypot(lat.x(core.rods.column[r]!) - x, lat.y(core.rods.column[r]!) - y);
          if (d < NEIGHBOUR_REACH) others.push([d, r]);
        }
      }
      others.sort((a, b) => a[0] - b[0]);
      this.nearRods.push(others.map((o) => o[1]));
    }
  }

  /** Mean position of the rods of the regulator in charge, as a fraction of travel; -1 if none is. */
  regulatorPosition(): number {
    const rods = this.regulators.activeRods();
    if (!rods.length) return -1;
    let sum = 0;
    for (const r of rods) sum += this.core.rods.position[r]! / this.core.rods.travel(r);
    return sum / rods.length;
  }

  /**
   * Least room any rod of the regulator in charge has left before a limit, as a fraction of
   * travel; 1 if none is. A local regulator whose zone has no manual rod left that could relieve
   * it does not count: there is nothing to wait for.
   */
  regulatorRoom(): number {
    const rods = this.regulators.activeRods();
    if (!rods.length) return 1;
    const local = this.regulators.mode === 'LAR';
    let room = 1;
    for (let i = 0; i < rods.length; i++) {
      // (a zone the hand can do nothing more for is not one to wait for)
      if (local && this.helpless[i]) continue;
      const r = rods[i]!;
      const at = this.core.rods.position[r]! / this.core.rods.travel(r);
      room = Math.min(room, at - REGULATION.lower, REGULATION.upper - at);
    }
    return Math.max(0, room);
  }

  /**
   * How far the division of the power between top and bottom is from where it is to be kept,
   * beyond what the hand lets pass, while the hand still has something to do about it; 0 once it
   * has done what it can.
   */
  axialExcess(): number {
    return this.enabled && this.behind ? Math.max(0, Math.abs(this.axialOffset - this.axialTarget) - AXIAL_START) : 0;
  }

  /** Take things as they are now for the ones to keep: the division of power, and the depth the rods stand at. */
  adopt(): void {
    this.axialTarget = this.axialOffset = this.core.axialOffset();
    // the depth most of the inserted manual rods share
    const rods = this.core.rods;
    const depths: number[] = [];
    for (const list of this.zoneRods) for (const r of list) if (rods.position[r]! > 0.3) depths.push(rods.position[r]!);
    depths.sort((a, b) => a - b);
    this.depth = depths.length ? Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, depths[depths.length >> 1]!)) : OPERATION.shimDepth * RODS.travel;
    this.usualDepth = this.depth;
    this.release();
  }

  step(dt: number, lapse = false): void {
    const hands = lapse ? HANDS_LAPSE : HANDS;
    const rods = this.core.rods;
    const mode = this.regulators.mode;
    this.sinceAxial += dt;
    if (this.sinceAxial >= 1) {
      this.axialOffset = this.core.axialOffset();
      this.sinceAxial = 0;
    }
    if (!this.enabled || mode === 'manual' || rods.scram) {
      this.release();
      this.behind = false;
      return;
    }
    // (a local regulator's rod the hand was moving is its regulator's again once those are switched in)
    if (mode === 'LAR') {
      for (let z = 0; z < 12; z++) {
        if (!this.action[z] || !this.local.includes(this.rod[z]!)) continue;
        this.action[z] = 0;
        this.rod[z] = -1;
        this.held[z] = 0;
      }
    }

    // --- top against bottom: first the shortened rods, entering from below, which take reactivity out of the lower half
    const high = this.minding ? this.axialOffset - this.axialTarget : 0;
    if (this.axialAction === 0 && Math.abs(high) > AXIAL_START) this.axialAction = high > 0 ? -1 : 1;
    else if (this.axialAction !== 0 && high * -this.axialAction < AXIAL_STOP) this.axialAction = 0;
    let shortAt = 0;
    for (const r of this.short) {
      rods.drive[r] = this.axialAction * AXIAL_SPEED;
      shortAt += rods.position[r]! / rods.travel(r) / this.short.length;
    }
    // ... then, when those are near the end of their travel, the depth of the manual rods
    let relevel = 0;
    let changing = false;
    if ((high > DEPTH_SLACK && shortAt < 0.15) || (high < -DEPTH_SLACK && shortAt > 0.85)) {
      const wanted = Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, this.usualDepth - DEPTH_GAIN * (high - Math.sign(high) * DEPTH_SLACK)));
      // only ever further from the usual depth while the shortened rods are at their stop: it comes back when they are needed again
      if ((wanted - this.depth) * -high > 1e-6) {
        this.depth += Math.min(DEPTH_RATE * dt, Math.max(-DEPTH_RATE * dt, wanted - this.depth));
        changing = true;
      }
      relevel = high > 0 ? -1 : 1;
    } else if (shortAt >= 0.15 && shortAt <= 0.85 && Math.abs(this.depth - this.usualDepth) > 1e-6) {
      const back = this.usualDepth - this.depth;
      this.depth += Math.min(0.1 * DEPTH_RATE * dt, Math.max(-0.1 * DEPTH_RATE * dt, back));
      relevel = back > 0 ? 1 : -1;
    }

    // --- what each zone needs: a number that is positive when there is too much reactivity there
    const need = this.need;
    let start = START;
    let stop = STOP;
    if (mode === 'LAR') {
      const local = this.regulators.activeRods();
      for (let z = 0; z < 12; z++) need[z] = rods.position[local[z]!]! / rods.travel(local[z]!) - this.middle;
    } else {
      // the automatic regulator's own position says whether there is too much everywhere; the zones' readings say where
      const everywhere = this.regulatorPosition() - this.middle;
      for (let z = 0; z < 12; z++) need[z] = this.regulators.zoneError[z]! + 0.2 * everywhere;
      start = ZONE_START;
      stop = ZONE_STOP;
    }

    // --- stop what has done its work, and wait where a zone's regulator is behind (it answers what its zone reads against the others, and the total)
    let meanError = 0;
    for (let z = 0; z < 12; z++) meanError += this.regulators.zoneError[z]! / 12;
    let busy = 0;
    for (let z = 0; z < 12; z++) {
      const a = this.action[z]!;
      if (!a) continue;
      const r = this.rod[z]!;
      const arrived = a > 0 ? rods.position[r]! >= this.target[z]! - 1e-6 : rods.position[r]! <= this.target[z]! + 1e-6;
      // a levelling move goes on to its mark unless the zone comes to need the opposite; any other stops when the need is met
      const done = this.levelling[z] ? need[z]! * a < -start : need[z]! * a < stop;
      if (arrived || done || (rods.drive[r] === 0 && !this.held[z])) {
        rods.drive[r] = 0;
        this.action[z] = 0;
        this.rod[z] = -1;
        this.held[z] = 0;
      } else {
        // (a levelling move is slow enough as it is)
        this.held[z] = !this.levelling[z] && mode === 'LAR' && (this.regulators.zoneError[z]! - meanError + this.regulators.error) * a < -HOLD ? 1 : 0;
        rods.drive[r] = this.held[z] ? 0 : a * (this.levelling[z] ? GENTLE : this.pace(need[z]!, start));
        busy++;
      }
    }

    // --- start on the zones furthest out, as many as there are hands for
    for (let z = 0; z < 12; z++) this.helpless[z] = !this.action[z] && Math.abs(need[z]!) > start && this.pick(z, need[z]! > 0 ? 1 : -1) < 0 ? 1 : 0;
    while (busy < hands) {
      let worst = -1;
      let most = start;
      for (let z = 0; z < 12; z++) {
        if (this.action[z] || this.helpless[z]) continue;
        const size = Math.abs(need[z]!);
        if (size > most && this.pick(z, need[z]! > 0 ? 1 : -1) >= 0) {
          most = size;
          worst = z;
        }
      }
      if (worst < 0) break;
      this.begin(worst, need[worst]! > 0 ? 1 : -1, false, this.pace(need[worst]!, start));
      busy++;
    }
    // --- and with a hand to spare, bring rods that are out of line to the common depth, where the zone can bear it
    if (relevel !== 0 && busy < hands) {
      for (let z = 0; z < 12 && busy < hands; z++) {
        // not where the zone already has what the move would give it more of
        if (this.action[z] || need[z]! * relevel < -0.5 * start) continue;
        if (this.outOfLine(z, relevel) >= 0) {
          this.begin(z, relevel, true, GENTLE);
          busy++;
        }
      }
    }
    let net = 0;
    let levelling = 0;
    for (let z = 0; z < 12; z++) {
      net += this.action[z]!;
      if (this.action[z] && this.levelling[z]) levelling++;
    }
    this.moving = net;
    const shortMoving = this.axialAction < 0 ? shortAt > 1e-3 : this.axialAction > 0 ? shortAt < 1 - 1e-3 : false;
    this.behind = shortMoving || changing || levelling > 0;
  }

  /** How fast to move a rod for a need of this size: gently when it has only just become worth moving one, flat out when far behind. */
  private pace(need: number, start: number): number {
    const behind = (Math.abs(need) / start - 1) / (URGENT - 1);
    return GENTLE + (1 - GENTLE) * Math.min(1, Math.max(0, behind));
  }

  private begin(zone: number, direction: number, levelling: boolean, speed: number): void {
    const rods = this.core.rods;
    const r = levelling ? this.outOfLine(zone, direction) : this.pick(zone, direction);
    if (r < 0) return;
    const at = rods.position[r]!;
    // a rod stops at the common depth if that lies ahead of it; otherwise at the end of its travel
    let mark: number;
    if (direction > 0) mark = at < this.depth - 1e-3 ? this.depth : rods.travel(r);
    else mark = at > this.depth + 1e-3 ? this.depth : 0;
    rods.drive[r] = direction * speed;
    this.action[zone] = direction;
    this.rod[zone] = r;
    this.target[zone] = mark;
    this.levelling[zone] = levelling ? 1 : 0;
    this.held[zone] = 0;
  }

  /** A rod of the zone that stands deeper than the common depth (direction -1) or part-way short of it (+1), or -1. */
  private outOfLine(zone: number, direction: number): number {
    const rods = this.core.rods;
    const list = this.stock(zone);
    if (direction < 0) {
      for (let j = list.length - 1; j >= 0; j--) if (!rods.stuck[list[j]!] && rods.position[list[j]!]! > this.depth + OUT_OF_LINE) return list[j]!;
    } else {
      for (const r of list) if (!rods.stuck[r] && rods.position[r]! > 0.3 && rods.position[r]! < this.depth - OUT_OF_LINE) return r;
    }
    return -1;
  }

  /**
   * The next manual rod of a zone to move for reactivity, chosen the way the operator chose with
   * the power map in front of him. Going in: of the rods short of the common depth (failing
   * those, of the rods short of full depth), the one with the most power round it. Coming out:
   * of the rods deeper than the common depth (failing those, of the rods in at all), the one
   * with the least. So every move made for the regulators' sake also flattens the power a little.
   * A zone with no rod of its own left to move that way takes the nearest of a neighbour's.
   */
  private pick(zone: number, direction: number): number {
    const rods = this.core.rods;
    const list = this.stock(zone);
    const choose = (wanted: (r: number) => boolean): number => {
      let best = -1;
      let bestPower = 0;
      for (const r of list) {
        if (rods.stuck[r] || !wanted(r) || this.rod.includes(r)) continue;
        const power = direction * this.core.powerRound(rods.column[r]!);
        if (best < 0 || power > bestPower) {
          best = r;
          bestPower = power;
        }
      }
      return best;
    };
    let own: number;
    if (direction > 0) {
      const short = choose((r) => rods.position[r]! < this.depth - 1e-3);
      own = short >= 0 ? short : choose((r) => rods.position[r]! < rods.travel(r) - 1e-6);
    } else {
      const deep = choose((r) => rods.position[r]! > this.depth + 1e-3);
      own = deep >= 0 ? deep : choose((r) => rods.position[r]! > 1e-6);
    }
    if (own >= 0) return own;
    // none of its own: the nearest of a neighbour's that has travel left that way and is not being moved already
    for (const r of this.nearRods[zone]!) {
      if (rods.stuck[r] || this.rod.includes(r)) continue;
      if (direction > 0 ? rods.position[r]! < rods.travel(r) - 1e-6 : rods.position[r]! > 1e-6) return r;
    }
    return -1;
  }

  /** The rods the hand has in a zone: the manual ones, and with the local regulators off, the zone's regulator rod as one more. */
  private stock(zone: number): number[] {
    return this.regulators.mode === 'LAR' ? this.zoneRods[zone]! : this.zoneRodsAll[zone]!;
  }

  private release(): void {
    if (this.axialAction) for (const r of this.short) this.core.rods.drive[r] = 0;
    this.axialAction = 0;
    for (let z = 0; z < 12; z++) {
      if (this.action[z]) this.core.rods.drive[this.rod[z]!] = 0;
      this.action[z] = 0;
      this.rod[z] = -1;
      this.held[z] = 0;
    }
    this.moving = 0;
  }
}
