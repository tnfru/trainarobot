import { performance } from "node:perf_hooks";
import { validateLeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { evaluateLeaderboardPolicy } from "../lib/leaderboard-evaluator.ts";
import {
  leaderboardArtifactFixture,
  makeLeaderboardArtifactTimeoutHeavy,
  maximumK4PolicyArtifactFixture,
  maximumSensorDepthLeaderboardArtifactFixture,
} from "./leaderboard-test-fixture.ts";

const cases = [
  { name: "initialized-balanced-ppo", artifact: leaderboardArtifactFixture({ seed: 91 }), timeoutHeavy: false },
  { name: "timeout-heavy-zero-ppo", artifact: leaderboardArtifactFixture({ seed: 91 }), timeoutHeavy: true },
  { name: "maximum-k4-policy-timeout-heavy-office-floor-ppo", artifact: maximumK4PolicyArtifactFixture({ algorithmId: "ppo", seed: 92 }), timeoutHeavy: true },
  { name: "maximum-k4-policy-timeout-heavy-office-floor-dqn", artifact: maximumK4PolicyArtifactFixture({ algorithmId: "dqn", seed: 93 }), timeoutHeavy: true },
  { name: "maximum-k4-policy-timeout-heavy-switchbacks-ppo", artifact: maximumK4PolicyArtifactFixture({ algorithmId: "ppo", seed: 94, scenario: "switchbacks" }), timeoutHeavy: true },
  { name: "maximum-k4-policy-timeout-heavy-switchbacks-dqn", artifact: maximumK4PolicyArtifactFixture({ algorithmId: "dqn", seed: 95, scenario: "switchbacks" }), timeoutHeavy: true },
  { name: "maximum-sensor-depth-timeout-heavy-office-floor-ppo", artifact: maximumSensorDepthLeaderboardArtifactFixture({ algorithmId: "ppo", seed: 96 }), timeoutHeavy: true },
  { name: "maximum-sensor-depth-timeout-heavy-office-floor-dqn", artifact: maximumSensorDepthLeaderboardArtifactFixture({ algorithmId: "dqn", seed: 97 }), timeoutHeavy: true },
  { name: "maximum-sensor-depth-timeout-heavy-switchbacks-ppo", artifact: maximumSensorDepthLeaderboardArtifactFixture({ algorithmId: "ppo", seed: 98, scenario: "switchbacks" }), timeoutHeavy: true },
  { name: "maximum-sensor-depth-timeout-heavy-switchbacks-dqn", artifact: maximumSensorDepthLeaderboardArtifactFixture({ algorithmId: "dqn", seed: 99, scenario: "switchbacks" }), timeoutHeavy: true },
];

for (const benchmark of cases.filter(({ timeoutHeavy }) => timeoutHeavy)) {
  makeLeaderboardArtifactTimeoutHeavy(benchmark.artifact);
}

for (const benchmark of cases) {
  const artifact = validateLeaderboardPolicyArtifact(benchmark.artifact);
  if (!artifact) throw new Error(`Leaderboard benchmark fixture rejected: ${benchmark.name}`);
  let environmentSteps = 0;
  let timeoutEpisodes = 0;
  const started = performance.now();
  const result = evaluateLeaderboardPolicy(artifact, undefined, ({ steps, reason }) => {
    environmentSteps += steps;
    if (reason === "timeout") timeoutEpisodes += 1;
  });
  const durationMs = performance.now() - started;
  if (benchmark.timeoutHeavy && timeoutEpisodes !== result.episodeCount) throw new Error(`Timeout-heavy benchmark ended early: ${benchmark.name}`);
  console.log(JSON.stringify({ name: benchmark.name, episodes: result.episodeCount, environmentSteps, timeoutEpisodes, durationMs: Math.round(durationMs), episodesPerSecond: Number((result.episodeCount / (durationMs / 1_000)).toFixed(2)), meanReward: result.meanReward, successRate: result.successRate }));
}
