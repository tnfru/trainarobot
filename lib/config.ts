import {
  DEFAULT_ARENA,
  migrateLegacyLevel,
  normalizeArenaDimensions,
} from "./arena.ts";
import { goalVisibleMarginMeters } from "./goal.ts";
import type { ArenaDimensions, CustomLevel, CustomLevelInput, Obstacle, RewardPreset, TrainingConfig } from "./types";
import {
  ALGORITHM_IDS,
  DEFAULT_ALGORITHM_ID,
  getAlgorithmProfile,
  networkShapeForConfig,
  normalizeAlgorithmId,
  type AlgorithmId,
  type NetworkPresetId,
} from "./algorithms.ts";
import {
  DEFAULT_ROBOT_ID,
  LIDAR_RAY_OPTIONS,
  customLevelRobotMargin,
  getRobotProfile,
  robotCollisionRadius,
  type RobotId,
} from "./robots.ts";
import {
  DEFAULT_LEARNING_RATE_FLOOR_RATIO,
  DEFAULT_LEARNING_RATE_SCHEDULE,
  DEFAULT_MAX_GRADIENT_NORM,
  DEFAULT_OPTIMIZER_ID,
  DEFAULT_PPO_EPOCHS,
  DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
  DEFAULT_ROLLOUT_ENVIRONMENTS,
  COMPUTE_BACKEND_OPTIONS,
  LEARNING_RATE_SCHEDULE_OPTIONS,
  OPTIMIZER_OPTIONS,
  ROLLOUT_ENVIRONMENT_OPTIONS,
  trainingParameterDefinition,
} from "./training-parameters.ts";

export const LIDAR_OPTIONS = LIDAR_RAY_OPTIONS;
export const REWARD_PRESETS = ["product", "sparse", "near-pay"] as const satisfies readonly RewardPreset[];
const DEFAULT_ALGORITHM_PROFILE = getAlgorithmProfile(DEFAULT_ALGORITHM_ID);
const DQN_EXPLORATION = getAlgorithmProfile("dqn").exploration;
if (DQN_EXPLORATION.kind !== "epsilon-schedule") throw new Error("DQN must define an epsilon schedule");
const DQN_EXPLORATION_DECAY_STEPS = DQN_EXPLORATION.decaySteps;
const DEFAULT_NETWORK_SHAPE = networkShapeForConfig(
  DEFAULT_ALGORITHM_ID,
  DEFAULT_ALGORITHM_PROFILE.network.defaultPreset,
);

export const DEFAULT_TRAINING_CONFIG: TrainingConfig = {
  algorithmId: DEFAULT_ALGORITHM_ID,
  learningRate: DEFAULT_ALGORITHM_PROFILE.learningRate.defaultValue,
  exploration: DEFAULT_ALGORITHM_PROFILE.exploration.kind === "gaussian-noise"
    ? DEFAULT_ALGORITHM_PROFILE.exploration.defaultValue
    : 1,
  explorationDecaySteps: DQN_EXPLORATION_DECAY_STEPS,
  goalReward: 18,
  collisionPenalty: 12,
  rewardPreset: "product",
  lidarRays: getRobotProfile(DEFAULT_ROBOT_ID).policyPreprocessing.lidar.defaultRayCount,
  lidarFrameStack: 1,
  rolloutEnvironments: DEFAULT_ROLLOUT_ENVIRONMENTS,
  computeBackend: "auto",
  optimizerId: DEFAULT_OPTIMIZER_ID,
  maxGradientNorm: DEFAULT_MAX_GRADIENT_NORM,
  learningRateSchedule: DEFAULT_LEARNING_RATE_SCHEDULE,
  learningRateFloorRatio: DEFAULT_LEARNING_RATE_FLOOR_RATIO,
  normalizeRewardMagnitude: false,
  discountFactor: 0.99,
  ppoGaeLambda: 0.95,
  ppoClipRange: 0.2,
  ppoTargetKl: 0.01,
  ppoEntropyCoefficient: 0.002,
  ppoMinimumExplorationSigma: DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
  ppoValueCoefficient: 7 / 3,
  ppoRolloutSteps: 512,
  ppoEpochs: DEFAULT_PPO_EPOCHS,
  ppoMinibatchSize: 64,
  dqnReplayCapacity: 12_000,
  dqnWarmupTransitions: 1_000,
  dqnBatchSize: 64,
  dqnLearnEverySteps: 8,
  dqnTargetSyncUpdates: 500,
  networkPreset: DEFAULT_NETWORK_SHAPE.presetId,
  networkDepth: DEFAULT_NETWORK_SHAPE.depth,
  networkWidth: DEFAULT_NETWORK_SHAPE.width,
};

