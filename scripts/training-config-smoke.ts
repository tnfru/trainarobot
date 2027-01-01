// Training settings: defaults, limits, stored old settings, and what each change keeps or starts again.
import {
  ALGORITHM_IDS,
  DEFAULT_ALGORITHM_ID,
  getAlgorithmProfile,
  getNetworkPreset,
  NETWORK_DEPTH_MAX,
  NETWORK_WIDTH_MAX,
  networkParameterCounts,
  networkShapeForConfig,
  normalizeAlgorithmId,
} from "../lib/algorithms.ts";
import {
  createAlgorithmExplorationMemory,
  createAlgorithmTrainingMemory,
  DEFAULT_TRAINING_CONFIG,
  normalizeTrainingConfig,
  selectTrainingAlgorithm,
  trainingConfigForAlgorithm,
} from "../lib/config.ts";
import { rewardNormalizationStatsMustReset } from "../lib/reward-normalization.ts";
import { DEFAULT_ROBOT_ID, ROBOT_IDS } from "../lib/robots.ts";
import { policyMetadataForOptions } from "../lib/training-engine.ts";
import {
  algorithmLearningOverview,
  classifyTrainingConfigTransition,
  DEFAULT_LEARNING_RATE_FLOOR_RATIO,
  DEFAULT_MAX_GRADIENT_NORM,
  DEFAULT_OPTIMIZER_ID,
  DEFAULT_PPO_EPOCHS,
  DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
  DEFAULT_ROLLOUT_ENVIRONMENTS,
  restoreAdvancedDefaults,
  trainingParameterDefinitions,
} from "../lib/training-parameters.ts";
import type { TrainingConfig } from "../lib/types.ts";

const ppoTuneIds = trainingParameterDefinitions("ppo", DEFAULT_ROBOT_ID).map(({ id }) => id);
const dqnTuneIds = trainingParameterDefinitions("dqn", DEFAULT_ROBOT_ID).map(({ id }) => id);
if (!ppoTuneIds.includes("lidarFrameStack") || !dqnTuneIds.includes("lidarFrameStack")
  || ppoTuneIds.includes("explorationDecaySteps") || !dqnTuneIds.includes("explorationDecaySteps")) {
  throw new Error("Tune controls did not expose frame stacking to both algorithms and decay only to DQN");
}
if (algorithmLearningOverview("dqn").details.some(({ value }) => value.includes("60,000"))) {
  throw new Error("DQN help still claims a fixed epsilon decay duration");
}
const editedPpo = normalizeTrainingConfig({
  ...DEFAULT_TRAINING_CONFIG,
  learningRate: 0.0008,
  goalReward: 31,
  collisionPenalty: 17,
  rewardPreset: "sparse",
  lidarRays: 64,
  rolloutEnvironments: 8,
  computeBackend: "cpu",
  optimizerId: "rmsprop",
  maxGradientNorm: 1.2,
  learningRateSchedule: "linear-100k",
  normalizeRewardMagnitude: true,
  networkPreset: "custom",
  networkDepth: 4,
  networkWidth: 96,
  exploration: 0.36,
});
const parameterMemory = createAlgorithmTrainingMemory(editedPpo);
parameterMemory.dqn.exploration = 0.82;
const editedDqn = selectTrainingAlgorithm(
  editedPpo,
  "dqn",
  DEFAULT_ROBOT_ID,
  parameterMemory.dqn.exploration,
  editedPpo.networkPreset,
  editedPpo.networkDepth,
  editedPpo.networkWidth,
);
for (const parameterId of ["learningRate", "goalReward", "collisionPenalty", "rewardPreset", "lidarRays", "rolloutEnvironments", "computeBackend", "optimizerId", "maxGradientNorm", "learningRateSchedule", "normalizeRewardMagnitude", "networkDepth", "networkWidth"] as const) {
  if (editedDqn[parameterId] !== editedPpo[parameterId]) {
    throw new Error(`Algorithm switching reset compatible ${parameterId}`);
  }
}
if (editedDqn.exploration !== 0.82) throw new Error("Algorithm switching did not restore DQN exploration");
const restoredPpo = selectTrainingAlgorithm(
  editedDqn,
  "ppo",
  DEFAULT_ROBOT_ID,
  parameterMemory.ppo.exploration,
  editedDqn.networkPreset,
  editedDqn.networkDepth,
  editedDqn.networkWidth,
);
if (restoredPpo.exploration !== 0.36 || restoredPpo.networkWidth !== 96) {
  throw new Error("Algorithm switching did not preserve compatible PPO settings");
}

