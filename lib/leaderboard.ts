import { ALGORITHM_IDS, type AlgorithmId } from "./algorithms.ts";
import { normalizeArenaDimensions } from "./arena.ts";
import { DEFAULT_CUSTOM_LEVEL, normalizeTrainingConfig } from "./config.ts";
import { environmentLayoutFingerprint } from "./environment-identity.ts";
import { leaderboardTrainingSettings, trainingConfigFromLeaderboard } from "./leaderboard-training-settings.ts";
import { observationSize } from "./environment.ts";
import { COMPLETED_EPISODE_WINDOW } from "./metrics.ts";
import {
  POLICY_SNAPSHOT_SCHEMA_VERSION,
  policySnapshotParameterCount,
  type DenseLayerSnapshot,
  type PolicySnapshot,
} from "./policy-snapshot.ts";
import { validatedObstacleLayoutModeForLesson, type BuiltInObstacleLayoutMode } from "./obstacle-layout.ts";
import { ROBOT_IDS, getRobotProfile, getRobotSensorRig, robotSelectionProblems, type RobotId } from "./robots.ts";
import { policyMetadataForOptions } from "./training-engine.ts";
import type {
  ArenaDimensions,
  CompletedLeaderboardWindow,
  CustomLevel,
  LeaderboardSettingsSnapshot,
  LeaderboardTrainingSettings,
  LessonId,
  PolicyExportMetadata,
  TrainingConfig,
} from "./types.ts";

export { leaderboardTrainingSettings, trainingConfigFromLeaderboard };

export const LEADERBOARD_LEVELS = [1, 2, 3, 4, 5, 6, 7] as const satisfies readonly LessonId[];
export const LEADERBOARD_EVALUATION_EPISODES = COMPLETED_EPISODE_WINDOW;
/** Names the test's starts and scoring; results of two versions do not compare. */
export const LEADERBOARD_EVALUATION_VERSION = "local-v1";
export const LEADERBOARD_MAX_POLICY_PARAMETERS = 26_000;
export const LEADERBOARD_MAX_POLICY_PARAMETER_ABS = 1_000_000;

export type LeaderboardMetric = "meanReward" | "successRate";

/** What two runs must share to be ranked against each other. */
export type LeaderboardProfile = {
  level: LessonId;
  robotId: RobotId;
  sensorRigId: string;
  algorithmId: AlgorithmId;
  evaluationVersion: string;
  policySchemaVersion: number;
  observationSchemaVersion: number;
  lidarFrameStack: number;
  actionSchemaVersion: number;
  observationSize: number;
  actionSize: number;
  rewardContractVersion: number;
  obstacleLayoutMode: BuiltInObstacleLayoutMode;
  layoutFingerprint: string;
  arena: ArenaDimensions;
};

/** One tested run in the local leaderboard. */
export type LeaderboardEntry = {
  profile: LeaderboardProfile;
  settings: LeaderboardSettingsSnapshot;
  meanReward: number;
  successRate: number;
  testedAt: string;
};

export type LeaderboardPolicyEnvironment = {
  schemaVersion: 1;
  level: LessonId;
  robotId: RobotId;
  sensorRigId: string;
  rewardContractVersion: 2;
  obstacleLayoutMode: BuiltInObstacleLayoutMode;
  layoutFingerprint: string;
  arena: ArenaDimensions;
};

export type LeaderboardPolicyArtifact = {
  schemaVersion: 1;
  settings: LeaderboardSettingsSnapshot;
  environment: LeaderboardPolicyEnvironment;
  policy: PolicySnapshot;
};

export type LeaderboardEvaluationResult = {
  episodeCount: number;
  meanReward: number;
  successRate: number;
};

