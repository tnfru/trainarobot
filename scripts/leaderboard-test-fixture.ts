import { DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_CUSTOM_LEVEL, DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../lib/config.ts";
import { discreteActionsForDrive } from "../lib/discrete-actions.ts";
import { observationSize } from "../lib/environment.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { leaderboardTrainingSettings, type LeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import type { BuiltInObstacleLayoutMode } from "../lib/obstacle-layout.ts";
import { getRobotProfile } from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import type { LessonId, TrainingConfig } from "../lib/types.ts";

export function leaderboardArtifactFixture({
  level = 2,
  obstacleLayoutMode = "fixed",
  config = { ...DEFAULT_TRAINING_CONFIG, computeBackend: "cpu" },
  seed = 17,
}: {
  level?: LessonId;
  obstacleLayoutMode?: BuiltInObstacleLayoutMode;
  config?: TrainingConfig;
  seed?: number;
} = {}): LeaderboardPolicyArtifact {
  const robotId = "turtlebot3" as const;
  const sensorRigId = "tb3-lds-02";
  const robot = getRobotProfile(robotId);
  const engine = createTrainingEngine({
    ...config,
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    lidarFrameStack: config.lidarFrameStack,
    driveModel: robot.simulationSpec.drive.model,
    networkPreset: config.networkPreset,
    networkDepth: config.networkDepth,
    networkWidth: config.networkWidth,
    random: seededRandom(seed),
  });
  const policy = engine.policySnapshot();
  return {
    schemaVersion: 1,
    settings: {
      schemaVersion: 3,
      configVersion: 1,
      training: leaderboardTrainingSettings(config)!,
      policyCompatibility: [policy.metadata.observationSchemaVersion, policy.metadata.lidarFrameStack, policy.metadata.algorithmId, policy.metadata.networkPreset, policy.metadata.hiddenLayers.join("x"), policy.metadata.observationSize, policy.metadata.actionSize, policy.metadata.driveModel, robotId, sensorRigId].join(":"),
    },
    environment: {
      schemaVersion: 1,
      level,
      robotId,
      sensorRigId,
      rewardContractVersion: 2,
      obstacleLayoutMode,
      layoutFingerprint: environmentLayoutFingerprint(level, DEFAULT_CUSTOM_LEVEL, obstacleLayoutMode),
      arena: { ...DEFAULT_ARENA },
    },
    policy,
  };
}

export const MAXIMUM_LEADERBOARD_ARENA = { widthMeters: 10, heightMeters: 10 } as const;

export const MAXIMUM_K4_POLICY_FIXTURE = {
  lidarFrameStack: 4,
  ppo: { lidarRays: 120, networkDepth: 2, networkWidth: 48 },
  dqn: { lidarRays: 24, networkDepth: 2, networkWidth: 112 },
} as const;

export const MAXIMUM_SENSOR_DEPTH_LEADERBOARD_FIXTURE = {
  arena: { widthMeters: 10, heightMeters: 10 },
  lidarFrameStack: 4,
  lidarRays: 360,
  networkDepth: 6,
  networkWidth: 16,
} as const;

function benchmarkLeaderboardArtifactFixture({
  algorithmId,
  lidarRays,
  networkDepth,
  networkWidth,
  seed = 17,
  scenario = "office",
}: {
  algorithmId: "ppo" | "dqn";
  lidarRays: number;
  networkDepth: number;
  networkWidth: number;
  seed?: number;
  scenario?: "office" | "switchbacks";
}): LeaderboardPolicyArtifact {
  const artifact = leaderboardArtifactFixture({
    level: scenario === "office" ? 5 : 7,
    obstacleLayoutMode: scenario,
    config: normalizeTrainingConfig({
      ...DEFAULT_TRAINING_CONFIG,
      algorithmId,
      computeBackend: "cpu",
      lidarFrameStack: MAXIMUM_K4_POLICY_FIXTURE.lidarFrameStack,
      lidarRays,
      networkDepth,
      networkPreset: "custom",
      networkWidth,
    }),
    seed,
  });
  artifact.environment.arena = { ...MAXIMUM_LEADERBOARD_ARENA };
  return artifact;
}

export function maximumK4PolicyArtifactFixture({
  algorithmId,
  seed = 17,
  scenario = "office",
}: {
  algorithmId: "ppo" | "dqn";
  seed?: number;
  scenario?: "office" | "switchbacks";
}): LeaderboardPolicyArtifact {
  return benchmarkLeaderboardArtifactFixture({
    algorithmId,
    ...MAXIMUM_K4_POLICY_FIXTURE[algorithmId],
    seed,
    scenario,
  });
}

export function maximumSensorDepthLeaderboardArtifactFixture({
  algorithmId,
  seed = 17,
  scenario = "office",
}: {
  algorithmId: "ppo" | "dqn";
  seed?: number;
  scenario?: "office" | "switchbacks";
}): LeaderboardPolicyArtifact {
  return benchmarkLeaderboardArtifactFixture({
    algorithmId,
    lidarRays: MAXIMUM_SENSOR_DEPTH_LEADERBOARD_FIXTURE.lidarRays,
    networkDepth: MAXIMUM_SENSOR_DEPTH_LEADERBOARD_FIXTURE.networkDepth,
    networkWidth: MAXIMUM_SENSOR_DEPTH_LEADERBOARD_FIXTURE.networkWidth,
    seed,
    scenario,
  });
}

export function makeLeaderboardArtifactTimeoutHeavy(artifact: LeaderboardPolicyArtifact): LeaderboardPolicyArtifact {
  for (const layer of artifact.policy.layers) {
    layer.weights.fill(0);
    layer.biases.fill(0);
  }
  if (artifact.policy.metadata.algorithmId === "dqn") {
    const stopAction = discreteActionsForDrive(artifact.policy.metadata.driveModel).findIndex(({ id }) => id === "stop");
    if (stopAction < 0) throw new Error("DQN benchmark drive has no stop action");
    artifact.policy.layers.at(-1)!.biases[stopAction] = 1;
  }
  return artifact;
}
