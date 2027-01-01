// The value export for Lesson 6 (#33): the critic (PPO) or the Q-network (DQN) leaves the
// engine as its own snapshot, next to the actor. The leaderboard artifact stays actor-only
// and byte-identical, and exporting changes no training state.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { checkpointArtifact } from "../lib/course/checkpoints.ts";
import { createCourseEnvironment } from "../lib/course/course-environment.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";
import { observationSize } from "../lib/environment.ts";
import { densePolicyOutput, snapshotValue } from "../lib/policy-snapshot.ts";
import { getRobotProfile } from "../lib/robots.ts";
import { createCpuRuntimeTrainingEngine } from "../lib/runtime-training-engine.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import type { SelectedTrainingAction } from "../lib/training-engine.ts";

// 1. The leaderboard artifact of a short Stone garden run on seed 1337, hashed on main
// before the value export existed (259a9a0). Any change to the wire would move it.
const ARTIFACT_SHA256 = {
  ppo: "ede3c4b7ea8290cac66c6dce4ded5b4e1dbed69d429619441507205d68dcdc6a",
  dqn: "339d10de02dcae5819d2cdf182f56e5b9d207c832ef6e5f726a4de96f34f7977",
} as const;
const STATE_FINGERPRINT = { ppo: "c2de2406", dqn: "5c1e117a" } as const;
for (const algorithmId of ["ppo", "dqn"] as const) {
  const config = courseRunConfig({ algorithmId }, "turtlebot3");
  const run = simulateRun({ scenario: 2, robotId: "turtlebot3", config, seed: 1337, sampleBudget: 1_536 });
  const artifact = JSON.stringify(checkpointArtifact(2, config, run.policy));
  assert.equal(createHash("sha256").update(artifact).digest("hex"), ARTIFACT_SHA256[algorithmId], `${algorithmId}: the leaderboard artifact must stay byte-identical`);
  assert.equal(run.policyStateFingerprint, STATE_FINGERPRINT[algorithmId], `${algorithmId}: the training state must not move`);
  assert.doesNotMatch(artifact, /critic|readout/, `${algorithmId}: the artifact carries the actor only`);
}

// 2. The exported value equals the engine's own: PPO's critic value, DQN's max Q.
for (const algorithmId of ["ppo", "dqn"] as const) {
  const config = courseRunConfig({ algorithmId }, "turtlebot3");
  const options = {
    ...config,
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    driveModel: getRobotProfile("turtlebot3").simulationSpec.drive.model,
  };
  const engine = createTrainingEngine({ ...options, random: seededRandom(11) });
  const environment = createCourseEnvironment(2, "turtlebot3", config, 5);
  let observation = environment.reset();
  // Enough steps for PPO updates and DQN learning past its warm-up.
  for (let step = 0; step < 1_600; step += 1) {
    const selected = engine.selectAction(observation);
    const result = environment.step(selected.environmentAction);
    engine.recordTransition({ environmentId: 0, observation, selectedAction: selected, reward: result.reward, nextObservation: result.observation, terminated: result.terminated, truncated: result.truncated });
    observation = result.done ? environment.reset() : result.observation;
  }
  assert.ok(engine.updateCount > 0, `${algorithmId}: the check needs a trained network`);
  const fixed = environment.reset();
  const before = engine.diagnostics();
  const snapshot = engine.valueSnapshot();
  assert.deepEqual(engine.diagnostics(), before, `${algorithmId}: exporting must not touch the training state`);
  assert.equal(snapshot.metadata, engine.metadata());
  if (algorithmId === "ppo") {
    assert.equal(snapshot.readout, "critic");
    assert.equal(snapshot.layers.at(-1)!.outputSize, 1, "the critic has one output");
    const inEngine = (engine.selectAction(fixed) as SelectedTrainingAction & { context: { value: number } }).context.value;
    assert.equal(snapshotValue(snapshot, fixed), inEngine, "the exported critic must give the in-engine value");
    assert.notDeepEqual(snapshot.layers, engine.policySnapshot().layers, "the critic is not the actor");
  } else {
    assert.equal(snapshot.readout, "max-q");
    assert.deepEqual(snapshot.layers, engine.policySnapshot().layers, "DQN's value comes from its online network");
    assert.equal(snapshotValue(snapshot, fixed), Math.max(...densePolicyOutput(engine.policySnapshot(), fixed)));
  }
  // The runtime wrapper the trainer worker uses exports the same snapshot.
  const runtime = createCpuRuntimeTrainingEngine({ ...options, random: seededRandom(11) });
  assert.deepEqual(runtime.valueSnapshot(), createTrainingEngine({ ...options, random: seededRandom(11) }).valueSnapshot());
}

console.log("value snapshot smoke passed");
