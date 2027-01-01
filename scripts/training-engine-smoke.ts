// Both training engines: same seed, same result; a full update; what clearing the experience removes.
import { ALGORITHM_IDS } from "../lib/algorithms.ts";
import {
  createAlgorithmExplorationMemory,
  DEFAULT_TRAINING_CONFIG,
  trainingConfigForAlgorithm,
} from "../lib/config.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import { observationSize, RobotEnvironment } from "../lib/environment.ts";
import { optimizerStateMagnitude } from "../lib/optimizer.ts";
import { DEFAULT_ROBOT_ID, getRobotProfile, ROBOT_IDS } from "../lib/robots.ts";
import type { TrainingConfig } from "../lib/types.ts";

const driveLevel = { robot: { x: 0.5, y: 0.5 }, goal: { x: 0.9, y: 0.5 }, obstacles: [] };

const tunedPpoConfig: TrainingConfig = {
  ...DEFAULT_TRAINING_CONFIG,
  learningRate: 0.00055,
  exploration: 0.45,
  goalReward: 31,
  collisionPenalty: 21,
  rewardPreset: "sparse",
  lidarRays: 120,
};
const explorationMemory = createAlgorithmExplorationMemory(tunedPpoConfig);
const firstDqnVisit = trainingConfigForAlgorithm(tunedPpoConfig, "dqn", DEFAULT_ROBOT_ID, explorationMemory.dqn);

const createSeededRandom = (initialSeed: number) => {
  let seed = initialSeed;
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
};
const diagnosticsFingerprint = (engine: ReturnType<typeof createTrainingEngine>) => {
  const diagnostics = engine.diagnostics();
  return JSON.stringify({
    updates: engine.updateCount,
    environmentSteps: diagnostics.environmentSteps,
    bufferedSamples: diagnostics.bufferedSamples,
    policyParameters: diagnostics.policyParameters.map((values) => Array.from(values)),
    optimizerStates: diagnostics.optimizerStates.map((snapshot) => ({
      optimizerId: snapshot.optimizerId,
      step: snapshot.step,
      firstMoments: snapshot.firstMoments.map((values) => Array.from(values)),
      secondMoments: snapshot.secondMoments.map((values) => Array.from(values)),
    })),
  });
};
for (const algorithmId of ALGORITHM_IDS) {
  const config = trainingConfigForAlgorithm(DEFAULT_TRAINING_CONFIG, algorithmId);
  const createSeededEngine = () => createTrainingEngine({
    algorithmId,
    observationSize: 3,
    learningRate: config.learningRate,
    exploration: config.exploration,
    optimizerId: config.optimizerId,
    maxGradientNorm: config.maxGradientNorm,
    learningRateSchedule: config.learningRateSchedule,
    networkPreset: config.networkPreset,
    networkDepth: config.networkDepth,
    networkWidth: config.networkWidth,
    driveModel: "differential",
    random: createSeededRandom(41),
  });
  const firstEngine = createSeededEngine();
  const secondEngine = createSeededEngine();
  const transitionCount = algorithmId === "ppo" ? 512 : 1_000;
  for (let step = 0; step < transitionCount; step += 1) {
    const observation = [Math.sin(step * 0.01), Math.cos(step * 0.02), (step % 17) / 17];
    const nextObservation = [Math.sin((step + 1) * 0.01), Math.cos((step + 1) * 0.02), ((step + 1) % 17) / 17];
    const firstAction = firstEngine.selectAction(observation, step % 4);
    const secondAction = secondEngine.selectAction(observation, step % 4);
    if (firstAction.environmentAction.join(",") !== secondAction.environmentAction.join(",")) {
      throw new Error(`${algorithmId} fixed seed produced different actions`);
    }
    const transition = {
      environmentId: step % 4,
      observation,
      reward: Math.sin(step * 0.03),
      nextObservation,
      terminated: step % 53 === 52,
      truncated: false,
    };
    firstEngine.recordTransition({ ...transition, selectedAction: firstAction });
    secondEngine.recordTransition({ ...transition, selectedAction: secondAction });
  }
  if (diagnosticsFingerprint(firstEngine) !== diagnosticsFingerprint(secondEngine)) {
    throw new Error(`${algorithmId} fixed-seed update was not deterministic`);
  }
}