export const DEFAULT_CUSTOM_LEVEL: CustomLevel = {
  schemaVersion: 2,
  coordinateSpace: "meters",
  arena: DEFAULT_ARENA,
  robot: { x: 0.55, y: 1.5 },
  goal: { x: 5.45, y: 1.5 },
  obstacles: [
    { x: 2, y: 0.55, width: 0.62, height: 0.9 },
    {
      x: 3.8,
      y: 1.75,
      width: 0.48,
      height: 0.72,
      moving: true,
      motion: "vertical",
      amplitude: 0.35,
      speed: 1,
    },
  ],
};

function clamp(value: number, minimum: number, maximum: number, fallback: number) {
  const candidate = Number.isFinite(value) ? value : fallback;
  return Math.max(minimum, Math.min(maximum, candidate));
}

export type TrainingConfigBounds = {
  /** Replaces the algorithm's learning-rate range; course lessons reach beyond the lab's. */
  learningRateRange?: { minimum: number; maximum: number };
};

export function normalizeTrainingConfig(config: Partial<TrainingConfig> | null | undefined, robotId: RobotId = DEFAULT_ROBOT_ID, bounds: TrainingConfigBounds = {}): TrainingConfig {
  const lidar = getRobotProfile(robotId).policyPreprocessing.lidar;
  const algorithmId = normalizeAlgorithmId(config?.algorithmId);
  const algorithm = getAlgorithmProfile(algorithmId);
  const goalReward = trainingParameterDefinition("goalReward", algorithmId, robotId);
  const collisionPenalty = trainingParameterDefinition("collisionPenalty", algorithmId, robotId);
  const maxGradientNorm = trainingParameterDefinition("maxGradientNorm", algorithmId, robotId);
  const networkShape = networkShapeForConfig(
    algorithmId,
    config?.networkPreset,
    config?.networkDepth,
    config?.networkWidth,
  );
  const exploration = algorithm.exploration.kind === "gaussian-noise"
    ? clamp(config?.exploration ?? Number.NaN, algorithm.exploration.minimum, algorithm.exploration.maximum, algorithm.exploration.defaultValue)
    : clamp(
      config?.exploration ?? Number.NaN,
      algorithm.exploration.minimum,
      algorithm.exploration.maximum,
      algorithm.exploration.start,
    );
  return {
    algorithmId,
    learningRate: clamp(
      config?.learningRate ?? Number.NaN,
      bounds.learningRateRange?.minimum ?? algorithm.learningRate.minimum,
      bounds.learningRateRange?.maximum ?? algorithm.learningRate.maximum,
      algorithm.learningRate.defaultValue,
    ),
    exploration,
    explorationDecaySteps: clamp(
      config?.explorationDecaySteps ?? Number.NaN,
      10_000,
      300_000,
      DQN_EXPLORATION_DECAY_STEPS,
    ),
    goalReward: clamp(config?.goalReward ?? Number.NaN, goalReward.minimum!, goalReward.maximum!, Number(goalReward.defaultValue)),
    collisionPenalty: clamp(config?.collisionPenalty ?? Number.NaN, collisionPenalty.minimum!, collisionPenalty.maximum!, Number(collisionPenalty.defaultValue)),
    rewardPreset: REWARD_PRESETS.includes(config?.rewardPreset as RewardPreset) ? config!.rewardPreset! : "product",
    lidarRays: lidar.rayOptions.includes((config?.lidarRays ?? Number.NaN) as (typeof LIDAR_RAY_OPTIONS)[number])
      ? config!.lidarRays!
      : lidar.defaultRayCount,
    lidarFrameStack: Number.isInteger(config?.lidarFrameStack) && (config!.lidarFrameStack! >= 1 && config!.lidarFrameStack! <= 4)
      ? config!.lidarFrameStack!
      : 1,
    rolloutEnvironments: ROLLOUT_ENVIRONMENT_OPTIONS.includes(config?.rolloutEnvironments as (typeof ROLLOUT_ENVIRONMENT_OPTIONS)[number])
      ? config!.rolloutEnvironments!
      : DEFAULT_ROLLOUT_ENVIRONMENTS,
    computeBackend: COMPUTE_BACKEND_OPTIONS.includes(config?.computeBackend as (typeof COMPUTE_BACKEND_OPTIONS)[number])
      ? config!.computeBackend!
      : "auto",
    optimizerId: OPTIMIZER_OPTIONS.includes(config?.optimizerId as (typeof OPTIMIZER_OPTIONS)[number])
      ? config!.optimizerId!
      : DEFAULT_OPTIMIZER_ID,
    maxGradientNorm: clamp(config?.maxGradientNorm ?? Number.NaN, maxGradientNorm.minimum!, maxGradientNorm.maximum!, Number(maxGradientNorm.defaultValue)),
    learningRateSchedule: LEARNING_RATE_SCHEDULE_OPTIONS.includes(config?.learningRateSchedule as (typeof LEARNING_RATE_SCHEDULE_OPTIONS)[number])
      ? config!.learningRateSchedule!
      : DEFAULT_LEARNING_RATE_SCHEDULE,
    learningRateFloorRatio: clamp(
      config?.learningRateFloorRatio ?? Number.NaN,
      0.05,
      0.5,
      DEFAULT_LEARNING_RATE_FLOOR_RATIO,
    ),
    normalizeRewardMagnitude: config?.normalizeRewardMagnitude === true,
    discountFactor: clamp(config?.discountFactor ?? Number.NaN, 0.8, 0.999, 0.99),
    ppoGaeLambda: clamp(config?.ppoGaeLambda ?? Number.NaN, 0.8, 1, 0.95),
    ppoClipRange: clamp(config?.ppoClipRange ?? Number.NaN, 0.05, 0.4, 0.2),
    ppoTargetKl: clamp(config?.ppoTargetKl ?? Number.NaN, 0, 0.05, 0.01),
    ppoEntropyCoefficient: clamp(config?.ppoEntropyCoefficient ?? Number.NaN, 0, 0.02, 0.002),
    ppoMinimumExplorationSigma: clamp(
      config?.ppoMinimumExplorationSigma ?? Number.NaN,
      0,
      0.5,
      DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
    ),
    ppoValueCoefficient: clamp(config?.ppoValueCoefficient ?? Number.NaN, 0.25, 4, 7 / 3),
    ppoRolloutSteps: clamp(config?.ppoRolloutSteps ?? Number.NaN, 256, 1024, 512),
    ppoEpochs: clamp(
      config?.ppoEpochs ?? Number.NaN,
      1,
      8,
      DEFAULT_PPO_EPOCHS,
    ),
    ppoMinibatchSize: clamp(config?.ppoMinibatchSize ?? Number.NaN, 32, 128, 64),
    dqnReplayCapacity: clamp(config?.dqnReplayCapacity ?? Number.NaN, 4_000, 24_000, 12_000),
    dqnWarmupTransitions: clamp(config?.dqnWarmupTransitions ?? Number.NaN, 500, 2_000, 1_000),
    dqnBatchSize: clamp(config?.dqnBatchSize ?? Number.NaN, 32, 128, 64),
    dqnLearnEverySteps: clamp(config?.dqnLearnEverySteps ?? Number.NaN, 1, 16, 8),
    dqnTargetSyncUpdates: clamp(config?.dqnTargetSyncUpdates ?? Number.NaN, 100, 1_000, 500),
    networkPreset: networkShape.presetId,
    networkDepth: networkShape.depth,
    networkWidth: networkShape.width,
  };
}

