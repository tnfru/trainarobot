import {
  getNetworkPreset,
  networkParameterCounts,
  type AlgorithmId,
  type NetworkPresetId,
} from "./algorithms.ts";
import { discreteActionsForDrive, type SupportedDriveModel } from "./discrete-actions.ts";
import type { OptimizerSnapshot } from "./optimizer.ts";
import type { PolicySnapshot, ValueSnapshot } from "./policy-snapshot.ts";
import type { RewardNormalizationSnapshot } from "./reward-normalization.ts";
import { DEFAULT_LEARNING_RATE_FLOOR_RATIO, LINEAR_SCHEDULE_SAMPLES } from "./training-parameters.ts";
import type { LearningRateScheduleId, OptimizerId, PolicyExportMetadata, PpoUpdateDiagnostics } from "./types.ts";

// The contract both backends keep: lib/cpu-training-engine.ts and lib/gpu-training-engine.ts.

/** PPO steers with two numbers: speed and turn. */
export const CONTINUOUS_ACTION_SIZE = 2;

export type SelectedTrainingAction = {
  environmentAction: number[];
  context: unknown;
};

export type EngineTransition = {
  environmentId: number;
  observation: number[];
  selectedAction: SelectedTrainingAction;
  reward: number;
  nextObservation: number[];
  terminated: boolean;
  truncated: boolean;
};

export type TrainingEngine = {
  readonly algorithmId: AlgorithmId;
  readonly updateCount: number;
  readonly bufferedSamples: number;
  readonly ppoUpdateDiagnostics: PpoUpdateDiagnostics | null;
  selectAction(observation: number[], environmentId?: number): SelectedTrainingAction;
  recordTransition(transition: EngineTransition): boolean;
  reconfigure(options: TrainingEngineRuntimeConfig, resetOptimizer: boolean): void;
  clearExperience(scope: "collector" | "all"): void;
  resetRewardNormalization(): void;
  diagnostics(): TrainingEngineDiagnostics;
  metadata(): PolicyExportMetadata;
  policySnapshot(): PolicySnapshot;
  /** The value network, read-only: it draws no random numbers and changes no state. */
  valueSnapshot(): ValueSnapshot;
};

export type TrainingEngineRuntimeConfig = {
  learningRate: number;
  exploration: number;
  explorationDecaySteps?: number;
  optimizerId: OptimizerId;
  maxGradientNorm: number;
  learningRateSchedule: LearningRateScheduleId;
  learningRateFloorRatio?: number;
  normalizeRewardMagnitude?: boolean;
  discountFactor?: number;
  ppoGaeLambda?: number;
  ppoClipRange?: number;
  ppoTargetKl?: number;
  ppoEntropyCoefficient?: number;
  ppoMinimumExplorationSigma?: number;
  ppoValueCoefficient?: number;
  ppoRolloutSteps?: number;
  ppoEpochs?: number;
  ppoMinibatchSize?: number;
  dqnReplayCapacity?: number;
  dqnWarmupTransitions?: number;
  dqnBatchSize?: number;
  dqnLearnEverySteps?: number;
  dqnTargetSyncUpdates?: number;
};

export type TrainingEngineOptions = TrainingEngineRuntimeConfig & {
  algorithmId: AlgorithmId;
  observationSize: number;
  lidarFrameStack?: number;
  driveModel: SupportedDriveModel;
  networkPreset: NetworkPresetId;
  networkDepth: number;
  networkWidth: number;
  random?: () => number;
};

export type TrainingEngineDiagnostics = {
  algorithmId: AlgorithmId;
  environmentSteps: number;
  bufferedSamples: number;
  policyParameters: Float64Array[];
  optimizerStates: OptimizerSnapshot[];
  rewardNormalization: RewardNormalizationSnapshot;
  ppoUpdateDiagnostics: PpoUpdateDiagnostics | null;
  metadata: PolicyExportMetadata;
};

export function policyMetadataForOptions(
  options: Pick<
    TrainingEngineOptions,
    "algorithmId" | "observationSize" | "driveModel" | "networkPreset" | "networkDepth" | "networkWidth"
  > & { lidarFrameStack?: number },
): PolicyExportMetadata {
  const preset = getNetworkPreset(
    options.algorithmId,
    options.networkPreset,
    options.networkDepth,
    options.networkWidth,
  );
  const actionSize = options.algorithmId === "ppo" ? CONTINUOUS_ACTION_SIZE : discreteActionsForDrive(options.driveModel).length;
  const { trainableParameterCount, auxiliaryParameterCount } = networkParameterCounts(
    options.algorithmId,
    options.observationSize,
    actionSize,
    preset.hiddenLayers,
  );
  return {
    schemaVersion: 1,
    architectureVersion: 1,
    algorithmId: options.algorithmId,
    networkPreset: preset.id,
    hiddenLayers: [...preset.hiddenLayers],
    observationSize: options.observationSize,
    lidarFrameStack: options.lidarFrameStack ?? 1,
    actionSize,
    trainableParameterCount,
    auxiliaryParameterCount,
    driveModel: options.driveModel,
    observationSchemaVersion: 3,
    actionSchemaVersion: 1,
  };
}

export function scheduledLearningRate(
  baseLearningRate: number,
  schedule: LearningRateScheduleId,
  environmentSteps: number,
  floorRatio = DEFAULT_LEARNING_RATE_FLOOR_RATIO,
) {
  if (schedule === "constant") return baseLearningRate;
  const progress = Math.max(0, Math.min(1, environmentSteps / LINEAR_SCHEDULE_SAMPLES));
  return baseLearningRate * (1 - (1 - floorRatio) * progress);
}

/** What PPO and DQN share, with every default filled in. */
export type LearnerSettings = {
  learningRate: number;
  learningRateSchedule: LearningRateScheduleId;
  learningRateFloorRatio: number;
  optimizerId: OptimizerId;
  maxGradientNorm: number;
  discountFactor: number;
  normalizeRewardMagnitude: boolean;
};

/** `previous` is the running engine's settings: a change may leave out what falls back to it. */
export function learnerSettings(
  config: TrainingEngineRuntimeConfig,
  defaultDiscountFactor: number,
  previous?: LearnerSettings,
): LearnerSettings {
  return {
    learningRate: config.learningRate,
    learningRateSchedule: config.learningRateSchedule,
    learningRateFloorRatio: config.learningRateFloorRatio ?? previous?.learningRateFloorRatio ?? DEFAULT_LEARNING_RATE_FLOOR_RATIO,
    optimizerId: config.optimizerId,
    maxGradientNorm: config.maxGradientNorm,
    discountFactor: config.discountFactor ?? defaultDiscountFactor,
    normalizeRewardMagnitude: config.normalizeRewardMagnitude ?? previous?.normalizeRewardMagnitude ?? false,
  };
}

/** The learner settings in the reward normalizer's words. */
export function rewardNormalizationConfig(settings: LearnerSettings) {
  return { enabled: settings.normalizeRewardMagnitude, discountFactor: settings.discountFactor };
}

export function learningRateAtStep(settings: LearnerSettings, environmentSteps: number) {
  return scheduledLearningRate(
    settings.learningRate,
    settings.learningRateSchedule,
    environmentSteps,
    settings.learningRateFloorRatio,
  );
}