const tunedRobotConfig = normalizeTrainingConfig({
  ...DEFAULT_TRAINING_CONFIG,
  learningRate: 0.00061,
  goalReward: 71,
  collisionPenalty: 28,
  rewardPreset: "sparse",
  optimizerId: "rmsprop",
  maxGradientNorm: 1.4,
  computeBackend: "webgpu",
}, DEFAULT_ROBOT_ID);
for (const robotId of ROBOT_IDS) {
  const selectedConfig = normalizeTrainingConfig(tunedRobotConfig, robotId);
  if (selectedConfig.learningRate !== tunedRobotConfig.learningRate
    || selectedConfig.goalReward !== tunedRobotConfig.goalReward
    || selectedConfig.collisionPenalty !== tunedRobotConfig.collisionPenalty
    || selectedConfig.rewardPreset !== tunedRobotConfig.rewardPreset
    || selectedConfig.optimizerId !== tunedRobotConfig.optimizerId
    || selectedConfig.maxGradientNorm !== tunedRobotConfig.maxGradientNorm
    || selectedConfig.computeBackend !== tunedRobotConfig.computeBackend) {
    throw new Error(`Selecting ${robotId} reset compatible training parameters`);
  }
}

const clampedConfig = normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, learningRate: 99, lidarRays: 37 });
if (clampedConfig.learningRate !== 0.001 || clampedConfig.lidarRays !== 60) throw new Error("Training config was not normalized at the worker boundary");
const explorationBounds = normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, exploration: 1.2 });
if (explorationBounds.exploration !== 1) throw new Error("PPO exploration above one was not clamped");
if (normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, exploration: -0.1 }).exploration !== 0) {
  throw new Error("PPO exploration below zero was not clamped");
}
if (normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, exploration: Number.NaN }).exploration !== 0.7) {
  throw new Error("Invalid PPO exploration did not restore the default");
}
for (const rewardPreset of ["product", "sparse", "near-pay"] as const) {
  if (normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, rewardPreset }).rewardPreset !== rewardPreset) throw new Error(`Reward preset ${rewardPreset} was not preserved at the worker boundary`);
}
if (normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, rewardPreset: "yes" } as unknown as TrainingConfig).rewardPreset !== "product") throw new Error("Invalid reward preset was accepted at the worker boundary");
if (normalizeTrainingConfig(undefined).rewardPreset !== "product") throw new Error("Missing reward preset did not use the default");

