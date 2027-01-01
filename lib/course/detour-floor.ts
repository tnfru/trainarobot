import type { CustomLevel } from "../types.ts";

/**
 * Lesson 5 part 2's floor (#45): the robot's straight line to the goal ends in a 0.5 m wall,
 * and the short way round passes its lower end, 0.12 m below that line. Found with
 * `scripts/dead-end-probe.ts` (map `11-offset-closer-goal`; every candidate is in
 * `experiments/course/discount-factor/notes.md`). Any change to a number here changes what
 * Lesson 5 measured on it.
 */
export const DETOUR_FLOOR: CustomLevel = {
  schemaVersion: 2,
  coordinateSpace: "meters",
  arena: { widthMeters: 6, heightMeters: 3 },
  robot: { x: 1, y: 1.5 },
  goal: { x: 3.2, y: 1.5 },
  obstacles: [{ x: 2, y: 1.38, width: 0.12, height: 0.5 }],
};
