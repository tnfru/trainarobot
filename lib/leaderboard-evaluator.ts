import {
  LEADERBOARD_EVALUATION_EPISODES,
  trainingConfigFromLeaderboard,
  type LeaderboardEvaluationResult,
  type LeaderboardPolicyArtifact,
} from "./leaderboard.ts";
import { policyEvaluationEnvironment, runPolicyEvaluationEpisode } from "./policy-evaluation.ts";

/** Every network is scored with the same rewards, whatever it was trained with. */
export const LEADERBOARD_EVALUATION_REWARD_SETTINGS = Object.freeze({
  goalReward: 18,
  collisionPenalty: 12,
  rewardPreset: "product",
});

/**
 * The 250 starts of the test, fixed so that two runs compare. They are not the medal test's
 * (`MEDAL_TEST_SEEDS`). Changing them, or how an episode is scored, needs a new
 * `LEADERBOARD_EVALUATION_VERSION`.
 */
export const LEADERBOARD_EVALUATION_SEEDS: readonly number[] = Array.from({ length: LEADERBOARD_EVALUATION_EPISODES }, (_, index) => 900_001 + index);

export type LeaderboardEpisodeEvidence = {
  steps: number;
  reason: "collision" | "goal" | "timeout";
};

/** Drives one episode per seed. Blocks its thread: the lab runs it in `workers/leaderboard-test.worker.ts`. */
export function evaluateLeaderboardPolicy(
  artifact: LeaderboardPolicyArtifact,
  seeds: readonly number[] = LEADERBOARD_EVALUATION_SEEDS,
  onEpisodeComplete?: (evidence: LeaderboardEpisodeEvidence) => void,
): LeaderboardEvaluationResult {
  if (seeds.length < 1) throw new Error("The test needs at least one seed");
  const training = { ...trainingConfigFromLeaderboard(artifact.settings.training), ...LEADERBOARD_EVALUATION_REWARD_SETTINGS };
  let rewardTotal = 0;
  let successes = 0;
  for (const seed of seeds) {
    const environment = policyEvaluationEnvironment(artifact, seed, training);
    const { success, steps, reason } = runPolicyEvaluationEpisode(artifact, environment, environment.reset(), ({ reward }) => { rewardTotal += reward; });
    if (success) successes += 1;
    onEpisodeComplete?.({ steps, reason });
  }
  const result = { episodeCount: seeds.length, meanReward: rewardTotal / seeds.length, successRate: successes / seeds.length };
  if (!Number.isFinite(result.meanReward)) throw new Error("The test produced a reward that is not a number");
  return result;
}
