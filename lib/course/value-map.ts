// Lesson 6's value map (vision §3): what the critic expects to collect from each spot.
//
// API:
//   createValueProbe(scenario, robotId, config) → a probe environment of its own, never the
//     training one; it draws no random numbers after construction
//   valueMapCells(probe, goal) → the grid with one synthetic observation per free cell: the
//     LiDAR scan at the cell centre, heading toward the goal, speeds 0, full time left.
//     The scans are the expensive part and depend on the goal only, so callers keep the
//     cells until the goal moves.
//   valueMap(snapshot, cells) → the snapshot's value per cell (the critic's output: scaled
//     units when the run normalises rewards, as Lesson 6 does) and the brightest and darkest cell
//   valueMapSummary(start, end, cells) → the fresh and the trained map's extremes and how far
//     the trained map's brightest and darkest cells are from the goal, which the verdict
//     quotes; the browser and the course benchmark compute it the same way
//   valueMapReading(map, cells) → what the gate measures: the value ~5 m and ~1 m from the
//     goal, and next to blocks against the open floor at the same distance
import { goalBlocked, type RobotEnvironment } from "../environment.ts";
import { goalVisibleMarginMeters } from "../goal.ts";
import { snapshotValue, type ValueSnapshot } from "../policy-snapshot.ts";
import type { RobotId } from "../robots.ts";
import type { LessonId, Obstacle, Point, TrainingConfig } from "../types.ts";
import { createCourseEnvironment } from "./course-environment.ts";

/** Where the lesson's goal sits until the learner drags it: mid-height near the right wall. */
export const VALUE_MAP_GOAL: Readonly<Point> = Object.freeze({ x: 5.5, y: 1.5 });
/**
 * One colour scale for the whole run, in the critic's scaled units, from 0 (darkest) up. It
 * covers every benchmark seed's map at 60k (at most 3.8, experiments/course/value-map), so the
 * map brightens as the critic learns instead of stretching noise over the colours.
 */
export const VALUE_SCALE = 4;
/** The refresh while a run trains (vision §3: about every 2 s). */
export const VALUE_MAP_REFRESH_MS = 2_000;

/** 24 × 12 cells of 25 cm on the 6 × 3 m floor: finer than the robot, cheap to refresh. */
export const VALUE_MAP_COLUMNS = 24;
export const VALUE_MAP_ROWS = 12;
/** The probe's own environment seed; with fixed blocks it only picks the unused first spawn. */
const PROBE_SEED = 6;
/** A cell whose centre is this close to a block counts as "next to" it (robot radius ~0.11 m plus a cell). */
const NEXT_TO_BLOCK_METERS = 0.4;
/** Distance bands of the gate (vision §3: ~150 points at 5 m, ~80 at 1 m from the goal). */
const FAR_BAND = { from: 4.5, to: 5.5 } as const;
const NEAR_BAND = { from: 0.75, to: 1.25 } as const;
/** Open cells within this distance of a block cell's own goal distance are its comparison. */
const MATCHED_BAND_METERS = 0.25;

export type ValueProbe = { readonly environment: RobotEnvironment };

export type ValueMapCell = {
  readonly column: number;
  readonly row: number;
  readonly x: number;
  readonly y: number;
  readonly goalDistance: number;
  /** Distance from the cell centre to the nearest block's edge; Infinity on an empty floor. */
  readonly blockDistance: number;
  /** Null where the robot would touch a wall or a block. */
  readonly observation: readonly number[] | null;
};

export type ValueMapCells = {
  readonly goal: Point;
  readonly columns: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly cells: readonly ValueMapCell[];
};

export type ValueMap = {
  /** Row-major, null for a blocked cell. */
  readonly values: readonly (number | null)[];
  readonly minimum: number;
  readonly maximum: number;
  /** Indices into `values`. */
  readonly brightest: number;
  readonly darkest: number;
};

export function createValueProbe(scenario: LessonId, robotId: RobotId, config: TrainingConfig): ValueProbe {
  return { environment: createCourseEnvironment(scenario, robotId, config, PROBE_SEED) };
}

function distanceToObstacle(x: number, y: number, obstacle: Obstacle) {
  const dx = Math.max(obstacle.x - x, 0, x - (obstacle.x + obstacle.width));
  const dy = Math.max(obstacle.y - y, 0, y - (obstacle.y + obstacle.height));
  return Math.hypot(dx, dy);
}

export function valueMapCells(probe: ValueProbe, goal: Point): ValueMapCells {
  const { environment } = probe;
  const { arena } = environment;
  const cellWidth = arena.widthMeters / VALUE_MAP_COLUMNS;
  const cellHeight = arena.heightMeters / VALUE_MAP_ROWS;
  const obstacles = environment.frame().obstacles;
  const cells: ValueMapCell[] = [];
  for (let row = 0; row < VALUE_MAP_ROWS; row += 1) {
    for (let column = 0; column < VALUE_MAP_COLUMNS; column += 1) {
      const x = (column + 0.5) * cellWidth;
      const y = (row + 0.5) * cellHeight;
      const heading = Math.atan2(goal.y - y, goal.x - x);
      cells.push({
        column,
        row,
        x,
        y,
        goalDistance: Math.hypot(goal.x - x, goal.y - y),
        blockDistance: Math.min(Infinity, ...obstacles.map((obstacle) => distanceToObstacle(x, y, obstacle))),
        observation: environment.placeRobot({ x, y, heading }, goal),
      });
    }
  }
  return { goal: { ...goal }, columns: VALUE_MAP_COLUMNS, rows: VALUE_MAP_ROWS, cellWidth, cellHeight, cells };
}