const SETTINGS_KEYS = ["schemaVersion", "configVersion", "training", "policyCompatibility"] as const;
const POLICY_METADATA_KEYS = ["schemaVersion", "architectureVersion", "algorithmId", "networkPreset", "hiddenLayers", "observationSize", "lidarFrameStack", "actionSize", "trainableParameterCount", "auxiliaryParameterCount", "driveModel", "observationSchemaVersion", "actionSchemaVersion"] as const;
export const LEADERBOARD_SETTINGS_FIELDS = ["algorithmId", "learningRate", "exploration", "goalReward", "collisionPenalty", "sparseReward", "lidarRays", "rolloutEnvironments", "computeBackend", "optimizerId", "maxGradientNorm", "learningRateSchedule", "normalizeRewardMagnitude", "discountFactor", "ppoGaeLambda", "ppoClipRange", "ppoTargetKl", "ppoEntropyCoefficient", "ppoValueCoefficient", "ppoRolloutSteps", "ppoEpochs", "ppoMinibatchSize", "dqnReplayCapacity", "dqnWarmupTransitions", "dqnBatchSize", "dqnLearnEverySteps", "dqnTargetSyncUpdates", "networkPreset", "networkDepth", "networkWidth", "explorationDecaySteps", "lidarFrameStack", "learningRateFloorRatio", "ppoMinimumExplorationSigma"] as const satisfies readonly (keyof LeaderboardTrainingSettings)[];

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key));
}

function sameArray(left: readonly unknown[], right: readonly unknown[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function metadataMatches(value: PolicyExportMetadata, expected: PolicyExportMetadata) {
  return POLICY_METADATA_KEYS.every((key) => key === "hiddenLayers"
    ? sameArray(value.hiddenLayers, expected.hiddenLayers)
    : value[key] === expected[key]);
}

/** The policy shape and robot a snapshot fits; settings carry it, and the tested policy must match it. */
export function leaderboardPolicyCompatibility(metadata: PolicyExportMetadata, robotId: RobotId, sensorRigId: string) {
  return [metadata.observationSchemaVersion, metadata.lidarFrameStack, metadata.algorithmId, metadata.networkPreset, metadata.hiddenLayers.join("x"), metadata.observationSize, metadata.actionSize, metadata.driveModel, robotId, sensorRigId].join(":");
}

/** The settings a lab policy is exported with; null when its reward preset is not leaderboard-eligible. */
export function leaderboardSettings({ configVersion, training, metadata, robotId, sensorRigId }: {
  configVersion: number;
  training: TrainingConfig;
  metadata: PolicyExportMetadata;
  robotId: RobotId;
  sensorRigId: string;
}): LeaderboardSettingsSnapshot | null {
  const wire = leaderboardTrainingSettings(training);
  if (!wire) return null;
  return { schemaVersion: LEADERBOARD_SETTINGS_SCHEMA_VERSION, configVersion, training: wire, policyCompatibility: leaderboardPolicyCompatibility(metadata, robotId, sensorRigId) };
}

/** The artifact a lab policy on a built-in level is exported as: the 250-episode test drives it, the course bundles it. */
export function leaderboardPolicyArtifact({ settings, level, robotId, sensorRigId, obstacleLayoutMode, customLevel, arena, policy }: {
  settings: LeaderboardSettingsSnapshot;
  level: LessonId;
  robotId: RobotId;
  sensorRigId: string;
  obstacleLayoutMode: LeaderboardPolicyEnvironment["obstacleLayoutMode"];
  customLevel: CustomLevel;
  arena: ArenaDimensions;
  policy: PolicySnapshot;
}): LeaderboardPolicyArtifact {
  return {
    schemaVersion: 1,
    settings,
    environment: {
      schemaVersion: 1,
      level,
      robotId,
      sensorRigId,
      rewardContractVersion: 2,
      obstacleLayoutMode,
      layoutFingerprint: environmentLayoutFingerprint(level, customLevel, obstacleLayoutMode),
      arena: { ...arena },
    },
    policy,
  };
}

export const LEADERBOARD_SETTINGS_SCHEMA_VERSION: LeaderboardSettingsSnapshot["schemaVersion"] = 3;

export function validateLeaderboardSettings(value: unknown, robotId: RobotId, algorithmId: AlgorithmId): LeaderboardSettingsSnapshot | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!hasExactKeys(record, SETTINGS_KEYS) || record.schemaVersion !== LEADERBOARD_SETTINGS_SCHEMA_VERSION || !Number.isInteger(record.configVersion) || Number(record.configVersion) < 1 || Number(record.configVersion) > 1_000_000 || typeof record.policyCompatibility !== "string" || !/^[a-z0-9:_-]{1,128}$/i.test(record.policyCompatibility)) return null;
  if (typeof record.training !== "object" || record.training === null || Array.isArray(record.training)) return null;
  const training = record.training as Record<string, unknown>;
  if (!hasExactKeys(training, LEADERBOARD_SETTINGS_FIELDS)) return null;
  const normalized = normalizeTrainingConfig(trainingConfigFromLeaderboard(training as LeaderboardTrainingSettings), robotId);
  const wire = leaderboardTrainingSettings(normalized)!;
  if (normalized.algorithmId !== algorithmId || LEADERBOARD_SETTINGS_FIELDS.some((key) => wire[key] !== training[key])) return null;
  return { schemaVersion: LEADERBOARD_SETTINGS_SCHEMA_VERSION, configVersion: Number(record.configVersion), training: wire, policyCompatibility: record.policyCompatibility };
}

