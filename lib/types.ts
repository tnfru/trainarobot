import type { RobotId } from "./robots";
import type { AlgorithmId, NetworkPresetId } from "./algorithms";
import type { LeaderboardPolicyArtifact } from "./leaderboard";
import type { PolicySnapshot, ValueSnapshot } from "./policy-snapshot";

export type OptimizerId = "adam" | "rmsprop";
export type LearningRateScheduleId = "constant" | "linear-100k";
export type RolloutEnvironmentCount = 1 | 2 | 4 | 8;
export type TrainingRuntimePhase = "idle" | "running" | "paused";
export type TrainingBackendPreference = "auto" | "webgpu" | "cpu";
export type TrainingRuntimeBackend = "js-cpu" | "webgpu";

export type LessonId = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type ScenarioId = LessonId | "custom";
export type ObstacleLayoutMode = "fixed" | "randomized";

export type ArenaDimensions = {
  widthMeters: number;
  heightMeters: number;
};

/** Runtime point in physical metres. */
export type Point = {
  x: number;
  y: number;
};

/** Editor/storage point where both axes are independently normalized to [0, 1]. */
export type NormalizedPoint = Point;

/** Runtime obstacle in physical metres. */
export type Obstacle = {
  x: number;
  y: number;
  width: number;
  height: number;
  moving?: boolean;
  motion?: "horizontal" | "vertical";
  originX?: number;
  originY?: number;
  amplitude?: number;
  speed?: number;
  phase?: number;
};

/** Editor/storage obstacle where position, size and travel are normalized per axis. */
export type NormalizedObstacle = Obstacle;

export type CustomLevel = {
  schemaVersion: 2;
  coordinateSpace: "meters";
  arena: ArenaDimensions;
  robot: Point;
  goal: Point;
  obstacles: Obstacle[];
};

export type LegacyCustomLevel = {
  schemaVersion?: 1;
  coordinateSpace?: undefined;
  arena?: undefined;
  robot: NormalizedPoint;
  goal: NormalizedPoint;
  obstacles: NormalizedObstacle[];
};

export type CustomLevelInput = CustomLevel | LegacyCustomLevel;

/**
 * What earns reward. `product` pays progress toward the goal (the lab and the leaderboard
 * contract), `sparse` pays only episode endings, `near-pay` pays for being near the goal
 * every step: Lesson 4's reward hack, never leaderboard-eligible.
 */
export type RewardPreset = "product" | "sparse" | "near-pay";

export type TrainingConfig = {
  algorithmId: AlgorithmId;
  learningRate: number;
  exploration: number;
  /** DQN steps over which epsilon fades from its initial value to its floor. */
  explorationDecaySteps: number;
  goalReward: number;
  collisionPenalty: number;
  rewardPreset: RewardPreset;
  lidarRays: number;
  /** Number of newest-first LiDAR scans supplied to the policy. */
  lidarFrameStack: number;
  rolloutEnvironments: RolloutEnvironmentCount;
  computeBackend: TrainingBackendPreference;
  optimizerId: OptimizerId;
  maxGradientNorm: number;
  learningRateSchedule: LearningRateScheduleId;
  learningRateFloorRatio: number;
  normalizeRewardMagnitude: boolean;
  discountFactor: number;
  ppoGaeLambda: number;
  ppoClipRange: number;
  /** Zero disables PPO target-KL early stopping. */
  ppoTargetKl: number;
  ppoEntropyCoefficient: number;
  ppoMinimumExplorationSigma: number;
  ppoValueCoefficient: number;
  ppoRolloutSteps: number;
  ppoEpochs: number;
  ppoMinibatchSize: number;
  dqnReplayCapacity: number;
  dqnWarmupTransitions: number;
  dqnBatchSize: number;
  dqnLearnEverySteps: number;
  dqnTargetSyncUpdates: number;
  networkPreset: NetworkPresetId;
  networkDepth: number;
  networkWidth: number;
};

export type TrainingConfigValue = TrainingConfig[keyof TrainingConfig];

export type TrainingConfigEffect =
  | "keep-policy"
  | "reset-optimizer"
  | "reset-collectors"
  | "reset-experience"
  | "fresh-policy";

export type TrainingConfigChange = {
  parameterId: keyof TrainingConfig;
  previousValue: TrainingConfigValue;
  nextValue: TrainingConfigValue;
  effect: TrainingConfigEffect;
};

export type TrainingConfigEvent = {
  configVersion: number;
  policyVersion: number;
  sample: number;
  episode: number;
  /** Global episode at which challenge-local rolling stats most recently restarted. */
  challengeStatsStartEpisode: number;
  changes: TrainingConfigChange[];
};

