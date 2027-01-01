// The course run's speed guard (vision §5): it projects the run time from the first 3 s and
// offers a bundled run only where the lesson declares one.
import assert from "node:assert/strict";

import { COURSE_CHECKPOINTS } from "../lib/course/checkpoints.ts";
import type { LessonRunDefinition } from "../lib/course/lesson.ts";
import type { RunProgress } from "../lib/course/run-tracker.ts";
import { learningRateLesson } from "../lib/course/lessons/learning-rate.ts";
import { createSpeedWatch, fallbackRun, projectRun, SPEED_GUARD_LIMIT_SECONDS, SPEED_GUARD_MEASURE_MS, speedGuardTrips } from "../lib/course/speed-guard.ts";

// Too early to tell: no projection before 3 s of training.
assert.equal(projectRun({ samples: 3_000, elapsedMs: SPEED_GUARD_MEASURE_MS - 1, sampleBudget: 40_000 }), null);
// 1,000 steps/s → 40,000 steps take 40 s: within the limit.
const fast = projectRun({ samples: 3_000, elapsedMs: 3_000, sampleBudget: 40_000 })!;
assert.equal(fast.stepsPerSecond, 1_000);
assert.equal(fast.projectedSeconds, 40);
assert.equal(speedGuardTrips(fast), false);
// 800 steps/s → 50 s: over the limit.
const slow = projectRun({ samples: 2_400, elapsedMs: 3_000, sampleBudget: 40_000 })!;
assert.equal(slow.projectedSeconds, 50);
assert.equal(speedGuardTrips(slow), true);
assert.equal(SPEED_GUARD_LIMIT_SECONDS, 45);
// A run that has not trained a single step yet projects forever.
assert.equal(projectRun({ samples: 0, elapsedMs: 3_500, sampleBudget: 40_000 })!.projectedSeconds, Infinity);
// The test hook forces a projection, whatever the device does.
assert.equal(projectRun({ samples: 30_000, elapsedMs: 3_000, sampleBudget: 40_000, forcedSeconds: 120 })!.projectedSeconds, 120);

// The first seconds can fall before the first update (PPO collects 2,048 samples first): the
// watch decides once, at the first report after 3 s that includes an update (10 s at the latest),
// and stays silent for the rest of the run.
{
  const watch = createSpeedWatch(40_000);
  assert.equal(watch.observe({ samples: 2_000, elapsedMs: 2_000, updates: 0 }), null, "too early");
  assert.equal(watch.observe({ samples: 3_000, elapsedMs: 3_000, updates: 0 }), null, "1,000 steps/s while collecting says nothing yet");
  const tripped = watch.observe({ samples: 6_000, elapsedMs: 10_000, updates: 1 });
  assert.equal(tripped?.projectedSeconds, 40_000 / 600, "the first update showed the real speed");
  assert.equal(watch.observe({ samples: 6_500, elapsedMs: 12_000, updates: 1 }), null, "the guard trips once per run");
}
{
  const watch = createSpeedWatch(40_000);
  assert.equal(watch.observe({ samples: 4_000, elapsedMs: 4_000, updates: 1 }), null, "1,000 steps/s after an update: fast, decided");
  assert.equal(watch.observe({ samples: 20_000, elapsedMs: 40_000, updates: 8 }), null, "a run decided fast never trips late (throttling, a background tab)");
}
{
  const watch = createSpeedWatch(40_000);
  assert.equal(watch.observe({ samples: 1_500, elapsedMs: 9_000, updates: 0 }), null, "still collecting before 10 s");
  assert.equal(watch.observe({ samples: 1_800, elapsedMs: 10_000, updates: 0 })?.projectedSeconds, 40_000 / 180, "no update by 10 s decides on what it has");
}
// DQN's first 1,000 samples fill its memory without a gradient step and run fast: the watch
// leaves them out, else a 60 s run (667 steps/s after them) would project to 44 s.
{
  const watch = createSpeedWatch(40_000, 1_000);
  const dqn = watch.observe({ samples: 2_754, elapsedMs: 3_000, updates: 10 });
  assert.equal(dqn?.projectedSeconds, 39_000 / ((2_754 - 1_000) / 3), "warm-up samples count as free");
  assert.equal(speedGuardTrips(dqn), true);
}
{
  const forced = createSpeedWatch(40_000);
  assert.equal(forced.observe({ samples: 30_000, elapsedMs: 3_000, updates: 0, forcedSeconds: 120 })?.projectedSeconds, 120, "the test hook decides at 3 s");
}

// Lesson 2 runs 40k steps and declares no bundled run (vision §5 lists the 60k, DQN and challenge lessons).
for (const run of learningRateLesson.runs) assert.equal(fallbackRun(run, 0.001), null, `Lesson 2 run ${run.id} has no fallback`);

// A run with a bundled fallback finishes with the precomputed seed run and the policy the arena shows.
const progress: RunProgress = { samples: 60_000, sampleBudget: 60_000, tries: 300, successRate: 0.42, meanReward: 4.2, firstReward: -3.1, timeoutShare: 0.1, points: [{ samples: 60_000, successRate: 0.42, meanReward: 4.2 }], updates: 29, latestApproximateKl: 0.01, meanApproximateKl: 0.012, sigmaStart: 0.7, sigmaEnd: 0.4, firstGoalTry: 80 };
const fixture: LessonRunDefinition = { id: "a", label: "Run A", settings: { exploration: 0.7 }, sampleBudget: 60_000, fallback: { policy: COURSE_CHECKPOINTS["stone-garden"], progress } };
const finished = fallbackRun(fixture, 0.7)!;
assert.deepEqual(finished, { run: fixture, controlValue: 0.7, progress, seconds: 0, source: { policy: COURSE_CHECKPOINTS["stone-garden"] } });
// A run that takes the learner's control value has no single precomputed result.
assert.equal(fallbackRun({ ...fixture, settings: null }, 0.7), null);

console.log("speed guard smoke passed");