export function isLeaderboardLevel(value: unknown): value is LessonId {
  return typeof value === "number" && LEADERBOARD_LEVELS.includes(value as LessonId);
}

/** Keep the complete window paired: a success best must not borrow reward from another run. */
export function selectLeaderboardWindow(previous: CompletedLeaderboardWindow | null, current: CompletedLeaderboardWindow, metric: LeaderboardMetric): CompletedLeaderboardWindow {
  if (previous === null || current[metric] > previous[metric]) return current;
  if (current[metric] < previous[metric]) return previous;
  const secondary: LeaderboardMetric = metric === "meanReward" ? "successRate" : "meanReward";
  return current[secondary] > previous[secondary] ? current : previous;
}

function validatePolicyMetadata(value: unknown): PolicyExportMetadata | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!hasExactKeys(record, POLICY_METADATA_KEYS) || record.schemaVersion !== 1 || record.architectureVersion !== 1 || !ALGORITHM_IDS.includes(record.algorithmId as AlgorithmId) || !Array.isArray(record.hiddenLayers)) return null;
  const numericKeys = ["observationSize", "lidarFrameStack", "actionSize", "trainableParameterCount", "auxiliaryParameterCount", "observationSchemaVersion", "actionSchemaVersion"] as const;
  if (numericKeys.some((key) => !Number.isSafeInteger(record[key]) || Number(record[key]) < 0)) return null;
  const lidarFrameStack = Number(record.lidarFrameStack);
  if (typeof record.networkPreset !== "string" || (record.driveModel !== "differential" && record.driveModel !== "ackermann") || record.hiddenLayers.some((width) => !Number.isSafeInteger(width)) || record.observationSchemaVersion !== 3 || lidarFrameStack < 1 || lidarFrameStack > 4) return null;
  return {
    schemaVersion: 1,
    architectureVersion: 1,
    algorithmId: record.algorithmId as AlgorithmId,
    networkPreset: record.networkPreset as PolicyExportMetadata["networkPreset"],
    hiddenLayers: [...record.hiddenLayers] as number[],
    observationSize: Number(record.observationSize),
    lidarFrameStack,
    actionSize: Number(record.actionSize),
    trainableParameterCount: Number(record.trainableParameterCount),
    auxiliaryParameterCount: Number(record.auxiliaryParameterCount),
    driveModel: record.driveModel,
    observationSchemaVersion: Number(record.observationSchemaVersion) as 3,
    actionSchemaVersion: Number(record.actionSchemaVersion) as 1,
  };
}

function validatePolicyLayer(value: unknown, inputSize: number, outputSize: number): DenseLayerSnapshot | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!hasExactKeys(record, ["inputSize", "outputSize", "weights", "biases"]) || record.inputSize !== inputSize || record.outputSize !== outputSize || !Array.isArray(record.weights) || !Array.isArray(record.biases) || record.weights.length !== inputSize * outputSize || record.biases.length !== outputSize) return null;
  const finite = (item: unknown) => typeof item === "number" && Number.isFinite(item) && Math.abs(item) <= LEADERBOARD_MAX_POLICY_PARAMETER_ABS;
  if (!record.weights.every(finite) || !record.biases.every(finite)) return null;
  return { inputSize, outputSize, weights: [...record.weights] as number[], biases: [...record.biases] as number[] };
}