/**
 * Where a dragged goal may go: inside the margin a try's goal keeps from the walls and
 * where the environment would place a goal. Out of bounds is clamped in; a spot on a block returns null.
 */
export function dragGoalTo(probe: ValueProbe, point: Point): Point | null {
  const { arena } = probe.environment;
  const margin = goalVisibleMarginMeters(arena);
  const goal = {
    x: Math.max(margin, Math.min(arena.widthMeters - margin, point.x)),
    y: Math.max(margin, Math.min(arena.heightMeters - margin, point.y)),
  };
  return goalBlocked(goal, probe.environment.frame().obstacles, arena) ? null : goal;
}

export function valueMap(snapshot: ValueSnapshot, grid: ValueMapCells): ValueMap {
  const values = grid.cells.map((cell) => cell.observation ? snapshotValue(snapshot, cell.observation) : null);
  let brightest = -1;
  let darkest = -1;
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) return;
    if (brightest < 0 || value > values[brightest]!) brightest = index;
    if (darkest < 0 || value < values[darkest]!) darkest = index;
  });
  if (brightest < 0) throw new Error("The value map has no free cell with a finite value");
  return { values, minimum: values[darkest]!, maximum: values[brightest]!, brightest, darkest };
}

/** 0 for the darkest colour, 1 for the brightest; values outside the scale are clamped. */
export function valueLevel(value: number) {
  return Math.max(0, Math.min(1, value / VALUE_SCALE));
}

/** One decimal, as the map's readout and the verdict show a value; never "-0.0". */
export function valueText(value: number) {
  const rounded = Math.round(value * 10) / 10;
  return (rounded || 0).toFixed(1);
}

export type ValueRange = { readonly minimum: number; readonly maximum: number };
/** The trained map's range and how far (m) its brightest and darkest cells are from the goal. */
export type TrainedValueRange = ValueRange & { readonly brightestGoalDistance: number; readonly darkestGoalDistance: number };
export type ValueMapSummary = { readonly start: ValueRange; readonly end: TrainedValueRange };

export function valueMapSummary(start: ValueMap, end: ValueMap, grid: ValueMapCells): ValueMapSummary {
  const { brightest, darkest } = extremeCells(end, grid);
  return {
    start: { minimum: start.minimum, maximum: start.maximum },
    end: { minimum: end.minimum, maximum: end.maximum, brightestGoalDistance: brightest.goalDistance, darkestGoalDistance: darkest.goalDistance },
  };
}

/** Where the map's brightest and darkest cells sit: from the goal and from the nearest block. */
function extremeCells(map: ValueMap, grid: ValueMapCells) {
  const where = (index: number) => ({ goalDistance: grid.cells[index].goalDistance, blockDistance: grid.cells[index].blockDistance });
  return { brightest: where(map.brightest), darkest: where(map.darkest) };
}

export type ValueMapReading = {
  /** Mean value of the free cells about 5 m and about 1 m from the goal; null without such cells. */
  readonly far: number | null;
  readonly near: number | null;
  /** Mean value next to blocks, and of the open cells at the same goal distances. */
  readonly nextToBlocks: number | null;
  readonly openAtSameDistance: number | null;
  /** Pearson correlation of value and goal distance over the open cells. */
  readonly distanceCorrelation: number;
  readonly brightest: { readonly goalDistance: number; readonly blockDistance: number };
  readonly darkest: { readonly goalDistance: number; readonly blockDistance: number };
};

function mean(values: readonly number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function correlation(pairs: readonly (readonly [number, number])[]) {
  const meanX = mean(pairs.map(([x]) => x)) ?? 0;
  const meanY = mean(pairs.map(([, y]) => y)) ?? 0;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (const [x, y] of pairs) {
    covariance += (x - meanX) * (y - meanY);
    varianceX += (x - meanX) ** 2;
    varianceY += (y - meanY) ** 2;
  }
  return varianceX > 0 && varianceY > 0 ? covariance / Math.sqrt(varianceX * varianceY) : 0;
}

export function valueMapReading(map: ValueMap, grid: ValueMapCells): ValueMapReading {
  const free = grid.cells.flatMap((cell, index) => map.values[index] === null ? [] : [{ cell, value: map.values[index] }]);
  const inBand = (band: { from: number; to: number }) => mean(free.filter(({ cell }) => cell.goalDistance >= band.from && cell.goalDistance <= band.to).map(({ value }) => value));
  const nextTo = free.filter(({ cell }) => cell.blockDistance <= NEXT_TO_BLOCK_METERS);
  const open = free.filter(({ cell }) => cell.blockDistance > NEXT_TO_BLOCK_METERS);
  const matched = open.filter(({ cell }) => nextTo.some((block) => Math.abs(block.cell.goalDistance - cell.goalDistance) <= MATCHED_BAND_METERS));
  return {
    far: inBand(FAR_BAND),
    near: inBand(NEAR_BAND),
    nextToBlocks: mean(nextTo.map(({ value }) => value)),
    openAtSameDistance: mean(matched.map(({ value }) => value)),
    distanceCorrelation: correlation(open.map(({ cell, value }) => [cell.goalDistance, value] as const)),
    ...extremeCells(map, grid),
  };
}