export type RewardMeanPoint = {
  episode: number;
  sample: number;
  value: number;
  configVersion: number;
};

/** One completed challenge-local 250-episode window, kept as an inseparable reward/success pair. */
export type CompletedLeaderboardWindow = {
  /** Inclusive global episode range; never recomputed after the window closes. */
  episodeStart: number;
  episode: number;
  meanReward: number;
  successRate: number;
  /** Exact policy and applied-config identities that produced this window. */
  policyIdentity: string;
  configIdentity: string;
  settings: LeaderboardSettingsSnapshot;
};

/** Deliberately small, versioned experiment record safe to share with a score. */
/** The leaderboard's training record keeps its v1 wire field `sparseReward` (lib/leaderboard.ts maps it). */
export type LeaderboardTrainingSettings = Omit<TrainingConfig, "rewardPreset"> & { sparseReward: boolean };

export type LeaderboardSettingsSnapshot = {
  schemaVersion: 3;
  configVersion: number;
  training: LeaderboardTrainingSettings;
  policyCompatibility: string;
};

export type PolicyExportMetadata = {
  schemaVersion: 1;
  architectureVersion: 1;
  algorithmId: AlgorithmId;
  networkPreset: NetworkPresetId;
  hiddenLayers: number[];
  observationSize: number;
  lidarFrameStack: number;
  actionSize: number;
  trainableParameterCount: number;
  auxiliaryParameterCount: number;
  driveModel: "differential" | "ackermann";
  observationSchemaVersion: 3;
  actionSchemaVersion: 1;
};

export type PolicyEnvironmentMetadata = {
  schemaVersion: 2;
  arena: ArenaDimensions;
  scenario: ScenarioId;
  layoutFingerprint: string;
  /** Built-in obstacle topology contract; custom levels are always custom. */
  obstacleLayoutMode?: ObstacleLayoutMode | "custom" | "office" | "switchbacks";
  robotId: RobotId;
  sensorRigId: string;
  seed: number;
  observationNormalizationVersion: 2;
  rewardContractVersion: 2;
};

export type PolicyArtifactMetadata = PolicyExportMetadata & {
  environment: PolicyEnvironmentMetadata;
};

/**
 * What the policy did on the step into a frame, recorded while a course run trains (never
 * recomputed, which would use newer weights). `samples` is the run's sample count after that
 * step, for the replay memory and rollout meters.
 */
export type FrameAction =
  | { algorithmId: "dqn"; actionIndex: number; qValues: number[]; epsilon: number; explored: boolean; samples: number }
  | { algorithmId: "ppo"; mean: number[]; sigma: number[]; samples: number };

export type ReplayFrame = {
  x: number;
  y: number;
  heading: number;
  goalX: number;
  goalY: number;
  lidar: number[];
  obstacles: Obstacle[];
  /** Course runs only, see `lib/course/action-trace.ts`. */
  action?: FrameAction;
};

export type EpisodeReplay = {
  schemaVersion?: 3 | 4;
  algorithmId: AlgorithmId;
  sessionId: number;
  policyVersion: number;
  configVersion: number;
  configAppliedAtSample: number;
  runtimeBackend: TrainingRuntimeBackend;
  environmentId: number;
  environmentCount: RolloutEnvironmentCount;
  rolloutWorkerCount: number;
  policyMetadata: PolicyArtifactMetadata;
  episode: number;
  lesson: ScenarioId;
  robotId: RobotId;
  sensorRigId: string;
  /** Missing on legacy replays and interpreted as the original 1 x 1 m floor. */
  arena?: ArenaDimensions;
  coordinateSpace?: "meters";
  seed?: number;
  obstacleLayoutMode?: ObstacleLayoutMode | "custom" | "office" | "switchbacks";
  /** Exact procedural instance seed for lessons 5-7; absent for lessons 1-4 and legacy replays. */
  officeLayoutSeed?: number;
  frames: ReplayFrame[];
  reward: number;
  success: boolean;
  reason: "goal" | "collision" | "timeout";
  steps: number;
};