if (ALGORITHM_IDS.join(",") !== "ppo,dqn" || DEFAULT_ALGORITHM_ID !== "ppo") throw new Error("Algorithm registry changed unexpectedly");
if (normalizeAlgorithmId("not-an-algorithm") !== "ppo" || getAlgorithmProfile("dqn").family !== "off-policy") {
  throw new Error("Algorithm registry normalization failed");
}
const dqnConfig = trainingConfigForAlgorithm(DEFAULT_TRAINING_CONFIG, "dqn");
if (dqnConfig.algorithmId !== "dqn" || dqnConfig.learningRate !== DEFAULT_TRAINING_CONFIG.learningRate || dqnConfig.exploration !== 1) {
  throw new Error("DQN first-use exploration default or shared learning rate was not preserved");
}
const invalidDqnConfig = normalizeTrainingConfig({ ...dqnConfig, learningRate: Number.NaN, exploration: 0.2 });
if (invalidDqnConfig.learningRate !== 0.00025 || invalidDqnConfig.exploration !== 0.2) {
  throw new Error("DQN config normalization did not preserve a valid initial epsilon");
}
if (normalizeTrainingConfig({ ...dqnConfig, exploration: 1.2 }).exploration !== 1
  || normalizeTrainingConfig({ ...dqnConfig, exploration: -0.1 }).exploration !== 0
  || normalizeTrainingConfig({ ...dqnConfig, exploration: Number.NaN }).exploration !== 1) {
  throw new Error("DQN epsilon was not normalized to the inclusive zero-to-one range");
}
if (normalizeTrainingConfig({ ...dqnConfig, explorationDecaySteps: 1 }).explorationDecaySteps !== 10_000
  || normalizeTrainingConfig({ ...dqnConfig, explorationDecaySteps: 999_999 }).explorationDecaySteps !== 300_000
  || normalizeTrainingConfig({ ...dqnConfig, explorationDecaySteps: Number.NaN }).explorationDecaySteps !== 60_000) {
  throw new Error("DQN epsilon decay duration was not normalized to its supported range");
}
if (normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, lidarFrameStack: 0 }).lidarFrameStack !== 1
  || normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, lidarFrameStack: 5 }).lidarFrameStack !== 1
  || normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, lidarFrameStack: 4 }).lidarFrameStack !== 4) {
  throw new Error("LiDAR frame stack was not constrained to one through four scans");
}
if (selectTrainingAlgorithm(dqnConfig, "dqn", DEFAULT_ROBOT_ID, 0.2) !== dqnConfig) {
  throw new Error("Repeated selection of the active algorithm was not treated as a no-op");
}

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
if (explorationMemory.ppo !== tunedPpoConfig.exploration || explorationMemory.dqn !== 1) {
  throw new Error("Algorithm exploration memory did not use current and first-visit registry values");
}
const dqnFirstMemory = createAlgorithmExplorationMemory({ ...dqnConfig, exploration: 0.8 });
if (dqnFirstMemory.dqn !== 0.8 || dqnFirstMemory.ppo !== DEFAULT_TRAINING_CONFIG.exploration) {
  throw new Error("Algorithm exploration memory did not apply the PPO first-visit default");
}
const firstDqnVisit = trainingConfigForAlgorithm(tunedPpoConfig, "dqn", DEFAULT_ROBOT_ID, explorationMemory.dqn);
if (firstDqnVisit.learningRate !== tunedPpoConfig.learningRate
  || firstDqnVisit.goalReward !== tunedPpoConfig.goalReward
  || firstDqnVisit.collisionPenalty !== tunedPpoConfig.collisionPenalty
  || firstDqnVisit.rewardPreset !== tunedPpoConfig.rewardPreset
  || firstDqnVisit.lidarRays !== tunedPpoConfig.lidarRays
  || firstDqnVisit.exploration !== 1) {
  throw new Error("PPO to DQN did not preserve shared controls and apply the first-use epsilon default");
}
const tunedDqnConfig = { ...firstDqnVisit, exploration: 0.8 };
explorationMemory.dqn = tunedDqnConfig.exploration;
const restoredPpoConfig = trainingConfigForAlgorithm(tunedDqnConfig, "ppo", DEFAULT_ROBOT_ID, explorationMemory.ppo);
const restoredDqnConfig = trainingConfigForAlgorithm(restoredPpoConfig, "dqn", DEFAULT_ROBOT_ID, explorationMemory.dqn);
if (restoredPpoConfig.learningRate !== tunedPpoConfig.learningRate
  || restoredPpoConfig.goalReward !== tunedPpoConfig.goalReward
  || restoredPpoConfig.collisionPenalty !== tunedPpoConfig.collisionPenalty
  || restoredPpoConfig.rewardPreset !== tunedPpoConfig.rewardPreset
  || restoredPpoConfig.lidarRays !== tunedPpoConfig.lidarRays
  || restoredPpoConfig.exploration !== 0.45
  || restoredDqnConfig.learningRate !== tunedPpoConfig.learningRate
  || restoredDqnConfig.goalReward !== tunedPpoConfig.goalReward
  || restoredDqnConfig.collisionPenalty !== tunedPpoConfig.collisionPenalty
  || restoredDqnConfig.rewardPreset !== tunedPpoConfig.rewardPreset
  || restoredDqnConfig.lidarRays !== tunedPpoConfig.lidarRays
  || restoredDqnConfig.exploration !== 0.8) {
  throw new Error("Algorithm round-trip lost shared controls or independent exploration values");
}

