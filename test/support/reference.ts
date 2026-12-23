// The saved reference core, for tests and reports (which run under Node and read it from disk;
// the app fetches the same file).
import { readFileSync } from 'node:fs';
import { newSaturation, saturationAtP, waterEnthalpy } from '../../src/physics/thermal/water';
import { AR, LAR, USP } from '../../src/plants/rbmk/layout';
import { CIRCUIT, CORE } from '../../src/plants/rbmk/params';
import { RbmkCore } from '../../src/plants/rbmk/sim/core';

export function referenceData(): ArrayBuffer {
  const bytes = readFileSync(new URL('../../public/rbmk/reference.bin', import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** The saved plant at full power, settled: what the app opens with. */
export function fullPowerData(): ArrayBuffer {
  const bytes = readFileSync(new URL('../../public/rbmk/full-power.bin', import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** A saved plant state by its id (the name of its file under public/rbmk). */
export function stateData(id: string): ArrayBuffer {
  const bytes = readFileSync(new URL(`../../public/rbmk/${id}.bin`, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function referenceCore(): { core: RbmkCore; data: ArrayBuffer; k: number; drift: number; sameParams: boolean } {
  const core = new RbmkCore();
  const data = referenceData();
  return { core, data, ...core.load(data) };
}

/**
 * Arrange a core (as loaded from the reference) the way it stands late in a long power
 * reduction: `rods` manual rods `depth` metres in and the rest out, regulators near the top,
 * shortened rods out, water entering at `inletT`, and xenon 1.8 times the full-power amount
 * lying where the power was (hours after a reduction most xenon comes from iodine made earlier).
 * The caller then settles it at the power wanted.
 */
export function lowPowerState(core: RbmkCore, rods: number, depth: number, inletT: number): void {
  const { xenon, iodine } = core.xenon;
  let iodineSum = 0;
  let xenonSum = 0;
  for (let m = 0; m < iodine.length; m++) {
    iodineSum += iodine[m]!;
    xenonSum += xenon[m]!;
  }
  for (let m = 0; m < iodine.length; m++) xenon[m] = (1.8 * xenonSum * iodine[m]!) / iodineSum;
  core.setManualRods(0);
  for (let j = 0; j < rods; j++) core.rods.position[core.sequence[j]!] = depth;
  for (const r of core.rods.ofKind(LAR)) core.rods.position[r] = 0.3;
  for (const r of core.rods.ofKind(AR, 1)) core.rods.position[r] = 1.5;
  for (const r of core.rods.ofKind(USP)) core.rods.position[r] = 0;
  core.rods.compose();
  for (const bank of core.banks) bank.inletEnthalpy.fill(waterEnthalpy(inletT));
}

/**
 * Enthalpy of the water entering the core in steady running at a power, J/kg: what comes down
 * from the drums mixed with feedwater at 165 C, the feedwater matching the steam made.
 */
export function steadyInletEnthalpy(core: RbmkCore, power: number): number {
  const sat = saturationAtP(CIRCUIT.drumPressure, newSaturation());
  const feed = waterEnthalpy(165);
  const steam = power / (sat.hg - feed);
  return sat.hf - (steam / core.coreFlow) * (sat.hf - feed);
}

/**
 * The fast power coefficient at a fraction of full power, per MW: what a small change of power
 * does to the reactivity through steam and fuel temperature, xenon and graphite staying as they
 * were at full power and the inlet water following as in steady running. Leaves the core at
 * that power level; reload afterwards.
 */
export function fastPowerCoefficient(core: RbmkCore, level: number): { coefficient: number; margin: number; voidSeen: number; inlet: number; settled: boolean } {
  const power = level * CORE.thermalPower;
  const setInlet = (p: number): number => {
    const h = steadyInletEnthalpy(core, p);
    for (const bank of core.banks) bank.inletEnthalpy.fill(h);
    return h;
  };
  const inlet = setInlet(power);
  // at the power it stands at the core is critical as it is; at another the manual rods are moved to make it so
  // (moved for nothing, they only disturb a core that is loosely held together, and the search does not settle)
  const standing = core.fissionPower > 0 && Math.abs(power / core.fissionPower - 1) < 0.02;
  const base = core.solveSteady({ power, search: standing ? 'scale' : 'rods', xenon: 'keep', graphite: 'keep', passes: 40 });
  const margin = core.margin;
  const voidSeen = core.meanVoid;
  const span = 0.04;
  setInlet(power * (1 + span));
  const up = core.solveSteady({ power: power * (1 + span), search: 'scale', xenon: 'keep', graphite: 'keep', passes: 30 });
  setInlet(power * (1 - span));
  const down = core.solveSteady({ power: power * (1 - span), search: 'scale', xenon: 'keep', graphite: 'keep', passes: 30 });
  return { coefficient: (up.k - down.k) / (2 * span * power * 1e-6), margin, voidSeen, inlet, settled: base.converged && up.converged && down.converged };
}

/**
 * What the first `travel` metres of an emergency insertion are worth, k - 1, with everything
 * else held as it stands in `state` (a saved core). Leaves the core as saved.
 */
export function scramWorth(core: RbmkCore, state: ArrayBuffer, travel: number): number {
  core.load(state);
  for (let r = 0; r < core.rods.count; r++) if (core.rods.scrams(r)) core.rods.position[r] = Math.min(core.rods.travel(r), core.rods.position[r]! + travel);
  const k = core.multiplication();
  core.load(state);
  return k - 1;
}