export type TrainerStats = {
  algorithmId: AlgorithmId;
  sessionId: number;
  policyVersion: number;
  challengeStatsStartEpisode: number;
  /** Present for the JS CPU runtime so state-preservation regressions can verify real weights. */
  policyStateFingerprint: string | null;
  configVersion: number;
  configAppliedAtSample: number;
  runtimeBackend: TrainingRuntimeBackend;
  runtimeBackendFallback: string | null;
  environmentCount: RolloutEnvironmentCount;
  rolloutWorkerCount: number;
  rolloutWorkerFallback: string | null;
  runtimeTensorCount: number;
  ppoUpdateDiagnostics: PpoUpdateDiagnostics | null;
  policyMetadata: PolicyArtifactMetadata;
  episode: number;
  updates: number;
  samples: number;
  samplesPerSecond: number;
  successRate: number;
  meanReward: number;
  /** Best completed rolling window for each leaderboard tab, selected by that tab's metric. */
  leaderboardWindows: {
    meanReward: CompletedLeaderboardWindow | null;
    successRate: CompletedLeaderboardWindow | null;
  };
  bestSteps: number | null;
  rewardMeans: number[];
  rewardMeanPoints: RewardMeanPoint[];
  /** Exact policy-lifetime extrema, retained even when chart points are compacted. */
  rewardMeanMinimum: number | null;
  rewardMeanMaximum: number | null;
  configEvents: TrainingConfigEvent[];
  phase: TrainingRuntimePhase;
  running: boolean;
  arena: ArenaDimensions;
  seed: number;
};

export type PpoUpdateDiagnostics = {
  /** Reverse-KL approximation measured against the rollout policy. */
  approximateKl: number;
  /** Fraction of rollout samples outside PPO's clipping interval. */
  clipFraction: number;
  executedEpochs: number;
  configuredEpochs: number;
  targetKl: number;
  earlyStopped: boolean;
  /** Smallest action-dimension sigma after the completed update. */
  minimumExplorationSigma: number;
  /** Joint differential entropy of the diagonal Gaussian policy. */
  policyEntropy: number;
  /** Mean post-update critic loss over the rollout targets. */
  valueLoss: number;
};

export type TrainingConfigTransitionSummary = {
  changes: TrainingConfigChange[];
  keepsPolicy: boolean;
  resetsOptimizer: boolean;
  resetsCollectors: boolean;
  resetsExperience: boolean;
  startsFreshPolicy: boolean;
};

export type TrainerResumeResult = {
  requestId: number;
  config: TrainingConfig;
  transition: TrainingConfigTransitionSummary;
};

export type TrainerEvent =
  | { type: "policy-snapshot"; requestId: number; artifact: LeaderboardPolicyArtifact }
  | { type: "policy-snapshot-rejected"; requestId: number; reason: string }
  | { type: "ready"; stats: TrainerStats; config: TrainingConfig }
  | { type: "stats"; stats: TrainerStats }
  | { type: "episode"; replay: EpisodeReplay; stats: TrainerStats }
  | { type: "runtime-error"; reason: string; stats: TrainerStats; config: TrainingConfig }
  | { type: "reset"; requestId: number; stats: TrainerStats; config: TrainingConfig }
  | { type: "paused"; requestId: number; stats: TrainerStats }
  | ({ type: "resumed"; stats: TrainerStats } & TrainerResumeResult)
  | { type: "command-rejected"; requestId: number; reason: string; stats: TrainerStats; config: TrainingConfig }
  /** `value` is the fresh value network, when the run asked for value snapshots (Lesson 6). */
  | { type: "run-started"; requestId: number; stats: TrainerStats; config: TrainingConfig; value?: ValueSnapshot }
  /** A course run reached its sample budget and paused itself; `snapshot` as for `run-started`. */
  | { type: "run-complete"; stats: TrainerStats; snapshot?: { policy: PolicySnapshot; value: ValueSnapshot }; policy?: PolicySnapshot }
  /** The answer to `value-snapshot` while that session still trains. */
  | { type: "value-snapshot"; sessionId: number; samples: number; value: ValueSnapshot };

export type TrainerCommand =
  | { type: "policy-snapshot"; requestId: number }
  | { type: "pause"; requestId: number }
  | { type: "resume"; requestId: number; expectedSessionId: number; expectedConfigVersion: number; config: TrainingConfig }
  | { type: "reset"; requestId: number }
  | { type: "lesson"; requestId: number; lesson: LessonId }
  | { type: "custom-level"; requestId: number; level: CustomLevel }
  | { type: "arena"; requestId: number; arena: ArenaDimensions }
  | { type: "obstacle-layout"; requestId: number; mode: ObstacleLayoutMode }
  | { type: "robot"; requestId: number; robotId: RobotId; sensorRigId: string }
  /** A course run from a fresh policy with its own seed; the lab never sends it. */
  /** `level` replaces the scenario's floor for this run (a lesson run's `level`). */
  | { type: "start-run"; requestId: number; scenario: LessonId; robotId: RobotId; seed: number; sampleBudget: number; config: TrainingConfig; obstacleLayoutMode: ObstacleLayoutMode; level?: CustomLevel; valueSnapshots?: boolean; finalPolicy?: boolean }
  /**
   * Lesson 6's map refresh: the current value network, read without pausing. It is not a
   * request in the stale-request sense: it changes nothing, so it carries no request id.
   */
  | { type: "value-snapshot"; sessionId: number };