if (DEFAULT_TRAINING_CONFIG.rolloutEnvironments !== DEFAULT_ROLLOUT_ENVIRONMENTS
  || DEFAULT_TRAINING_CONFIG.computeBackend !== "auto"
  || DEFAULT_TRAINING_CONFIG.optimizerId !== DEFAULT_OPTIMIZER_ID
  || DEFAULT_TRAINING_CONFIG.maxGradientNorm !== DEFAULT_MAX_GRADIENT_NORM
  || DEFAULT_TRAINING_CONFIG.ppoEpochs !== DEFAULT_PPO_EPOCHS
  || DEFAULT_TRAINING_CONFIG.learningRateSchedule !== "constant"
  || DEFAULT_TRAINING_CONFIG.learningRateFloorRatio !== DEFAULT_LEARNING_RATE_FLOOR_RATIO
  || DEFAULT_TRAINING_CONFIG.ppoMinimumExplorationSigma !== DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA
  || DEFAULT_TRAINING_CONFIG.normalizeRewardMagnitude !== false
  || DEFAULT_TRAINING_CONFIG.networkPreset !== "balanced"
  || DEFAULT_TRAINING_CONFIG.networkDepth !== 2
  || DEFAULT_TRAINING_CONFIG.networkWidth !== 32) {
  throw new Error("Advanced controls changed backwards-compatible default training behavior");
}
const legacyNormalized = normalizeTrainingConfig({
  algorithmId: "ppo",
  learningRate: 0.0003,
  exploration: 0.7,
  goalReward: 18,
  collisionPenalty: 12,
  rewardPreset: "product",
  lidarRays: 60,
});
if (legacyNormalized.rolloutEnvironments !== DEFAULT_ROLLOUT_ENVIRONMENTS
  || legacyNormalized.computeBackend !== "auto"
  || legacyNormalized.optimizerId !== "adam"
  || legacyNormalized.maxGradientNorm !== 0.7
  || legacyNormalized.ppoEpochs !== DEFAULT_PPO_EPOCHS
  || legacyNormalized.learningRateSchedule !== "constant"
  || legacyNormalized.learningRateFloorRatio !== DEFAULT_LEARNING_RATE_FLOOR_RATIO
  || legacyNormalized.ppoMinimumExplorationSigma !== DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA
  || legacyNormalized.normalizeRewardMagnitude !== false
  || legacyNormalized.networkPreset !== "balanced"
  || legacyNormalized.networkDepth !== 2
  || legacyNormalized.networkWidth !== 32) {
  throw new Error("Legacy training configuration did not receive safe advanced defaults");
}
const invalidAdvanced = normalizeTrainingConfig({
  ...DEFAULT_TRAINING_CONFIG,
  rolloutEnvironments: 6 as unknown as 8,
  computeBackend: "cuda" as unknown as "auto",
  optimizerId: "invalid" as unknown as "adam",
  maxGradientNorm: -8,
  goalReward: 99,
  collisionPenalty: 99,
  learningRateSchedule: "forever" as unknown as "constant",
  learningRateFloorRatio: -8,
  ppoMinimumExplorationSigma: 9,
  normalizeRewardMagnitude: "yes" as unknown as boolean,
  networkPreset: "huge" as unknown as "balanced",
});
if (invalidAdvanced.rolloutEnvironments !== DEFAULT_ROLLOUT_ENVIRONMENTS
  || invalidAdvanced.computeBackend !== "auto"
  || invalidAdvanced.optimizerId !== "adam"
  || invalidAdvanced.maxGradientNorm !== 0.1
  || invalidAdvanced.goalReward !== 40
  || invalidAdvanced.collisionPenalty !== 30
  || invalidAdvanced.learningRateSchedule !== "constant"
  || invalidAdvanced.learningRateFloorRatio !== 0.05
  || invalidAdvanced.ppoMinimumExplorationSigma !== 0.5
  || invalidAdvanced.normalizeRewardMagnitude !== false
  || invalidAdvanced.networkPreset !== "balanced"
  || invalidAdvanced.networkDepth !== 2
  || invalidAdvanced.networkWidth !== 32) {
  throw new Error("Invalid advanced config crossed the normalization boundary");
}

const clampedNetworkShape = normalizeTrainingConfig({
  ...DEFAULT_TRAINING_CONFIG,
  networkPreset: "custom",
  networkDepth: 999,
  networkWidth: 999,
});
if (clampedNetworkShape.networkPreset !== "custom"
  || clampedNetworkShape.networkDepth !== NETWORK_DEPTH_MAX
  || clampedNetworkShape.networkWidth !== NETWORK_WIDTH_MAX) {
  throw new Error("Custom network shape escaped its safe depth/width boundary");
}

