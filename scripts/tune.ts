// Calibration experiments: figures of params.ts replaced from the environment, before any model
// is built from them. Import this first.
//   TUNE="shimDepth=1 kFresh=1.24"
import { NEUTRONICS, OPERATION } from '../src/plants/rbmk/params';

const groups = [NEUTRONICS, OPERATION] as unknown as Record<string, number>[];
export const TUNED: string[] = [];
for (const pair of (process.env.TUNE ?? '').split(/\s+/).filter(Boolean)) {
  const [key, value] = pair.split('=') as [string, string];
  const group = groups.find((g) => key in g);
  if (!group || !Number.isFinite(Number(value))) throw new Error(`TUNE: nothing called ${key}, or not a number: ${value}`);
  group[key] = Number(value);
  TUNED.push(`${key} = ${value}`);
}
if (TUNED.length) console.log(`tuned: ${TUNED.join(', ')}`);
