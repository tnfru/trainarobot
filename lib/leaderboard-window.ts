export type LeaderboardRollingHistory = {
  configIdentity: string | null;
  rewards: number[];
  successes: boolean[];
};

export const EMPTY_LEADERBOARD_ROLLING_HISTORY: LeaderboardRollingHistory = {
  configIdentity: null,
  rewards: [],
  successes: [],
};

/** A score window is valid only when every episode shares the applied config identity. */
export function recordLeaderboardEpisode(
  previous: LeaderboardRollingHistory,
  configIdentity: string,
  reward: number,
  success: boolean,
  windowSize: number,
): { history: LeaderboardRollingHistory; meanReward: number | null; successRate: number | null } {
  const sameConfig = previous.configIdentity === configIdentity;
  const rewards = [...(sameConfig ? previous.rewards : []), reward].slice(-windowSize);
  const successes = [...(sameConfig ? previous.successes : []), success].slice(-windowSize);
  const history = { configIdentity, rewards, successes };
  if (rewards.length !== windowSize) return { history, meanReward: null, successRate: null };
  return { history, meanReward: rewards.reduce((sum, value) => sum + value, 0) / windowSize, successRate: successes.filter(Boolean).length / windowSize };
}
