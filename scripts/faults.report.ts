// `npm run sim:report -- scripts/faults.report.ts`: each fault put on the plant at full power, and what follows.
//
//   FAULT=<id>       only that one (default: all of them, one after the other)
//   WATCH=<n>        how many seconds to watch (default 240)
//   FROM=<state>     saved state to start from (default full-power)
import { it } from 'vitest';
import { FAULTS } from '../src/plants/rbmk/faults';
import { RbmkSim } from '../src/plants/rbmk/sim';
import { stateData } from '../test/support/reference';

const f = (v: number | undefined, d = 1): string => (v ?? NaN).toFixed(d);

function line(sim: RbmkSim): string {
  const o = sim.outputs;
  return (
    `${f(sim.time, 0).padStart(5)} s  ${f(o.neutronPower! * 100, 1).padStart(5)} % (set ${f(o.setpoint! * 100, 0)})  rho ${f(o.reactivity, 3)}  zones ${f(o.zoneError! * 100, 0)} %  peak x${f(o.peaking, 2)}  ` +
    `drums ${f(o.drumPressure1! / 1e6, 2)}/${f(o.drumPressure2! / 1e6, 2)} MPa  level ${f(o.level1! * 1000, 0)}/${f(o.level2! * 1000, 0)} mm  flow ${f(o.flow1! * 3.6, 0)}/${f(o.flow2! * 3.6, 0)}  ` +
    `steam ${f(o.steamFlow! * 3.6, 0)} feed ${f(o.feed1! * 3.6, 0)}/${f(o.feed2! * 3.6, 0)} valves ${f(o.feedMain1! * 100, 0)}/${f(o.feedMain2! * 100, 0)} %  ` +
    `TG ${f(o.tg7Output! / 1e6, 0)}+${f(o.tg8Output! / 1e6, 0)} MW ${f(o.tg7Rpm, 0)}/${f(o.tg8Rpm, 0)} rpm  bypass ${f(o.bypassFlow! * 3.6, 0)}  pool ${f(o.steamLost! * 3.6, 0)}  vac ${f(o.tg7Vacuum! / 1e3, 1)}  dea ${f(o.deaeratorLevel! * 100, 0)} %  makeup ${f(o.makeup! * 3.6, 0)}`
  );
}

const wanted = process.env.FAULT;
const seconds = Number(process.env.WATCH ?? 240);
const from = process.env.FROM ?? 'full-power';

for (const fault of FAULTS) {
  if (wanted && wanted !== fault.id) continue;
  it(fault.id, () => {
    const sim = new RbmkSim({ start: stateData(from) });
    console.log(`\n=== ${fault.label}`);
    sim.step(5);
    console.log(line(sim));
    sim.setFault(fault.id, true);
    let next = 0;
    const said: string[] = [];
    while (sim.time < seconds) {
      sim.step(1);
      for (const e of sim.drainEvents()) if (e.kind === 'message') said.push(`${f(sim.time, 0)} s: ${e.text}`);
      if (sim.time >= next) {
        console.log(line(sim));
        next += sim.time < 30 ? 5 : 20;
      }
    }
    console.log(said.join('\n'));
    if (fault.id === 'channelBlocked') {
      const c = sim.blockedChannel;
      const p = sim.picture;
      console.log(`channel ${c}: flow ${f(p.flowIn[c]! * 3.6, 1)} t/h, exit quality ${f(p.exitQuality[c]! * 100, 0)} %, power ${f(sim.core.channelPower[c]! / 1e6, 2)} MW; mean flow ${f((sim.core.coreFlow / sim.core.fuelCount) * 3.6, 1)} t/h`);
      const bank = sim.core.banks[sim.core.layout.loop[c]!]!;
      const j = sim.core.layout.bankIndex[c]!;
      console.log(`dryout margin ${f(bank.dryoutMargin[j], 2)}; hottest fuel in it ${f(Math.max(...Array.from(sim.core.fuelT.subarray(c * 14, c * 14 + 14))), 0)} C`);
    }
    if (fault.id === 'rodsStuck') {
      sim.trigger('az5');
      sim.step(30);
      const stuck = Array.from(sim.core.rods.stuck).map((v, r) => (v ? r : -1)).filter((r) => r >= 0);
      console.log(`after AZ-5: stuck rods ${stuck.join(',')} at ${stuck.map((r) => f(sim.core.rods.position[r], 1)).join(' ')} m; power ${f(sim.outputs.neutronPower! * 100, 2)} %, rho ${f(sim.outputs.reactivity, 2)}`);
    }
  });
}