function validatePolicySnapshot(value: unknown, expected: PolicyExportMetadata): PolicySnapshot | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!hasExactKeys(record, ["schemaVersion", "metadata", "layers"]) || record.schemaVersion !== POLICY_SNAPSHOT_SCHEMA_VERSION || !Array.isArray(record.layers)) return null;
  const metadata = validatePolicyMetadata(record.metadata);
  if (!metadata || !metadataMatches(metadata, expected)) return null;
  const sizes = [expected.observationSize, ...expected.hiddenLayers, expected.actionSize];
  if (record.layers.length !== sizes.length - 1) return null;
  const layers: DenseLayerSnapshot[] = [];
  for (let index = 0; index < record.layers.length; index += 1) {
    const layer = validatePolicyLayer(record.layers[index], sizes[index], sizes[index + 1]);
    if (!layer) return null;
    layers.push(layer);
  }
  const snapshot = { schemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION, metadata, layers };
  return policySnapshotParameterCount(snapshot) <= LEADERBOARD_MAX_POLICY_PARAMETERS ? snapshot : null;
}

function validatePolicyEnvironment(value: unknown): LeaderboardPolicyEnvironment | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const fields = ["schemaVersion", "level", "robotId", "sensorRigId", "rewardContractVersion", "obstacleLayoutMode", "layoutFingerprint", "arena"];
  if (!hasExactKeys(record, fields) || record.schemaVersion !== 1 || !isLeaderboardLevel(record.level) || !ROBOT_IDS.includes(record.robotId as RobotId) || record.rewardContractVersion !== 2) return null;
  const obstacleLayoutMode = validatedObstacleLayoutModeForLesson(record.level, record.obstacleLayoutMode);
  if (!obstacleLayoutMode || typeof record.sensorRigId !== "string" || !getRobotSensorRig(record.robotId, record.sensorRigId) || robotSelectionProblems(record.robotId, record.sensorRigId).length > 0 || typeof record.layoutFingerprint !== "string" || record.layoutFingerprint !== environmentLayoutFingerprint(record.level, DEFAULT_CUSTOM_LEVEL, obstacleLayoutMode)) return null;
  if (typeof record.arena !== "object" || record.arena === null || Array.isArray(record.arena) || !hasExactKeys(record.arena as Record<string, unknown>, ["widthMeters", "heightMeters"])) return null;
  const arena = normalizeArenaDimensions(record.arena);
  if (arena.widthMeters !== (record.arena as ArenaDimensions).widthMeters || arena.heightMeters !== (record.arena as ArenaDimensions).heightMeters) return null;
  return { schemaVersion: 1, level: record.level, robotId: record.robotId as RobotId, sensorRigId: record.sensorRigId, rewardContractVersion: 2, obstacleLayoutMode, layoutFingerprint: record.layoutFingerprint, arena };
}

export function validateLeaderboardPolicyArtifact(value: unknown): LeaderboardPolicyArtifact | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const artifactRecord = value as Record<string, unknown>;
  if (!hasExactKeys(artifactRecord, ["schemaVersion", "settings", "environment", "policy"]) || artifactRecord.schemaVersion !== 1) return null;
  const environment = validatePolicyEnvironment(artifactRecord.environment);
  if (!environment || typeof artifactRecord.policy !== "object" || artifactRecord.policy === null || Array.isArray(artifactRecord.policy)) return null;
  const policyRecord = artifactRecord.policy as Record<string, unknown>;
  const metadata = validatePolicyMetadata(policyRecord.metadata);
  if (!metadata) return null;
  const settings = validateLeaderboardSettings(artifactRecord.settings, environment.robotId, metadata.algorithmId);
  if (!settings) return null;
  const robot = getRobotProfile(environment.robotId);
  const expectedMetadata = policyMetadataForOptions({
    algorithmId: settings.training.algorithmId,
    observationSize: observationSize(settings.training.lidarRays, settings.training.lidarFrameStack),
    lidarFrameStack: settings.training.lidarFrameStack,
    driveModel: robot.simulationSpec.drive.model,
    networkPreset: settings.training.networkPreset,
    networkDepth: settings.training.networkDepth,
    networkWidth: settings.training.networkWidth,
  });
  if (settings.policyCompatibility !== leaderboardPolicyCompatibility(expectedMetadata, environment.robotId, environment.sensorRigId)) return null;
  const policy = validatePolicySnapshot(artifactRecord.policy, expectedMetadata);
  if (!policy) return null;
  return { schemaVersion: 1, settings, environment, policy };
}