const resetProbe = createTrainingEngine({
  algorithmId: "ppo",
  observationSize: 3,
  learningRate: tunedPpoConfig.learningRate,
  exploration: tunedPpoConfig.exploration,
  optimizerId: tunedPpoConfig.optimizerId,
  maxGradientNorm: tunedPpoConfig.maxGradientNorm,
  learningRateSchedule: tunedPpoConfig.learningRateSchedule,
  networkPreset: tunedPpoConfig.networkPreset,
  networkDepth: tunedPpoConfig.networkDepth,
  networkWidth: tunedPpoConfig.networkWidth,
  driveModel: "differential",
  random: () => 0.5,
});
const probeObservation = [0, 0, 0];
const probeAction = resetProbe.selectAction(probeObservation);
resetProbe.recordTransition({ environmentId: 0, observation: probeObservation, selectedAction: probeAction, reward: 0, nextObservation: probeObservation, terminated: false, truncated: false });
const freshProbe = createTrainingEngine({
  algorithmId: "dqn",
  observationSize: 3,
  learningRate: firstDqnVisit.learningRate,
  exploration: firstDqnVisit.exploration,
  optimizerId: firstDqnVisit.optimizerId,
  maxGradientNorm: firstDqnVisit.maxGradientNorm,
  learningRateSchedule: firstDqnVisit.learningRateSchedule,
  networkPreset: firstDqnVisit.networkPreset,
  networkDepth: firstDqnVisit.networkDepth,
  networkWidth: firstDqnVisit.networkWidth,
  driveModel: "differential",
  random: () => 0.5,
});
if (resetProbe.bufferedSamples !== 1 || freshProbe.bufferedSamples !== 0 || freshProbe.updateCount !== 0) {
  throw new Error("An algorithm switch retained incompatible rollout, replay, or optimizer state");
}

for (const algorithmId of ALGORITHM_IDS) {
  for (const robotId of ROBOT_IDS) {
    const profile = getRobotProfile(robotId);
    const config = trainingConfigForAlgorithm(DEFAULT_TRAINING_CONFIG, algorithmId, robotId);
    const smokeEnvironment = new RobotEnvironment("custom", () => 0.5, { level: driveLevel, training: config, robotId });
    let smokeObservation = smokeEnvironment.reset();
    const smokeEngine = createTrainingEngine({
      algorithmId,
      observationSize: smokeObservation.length,
      learningRate: config.learningRate,
      exploration: config.exploration,
      optimizerId: config.optimizerId,
      maxGradientNorm: config.maxGradientNorm,
      learningRateSchedule: config.learningRateSchedule,
      networkPreset: config.networkPreset,
      networkDepth: config.networkDepth,
      networkWidth: config.networkWidth,
      driveModel: profile.simulationSpec.drive.model,
      random: () => 0.42,
    });
    const expectedActionSize = algorithmId === "ppo" ? 2 : 7;
    if (smokeObservation.length !== observationSize(config.lidarRays)
      || smokeEngine.metadata().observationSize !== observationSize(config.lidarRays)
      || smokeEngine.metadata().actionSize !== expectedActionSize) {
      throw new Error(`${algorithmId} initialized with the wrong ${robotId} observation or action dimensions`);
    }
    for (let step = 0; step < 12; step += 1) {
      const selectedAction = smokeEngine.selectAction(smokeObservation);
      if (selectedAction.environmentAction.length !== 2 || selectedAction.environmentAction.some((value) => !Number.isFinite(value))) {
        throw new Error(`${algorithmId} emitted an invalid ${profile.simulationSpec.drive.model} action`);
      }
      const result = smokeEnvironment.step(selectedAction.environmentAction);
      smokeEngine.recordTransition({
        environmentId: 0,
        observation: smokeObservation,
        selectedAction,
        reward: result.reward,
        nextObservation: result.observation,
        terminated: result.terminated,
        truncated: result.truncated,
      });
      smokeObservation = result.done ? smokeEnvironment.reset() : result.observation;
    }
  }
}