const algorithmSpecificControls = {
  ppo: ["ppoGaeLambda", "ppoClipRange", "ppoTargetKl", "ppoEntropyCoefficient", "ppoMinimumExplorationSigma", "ppoValueCoefficient", "ppoRolloutSteps", "ppoEpochs", "ppoMinibatchSize"],
  dqn: ["explorationDecaySteps", "dqnReplayCapacity", "dqnWarmupTransitions", "dqnBatchSize", "dqnLearnEverySteps", "dqnTargetSyncUpdates"],
} as const;
for (const algorithmId of ALGORITHM_IDS) {
  const definitions = trainingParameterDefinitions(algorithmId, DEFAULT_ROBOT_ID);
  const ids = definitions.map(({ id }) => id);
  if (new Set(ids).size !== definitions.length) {
    throw new Error(`${algorithmId} parameter registry is incomplete or contains duplicate IDs`);
  }
  for (const parameterId of algorithmSpecificControls[algorithmId]) {
    if (!ids.includes(parameterId)) throw new Error(`${algorithmId} omitted its adjustable ${parameterId} control`);
  }
  if (!ids.includes("normalizeRewardMagnitude")) {
    throw new Error(`${algorithmId} omitted learner reward-magnitude normalization`);
  }
  if (!ids.includes("learningRateFloorRatio")) {
    throw new Error(`${algorithmId} omitted its configurable linear learning-rate floor`);
  }
  const otherAlgorithm = algorithmId === "ppo" ? "dqn" : "ppo";
  if (algorithmSpecificControls[otherAlgorithm].some((parameterId) => ids.includes(parameterId))) {
    throw new Error(`${algorithmId} shows controls that its engine does not consume`);
  }
  for (const definition of definitions) {
    if (!definition.label || !definition.shortLabel || !definition.help || !definition.algorithms.includes(algorithmId)) {
      throw new Error(`${algorithmId}/${definition.id} has incomplete registry metadata or applicability`);
    }
    if (definition.kind === "range" && (!Number.isFinite(definition.minimum) || !Number.isFinite(definition.maximum) || !Number.isFinite(definition.step))) {
      throw new Error(`${algorithmId}/${definition.id} has invalid numeric bounds`);
    }
    if (definition.kind === "options" && !definition.options?.length) throw new Error(`${algorithmId}/${definition.id} has no options`);
  }
}

const tunedAlgorithmParameters = normalizeTrainingConfig({
  ...DEFAULT_TRAINING_CONFIG,
  normalizeRewardMagnitude: true,
  discountFactor: 0.97,
  ppoGaeLambda: 0.91,
  ppoClipRange: 0.14,
  ppoTargetKl: 0.02,
  ppoEntropyCoefficient: 0.007,
  ppoMinimumExplorationSigma: 0.15,
  ppoValueCoefficient: 1.5,
  ppoRolloutSteps: 768,
  ppoEpochs: 6,
  ppoMinibatchSize: 96,
  dqnReplayCapacity: 20_000,
  dqnWarmupTransitions: 1_500,
  dqnBatchSize: 96,
  dqnLearnEverySteps: 12,
  dqnTargetSyncUpdates: 800,
});
const tunedDqnParameters = selectTrainingAlgorithm(tunedAlgorithmParameters, "dqn", DEFAULT_ROBOT_ID, 0.75);
const restoredPpoParameters = selectTrainingAlgorithm(tunedDqnParameters, "ppo", DEFAULT_ROBOT_ID, tunedAlgorithmParameters.exploration);
for (const parameterId of ["learningRateFloorRatio", "normalizeRewardMagnitude", "discountFactor", "ppoGaeLambda", "ppoClipRange", "ppoTargetKl", "ppoEntropyCoefficient", "ppoMinimumExplorationSigma", "ppoValueCoefficient", "ppoRolloutSteps", "ppoEpochs", "ppoMinibatchSize", "dqnReplayCapacity", "dqnWarmupTransitions", "dqnBatchSize", "dqnLearnEverySteps", "dqnTargetSyncUpdates"] as const) {
  if (restoredPpoParameters[parameterId] !== tunedAlgorithmParameters[parameterId]) {
    throw new Error(`Algorithm switching lost staged ${parameterId}`);
  }
}

