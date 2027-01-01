// The lab's 250-episode test of a frozen policy, off the main thread: the largest network
// needs minutes. One worker per test; stopping a test terminates it.
import type { LeaderboardEvaluationResult, LeaderboardPolicyArtifact } from "../lib/leaderboard";
import { evaluateLeaderboardPolicy } from "../lib/leaderboard-evaluator";

export type LeaderboardTestEvent =
  | { type: "progress"; episodes: number }
  | { type: "result"; result: LeaderboardEvaluationResult }
  | { type: "failed" };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LeaderboardPolicyArtifact>) => void) | null;
  postMessage(message: LeaderboardTestEvent): void;
};

scope.onmessage = ({ data: artifact }) => {
  let episodes = 0;
  try {
    const result = evaluateLeaderboardPolicy(artifact, undefined, () => scope.postMessage({ type: "progress", episodes: ++episodes }));
    scope.postMessage({ type: "result", result });
  } catch (error) {
    console.error(error);
    scope.postMessage({ type: "failed" });
  }
};