for (const algorithmId of ALGORITHM_IDS) {
  const config = trainingConfigForAlgorithm(DEFAULT_TRAINING_CONFIG, algorithmId);
  const updateEnvironment = new RobotEnvironment("custom", () => 0.5, { level: driveLevel, training: config, robotId: "turtlebot3" });
  let updateObservation = updateEnvironment.reset();
  const updateEngine = createTrainingEngine({
    algorithmId,
    observationSize: updateObservation.length,
    learningRate: config.learningRate,
    exploration: config.exploration,
    optimizerId: config.optimizerId,
    maxGradientNorm: config.maxGradientNorm,
    learningRateSchedule: config.learningRateSchedule,
    networkPreset: config.networkPreset,
    networkDepth: config.networkDepth,
    networkWidth: config.networkWidth,
    driveModel: "differential",
    random: () => 0.42,
  });
  const transitionsToUpdate = algorithmId === "ppo" ? 512 : 1_000;
  for (let step = 0; step < transitionsToUpdate; step += 1) {
    const selectedAction = updateEngine.selectAction(updateObservation);
    const result = updateEnvironment.step(selectedAction.environmentAction);
    updateEngine.recordTransition({
      environmentId: 0,
      observation: updateObservation,
      selectedAction,
      reward: result.reward,
      nextObservation: result.observation,
      terminated: result.terminated,
      truncated: result.truncated,
    });
    updateObservation = result.done ? updateEnvironment.reset() : result.observation;
  }
  const postUpdateAction = updateEngine.selectAction(updateObservation).environmentAction;
  if (updateEngine.updateCount < 1 || postUpdateAction.some((value) => !Number.isFinite(value))) {
    throw new Error(`${algorithmId} did not complete a finite optimizer update`);
  }
  const beforeHotReconfigure = updateEngine.diagnostics();
  const policyBeforeHotReconfigure = JSON.stringify(beforeHotReconfigure.policyParameters.map((values) => Array.from(values)));
  const optimizerBeforeHotReconfigure = JSON.stringify(beforeHotReconfigure.optimizerStates.map((snapshot) => ({
    optimizerId: snapshot.optimizerId,
    step: snapshot.step,
    firstMoments: snapshot.firstMoments.map((values) => Array.from(values)),
    secondMoments: snapshot.secondMoments.map((values) => Array.from(values)),
  })));
  if (beforeHotReconfigure.optimizerStates.every((snapshot) => snapshot.step === 0 || optimizerStateMagnitude(snapshot) === 0)) {
    throw new Error(`${algorithmId} optimizer did not accumulate state before reconfiguration`);
  }
  updateEngine.reconfigure({
    learningRate: config.learningRate * 0.8,
    exploration: config.exploration,
    optimizerId: config.optimizerId,
    maxGradientNorm: 1.2,
    learningRateSchedule: "linear-100k",
  }, false);
  const afterHotReconfigure = updateEngine.diagnostics();
  if (JSON.stringify(afterHotReconfigure.policyParameters.map((values) => Array.from(values))) !== policyBeforeHotReconfigure
    || JSON.stringify(afterHotReconfigure.optimizerStates.map((snapshot) => ({
      optimizerId: snapshot.optimizerId,
      step: snapshot.step,
      firstMoments: snapshot.firstMoments.map((values) => Array.from(values)),
      secondMoments: snapshot.secondMoments.map((values) => Array.from(values)),
    }))) !== optimizerBeforeHotReconfigure) {
    throw new Error(`${algorithmId} hot-safe reconfiguration changed weights or optimizer state`);
  }
  updateEngine.reconfigure({
    learningRate: config.learningRate,
    exploration: config.exploration,
    optimizerId: "rmsprop",
    maxGradientNorm: config.maxGradientNorm,
    learningRateSchedule: config.learningRateSchedule,
  }, true);
  const afterOptimizerChange = updateEngine.diagnostics();
  if (JSON.stringify(afterOptimizerChange.policyParameters.map((values) => Array.from(values))) !== policyBeforeHotReconfigure
    || afterOptimizerChange.optimizerStates.some((snapshot) => snapshot.optimizerId !== "rmsprop" || snapshot.step !== 0 || optimizerStateMagnitude(snapshot) !== 0)) {
    throw new Error(`${algorithmId} optimizer switch did not keep weights and reset only optimizer state`);
  }
}

const partialPpo = createTrainingEngine({
  algorithmId: "ppo",
  observationSize: 3,
  learningRate: DEFAULT_TRAINING_CONFIG.learningRate,
  exploration: DEFAULT_TRAINING_CONFIG.exploration,
  optimizerId: DEFAULT_TRAINING_CONFIG.optimizerId,
  maxGradientNorm: DEFAULT_TRAINING_CONFIG.maxGradientNorm,
  learningRateSchedule: DEFAULT_TRAINING_CONFIG.learningRateSchedule,
  networkPreset: DEFAULT_TRAINING_CONFIG.networkPreset,
  networkDepth: DEFAULT_TRAINING_CONFIG.networkDepth,
  networkWidth: DEFAULT_TRAINING_CONFIG.networkWidth,
  driveModel: "differential",
  random: () => 0.42,
});
const partialPpoAction = partialPpo.selectAction([0, 0, 0], 3);
partialPpo.recordTransition({ environmentId: 3, observation: [0, 0, 0], selectedAction: partialPpoAction, reward: 1, nextObservation: [0, 0, 0], terminated: false, truncated: false });
partialPpo.clearExperience("collector");
if (partialPpo.bufferedSamples !== 0) throw new Error("PPO kept a partial rollout after collector reset");

const partialDqnConfig = trainingConfigForAlgorithm(DEFAULT_TRAINING_CONFIG, "dqn");
const partialDqn = createTrainingEngine({
  algorithmId: "dqn",
  observationSize: 3,
  learningRate: partialDqnConfig.learningRate,
  exploration: partialDqnConfig.exploration,
  optimizerId: partialDqnConfig.optimizerId,
  maxGradientNorm: partialDqnConfig.maxGradientNorm,
  learningRateSchedule: partialDqnConfig.learningRateSchedule,
  networkPreset: partialDqnConfig.networkPreset,
  networkDepth: partialDqnConfig.networkDepth,
  networkWidth: partialDqnConfig.networkWidth,
  driveModel: "differential",
  random: () => 0.42,
});
for (let index = 0; index < 12; index += 1) {
  const selectedAction = partialDqn.selectAction([0, 0, 0], index % 4);
  partialDqn.recordTransition({ environmentId: index % 4, observation: [0, 0, 0], selectedAction, reward: 1, nextObservation: [0, 0, 0], terminated: false, truncated: false });
}
partialDqn.clearExperience("collector");
if (partialDqn.bufferedSamples !== 12) throw new Error("DQN collector reset discarded shared replay");
partialDqn.clearExperience("all");
const clearedDqnExperience = ((engine: { readonly bufferedSamples: number }) => engine.bufferedSamples)(partialDqn);
if (clearedDqnExperience !== 0) throw new Error("DQN reward change did not clear incompatible replay experience");

console.log("Training engine passed");