const transitionBase = { ...DEFAULT_TRAINING_CONFIG };
const hotTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, learningRate: 0.0004, maxGradientNorm: 1.2 });
const optimizerTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, optimizerId: "rmsprop" });
const collectorTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, rolloutEnvironments: 8 });
const experienceTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, rewardPreset: "sparse" });
const rewardNormalizationTransition = classifyTrainingConfigTransition(transitionBase, {
  ...transitionBase,
  normalizeRewardMagnitude: true,
});
const topologyTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, networkPreset: "large" });
const customTopologyTransition = classifyTrainingConfigTransition(transitionBase, {
  ...transitionBase,
  networkPreset: "custom",
  networkDepth: 4,
  networkWidth: 256,
});
const shapeTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, lidarRays: 120 });
const ppoExplorationTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, exploration: 0.45 });
const learningRateFloorTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, learningRateFloorRatio: 0.2 });
const sigmaFloorTransition = classifyTrainingConfigTransition(transitionBase, { ...transitionBase, ppoMinimumExplorationSigma: 0.15 });
const dqnTransitionBase = trainingConfigForAlgorithm(transitionBase, "dqn");
const dqnExplorationTransition = classifyTrainingConfigTransition(dqnTransitionBase, { ...dqnTransitionBase, exploration: 0.8 });
if (!hotTransition.keepsPolicy || hotTransition.resetsOptimizer || hotTransition.resetsCollectors
  || !optimizerTransition.resetsOptimizer || optimizerTransition.startsFreshPolicy
  || !collectorTransition.resetsCollectors || collectorTransition.resetsExperience
  || !experienceTransition.resetsExperience || !experienceTransition.resetsCollectors
  || !rewardNormalizationTransition.resetsExperience || rewardNormalizationTransition.startsFreshPolicy
  || !topologyTransition.startsFreshPolicy || !customTopologyTransition.startsFreshPolicy || !shapeTransition.startsFreshPolicy
  || !ppoExplorationTransition.startsFreshPolicy || dqnExplorationTransition.startsFreshPolicy || !dqnExplorationTransition.keepsPolicy
  || !learningRateFloorTransition.keepsPolicy || learningRateFloorTransition.resetsCollectors
  || !sigmaFloorTransition.keepsPolicy || !sigmaFloorTransition.resetsCollectors || sigmaFloorTransition.resetsOptimizer) {
  throw new Error("Training config mutability classification violated its state-transition contract");
}
for (const parameterId of ["goalReward", "collisionPenalty", "rewardPreset", "discountFactor"] as const) {
  const next = { ...transitionBase, [parameterId]: parameterId === "rewardPreset" ? "sparse" : transitionBase[parameterId] - 1 };
  if (!rewardNormalizationStatsMustReset(transitionBase, next)) {
    throw new Error(`${parameterId} did not reset discounted-return statistics`);
  }
}
if (rewardNormalizationStatsMustReset(transitionBase, { ...transitionBase, normalizeRewardMagnitude: true })
  || rewardNormalizationStatsMustReset(transitionBase, { ...transitionBase, ppoGaeLambda: 0.9 })) {
  throw new Error("A non-semantic setting reset discounted-return statistics");
}
const restoredAdvancedDefaults = restoreAdvancedDefaults({
  ...transitionBase,
  rolloutEnvironments: 8,
  optimizerId: "rmsprop",
  maxGradientNorm: 2,
  learningRateSchedule: "linear-100k",
  learningRateFloorRatio: 0.4,
  ppoMinimumExplorationSigma: 0.25,
  normalizeRewardMagnitude: true,
  networkPreset: "custom",
  networkDepth: 6,
  networkWidth: 512,
});
if (restoredAdvancedDefaults.normalizeRewardMagnitude !== false
  || restoredAdvancedDefaults.learningRateFloorRatio !== DEFAULT_LEARNING_RATE_FLOOR_RATIO
  || restoredAdvancedDefaults.ppoMinimumExplorationSigma !== DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA
  || restoredAdvancedDefaults.ppoTargetKl !== 0.01
  || restoredAdvancedDefaults.ppoEpochs !== DEFAULT_PPO_EPOCHS
  || restoredAdvancedDefaults.networkPreset !== "balanced"
  || restoredAdvancedDefaults.networkDepth !== 2
  || restoredAdvancedDefaults.networkWidth !== 32) {
  throw new Error("Advanced defaults did not restore the active algorithm topology");
}