export function defaultExplorationForAlgorithm(algorithmId: AlgorithmId) {
  const exploration = getAlgorithmProfile(algorithmId).exploration;
  return exploration.kind === "gaussian-noise" ? exploration.defaultValue : exploration.start;
}

export type AlgorithmExplorationMemory = Record<AlgorithmId, number>;
export type AlgorithmTrainingMemory = Record<AlgorithmId, {
  exploration: number;
  networkPreset: NetworkPresetId;
  networkDepth: number;
  networkWidth: number;
}>;

export function createAlgorithmExplorationMemory(config?: TrainingConfig): AlgorithmExplorationMemory {
  const memory = Object.fromEntries(
    ALGORITHM_IDS.map((algorithmId) => [algorithmId, defaultExplorationForAlgorithm(algorithmId)]),
  ) as AlgorithmExplorationMemory;
  if (config) {
    const normalized = normalizeTrainingConfig(config);
    memory[normalized.algorithmId] = normalized.exploration;
  }
  return memory;
}

export function createAlgorithmTrainingMemory(config?: TrainingConfig): AlgorithmTrainingMemory {
  const normalizedConfig = config ? normalizeTrainingConfig(config) : undefined;
  const memory = Object.fromEntries(ALGORITHM_IDS.map((algorithmId) => {
    const shape = normalizedConfig
      ? networkShapeForConfig(algorithmId, normalizedConfig.networkPreset, normalizedConfig.networkDepth, normalizedConfig.networkWidth)
      : networkShapeForConfig(algorithmId, getAlgorithmProfile(algorithmId).network.defaultPreset);
    return [algorithmId, {
      exploration: defaultExplorationForAlgorithm(algorithmId),
      networkPreset: shape.presetId,
      networkDepth: shape.depth,
      networkWidth: shape.width,
    }];
  })) as AlgorithmTrainingMemory;
  if (normalizedConfig) memory[normalizedConfig.algorithmId].exploration = normalizedConfig.exploration;
  return memory;
}

