// Lesson 6's routes (vision §3): where the frozen actor would drive from 12 spots on the
// map, for 3 seconds each, with no action noise (PPO actor mean, DQN argmax: the frozen
// test's rule). Each route starts like a map cell: facing the goal, speeds 0, full time.
// Deterministic: the same snapshot, goal and probe give the same lines.
import { deterministicSnapshotAction } from "../policy-evaluation.ts";
import type { PolicySnapshot } from "../policy-snapshot.ts";
import { POLICY_CONTROL_HZ } from "../robots.ts";
import type { Point } from "../types.ts";
import type { ValueMapCells, ValueProbe } from "./value-map.ts";

export const ROUTE_COLUMNS = 4;
export const ROUTE_ROWS = 3;
export const ROUTE_SECONDS = 3;
const ROUTE_STEPS = Math.ceil(ROUTE_SECONDS * POLICY_CONTROL_HZ);
/** A route never starts on top of the goal, where it would end before it is drawn. */
const MINIMUM_GOAL_DISTANCE_METERS = 0.5;

export type Route = {
  readonly start: Point;
  /** The robot's centre after every step, starting with `start`. */
  readonly points: readonly Point[];
  /** How the route ended early; null when it drove the full 3 s. */
  readonly ending: "goal" | "collision" | null;
};

/** A 4 × 3 lattice over the floor, each point moved to the nearest free map cell. */
export function routeStarts(grid: ValueMapCells): Point[] {
  const width = grid.columns * grid.cellWidth;
  const height = grid.rows * grid.cellHeight;
  const free = grid.cells.filter((cell) => cell.observation !== null && cell.goalDistance >= MINIMUM_GOAL_DISTANCE_METERS);
  const starts: Point[] = [];
  for (let row = 0; row < ROUTE_ROWS; row += 1) {
    for (let column = 0; column < ROUTE_COLUMNS; column += 1) {
      const target = { x: (column + 0.5) * width / ROUTE_COLUMNS, y: (row + 0.5) * height / ROUTE_ROWS };
      const nearest = free.reduce<(typeof free)[number] | null>((best, cell) => (
        !best || Math.hypot(cell.x - target.x, cell.y - target.y) < Math.hypot(best.x - target.x, best.y - target.y) ? cell : best
      ), null);
      if (nearest && !starts.some((start) => start.x === nearest.x && start.y === nearest.y)) starts.push({ x: nearest.x, y: nearest.y });
    }
  }
  return starts;
}

export function routes(policy: PolicySnapshot, probe: ValueProbe, grid: ValueMapCells): Route[] {
  const { environment } = probe;
  const { goal } = grid;
  return routeStarts(grid).map((start) => {
    let observation = environment.placeRobot({ ...start, heading: Math.atan2(goal.y - start.y, goal.x - start.x) }, goal);
    if (!observation) throw new Error("A route starts on a free cell");
    const points: Point[] = [{ ...start }];
    for (let step = 0; step < ROUTE_STEPS; step += 1) {
      const result = environment.step(deterministicSnapshotAction(policy, observation));
      points.push({ x: environment.x, y: environment.y });
      if (result.done) return { start, points, ending: result.success ? "goal" : result.reason === "collision" ? "collision" : null };
      observation = result.observation;
    }
    return { start, points, ending: null };
  });
}
