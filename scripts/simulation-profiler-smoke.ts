import assert from "node:assert/strict";
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { getRobotProfile } from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import {
  SIMULATION_PROFILE_METRICS,
  SimulationProfiler,
} from "../lib/simulation-profiler.ts";

const originalPerformanceNow = performance.now;
let unprofiledNowCalls = 0;
performance.now = () => {
  unprofiledNowCalls += 1;
  return 0;
};
try {
  const unprofiled = new RobotEnvironment(4, seededRandom(123));
  unprofiled.reset();
  unprofiled.step([0, 0]);
  unprofiled.frame();
} finally {
  performance.now = originalPerformanceNow;
}
assert.equal(unprofiledNowCalls, 0, "profiling-disabled simulation must not read the clock");

let clock = 0;
const profiler = new SimulationProfiler(() => {
  clock += 0.25;
  return clock;
});
const seed = 0x51a7c0de;
const options = {
  training: { ...DEFAULT_TRAINING_CONFIG, lidarRays: 60 },
  robotProfile: getRobotProfile("turtlebot3-burger"),
  seed,
} as const;
const regular = new RobotEnvironment(4, seededRandom(seed), options);
const profiled = new RobotEnvironment(4, seededRandom(seed), { ...options, profiler });

assert.deepEqual(profiled.reset(), regular.reset(), "profiling must not change reset observations");
for (const action of [[0.4, -0.2], [0.75, 0.1], [-0.3, 0.5]]) {
  assert.deepEqual(profiled.step(action), regular.step(action), "profiling must not change step results");
}
assert.deepEqual(profiled.frame(), regular.frame(), "profiling must not change replay frames");

const snapshot = profiler.snapshot();
for (const metric of SIMULATION_PROFILE_METRICS) {
  assert.ok(snapshot.counts[metric] > 0, `${metric} must record calls`);
  assert.ok(snapshot.durationsMs[metric] > 0, `${metric} must record elapsed time`);
}
assert.equal(snapshot.counts.environmentStep, 3);

const baseline = profiler.snapshot();
profiled.step([0, 0]);
const delta = profiler.deltaSince(baseline);
assert.equal(delta.counts.environmentStep, 1);
assert.equal(delta.counts.collisionPhysics, 1);
assert.equal(delta.counts.lidar, 1);
assert.equal(delta.counts.observationAssembly, 1);

profiler.reset();
const resetSnapshot = profiler.snapshot();
for (const metric of SIMULATION_PROFILE_METRICS) {
  assert.equal(resetSnapshot.counts[metric], 0, `${metric} count must reset`);
  assert.equal(resetSnapshot.durationsMs[metric], 0, `${metric} duration must reset`);
}

console.log("simulation profiler smoke passed");
