// The course benchmark's value-map part (Lesson 6): the summary the verdict quotes, and the
// gate's readings on the lesson's goal and on a dragged one. `scripts/course-benchmark.ts`
// calls it for lessons with `valueMap`; the numbers are what the browser computes.
import type { LessonDefinition } from "../lib/course/lesson.ts";
import type { SimulatedRun } from "../lib/course/run-simulation.ts";
import type { TrainingConfig } from "../lib/types.ts";
import {
  createValueProbe,
  VALUE_MAP_GOAL,
  valueMap,
  valueMapCells,
  valueMapReading,
  valueMapSummary,
  type ValueMapReading,
  type ValueMapSummary,
} from "../lib/course/value-map.ts";

/** A goal dragged to the opposite wall: does the map follow it? */
export const DRAGGED_GOAL = { x: 0.5, y: 1.5 } as const;
/** The fresh critic, before the first sample: the verdict's "at the start". */
export const VALUE_SNAPSHOTS_AT = [0] as const;

export type ValueMapMeasurement = {
  values: ValueMapSummary;
  reading: ValueMapReading;
  dragged: ValueMapReading;
};

export function measureValueMap(lesson: LessonDefinition, config: TrainingConfig, run: SimulatedRun): ValueMapMeasurement {
  const probe = createValueProbe(lesson.scenario, lesson.robot, config);
  const grid = valueMapCells(probe, VALUE_MAP_GOAL);
  const dragged = valueMapCells(probe, DRAGGED_GOAL);
  const end = valueMap(run.value, grid);
  return {
    values: valueMapSummary(valueMap(run.snapshots[0].value, grid), end, grid),
    reading: valueMapReading(end, grid),
    dragged: valueMapReading(valueMap(run.value, dragged), dragged),
  };
}

const fixed = (value: number | null, digits = 1) => value === null ? "-" : value.toFixed(digits);

function readingCells(reading: ValueMapReading) {
  return `${fixed(reading.far)} / ${fixed(reading.near)}, ${fixed(reading.nextToBlocks)} / ${fixed(reading.openAtSameDistance)}, r ${reading.distanceCorrelation.toFixed(2)}, brightest ${reading.brightest.goalDistance.toFixed(1)} m, darkest ${reading.darkest.goalDistance.toFixed(1)} m`;
}

export function valueMapSection(seeds: readonly number[], measured: Record<number, ValueMapMeasurement>) {
  return [
    "## Value map",
    "",
    `Critic output (scaled units: the lesson normalises rewards) on the 24 × 12 grid of \`lib/course/value-map.ts\`, goal at (${VALUE_MAP_GOAL.x}, ${VALUE_MAP_GOAL.y}) m; "dragged" moves it to (${DRAGGED_GOAL.x}, ${DRAGGED_GOAL.y}) m. Start is the fresh critic, end the critic at the budget. Gate columns: mean value about 5 m / about 1 m from the goal, next to blocks (≤ 0.4 m) / open cells at the same goal distance, the correlation of value and goal distance over open cells, and how far the brightest and darkest cells are from the goal.`,
    "",
    "| Seed | Start | End | Gate, lesson goal | Gate, dragged goal |",
    "| ---: | ---: | ---: | --- | --- |",
    ...seeds.map((seed) => {
      const { values, reading, dragged } = measured[seed];
      return `| ${seed} | ${fixed(values.start.minimum)} to ${fixed(values.start.maximum)} | ${fixed(values.end.minimum)} to ${fixed(values.end.maximum)} | ${readingCells(reading)} | ${readingCells(dragged)} |`;
    }),
    "",
  ];
}
