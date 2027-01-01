import { DEFAULT_ALGORITHM_ID } from "./algorithms";
import { DEFAULT_ARENA } from "./arena";
import { DEFAULT_CUSTOM_LEVEL, DEFAULT_TRAINING_CONFIG } from "./config";
import { DEFAULT_OBSTACLE_LAYOUT_MODE } from "./built-in-layouts";
import { observationSize } from "./environment";
import { environmentLayoutFingerprint } from "./environment-identity";
import { DEFAULT_ROBOT_ID, defaultRobotSensorRigId, getRobotProfile } from "./robots";
import { policyMetadataForOptions } from "./training-engine";
import type { TrainerStats } from "./types";

const defaultRobotProfile = getRobotProfile(DEFAULT_ROBOT_ID);
const emptyPolicyMetadata = {
  ...policyMetadataForOptions({
    algorithmId: DEFAULT_TRAINING_CONFIG.algorithmId,
    observationSize: observationSize(DEFAULT_TRAINING_CONFIG.lidarRays, DEFAULT_TRAINING_CONFIG.lidarFrameStack),
    lidarFrameStack: DEFAULT_TRAINING_CONFIG.lidarFrameStack,
    driveModel: defaultRobotProfile.simulationSpec.drive.model,
    networkPreset: DEFAULT_TRAINING_CONFIG.networkPreset,
    networkDepth: DEFAULT_TRAINING_CONFIG.networkDepth,
    networkWidth: DEFAULT_TRAINING_CONFIG.networkWidth,
  }),
  environment: {
    schemaVersion: 2 as const,
    arena: { ...DEFAULT_ARENA },
    scenario: 2 as const,
    layoutFingerprint: environmentLayoutFingerprint(2, DEFAULT_CUSTOM_LEVEL, DEFAULT_OBSTACLE_LAYOUT_MODE),
    obstacleLayoutMode: DEFAULT_OBSTACLE_LAYOUT_MODE,
    robotId: DEFAULT_ROBOT_ID,
    sensorRigId: defaultRobotSensorRigId(DEFAULT_ROBOT_ID),
    seed: 1337,
    observationNormalizationVersion: 2 as const,
    rewardContractVersion: 2 as const,
  },
};

export const emptyStats: TrainerStats = {
  algorithmId: DEFAULT_ALGORITHM_ID,
  sessionId: 0,
  policyVersion: 0,
  policyStateFingerprint: null,
  configVersion: 0,
  configAppliedAtSample: 0,
  runtimeBackend: "js-cpu",
  runtimeBackendFallback: null,
  environmentCount: DEFAULT_TRAINING_CONFIG.rolloutEnvironments,
  rolloutWorkerCount: 0,
  rolloutWorkerFallback: null,
  runtimeTensorCount: 0,
  ppoUpdateDiagnostics: null,
  policyMetadata: emptyPolicyMetadata,
  episode: 0,
  challengeStatsStartEpisode: 0,
  updates: 0,
  samples: 0,
  samplesPerSecond: 0,
  successRate: 0,
  meanReward: 0,
  leaderboardWindows: { meanReward: null, successRate: null },
  bestSteps: null,
  rewardMeans: [],
  rewardMeanPoints: [],
  rewardMeanMinimum: null,
  rewardMeanMaximum: null,
  configEvents: [],
  phase: "idle",
  running: false,
  arena: { ...DEFAULT_ARENA },
  seed: 1337,
};