export function trainingConfigForAlgorithm(
  config: TrainingConfig,
  algorithmId: AlgorithmId,
  robotId: RobotId = DEFAULT_ROBOT_ID,
  rememberedExploration = defaultExplorationForAlgorithm(algorithmId),
  rememberedNetworkPreset: NetworkPresetId = config.networkPreset,
  rememberedNetworkDepth = config.networkDepth,
  rememberedNetworkWidth = config.networkWidth,
): TrainingConfig {
  return normalizeTrainingConfig({
    ...config,
    algorithmId,
    exploration: rememberedExploration,
    networkPreset: rememberedNetworkPreset,
    networkDepth: rememberedNetworkDepth,
    networkWidth: rememberedNetworkWidth,
  }, robotId);
}

export function selectTrainingAlgorithm(
  config: TrainingConfig,
  algorithmId: AlgorithmId,
  robotId: RobotId,
  rememberedExploration: number,
  rememberedNetworkPreset: NetworkPresetId = config.networkPreset,
  rememberedNetworkDepth = config.networkDepth,
  rememberedNetworkWidth = config.networkWidth,
): TrainingConfig {
  return config.algorithmId === algorithmId
    ? config
    : trainingConfigForAlgorithm(
      config,
      algorithmId,
      robotId,
      rememberedExploration,
      rememberedNetworkPreset,
      rememberedNetworkDepth,
      rememberedNetworkWidth,
    );
}

function normalizeObstacle(obstacle: Obstacle, arena: ArenaDimensions): Obstacle {
  const inset = 0.03;
  const maximumWidth = Math.max(0.04, Math.min(2.5, arena.widthMeters - inset * 2));
  const maximumHeight = Math.max(0.04, Math.min(2.5, arena.heightMeters - inset * 2));
  const width = clamp(obstacle.width, 0.04, maximumWidth, Math.min(0.1, maximumWidth));
  const height = clamp(obstacle.height, 0.04, maximumHeight, Math.min(0.12, maximumHeight));
  const x = clamp(obstacle.x, inset, arena.widthMeters - inset - width, Math.min(0.4, arena.widthMeters - inset - width));
  const y = clamp(obstacle.y, inset, arena.heightMeters - inset - height, Math.min(0.4, arena.heightMeters - inset - height));
  if (!obstacle.moving) return { x, y, width, height };

  const motion = obstacle.motion === "horizontal" ? "horizontal" : "vertical";
  const availableTravel = motion === "horizontal"
    ? Math.min(x - inset, arena.widthMeters - inset - x - width)
    : Math.min(y - inset, arena.heightMeters - inset - y - height);
  return {
    x,
    y,
    width,
    height,
    moving: true,
    motion,
    originX: x,
    originY: y,
    amplitude: clamp(obstacle.amplitude ?? 0.12, 0, Math.max(availableTravel, 0), Math.min(0.12, Math.max(availableTravel, 0))),
    speed: clamp(obstacle.speed ?? 1, 0.2, 2.5, 1),
    phase: clamp(obstacle.phase ?? 0, -Math.PI * 2, Math.PI * 2, 0),
  };
}

