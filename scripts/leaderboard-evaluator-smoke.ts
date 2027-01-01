// The 250-episode test: the same network gives the same result, whatever it was trained with.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../lib/config.ts";
import { LEADERBOARD_EVALUATION_EPISODES, validateLeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { evaluateLeaderboardPolicy, LEADERBOARD_EVALUATION_SEEDS } from "../lib/leaderboard-evaluator.ts";
import { leaderboardArtifactFixture } from "./leaderboard-test-fixture.ts";

assert.equal(new Set(LEADERBOARD_EVALUATION_SEEDS).size, LEADERBOARD_EVALUATION_EPISODES, "every episode of the test has its own seed");

const roundTrip = (artifact: unknown, label: string) => {
  const validated = validateLeaderboardPolicyArtifact(JSON.parse(JSON.stringify(artifact)));
  assert.ok(validated, `the ${label} policy must survive JSON and validation`);
  return validated;
};

const artifact = leaderboardArtifactFixture({ seed: 91 });
const started = performance.now();
let reported = 0;
const first = evaluateLeaderboardPolicy(artifact, undefined, () => { reported += 1; });
const durationMs = performance.now() - started;
assert.equal(reported, LEADERBOARD_EVALUATION_EPISODES, "every episode reports its progress");
assert.equal(first.episodeCount, LEADERBOARD_EVALUATION_EPISODES);
assert.ok(Number.isFinite(first.meanReward));
assert.ok(first.successRate >= 0 && first.successRate <= 1);
const copy = roundTrip(artifact, "PPO");
assert.deepEqual(evaluateLeaderboardPolicy(copy), first, "the same policy must score the same twice");

const fewSeeds = LEADERBOARD_EVALUATION_SEEDS.slice(0, 10);
const otherRewards = structuredClone(copy);
otherRewards.settings.training.goalReward = 1;
otherRewards.settings.training.collisionPenalty = 100;
otherRewards.settings.training.sparseReward = true;
assert.deepEqual(evaluateLeaderboardPolicy(otherRewards, fewSeeds), evaluateLeaderboardPolicy(copy, fewSeeds), "training rewards must not influence the test's rewards");

const dqn = roundTrip(leaderboardArtifactFixture({ config: normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, algorithmId: "dqn", computeBackend: "cpu" }), seed: 92 }), "DQN");
const dqnResult = evaluateLeaderboardPolicy(dqn, fewSeeds);
assert.equal(dqnResult.episodeCount, fewSeeds.length);
assert.ok(Number.isFinite(dqnResult.meanReward));

const switchbacks = roundTrip(leaderboardArtifactFixture({ level: 7, obstacleLayoutMode: "switchbacks", seed: 93 }), "Switchbacks");
assert.deepEqual(evaluateLeaderboardPolicy(switchbacks, fewSeeds), evaluateLeaderboardPolicy(switchbacks, fewSeeds), "Switchbacks must use the same fixed seeds");

console.log(JSON.stringify({ message: "leaderboard evaluator smoke passed", episodes: first.episodeCount, durationMs: Math.round(durationMs), result: first }));
