// Lesson 6's gate under other settings (#33): the value map's readings and the critic's
// spread on real tries, per seed, for the lesson run with extra settings on top. The lesson
// normalises rewards since #49 (on PPO defaults the critic barely tells spots apart at 60k);
// this measures levers and candidate seeds.
// Usage: node --experimental-strip-types scripts/value-map-probe.ts [--settings='{"normalizeRewardMagnitude":true}'] [--seeds=1337,17]
import { createCourseEnvironment } from "../lib/course/course-environment.ts";
import { lessonRunConfig } from "../lib/course/lesson-runs.ts";
import { valueMapLesson } from "../lib/course/lessons/value-map.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { deterministicSnapshotAction } from "../lib/policy-evaluation.ts";
import { snapshotValue } from "../lib/policy-snapshot.ts";
import { measureValueMap, VALUE_SNAPSHOTS_AT } from "./course-benchmark-value-map.ts";

/** Steps of frozen driving on another floor seed, for the critic's spread on states it really meets. */
const REAL_STATE_STEPS = 3_000;
const REAL_STATE_SEED = 99;

function option(name: string) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

const lesson = valueMapLesson;
const settings = JSON.parse(option("settings") ?? "{}");
const seeds = (option("seeds") ?? "1337,17,29,47,101").split(",").map(Number);
if (seeds.some((seed) => !Number.isSafeInteger(seed))) throw new Error("--seeds takes integers");
const config = courseRunConfig({ ...lessonRunConfig(lesson, lesson.runs[0], null), ...settings }, lesson.robot);
const fixed = (value: number | null) => value === null ? "-" : value.toFixed(1);

for (const seed of seeds) {
  const run = simulateRun({ scenario: lesson.scenario, robotId: lesson.robot, config, seed, sampleBudget: lesson.runs[0].sampleBudget, snapshotsAt: VALUE_SNAPSHOTS_AT });
  const { values, reading } = measureValueMap(lesson, config, run);
  const environment = createCourseEnvironment(lesson.scenario, lesson.robot, config, REAL_STATE_SEED);
  let observation = environment.reset();
  const real: number[] = [];
  for (let step = 0; step < REAL_STATE_STEPS; step += 1) {
    real.push(snapshotValue(run.value, observation));
    const result = environment.step(deterministicSnapshotAction(run.policy, observation));
    observation = result.done ? environment.reset() : result.observation;
  }
  real.sort((a, b) => a - b);
  const quantile = (share: number) => real[Math.floor(share * (real.length - 1))].toFixed(2);
  console.log(`seed ${seed}: success ${Math.round(run.successRate * 100)} %, map ${fixed(values.end.minimum)} to ${fixed(values.end.maximum)}, ~5 m ${fixed(reading.far)} vs ~1 m ${fixed(reading.near)}, next to blocks ${fixed(reading.nextToBlocks)} vs open ${fixed(reading.openAtSameDistance)}, r ${reading.distanceCorrelation.toFixed(2)}, brightest ${reading.brightest.goalDistance.toFixed(1)} m and darkest ${reading.darkest.goalDistance.toFixed(1)} m from the goal; critic on ${REAL_STATE_STEPS} real states p5/p50/p95 ${quantile(0.05)}/${quantile(0.5)}/${quantile(0.95)}`);
}
