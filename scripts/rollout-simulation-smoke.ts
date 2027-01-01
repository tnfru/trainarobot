// The last observation of a try trains the network; the first one of the next try steers the
// robot. Mixing them up teaches a value for a state the robot was never in.
import assert from "node:assert/strict";
import { DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_CUSTOM_LEVEL, DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { DEFAULT_ROBOT_ID, defaultRobotSensorRigId } from "../lib/robots.ts";
import { RolloutSimulation } from "../lib/rollout-simulation.ts";
import { seededRandom } from "../lib/seeded-random.ts";

const SEED = 17;
const TRIES = 3;
const FULL_SPEED_AHEAD = [10, 0];

const simulation = new RolloutSimulation({
  type: "init",
  generation: 4,
  environmentId: 2,
  lesson: 2,
  customLevel: DEFAULT_CUSTOM_LEVEL,
  arena: DEFAULT_ARENA,
  trainingConfig: DEFAULT_TRAINING_CONFIG,
  robotId: DEFAULT_ROBOT_ID,
  sensorRigId: defaultRobotSensorRigId(DEFAULT_ROBOT_ID),
  obstacleLayoutMode: "randomized",
  seed: SEED,
});
// The same robot on the same floors, stepped by hand.
const reference = new RobotEnvironment(2, seededRandom(SEED), { obstacleLayoutMode: "randomized", seed: SEED });
assert.deepEqual(simulation.observation, reference.reset());

let finishedTries = 0;
for (let requestId = 1; finishedTries < TRIES; requestId += 1) {
  const expected = reference.step(FULL_SPEED_AHEAD);
  const steps = reference.steps;
  const result = simulation.step(FULL_SPEED_AHEAD, requestId);
  assert.deepEqual([result.generation, result.environmentId, result.requestId], [4, 2, requestId]);
  assert.equal(result.steps, steps);
  assert.equal(result.reward, expected.reward);
  assert.deepEqual(
    [result.done, result.terminated, result.truncated, result.success, result.reason],
    [expected.done, expected.terminated, expected.truncated, expected.success, expected.reason],
  );
  assert.deepEqual(result.nextObservation, expected.observation, "training gets the observation the step ended in");
  assert.equal(result.frame !== null, steps % 2 === 0 || expected.done, "every second step and the last one are drawn");
  if (!expected.done) {
    assert.equal(result.collectorObservation, result.nextObservation);
    assert.equal(result.resetFrame, null);
    continue;
  }
  finishedTries += 1;
  assert.deepEqual(result.collectorObservation, reference.reset(), "the next action answers the new try's first observation");
  assert.notDeepEqual(result.collectorObservation, result.nextObservation);
  assert.deepEqual(result.resetFrame, reference.frame());
}

console.log(`Rollout simulation passed: ${TRIES} tries, last and first observations kept apart`);
