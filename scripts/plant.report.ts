// `npm run sim:report -- scripts/plant.report.ts`: the RBMK-1000 as a whole plant.
//
//   SECTION=balance  the heat balance at full power
//   SECTION=events   what happens when a turbine, a pump or the reactor itself is tripped, and the generator rundown
//   SECTION=lapse    a reduction to half power and the hours of xenon after it, in time-lapse (several minutes of computing)
//
// With PLANT_OUT=<file> the lines go to that file as they are made, which is the way to watch a long run.
import { appendFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { LAR, RR, USP } from '../src/plants/rbmk/layout';
import { PUMPS } from '../src/plants/rbmk/params';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { referenceData } from '../test/support/reference';

const OUT = process.env.PLANT_OUT;
if (OUT) writeFileSync(OUT, '');
const out = (text = ''): void => (OUT ? appendFileSync(OUT, text + '\n') : console.log(text));
const section = (name: string): boolean => !process.env.SECTION || process.env.SECTION === name;
const f = (v: number | undefined, d = 1): string => (v ?? NaN).toFixed(d);
const clock = (s: number): string => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The reactor in one line. */
function reactor(sim: RbmkSim): string {
  const o = sim.outputs;
  return (
    `${clock(sim.time).padStart(8)}  ${f(o.fissionPower! / 1e6, 0).padStart(4)} MW (set ${f(o.setpoint! * 3200, 0)})  zones ${f(o.zoneError! * 100, 1)} %  margin ${f(o.margin, 1)} rods  top/bottom ${f(o.axialOffset! * 100, 1)} %  ` +
    `USP ${f(sim.core.rods.position[sim.core.rods.ofKind(USP)[0]!], 2)} m  depth ${f(sim.assist.depth, 2)} m  xenon ${f(o.rhoXenon, 2)} graphite ${f(o.rhoGraphite, 2)} steam ${f(o.rhoSteam, 2)} fuel ${f(o.rhoFuel, 2)} beta  peak x${f(o.peaking, 2)}  x${f(o.warp, 0)}`
  );
}

/** The plant in one line. */
function plant(sim: RbmkSim): string {
  const o = sim.outputs;
  return (
    `${clock(sim.time).padStart(8)}  ${f(o.neutronPower! * 100, 1).padStart(5)} %  drums ${f(o.drumPressure1! / 1e6, 2)}/${f(o.drumPressure2! / 1e6, 2)} MPa  level ${f(o.level1! * 1000, 0)}/${f(o.level2! * 1000, 0)} mm  ` +
    `flow ${f(o.coreFlow! * 3.6, 0)} t/h  inlet ${f(o.inletT1, 1)} C  steam ${f(o.steamFlow! * 3.6, 0)} feed ${f(o.feedFlow! * 3.6, 0)} t/h  ` +
    `TG ${f(o.tg7Output! / 1e6, 0)}+${f(o.tg8Output! / 1e6, 0)} MW  to condensers ${f((o.tg7Bypass! + o.tg8Bypass!) * 3.6, 0)} t/h  safety valves ${f(o.steamLost! * 3.6, 0)} t/h`
  );
}

/** More of the core: power by layer from the bottom up, the zones, the local regulators' rods, the manual rods by depth. */
function detail(sim: RbmkSim): string {
  const core = sim.core;
  const NZ = core.fission.length / core.fuelCount;
  const layer = new Float64Array(NZ);
  let total = 0;
  for (let c = 0; c < core.fuelCount; c++) for (let k = 0; k < NZ; k++) layer[k]! += core.fission[c * NZ + k]!;
  for (let k = 0; k < NZ; k++) total += layer[k]!;
  const classes = [0, 0, 0, 0, 0];
  for (const r of core.rods.ofKind(RR)) {
    const at = core.rods.position[r]!;
    classes[at < 0.1 ? 0 : at < 2 ? 1 : at < 4 ? 2 : at < 6.5 ? 3 : 4]!++;
  }
  return (
    `          power by layer, bottom to top: ${Array.from(layer, (v) => ((v * NZ) / total).toFixed(2)).join(' ')}\n` +
    `          zones, %: ${Array.from(sim.regulators.zoneError, (v) => (v * 100).toFixed(0)).join(' ')}   local regulators' rods: ${core.rods
      .ofKind(LAR)
      .map((r) => (core.rods.position[r]! / core.rods.travel(r)).toFixed(2))
      .join(' ')}\n` +
    `          manual rods: ${classes[0]} out, ${classes[1]} under 2 m, ${classes[2]} at 2 to 4 m, ${classes[3]} at 4 to 6.5 m, ${classes[4]} full in`
  );
}

/** Run, printing a line every so often and whatever the plant says. */
function run(sim: RbmkSim, seconds: number, every: number, line: (sim: RbmkSim) => string, more?: (sim: RbmkSim) => string, limit = Infinity): void {
  const started = performance.now();
  const until = sim.time + seconds;
  let next = sim.time + every;
  while (sim.time < until - 1e-6 && performance.now() - started < limit) {
    sim.step(Math.min(sim.timeLapse > 1 ? 60 : 1, until - sim.time));
    for (const e of sim.drainEvents()) if (e.kind === 'message') out(`          [${e.level}] ${e.text}`);
    if (sim.time < next - 1e-6 && sim.time < until - 1e-6) continue;
    next += every;
    out(line(sim));
    if (more) out(more(sim));
  }
}

it('RBMK plant', () => {
  const first = new RbmkSim({ reference: referenceData() });
  const t0 = performance.now();
  first.step(120);
  const cost = (performance.now() - t0) / 120;
  const settled = first.save();
  const fresh = (): RbmkSim => new RbmkSim({ settled });

  if (section('balance')) {
    const o = first.outputs;
    out('--- Full power, two minutes after the plant is set up round the reference core');
    out(`thermal power ${f(o.power! / 1e6, 0)} MW, of which ${f(o.decayPower! / 1e6, 0)} MW is decay heat`);
    out(`core flow ${f(o.coreFlow! * 3.6, 0)} t/h; loops ${f(o.flow1! * 3.6, 0)} and ${f(o.flow2! * 3.6, 0)} t/h on three pumps each`);
    for (const n of [1, 2]) {
      out(
        `loop ${n}: drums ${f(o[`drumPressure${n}`]! / 1e6, 3)} MPa, level ${f(o[`level${n}`]! * 1000, 0)} mm, pump suction ${f(o[`suctionPressure${n}`]! / 1e6, 2)} MPa, pressure header ${f(o[`headerPressure${n}`]! / 1e6, 2)} MPa, ` +
          `inlet ${f(o[`inletT${n}`], 1)} C (${f(o[`subcooling${n}`], 1)} C below boiling), steam at the channel outlets ${f(o[`exitQuality${n}`]! * 100, 1)} %, cavitation margin ${f(o[`cavitationMargin${n}`], 1)} m`,
      );
    }
    out(`pump 11: ${f(o.mcpFlow11! * 3600, 0)} m3/h, ${f((o.mcpSpeed11! / PUMPS.speed) * 100, 1)} % speed, ${f(o.mcpPower11! / 1e6, 2)} MW`);
    out(`steam ${f(o.steamFlow! * 3.6, 0)} t/h, header ${f(o.steamHeader! / 1e6, 2)} MPa; feedwater ${f(o.feedFlow! * 3.6, 0)} t/h at ${f(o.feedTemperature, 1)} C, header ${f(o.feedHeader! / 1e6, 2)} MPa`);
    out(`deaerators ${f(o.deaeratorPressure! / 1e6, 3)} MPa, ${f(o.deaeratorLevel! * 100, 0)} % full; make-up ${f(o.makeup! * 3.6, 0)} t/h`);
    for (const tg of ['tg7', 'tg8']) {
      out(`${tg}: ${f(o[`${tg}Output`]! / 1e6, 1)} MW, ${f(o[`${tg}Rpm`], 0)} rpm, steam ${f(o[`${tg}Steam`]! * 3.6, 0)} t/h, governor valves ${f(o[`${tg}Valve`]! * 100, 0)} %, condenser ${f(o[`${tg}Vacuum`]! / 1e3, 2)} kPa`);
    }
    out(`gross ${f(o.gross! / 1e6, 1)} MW, own needs ${f(o.houseLoad! / 1e6, 1)} MW, to the grid ${f(o.net! / 1e6, 1)} MW; efficiency ${f((o.net! / o.power!) * 100, 1)} % net`);
    out(`computing: ${f(cost, 0)} ms for a second of plant`);
    out();
  }

  if (section('events')) {
    out('--- Turbine 8 tripped at full power');
    let sim = fresh();
    sim.setInput('tg8Stop', 0);
    run(sim, 120, 10, plant);
    out();
    out('--- Circulation pump 11 tripped at full power');
    sim = fresh();
    sim.setInput('mcp11', 0);
    run(sim, 90, 10, (s) => `${plant(s)}  loop 1 ${f(s.outputs.flow1! * 3.6, 0)} t/h`);
    out();
    out('--- AZ-5 at full power');
    sim = fresh();
    sim.trigger('az5');
    run(sim, 300, 20, (s) => `${plant(s)}  thermal ${f(s.outputs.power! / 1e6, 0)} MW, decay ${f(s.outputs.decayPower! / 1e6, 0)} MW, reactivity ${f(s.outputs.reactivity, 1)} beta`);
    out();
    out('--- Generator 8 running down with four of the eight pumps on it (1986: the flow fell 10 to 15 % in 35 s)');
    sim = fresh();
    sim.setInput('mcp14', 1);
    sim.setInput('mcp24', 1);
    sim.step(40);
    sim.drainEvents();
    const before = sim.outputs.coreFlow!;
    sim.setInput('transfer8', 0);
    sim.setInput('tg8Stop', 0);
    sim.setInput('tg8Breaker', 0);
    run(sim, 50, 5, (s) => `${clock(s.time).padStart(8)}  generator ${f(s.outputs.tg8Frequency, 1)} Hz  pump 13 at ${f((s.outputs.mcpSpeed13! / PUMPS.speed) * 100, 0)} %  core flow ${f((s.outputs.coreFlow! / before) * 100, 1)} % of what it was  power ${f(s.outputs.neutronPower! * 100, 0)} %`);
    out();
  }

  if (section('lapse')) {
    out('--- Half an hour at full power, then down to 50 % and ten hours of xenon, at 60 times');
    const sim = fresh();
    sim.timeLapse = 60;
    const started = performance.now();
    run(sim, 1800, 900, reactor, detail);
    sim.setInput('demand', 0.5);
    run(sim, 10 * 3600, 1800, reactor, detail, 540e3);
    out(`${f((performance.now() - started) / 1000, 0)} s of computing for ${clock(sim.time)} of plant`);
  }
});
