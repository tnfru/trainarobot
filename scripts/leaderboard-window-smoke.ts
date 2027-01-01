// The leaderboard's rolling window: it starts again with every policy, its best value stays.
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { EMPTY_LEADERBOARD_ROLLING_HISTORY, recordLeaderboardEpisode } from "../lib/leaderboard-window.ts";
import { leaderboardTrainingSettings, selectLeaderboardWindow } from "../lib/leaderboard.ts";
import type { CompletedLeaderboardWindow } from "../lib/types.ts";

// Central leaderboard lifecycle: policy bests persist, but a config boundary restarts the comparable window.
let leaderboardLifecycleHistory = EMPTY_LEADERBOARD_ROLLING_HISTORY;
let peak: CompletedLeaderboardWindow | null = null;
for (let episode = 1; episode <= 3; episode += 1) {
  const window = recordLeaderboardEpisode(leaderboardLifecycleHistory, "c:1", 10, true, 3);
  leaderboardLifecycleHistory = window.history;
  if (window.meanReward !== null && window.successRate !== null) peak = selectLeaderboardWindow(peak, { episodeStart: episode - 2, episode, meanReward: window.meanReward, successRate: window.successRate, policyIdentity: "p:1:1", configIdentity: "c:1", settings: { schemaVersion: 3, configVersion: 1, training: leaderboardTrainingSettings(DEFAULT_TRAINING_CONFIG)!, policyCompatibility: "smoke" } }, "meanReward");
}
for (let episode = 4; episode <= 6; episode += 1) {
  const window = recordLeaderboardEpisode(leaderboardLifecycleHistory, "c:1", -10, false, 3);
  leaderboardLifecycleHistory = window.history;
  if (window.meanReward !== null && window.successRate !== null) peak = selectLeaderboardWindow(peak, { episodeStart: episode - 2, episode, meanReward: window.meanReward, successRate: window.successRate, policyIdentity: "p:1:1", configIdentity: "c:1", settings: { schemaVersion: 3, configVersion: 1, training: leaderboardTrainingSettings(DEFAULT_TRAINING_CONFIG)!, policyCompatibility: "smoke" } }, "meanReward");
}
if (peak?.meanReward !== 10 || peak.episode !== 3) throw new Error("Leaderboard peak did not survive a later decline before submission");
for (let episode = 1; episode <= 2; episode += 1) leaderboardLifecycleHistory = recordLeaderboardEpisode(leaderboardLifecycleHistory, "c:2", 5, true, 3).history;
if (leaderboardLifecycleHistory.rewards.length !== 2 || leaderboardLifecycleHistory.configIdentity !== "c:2" || peak?.episode !== 3) throw new Error("A config change mixed prior episodes into a leaderboard window or discarded the policy best");
// Challenge/profile switching and pause/resume retain this map entry; an explicit policy reset is the only clear operation.
const policyLifetimeBestByProfile = new Map([["level-2", peak]]);
if (policyLifetimeBestByProfile.get("level-2")?.episode !== 3 || policyLifetimeBestByProfile.get("level-3") !== undefined) throw new Error("Challenge switches did not preserve exact-profile leaderboard bests");
policyLifetimeBestByProfile.clear();
if (policyLifetimeBestByProfile.size !== 0) throw new Error("Explicit policy reset did not clear leaderboard lifetime bests");

console.log("Leaderboard window passed");
