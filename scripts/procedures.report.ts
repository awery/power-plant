// `npm run sim:report -- scripts/procedures.report.ts`: each procedure carried out by itself on the bare plant.
//
//   LIST=<id>        only that one (default: all but the two that take hours of xenon)
//   FROM=<state>     saved state to start from (default: full-power, or half-power for `full-power`)
//   SAVE=<file>      save the plant as the run leaves it (a state for public/rbmk)
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import { CHECKLISTS } from '../src/plants/rbmk/checklists';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { stateData } from '../test/support/reference';

const f = (v: number | undefined, d = 1): string => (v ?? NaN).toFixed(d);
const clock = (s: number): string => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function line(sim: RbmkSim): string {
  const o = sim.outputs;
  return (
    `${clock(sim.time).padStart(8)}  ${f(o.neutronPower! * 100, 1).padStart(5)} % (set ${f(o.setpoint! * 100, 0)})  margin ${f(o.margin, 1)}  xenon ${f(o.rhoXenon, 2)} (${f(o.xenon! * 100, 1)} % ${f(o.xenonTrend! * 100, 1)}/h)  first ${f(o.scramFirst, 2)}  ` +
    `drums ${f(o.drumPressure1! / 1e6, 2)}/${f(o.drumPressure2! / 1e6, 2)}  level ${f(o.level1! * 1000, 0)}/${f(o.level2! * 1000, 0)}  steam ${f(o.steamFlow! * 3.6, 0)} feed ${f(o.feedFlow! * 3.6, 0)} valves ${f(o.feedMain1! * 100, 0)}+${f(o.feedStart1! * 100, 0)}  ` +
    `TG ${f(o.tg7Output! / 1e6, 0)}+${f(o.tg8Output! / 1e6, 0)} MW ${f(o.tg7Rpm, 0)}/${f(o.tg8Rpm, 0)}  bypass ${f(o.bypassFlow! * 3.6, 0)}  rhoSteam ${f(o.rhoSteam, 2)} rods ${f(o.rhoRods, 2)}  decay ${f(o.decayPower! / 32e6, 2)} %  flow ${f(o.coreFlow! * 3.6, 0)}  peak x${f(o.peaking, 2)} zone ${f(o.zoneError! * 100, 1)} % top-bottom ${f(o.axialOffset! * 100, 1)} %  x${f(o.warp, 0)}`
  );
}

const wanted = process.env.LIST;
const slow = new Set(['half-power', 'full-power']);

for (const list of CHECKLISTS) {
  if (wanted ? wanted !== list.id : slow.has(list.id)) continue;
  it(list.id, async () => {
    const from = process.env.FROM ?? (list.id === 'full-power' ? 'half-power' : 'full-power');
    const sim = new RbmkSim({ start: stateData(from) });
    console.log(`\n=== ${list.title} (from ${from})`);
    sim.step(2);
    console.log(line(sim));
    let step = -1;
    let next = 0;
    const t0 = performance.now();
    const failed = await runChecklistHeadless(sim, list, {
      dt: 0.5,
      maxDt: 300,
      each: (_, events) => {
        for (const e of events) if (e.kind === 'message') console.log(`${clock(sim.time).padStart(8)}  ** ${e.text}`);
        const now = list.steps.findIndex((s) => !s.done(sim));
        if (now !== step) {
          step = now;
          console.log(`   -> first step not done: ${now < 0 ? 'none' : `${now + 1}. ${list.steps[now]!.text}`}`);
          console.log(line(sim));
        } else if (sim.time >= next) {
          console.log(line(sim));
          next = sim.time + (sim.outputs.warp! > 4 ? Number(process.env.EVERY ?? 1800) : 30);
        }
      },
    });
    console.log(line(sim));
    console.log(failed < 0 ? `went through in ${clock(sim.time)} of the plant's clock, ${((performance.now() - t0) / 1000).toFixed(0)} s of computing` : `STOPPED at step ${failed + 1}: ${list.steps[failed]!.text}`);
    if (process.env.SAVE) writeFileSync(process.env.SAVE, new Uint8Array(sim.save()));
  });
}
