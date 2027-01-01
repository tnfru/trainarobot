import { discreteActionsForDrive } from "./discrete-actions.ts";
import { RobotEnvironment } from "./environment.ts";
import type { LeaderboardPolicyArtifact } from "./leaderboard.ts";
import { densePolicyOutput, type PolicySnapshot } from "./policy-snapshot.ts";
import { getRobotProfile } from "./robots.ts";
import { seededRandom } from "./seeded-random.ts";
import type { TrainingConfig } from "./types.ts";

/**
 * The evaluation rule shared by the lab's 250-episode test and the course's frozen
 * test: no action noise, PPO drives with its actor mean and DQN with its argmax action.
 */
export function deterministicPolicyAction(artifact: LeaderboardPolicyArtifact, observation: readonly number[]): number[] {
  return deterministicSnapshotAction(artifact.policy, observation);
}

/** The same rule on a bare actor snapshot: Lesson 6's routes drive the live policy with it. */
export function deterministicSnapshotAction(policy: PolicySnapshot, observation: readonly number[]): number[] {
  const output = densePolicyOutput(policy, observation);
  if (output.some((value) => !Number.isFinite(value))) throw new Error("Policy inference produced a non-finite action");
  if (policy.metadata.algorithmId === "ppo") return output;
  let actionIndex = 0;
  for (let index = 1; index < output.length; index += 1) {
    if (output[index] > output[actionIndex]) actionIndex = index;
  }
  const actions = discreteActionsForDrive(policy.metadata.driveModel);
  if (!actions[actionIndex]) throw new Error("DQN policy selected an unsupported action");
  return [...actions[actionIndex].command];
}

/**
 * The artifact's floor, robot and sensors on one seed: the same floor a lab session trains on.
 * `training` is explicit because the leaderboard overrides the reward settings and the course does not.
 */
export function policyEvaluationEnvironment(artifact: LeaderboardPolicyArtifact, seed: number, training: TrainingConfig) {
  const proceduralLayout = artifact.environment.obstacleLayoutMode === "office"
    || artifact.environment.obstacleLayoutMode === "switchbacks";
  return new RobotEnvironment(
    artifact.environment.level,
    seededRandom(seed),
    {
      arena: artifact.environment.arena,
      training,
      robotProfile: getRobotProfile(artifact.environment.robotId),
      sensorRigId: artifact.environment.sensorRigId,
      obstacleLayoutMode: artifact.environment.obstacleLayoutMode === "randomized" ? "randomized" : "fixed",
      seed,
      ...(proceduralLayout ? { officeSeedStream: "fixed" as const, officeLayoutSeed: seed } : {}),
    },
  );
}

/** The per-episode cap of both evaluations; the environment ends an episode by timeout well before it. */
export const POLICY_EVALUATION_MAX_STEPS = 2_000;

export type PolicyEvaluationStep = ReturnType<RobotEnvironment["step"]>;

/**
 * One episode by the evaluation rule, from the observation after `environment.reset()`.
 * `onStep` sees every step (frames, rewards, cancellation) and may throw to stop.
 */
export function runPolicyEvaluationEpisode(
  artifact: LeaderboardPolicyArtifact,
  environment: RobotEnvironment,
  firstObservation: number[],
  onStep?: (result: PolicyEvaluationStep, step: number) => void,
): { success: boolean; reason: NonNullable<PolicyEvaluationStep["reason"]>; steps: number } {
  let observation = firstObservation;
  for (let step = 1; step <= POLICY_EVALUATION_MAX_STEPS; step += 1) {
    const result = environment.step(deterministicPolicyAction(artifact, observation));
    onStep?.(result, step);
    observation = result.observation;
    if (!result.done) continue;
    if (result.reason === null) throw new Error("Completed evaluation episode has no terminal reason");
    return { success: result.success, reason: result.reason, steps: step };
  }
  throw new Error("Evaluation exceeded the per-episode step limit");
}
