// What is said of one position of the core when it is pointed at, on the core map or in the model.

import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { DETECTOR, FUEL, KIND_NAMES, USP } from '../layout';
import { LAYERS } from '../params';
import type { RbmkPlant } from '../plant';

export interface ColumnText {
  /** what it is and where, e.g. "Fuel channel 34-20 · loop 1" */
  title: string;
  /** its figures as they are now, a line each */
  lines: string[];
}

export function describeColumn(sim: RbmkPlant, c: number, u: UnitSystem): ColumnText {
  const core = sim.picture;
  const { layout, rods } = sim;
  const kind = layout.kind[c]!;
  const where = layout.label(c);
  if (kind === FUEL) {
    const f = layout.fuelAt[c]!;
    if (core.absorberIn[f]) return { title: `Additional absorber ${where}`, lines: ['A steel absorber in place of fuel, holding down the reactivity of fresh fuel.'] };
    let fuel = 0;
    let graphite = 0;
    let burnup = 0;
    for (let k = 0; k < LAYERS; k++) {
      fuel = Math.max(fuel, core.fuelT[f * LAYERS + k]!);
      graphite = Math.max(graphite, core.graphiteT[f * LAYERS + k]!);
      burnup += core.burnup[f * LAYERS + k]! / LAYERS;
    }
    const mean = core.thermalPower / core.fuelCount;
    return {
      title: `Fuel channel ${where} · loop ${layout.loop[f]! + 1}`,
      lines: [
        `${(core.channelPower[f]! / 1e6).toFixed(2)} MW · ${mean > 0 ? (core.channelPower[f]! / mean).toFixed(2) : '0'} × mean`,
        `water ${formatValue(core.flowIn[f]!, 'tonneFlow', u, 1)} · steam at outlet ${(core.exitQuality[f]! * 100).toFixed(1)} %`,
        `fuel ${formatValue(fuel, 'temperature', u)} · graphite ${formatValue(graphite, 'temperature', u)}`,
        `burn-up ${burnup.toFixed(1)} MWd/kg`,
      ],
    };
  }
  if (kind === DETECTOR) return { title: `Axial detector channel ${where}`, lines: ['Seven detectors along the height: what the operator knows of the power’s shape from top to bottom.'] };
  const r = layout.rodAt[c]!;
  const at = rods.position[r]!;
  const travel = rods.travel(r);
  const state = rods.stuck[r] ? 'stuck' : rods.scram && rods.scrams(r) && at < travel ? 'driving in on AZ-5' : rods.drive[r]! > 0 ? 'going in' : rods.drive[r]! < 0 ? 'coming out' : at <= 0 ? 'withdrawn' : at >= travel ? 'fully in' : 'standing';
  const lines = [`${at.toFixed(2)} m in of ${travel.toFixed(1)} m, ${kind === USP ? 'from below' : 'from above'} · ${state}`];
  if (rods.selected[r]) lines.push('picked');
  return { title: `${KIND_NAMES[kind]} ${where} · zone ${layout.zone[c]! + 1}`, lines };
}
