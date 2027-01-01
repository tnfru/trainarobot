// Lesson 7's action display: a course run records, per replay frame, what the policy did on
// the step into that frame while it trained (DQN: the chosen command, every Q-value and
// whether ε picked it at random; PPO: the mean and σ of its Gaussian). Recording only reads
// what action selection already produced, so the engine state, and with it every committed
// lesson number, stays exactly where it was.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frameAction, withFrameAction } from "../lib/course/action-trace.ts";
import { createCourseEnvironment } from "../lib/course/course-environment.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";
import { discreteActionsForDrive } from "../lib/discrete-actions.ts";
import { epsilonAtStep, indexOfMaximum } from "../lib/dqn.ts";
import { observationSize } from "../lib/environment.ts";
import { getRobotProfile } from "../lib/robots.ts";
import { createCpuRuntimeTrainingEngine } from "../lib/runtime-training-engine.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import type { SelectedTrainingAction } from "../lib/training-engine.ts";
import { environmentSeed, trainerSeeds } from "../lib/trainer-seeds.ts";
import type { AlgorithmId } from "../lib/algorithms.ts";
import type { FrameAction } from "../lib/types.ts";

const ROBOT = "turtlebot3";
const driveModel = getRobotProfile(ROBOT).simulationSpec.drive.model;

/** A short course run as the trainer worker steps it, keeping every step's frame action. */
function tracedRun(algorithmId: AlgorithmId, sampleBudget: number) {
  const config = courseRunConfig({ algorithmId }, ROBOT);
  const seeds = trainerSeeds(1337, 0);
  const engine = createCpuRuntimeTrainingEngine({ ...config, observationSize: observationSize(config.lidarRays, config.lidarFrameStack), driveModel, random: seededRandom(seeds.engine) });
  const slots = Array.from({ length: config.rolloutEnvironments }, (_, environmentId) => {
    const environment = createCourseEnvironment(1, ROBOT, config, environmentSeed(seeds.seed, environmentId));
    return { environmentId, environment, observation: environment.reset() };
  });
  const traced: { before: number; action: FrameAction }[] = [];
  let samples = 0;
  while (samples < sampleBudget) {
    const observations = slots.map((slot) => slot.observation);
    const actions = engine.selectActions(observations, slots.map((slot) => slot.environmentId)) as SelectedTrainingAction[];
    const results = slots.map((slot, index) => slot.environment.step(actions[index].environmentAction));
    void engine.recordTransitions(results.map((result, index) => ({ environmentId: slots[index].environmentId, observation: observations[index], selectedAction: actions[index], reward: result.reward, nextObservation: result.observation, terminated: result.terminated, truncated: result.truncated })));
    const before = samples;
    samples += results.length;
    results.forEach((result, index) => {
      const action = frameAction(actions[index], samples);
      assert.ok(action, `${algorithmId}: every CPU step has a frame action`);
      traced.push({ before, action });
      slots[index].observation = result.done ? slots[index].environment.reset() : result.observation;
    });
  }
  return { config, traced, fingerprint: engine.policyStateFingerprint?.() ?? "" };
}

const DQN_SAMPLES = 4_096;
const dqn = tracedRun("dqn", DQN_SAMPLES);
const commands = discreteActionsForDrive(driveModel).length;
let explored = 0;
for (const { before, action } of dqn.traced) {
  assert.equal(action.algorithmId, "dqn");
  if (action.algorithmId !== "dqn") continue;
  assert.equal(action.qValues.length, commands, "one Q-value per discrete command");
  assert.ok(action.qValues.every(Number.isFinite));
  assert.ok(Number.isInteger(action.actionIndex) && action.actionIndex >= 0 && action.actionIndex < commands);
  // The batch selects before its transitions count, so ε is the one at the samples before it.
  assert.equal(action.epsilon, epsilonAtStep(before, dqn.config.exploration, dqn.config.explorationDecaySteps), "ε follows epsilonAtStep");
  if (action.explored) explored += 1;
  else assert.equal(action.actionIndex, indexOfMaximum(action.qValues), "a greedy pick is the highest Q-value");
  assert.equal(action.samples, before + dqn.config.rolloutEnvironments, "the frame carries the samples after its batch");
}
const meanEpsilon = dqn.traced.reduce((sum, { action }) => sum + (action.algorithmId === "dqn" ? action.epsilon : 0), 0) / dqn.traced.length;
assert.ok(Math.abs(explored / dqn.traced.length - meanEpsilon) < 0.03, `random picks ${explored}/${dqn.traced.length} must match ε ${meanEpsilon.toFixed(3)}`);
assert.ok(dqn.traced.some(({ action }) => action.algorithmId === "dqn" && !action.explored), "ε below 1 leaves greedy picks");

const ppo = tracedRun("ppo", 2_048);
for (const { action } of ppo.traced) {
  assert.equal(action.algorithmId, "ppo");
  if (action.algorithmId !== "ppo") continue;
  assert.equal(action.mean.length, 2, "PPO's mean has a speed and a turn");
  assert.equal(action.sigma.length, 2);
  assert.ok(action.mean.every(Number.isFinite) && action.sigma.every((sigma) => sigma > 0 && Number.isFinite(sigma)));
}
const firstPpo = ppo.traced[0].action;
assert.ok(firstPpo.algorithmId === "ppo" && firstPpo.sigma.every((sigma) => Math.abs(sigma - ppo.config.exploration) < 1e-12), "a fresh PPO policy starts at the configured σ");

// A frame keeps its pose and only gains the action; another engine's context records nothing.
const frame = { x: 1, y: 2, heading: 0, goalX: 3, goalY: 4, lidar: [1], obstacles: [] };
const unknown: SelectedTrainingAction = { environmentAction: [0, 0], context: { algorithmId: "dqn", actionIndex: 2 } };
assert.equal(frameAction(unknown, 8), null, "a context without Q-values (the WebGPU engine) records no action");
assert.deepEqual(withFrameAction(frame, unknown, 8), frame);
assert.deepEqual(withFrameAction(frame, { environmentAction: [0, 0], context: { algorithmId: "ppo", action: [0, 0], mean: [0.5, -0.2], sigma: [0.7, 0.7] } }, 512), { ...frame, action: { algorithmId: "ppo", mean: [0.5, -0.2], sigma: [0.7, 0.7], samples: 512 } });

// The engine fingerprint does not move: the same states as before the trace existed
// (measured on main at 06dc3fe), on both algorithms.
const fingerprint = (algorithmId: AlgorithmId) => {
  const run = simulateRun({ scenario: 1, robotId: ROBOT, config: courseRunConfig({ algorithmId }, ROBOT), seed: 1337, sampleBudget: DQN_SAMPLES });
  return `${run.policyStateFingerprint}:${run.tries}`;
};
assert.equal(fingerprint("dqn"), "b93710e8:13", "recording DQN's Q-values must not change training");
assert.equal(fingerprint("ppo"), "763b6ecf:17", "recording PPO's mean and σ must not change training");
assert.equal(dqn.fingerprint, "b93710e8", "the traced loop trains exactly as simulateRun");

// The worker records the trace on course runs only, through this module.
const worker = readFileSync(new URL("../workers/trainer.worker.ts", import.meta.url), "utf8");
assert.match(worker, /withFrameAction\(result\.frame, selectedActions\[index\], sampleCount\)/, "the worker records each frame's action from the step's own selection");
assert.match(worker, /runSampleBudget !== null \? withFrameAction/, "lab replays stay without the trace");

console.log("action trace smoke passed");
