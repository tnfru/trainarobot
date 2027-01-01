// The leaderboard's wire form of a training config, apart from the validator so the course's
// frozen test can map it without importing anything that trains.
import type { LeaderboardTrainingSettings, TrainingConfig } from "./types.ts";

/**
 * The leaderboard record of a training config. The wire keeps the v1 boolean `sparseReward`
 * in the reward preset's place, so stored entries and the reward contract stay byte-stable.
 * Null for `near-pay`: Lesson 4's reward hack is never leaderboard-eligible.
 */
export function leaderboardTrainingSettings(config: TrainingConfig): LeaderboardTrainingSettings | null {
  if (config.rewardPreset === "near-pay") return null;
  return Object.fromEntries(Object.entries(config).map(([key, value]) => (
    key === "rewardPreset" ? ["sparseReward", value === "sparse"] : [key, value]
  ))) as LeaderboardTrainingSettings;
}

export function trainingConfigFromLeaderboard(training: LeaderboardTrainingSettings): TrainingConfig {
  return Object.fromEntries(Object.entries(training).map(([key, value]) => (
    key === "sparseReward" ? ["rewardPreset", value === true ? "sparse" : "product"] : [key, value]
  ))) as TrainingConfig;
}