export function validateLeaderboardProfile(value: unknown): LeaderboardProfile | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const fields = ["level", "robotId", "sensorRigId", "algorithmId", "evaluationVersion", "policySchemaVersion", "observationSchemaVersion", "lidarFrameStack", "actionSchemaVersion", "observationSize", "actionSize", "rewardContractVersion", "obstacleLayoutMode", "layoutFingerprint", "arena"];
  if (!hasExactKeys(record, fields) || !isLeaderboardLevel(record.level) || !ROBOT_IDS.includes(record.robotId as RobotId) || !ALGORITHM_IDS.includes(record.algorithmId as AlgorithmId) || record.evaluationVersion !== LEADERBOARD_EVALUATION_VERSION || record.policySchemaVersion !== POLICY_SNAPSHOT_SCHEMA_VERSION || record.observationSchemaVersion !== 3 || !Number.isSafeInteger(record.lidarFrameStack) || Number(record.lidarFrameStack) < 1 || Number(record.lidarFrameStack) > 4 || record.actionSchemaVersion !== 1 || !Number.isSafeInteger(record.observationSize) || Number(record.observationSize) < 1 || !Number.isSafeInteger(record.actionSize) || Number(record.actionSize) < 1 || record.rewardContractVersion !== 2) return null;
  const obstacleLayoutMode = validatedObstacleLayoutModeForLesson(record.level, record.obstacleLayoutMode);
  if (!obstacleLayoutMode || typeof record.sensorRigId !== "string" || !getRobotSensorRig(record.robotId, record.sensorRigId) || robotSelectionProblems(record.robotId, record.sensorRigId).length > 0 || typeof record.layoutFingerprint !== "string" || record.layoutFingerprint !== environmentLayoutFingerprint(record.level, DEFAULT_CUSTOM_LEVEL, obstacleLayoutMode)) return null;
  if (typeof record.arena !== "object" || record.arena === null || Array.isArray(record.arena) || !hasExactKeys(record.arena as Record<string, unknown>, ["widthMeters", "heightMeters"])) return null;
  const arena = normalizeArenaDimensions(record.arena);
  if (arena.widthMeters !== (record.arena as ArenaDimensions).widthMeters || arena.heightMeters !== (record.arena as ArenaDimensions).heightMeters) return null;
  const robot = getRobotProfile(record.robotId);
  if (!robot.policyPreprocessing.lidar.rayOptions.some((rays) => observationSize(rays, Number(record.lidarFrameStack)) === Number(record.observationSize))) return null;
  const expected = policyMetadataForOptions({ algorithmId: record.algorithmId as AlgorithmId, observationSize: Number(record.observationSize), lidarFrameStack: Number(record.lidarFrameStack), driveModel: robot.simulationSpec.drive.model, networkPreset: "custom", networkDepth: 1, networkWidth: 16 });
  if (Number(record.actionSize) !== expected.actionSize) return null;
  return { level: record.level, robotId: record.robotId as RobotId, sensorRigId: record.sensorRigId, algorithmId: record.algorithmId as AlgorithmId, evaluationVersion: LEADERBOARD_EVALUATION_VERSION, policySchemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION, observationSchemaVersion: 3, lidarFrameStack: Number(record.lidarFrameStack), actionSchemaVersion: 1, observationSize: Number(record.observationSize), actionSize: Number(record.actionSize), rewardContractVersion: 2, obstacleLayoutMode, layoutFingerprint: record.layoutFingerprint, arena };
}
