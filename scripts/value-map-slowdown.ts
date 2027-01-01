// Lesson 6's cost to the trainer (#33): steps per second of the lesson run on its seed with
// the value map refreshed every 2 s, against the same run without it. Node runs trainer and
// map in one thread, so "on" also pays the map itself, which the browser computes on the
// main thread next to the trainer worker: an upper bound on the browser's slowdown.
// On a shared host the wall clock of two runs differs by more than 5 % on its own, so the
// gate is the refresh work timed inside the "on" runs, as a share of their run time; the
// paired steps per second are recorded next to it.
// Usage: node --experimental-strip-types scripts/value-map-slowdown.ts [--pairs=3]
// Writes experiments/course/value-map/slowdown.json; the README's notes quote it.
import { writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

import { lessonRunConfig } from "../lib/course/lesson-runs.ts";
import { valueMapLesson } from "../lib/course/lessons/value-map.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";
import { createValueProbe, VALUE_MAP_GOAL, VALUE_MAP_REFRESH_MS, valueMap, valueMapCells } from "../lib/course/value-map.ts";
import type { ValueSnapshot } from "../lib/policy-snapshot.ts";

/** The browser's slowdown budget (issue #33). */
const MAXIMUM_SLOWDOWN = 0.05;

const pairs = Number(process.argv.slice(2).find((argument) => argument.startsWith("--pairs="))?.slice(8) ?? 3);
if (!Number.isInteger(pairs) || pairs < 1) throw new Error("--pairs must be a positive integer");
const lesson = valueMapLesson;
const run = lesson.runs[0];
const config = lessonRunConfig(lesson, run, null);
const grid = valueMapCells(createValueProbe(lesson.scenario, lesson.robot, config), VALUE_MAP_GOAL);

function timed(refresh: boolean) {
  let refreshes = 0;
  let refreshMs = 0;
  let exportMs = 0;
  let last = performance.now();
  const started = performance.now();
  const result = simulateRun({
    scenario: lesson.scenario,
    robotId: lesson.robot,
    config,
    seed: lesson.seed,
    sampleBudget: run.sampleBudget,
    onBatch: refresh ? (engine) => {
      if (performance.now() - last < VALUE_MAP_REFRESH_MS) return;
      const begun = performance.now();
      last = begun;
      // The worker's export and the postMessage copy, then the main thread's map.
      const copy = structuredClone(engine.valueSnapshot() as ValueSnapshot);
      exportMs += performance.now() - begun;
      valueMap(copy, grid);
      refreshMs += performance.now() - begun;
      refreshes += 1;
    } : undefined,
  });
  const seconds = (performance.now() - started) / 1000;
  return { stepsPerSecond: result.samples / seconds, seconds, refreshes, refreshShare: refreshMs / 1000 / seconds, exportShare: exportMs / 1000 / seconds, fingerprint: result.policyStateFingerprint, successRate: result.successRate };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const off: ReturnType<typeof timed>[] = [];
const on: ReturnType<typeof timed>[] = [];
for (let pair = 0; pair < pairs; pair += 1) {
  // Alternate the order so a warming or busier host does not favour one side.
  if (pair % 2 === 0) { off.push(timed(false)); on.push(timed(true)); } else { on.push(timed(true)); off.push(timed(false)); }
  process.stderr.write(`pair ${pair + 1}: off ${off.at(-1)!.stepsPerSecond.toFixed(0)} steps/s, on ${on.at(-1)!.stepsPerSecond.toFixed(0)} steps/s (${on.at(-1)!.refreshes} refreshes, ${(on.at(-1)!.refreshShare * 100).toFixed(2)} % of the run)\n`);
}
if (new Set([...off, ...on].map(({ fingerprint }) => fingerprint)).size !== 1) throw new Error("The map refresh changed the training state");
const offMedian = median(off.map(({ stepsPerSecond }) => stepsPerSecond));
const onMedian = median(on.map(({ stepsPerSecond }) => stepsPerSecond));
const wallSlowdown = 1 - onMedian / offMedian;
// The gate: the refresh work's share of the run, the slowdown it causes on an idle host.
const slowdown = median(on.map(({ refreshShare }) => refreshShare));
const trainerShare = median(on.map(({ exportShare }) => exportShare));
const summary = {
  lesson: lesson.slug,
  seed: lesson.seed,
  samples: run.sampleBudget,
  refreshMs: VALUE_MAP_REFRESH_MS,
  host: { cpus: cpus().length, loadAverage: Number(loadavg()[0].toFixed(1)) },
  stepsPerSecond: { off: Math.round(offMedian), on: Math.round(onMedian) },
  wallSlowdown: Number(wallSlowdown.toFixed(4)),
  slowdown: Number(slowdown.toFixed(4)),
  trainerWorkerShare: Number(trainerShare.toFixed(5)),
  runs: { off, on },
  sameTrainingState: true,
};
writeFileSync(resolve("experiments/course/value-map/slowdown.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`VALUE_MAP_SLOWDOWN off=${summary.stepsPerSecond.off} on=${summary.stepsPerSecond.on} steps/s wall=${(wallSlowdown * 100).toFixed(1)}% refresh work=${(slowdown * 100).toFixed(2)}% of the run, trainer side ${(trainerShare * 100).toFixed(3)}%`);
if (slowdown >= MAXIMUM_SLOWDOWN) {
  console.error(`The map refresh slows the trainer by ${(slowdown * 100).toFixed(1)} %, the budget is ${MAXIMUM_SLOWDOWN * 100} %`);
  process.exit(1);
}
