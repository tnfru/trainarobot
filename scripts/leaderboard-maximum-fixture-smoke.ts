import assert from "node:assert/strict";
import {
  NETWORK_DEPTH_MAX,
  NETWORK_DEPTH_MIN,
  NETWORK_WIDTH_MAX,
  NETWORK_WIDTH_MIN,
  NETWORK_WIDTH_STEP,
} from "../lib/algorithms.ts";
import { ARENA_MAX_METERS } from "../lib/arena.ts";
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { discreteActionsForDrive } from "../lib/discrete-actions.ts";
import { observationSize } from "../lib/environment.ts";
import { LEADERBOARD_MAX_POLICY_PARAMETERS, validateLeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { densePolicyOutput, policySnapshotParameterCount } from "../lib/policy-snapshot.ts";
import { LIDAR_RAY_OPTIONS } from "../lib/robots.ts";
import { evaluateLeaderboardPolicy, type LeaderboardEpisodeEvidence } from "../lib/leaderboard-evaluator.ts";
import {
  leaderboardArtifactFixture,
  makeLeaderboardArtifactTimeoutHeavy,
  MAXIMUM_K4_POLICY_FIXTURE,
  MAXIMUM_LEADERBOARD_ARENA,
  MAXIMUM_SENSOR_DEPTH_LEADERBOARD_FIXTURE,
  maximumK4PolicyArtifactFixture,
  maximumSensorDepthLeaderboardArtifactFixture,
} from "./leaderboard-test-fixture.ts";

const defaultArtifact = leaderboardArtifactFixture();
assert.equal(defaultArtifact.settings.training.lidarFrameStack, 1, "the default fixture must stay at K1");
assert.equal(defaultArtifact.policy.metadata.lidarFrameStack, 1, "the default policy must stay at K1");
assert.equal(
  defaultArtifact.policy.metadata.observationSize,
  observationSize(DEFAULT_TRAINING_CONFIG.lidarRays, 1),
  "the default fixture observation size must stay aligned with K1",
);

const cases = [
  { algorithmId: "ppo", maximumK4ParameterCount: 25_826, sensorDepthParameterCount: 24_546 },
  { algorithmId: "dqn", maximumK4ParameterCount: 24_983, sensorDepthParameterCount: 24_631 },
] as const;

function serializedUniformPolicyParameterCount(
  observationCount: number,
  actionCount: number,
  depth: number,
  width: number,
) {
  return (observationCount + 1) * width
    + (depth - 1) * (width + 1) * width
    + (width + 1) * actionCount;
}

function assertTimeoutHeavyPolicy(artifact: ReturnType<typeof maximumK4PolicyArtifactFixture>) {
  const { metadata } = artifact.policy;
  const output = densePolicyOutput(artifact.policy, Array.from({ length: metadata.observationSize }, () => 0));
  if (metadata.algorithmId === "ppo") {
    assert.equal(output.every((value) => value === 0), true, "the maximum PPO benchmark policy must stand still until timeout");
  } else {
    const actionIndex = output.indexOf(Math.max(...output));
    assert.equal(discreteActionsForDrive(metadata.driveModel)[actionIndex]?.id, "stop", "the maximum DQN benchmark policy must select stop until timeout");
  }
}

for (const { algorithmId, maximumK4ParameterCount, sensorDepthParameterCount } of cases) {
  const maximumK4Artifact = makeLeaderboardArtifactTimeoutHeavy(maximumK4PolicyArtifactFixture({ algorithmId, seed: 100 }));
  const { training } = maximumK4Artifact.settings;
  const { metadata } = maximumK4Artifact.policy;
  const expectedShape = MAXIMUM_K4_POLICY_FIXTURE[algorithmId];

  assert.equal(maximumK4Artifact.schemaVersion, 1);
  assert.equal(maximumK4Artifact.settings.schemaVersion, 3, "the maximum K4 fixture must use the current settings schema");
  assert.equal(metadata.observationSchemaVersion, 3, "the maximum K4 fixture must use the current observation schema");
  assert.equal(training.lidarFrameStack, MAXIMUM_K4_POLICY_FIXTURE.lidarFrameStack);
  assert.equal(training.lidarRays, expectedShape.lidarRays);
  assert.equal(training.networkDepth, expectedShape.networkDepth);
  assert.equal(training.networkWidth, expectedShape.networkWidth);
  assert.equal(training.networkPreset, "custom");
  assert.deepEqual(maximumK4Artifact.environment.arena, MAXIMUM_LEADERBOARD_ARENA);
  assert.deepEqual(maximumK4Artifact.environment.arena, { widthMeters: ARENA_MAX_METERS, heightMeters: ARENA_MAX_METERS });
  assert.equal(metadata.lidarFrameStack, 4);
  assert.equal(metadata.observationSize, observationSize(training.lidarRays, training.lidarFrameStack));
  assert.equal(policySnapshotParameterCount(maximumK4Artifact.policy), maximumK4ParameterCount);

  const acceptedK4UniformShapes = [];
  for (const lidarRays of LIDAR_RAY_OPTIONS) {
    const observationCount = observationSize(lidarRays, MAXIMUM_K4_POLICY_FIXTURE.lidarFrameStack);
    for (let depth = NETWORK_DEPTH_MIN; depth <= NETWORK_DEPTH_MAX; depth += 1) {
      for (let width = NETWORK_WIDTH_MIN; width <= NETWORK_WIDTH_MAX; width += NETWORK_WIDTH_STEP) {
        const parameterCount = serializedUniformPolicyParameterCount(
          observationCount,
          metadata.actionSize,
          depth,
          width,
        );
        if (parameterCount <= LEADERBOARD_MAX_POLICY_PARAMETERS) {
          acceptedK4UniformShapes.push({
            lidarRays,
            networkDepth: depth,
            networkWidth: width,
            parameterCount,
          });
        }
      }
    }
  }
  const largestAcceptedK4UniformShape = acceptedK4UniformShapes.reduce((largest, candidate) => (
    candidate.parameterCount > largest.parameterCount ? candidate : largest
  ));
  assert.deepEqual(largestAcceptedK4UniformShape, {
    ...expectedShape,
    parameterCount: maximumK4ParameterCount,
  }, `the maximum ${algorithmId.toUpperCase()} K4 fixture must exhaustively maximize accepted serialized parameters`);
  assertTimeoutHeavyPolicy(maximumK4Artifact);

  const validated = validateLeaderboardPolicyArtifact(JSON.parse(JSON.stringify(maximumK4Artifact)));
  assert.ok(validated, `the maximum ${algorithmId.toUpperCase()} K4 fixture must pass validation`);
  assert.equal(policySnapshotParameterCount(validated.policy), maximumK4ParameterCount);
  const evidence: LeaderboardEpisodeEvidence[] = [];
  evaluateLeaderboardPolicy(validated, [123], (episode) => evidence.push(episode));
  assert.deepEqual(evidence, [{ steps: 1_139, reason: "timeout" }], `the maximum ${algorithmId.toUpperCase()} K4 fixture must exercise the full Office Floor episode budget`);

  const sensorDepthArtifact = makeLeaderboardArtifactTimeoutHeavy(maximumSensorDepthLeaderboardArtifactFixture({ algorithmId, seed: 101 }));
  assert.equal(sensorDepthArtifact.settings.schemaVersion, 3);
  assert.equal(sensorDepthArtifact.policy.metadata.observationSchemaVersion, 3);
  assert.equal(sensorDepthArtifact.settings.training.lidarFrameStack, 4);
  assert.equal(sensorDepthArtifact.settings.training.lidarRays, Math.max(...LIDAR_RAY_OPTIONS));
  assert.equal(sensorDepthArtifact.settings.training.networkDepth, NETWORK_DEPTH_MAX);
  assert.equal(sensorDepthArtifact.settings.training.networkWidth, NETWORK_WIDTH_MIN);
  assert.equal(sensorDepthArtifact.policy.metadata.observationSize, 1_446);
  assert.deepEqual(sensorDepthArtifact.environment.arena, MAXIMUM_SENSOR_DEPTH_LEADERBOARD_FIXTURE.arena);
  assert.equal(policySnapshotParameterCount(sensorDepthArtifact.policy), sensorDepthParameterCount);
  assertTimeoutHeavyPolicy(sensorDepthArtifact);
  assert.ok(validateLeaderboardPolicyArtifact(JSON.parse(JSON.stringify(sensorDepthArtifact))), `the maximum-sensor/depth ${algorithmId.toUpperCase()} fixture must pass validation`);
}

console.log(JSON.stringify({
  message: "leaderboard maximum fixture smoke passed",
  lidarFrameStack: MAXIMUM_K4_POLICY_FIXTURE.lidarFrameStack,
  maximumK4PolicyParameterCounts: Object.fromEntries(cases.map(({ algorithmId, maximumK4ParameterCount }) => [algorithmId, maximumK4ParameterCount])),
  maximumSensorDepthPolicyParameterCounts: Object.fromEntries(cases.map(({ algorithmId, sensorDepthParameterCount }) => [algorithmId, sensorDepthParameterCount])),
}));