export function normalizeCustomLevel(level: CustomLevelInput, robotId: RobotId = DEFAULT_ROBOT_ID): CustomLevel {
  const migrated = migrateLegacyLevel(level);
  const arena = normalizeArenaDimensions(migrated.arena);
  const robotMargin = customLevelRobotMargin(getRobotProfile(robotId));
  const goalMargin = goalVisibleMarginMeters(arena);
  return {
    schemaVersion: 2,
    coordinateSpace: "meters",
    arena,
    robot: {
      x: clamp(migrated.robot.x, robotMargin, arena.widthMeters - robotMargin, DEFAULT_CUSTOM_LEVEL.robot.x),
      y: clamp(migrated.robot.y, robotMargin, arena.heightMeters - robotMargin, DEFAULT_CUSTOM_LEVEL.robot.y),
    },
    goal: {
      x: clamp(migrated.goal.x, goalMargin, arena.widthMeters - goalMargin, DEFAULT_CUSTOM_LEVEL.goal.x),
      y: clamp(migrated.goal.y, goalMargin, arena.heightMeters - goalMargin, DEFAULT_CUSTOM_LEVEL.goal.y),
    },
    obstacles: migrated.obstacles.slice(0, 12).map((obstacle) => normalizeObstacle(obstacle, arena)),
  };
}

export function cloneCustomLevel(level: CustomLevel = DEFAULT_CUSTOM_LEVEL): CustomLevel {
  return {
    schemaVersion: 2,
    coordinateSpace: "meters",
    arena: { ...level.arena },
    robot: { ...level.robot },
    goal: { ...level.goal },
    obstacles: level.obstacles.map((obstacle) => ({ ...obstacle })),
  };
}

function pointTouchesObstacle(x: number, y: number, obstacle: Obstacle, paddingX: number, paddingY = paddingX) {
  return x >= obstacle.x - paddingX
    && x <= obstacle.x + obstacle.width + paddingX
    && y >= obstacle.y - paddingY
    && y <= obstacle.y + obstacle.height + paddingY;
}

export function customLevelProblems(level: CustomLevelInput, robotId: RobotId = DEFAULT_ROBOT_ID) {
  const problems: string[] = [];
  const normalized = normalizeCustomLevel(level, robotId);
  const robotRadius = robotCollisionRadius(getRobotProfile(robotId));
  if (normalized.robot.x < robotRadius || normalized.robot.x > normalized.arena.widthMeters - robotRadius
    || normalized.robot.y < robotRadius || normalized.robot.y > normalized.arena.heightMeters - robotRadius) {
    problems.push("Keep the robot fully inside the training floor.");
  }
  if (Math.hypot(normalized.goal.x - normalized.robot.x, normalized.goal.y - normalized.robot.y) < 0.2) {
    problems.push("Move the robot and goal farther apart.");
  }
  const robotPadding = Math.max(0.035, robotRadius);
  if (normalized.obstacles.some((obstacle) => pointTouchesObstacle(
    normalized.robot.x,
    normalized.robot.y,
    obstacle,
    robotPadding,
  ))) {
    problems.push("The robot starts inside an obstacle.");
  }
  if (normalized.obstacles.some((obstacle) => pointTouchesObstacle(
    normalized.goal.x,
    normalized.goal.y,
    obstacle,
    0.055,
  ))) {
    problems.push("The goal overlaps an obstacle.");
  }
  return problems;
}
