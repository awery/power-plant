// What a historical sequence is made of: things done at times on the plant's clock, and inputs
// that follow a course between those times. A step made here waits for its time, then acts;
// while it waits, the inputs with a course are moved along it, the way a hand would turn them.
//
// Steps can be picked up part-way: one that acts says by the plant's state whether it has been
// done, and one that only marks a time is done once the clock has passed it.

import type { ChecklistStep, PlantSim, ScriptApi } from '../../../core/types';

/** An input's course: straight lines between (time on the plant's clock in s, value). */
export type Course = [number, number][];

export function valueAt(course: Course, time: number): number {
  const first = course[0]!;
  if (time <= first[0]) return first[1];
  for (let k = 1; k < course.length; k++) {
    const a = course[k - 1]!;
    const b = course[k]!;
    if (time <= b[0]) return b[0] > a[0] ? a[1] + ((b[1] - a[1]) * (time - a[0])) / (b[0] - a[0]) : b[1];
  }
  return course[course.length - 1]![1];
}

/** Bring an input steadily to a value by a time; where it is there already, hold it until then. */
async function bring(api: ScriptApi, id: string, value: number, time: number): Promise<void> {
  const left = time - api.sim.time;
  if (left > 1e-6 && api.sim.inputs[id] !== value) return api.set(id, value, left);
  if (api.sim.inputs[id] !== value) await api.set(id, value);
  if (time - api.sim.time > 1e-6) await api.until(() => api.sim.time >= time - 1e-6, time - api.sim.time + 120);
}

/** Move an input along its course from now until a time, corner by corner. */
async function follow(api: ScriptApi, id: string, course: Course, until: number): Promise<void> {
  for (const [corner] of course) {
    if (corner <= api.sim.time + 1e-6 || corner >= until - 1e-6) continue;
    await bring(api, id, valueAt(course, corner), corner);
  }
  await bring(api, id, valueAt(course, until), until);
}

export interface Moment {
  /** the time as the record gives it, as shown */
  at: string;
  /** the same on the plant's clock, s */
  time: number;
  text: string;
  detail: string;
  controls?: string[];
  /** what is done when the time has come */
  act?: (api: ScriptApi) => Promise<void> | void;
  /** by the plant's state, whether it has been done; left out, the step only marks its time */
  done?: (sim: PlantSim) => boolean;
  /** the clock asked for while waiting for the time (1 = real time) */
  pace: number;
  /** simulated seconds allowed after acting for `done` to come true (default 60) */
  timeout?: number;
}

/**
 * A step of a historical sequence.
 * @param courses inputs that follow a course while the sequence runs, by id
 */
export function moment(m: Moment, courses: Record<string, Course> = {}): ChecklistStep {
  return {
    at: m.at,
    text: m.text,
    detail: m.detail,
    controls: m.controls,
    done: (sim) => sim.time >= m.time - 1e-6 && (m.done ? m.done(sim) : true),
    auto: async (api) => {
      api.pace(m.pace);
      const waiting = m.time - api.sim.time;
      if (waiting > 1e-6) {
        // a run that is stopped leaves these unfinished: that is no error
        for (const [id, course] of Object.entries(courses)) follow(api, id, course, m.time).catch(() => {});
        await api.until(() => api.sim.time >= m.time - 1e-6, waiting + 120);
      }
      await m.act?.(api);
    },
    timeout: m.timeout ?? 60,
  };
}