const sharedCustomShape = normalizeTrainingConfig({
  ...transitionBase,
  exploration: 0.45,
  networkPreset: "custom",
  networkDepth: 4,
  networkWidth: 256,
});
const algorithmTrainingMemory = createAlgorithmTrainingMemory(sharedCustomShape);
algorithmTrainingMemory.dqn.exploration = 0.8;
const selectedDqnWithSharedShape = selectTrainingAlgorithm(
  sharedCustomShape,
  "dqn",
  DEFAULT_ROBOT_ID,
  algorithmTrainingMemory.dqn.exploration,
  sharedCustomShape.networkPreset,
  sharedCustomShape.networkDepth,
  sharedCustomShape.networkWidth,
);
const gpuConfigWithSharedShape = normalizeTrainingConfig({
  ...sharedCustomShape,
  computeBackend: "webgpu",
});
const rememberedDqn = trainingConfigForAlgorithm(
  sharedCustomShape,
  "dqn",
  DEFAULT_ROBOT_ID,
  algorithmTrainingMemory.dqn.exploration,
  algorithmTrainingMemory.dqn.networkPreset,
  algorithmTrainingMemory.dqn.networkDepth,
  algorithmTrainingMemory.dqn.networkWidth,
);
const rememberedPpo = trainingConfigForAlgorithm(
  rememberedDqn,
  "ppo",
  DEFAULT_ROBOT_ID,
  algorithmTrainingMemory.ppo.exploration,
  algorithmTrainingMemory.ppo.networkPreset,
  algorithmTrainingMemory.ppo.networkDepth,
  algorithmTrainingMemory.ppo.networkWidth,
);
if (selectedDqnWithSharedShape.networkDepth !== 4 || selectedDqnWithSharedShape.networkWidth !== 256
  || gpuConfigWithSharedShape.networkDepth !== 4 || gpuConfigWithSharedShape.networkWidth !== 256
  || rememberedDqn.networkPreset !== "custom" || rememberedDqn.exploration !== 0.8
  || rememberedDqn.networkDepth !== 4 || rememberedDqn.networkWidth !== 256
  || rememberedPpo.networkPreset !== "custom" || rememberedPpo.exploration !== 0.45
  || rememberedPpo.networkDepth !== 4 || rememberedPpo.networkWidth !== 256) {
  throw new Error("Algorithm switch lost independent exploration or the shared network shape");
}

const ppoBalanced = getNetworkPreset("ppo", "balanced");
const dqnBalanced = getNetworkPreset("dqn", "balanced");
const ppoLargeMetadata = policyMetadataForOptions({ algorithmId: "ppo", observationSize: 185, lidarFrameStack: 3, driveModel: "differential", networkPreset: "large", networkDepth: 2, networkWidth: 64 });
const dqnLargeMetadata = policyMetadataForOptions({ algorithmId: "dqn", observationSize: 65, driveModel: "differential", networkPreset: "large", networkDepth: 2, networkWidth: 128 });
const customShape = networkShapeForConfig("ppo", "custom", 4, 256);
const customPpoCounts = networkParameterCounts("ppo", 65, 2, customShape.hiddenLayers);
const customDqnCounts = networkParameterCounts("dqn", 65, 7, customShape.hiddenLayers);
if (ppoBalanced.hiddenLayers.join(",") !== "32,32" || dqnBalanced.hiddenLayers.join(",") !== "64,64"
  || ppoLargeMetadata.hiddenLayers.join(",") !== "64,64"
  || dqnLargeMetadata.hiddenLayers.join(",") !== "128,128"
  || ppoLargeMetadata.actionSize !== 2
  || dqnLargeMetadata.actionSize !== 7
  || ppoLargeMetadata.schemaVersion !== 1
  || ppoLargeMetadata.observationSchemaVersion !== 3
  || ppoLargeMetadata.lidarFrameStack !== 3
  || dqnLargeMetadata.auxiliaryParameterCount <= 0) {
  throw new Error("Network presets or export-ready topology metadata are incorrect");
}
if (customShape.presetId !== "custom" || customShape.hiddenLayers.join(",") !== "256,256,256,256"
  || customPpoCounts.trainableParameterCount !== 429_317
  || customPpoCounts.auxiliaryParameterCount !== 0
  || customPpoCounts.totalModelParameterCount !== 429_317
  || customDqnCounts.trainableParameterCount !== 216_071
  || customDqnCounts.auxiliaryParameterCount !== 216_071
  || customDqnCounts.totalModelParameterCount !== 432_142) {
  throw new Error("Custom network shape parameter estimates are not exact");
}

console.log("Training settings passed");
