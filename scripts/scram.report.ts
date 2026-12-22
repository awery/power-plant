// `npm run sim:report -- scripts/scram.report.ts`: what the first metres of an emergency
// insertion are worth, in several states of the core: the figure the console shows ("AZ-5 at
// first", worked out from the flux as it stands) beside the answer found by moving the rods and
// solving for the flux again.
import { it } from 'vitest';
import { saturationTemperature } from '../src/physics/thermal/water';
import { CIRCUIT, NEUTRONICS, RODS } from '../src/plants/rbmk/params';
import { lowPowerState, referenceCore, scramWorth } from '../test/support/reference';

const beta = NEUTRONICS.beta;
const TRAVELS = [0.5, 1.25, 2, 3, 5, RODS.travel];

it('scram worth, foreseen and found', () => {
  const { core, data } = referenceCore();
  const nearBoiling = saturationTemperature(CIRCUIT.drumPressure) - 3;
  const states: { name: string; make: () => void }[] = [
    { name: 'full power, reference', make: () => void core.load(data) },
    {
      name: 'half power, reference rods',
      make: () => {
        core.load(data);
        core.solveSteady({ power: 1600e6, search: 'rods', xenon: 'keep', graphite: 'equilibrium', passes: 30 });
      },
    },
    ...[
      [60, 3],
      [30, 3],
      [100, 2],
      [20, 5],
    ].map(([rods, depth]) => ({
      name: `200 MW, ${rods} rods ${depth} m in`,
      make: () => {
        core.load(data);
        lowPowerState(core, rods!, depth!, nearBoiling);
        core.solveSteady({ power: 200e6, search: 'scale', xenon: 'keep', graphite: 'equilibrium', passes: 25 });
      },
    })),
  ];
  for (const redesigned of [false, true]) {
    for (const s of states) {
      core.load(data);
      core.rods.design.noWaterColumn = redesigned;
      core.rods.composeWithdrawn();
      s.make();
      const state = core.save();
      const t0 = performance.now();
      const foreseen = TRAVELS.map((t) => core.scramPreview(t) / beta);
      const cost = (performance.now() - t0) / TRAVELS.length;
      const found = TRAVELS.map((t) => scramWorth(core, state, t) / beta);
      console.log(`\n${s.name}${redesigned ? ', redesigned rods' : ''}: margin ${core.margin.toFixed(1)} rods, top-bottom ${(core.axialOffset() * 100).toFixed(0)} %  (${cost.toFixed(2)} ms a figure)`);
      console.log(`  travel, m  ${TRAVELS.map((t) => t.toFixed(2).padStart(8)).join('')}`);
      console.log(`  foreseen   ${foreseen.map((v) => v.toFixed(2).padStart(8)).join('')}`);
      console.log(`  found      ${found.map((v) => v.toFixed(2).padStart(8)).join('')}`);
    }
  }
  core.rods.design.noWaterColumn = false;
  core.rods.composeWithdrawn();
}, 900_000);
