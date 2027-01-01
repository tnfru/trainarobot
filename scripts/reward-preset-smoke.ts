// The reward preset replaced the boolean `sparseReward`. `product` and `sparse` must give
// the old rewards step for step, `near-pay` pays for being near the goal, and the
// leaderboard wire keeps `sparseReward` while `near-pay` can never reach it.
import assert from "node:assert/strict";

import { arenaDiagonal } from "../lib/arena.ts";
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { LEADERBOARD_SETTINGS_FIELDS, leaderboardTrainingSettings, trainingConfigFromLeaderboard, validateLeaderboardSettings } from "../lib/leaderboard.ts";
import { DEFAULT_ROBOT_ID } from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import type { RewardPreset } from "../lib/types.ts";

// Recorded with `sparseReward: false` / `true` on f03a8f5, before the preset existed:
// 3,000 steps of seeded forward-biased random driving, every reward hashed at 17 digits.
const LEGACY_REWARDS = [
  { scenario: 1, preset: "product", hash: 950815348, sum: 904.6899252864699, ends: 12 },
  { scenario: 1, preset: "sparse", hash: 1114765235, sum: -114, ends: 12 },
  { scenario: 2, preset: "product", hash: 10153691, sum: 1499.182536144695, ends: 11 },
  { scenario: 2, preset: "sparse", hash: 3373117869, sum: -82, ends: 11 },
] as const;

function drive(scenario: 1 | 2, rewardPreset: RewardPreset) {
  const environment = new RobotEnvironment(scenario, seededRandom(1337), { training: { ...DEFAULT_TRAINING_CONFIG, rewardPreset }, seed: 1337 });
  const actions = seededRandom(42);
  environment.reset();
  let hash = 0;
  let sum = 0;
  let ends = 0;
  for (let step = 0; step < 3000; step += 1) {
    const result = environment.step([actions() * 3 - 0.5, actions() * 2 - 1]);
    sum += result.reward;
    for (const character of result.reward.toPrecision(17)) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
    if (result.done) {
      ends += 1;
      environment.reset();
    }
  }
  return { hash, sum, ends };
}

for (const legacy of LEGACY_REWARDS) {
  assert.deepEqual(drive(legacy.scenario, legacy.preset), { hash: legacy.hash, sum: legacy.sum, ends: legacy.ends }, `${legacy.preset} on scenario ${legacy.scenario} changed its rewards`);
}

// near-pay: +(1 − distance / arena diagonal) every step, plus the shared ending terms.
const nearPay = { ...DEFAULT_TRAINING_CONFIG, rewardPreset: "near-pay" as const };
const openMat = new RobotEnvironment(1, seededRandom(7), { training: nearPay, seed: 7 });
openMat.reset();
const diagonal = arenaDiagonal(openMat.arena);
for (let step = 0; step < 400; step += 1) {
  const result = openMat.step([0.4, 0.3]);
  const frame = openMat.frame();
  const near = 1 - Math.hypot(frame.goalX - frame.x, frame.goalY - frame.y) / diagonal;
  const ending = result.reason === "collision" ? -nearPay.collisionPenalty : result.reason === "goal" ? nearPay.goalReward : result.reason === "timeout" ? -2 : 0;
  assert.ok(Math.abs(result.reward - (near + ending)) < 1e-12, `near-pay step ${step} paid ${result.reward}, expected ${near + ending}`);
  if (result.done) openMat.reset();
}
const goal = new RobotEnvironment("custom", () => 0.5, {
  level: { robot: { x: 0.5, y: 0.5 }, goal: { x: 0.56, y: 0.5 }, obstacles: [] },
  training: { ...nearPay, goalReward: 23 },
}).step([20, 0]);
assert.equal(goal.reason, "goal");
assert.ok(goal.reward > 23 && goal.reward <= 24, `near-pay goal step paid ${goal.reward}`);

// Leaderboard boundary: the v1 wire field stays, in its old position; near-pay never maps.
const wire = leaderboardTrainingSettings({ ...DEFAULT_TRAINING_CONFIG, rewardPreset: "sparse" })!;
assert.equal(wire.sparseReward, true);
assert.equal(leaderboardTrainingSettings(DEFAULT_TRAINING_CONFIG)!.sparseReward, false);
assert.deepEqual(Object.keys(wire).sort(), [...LEADERBOARD_SETTINGS_FIELDS].sort());
const keys = Object.keys(wire);
assert.equal(keys[keys.indexOf("collisionPenalty") + 1], "sparseReward", "sparseReward moved in the wire record");
assert.equal(trainingConfigFromLeaderboard(wire).rewardPreset, "sparse");
assert.equal(leaderboardTrainingSettings(nearPay), null, "near-pay must never be leaderboard-eligible");
const snapshot = (training: unknown) => validateLeaderboardSettings({ schemaVersion: 3, configVersion: 1, training, policyCompatibility: "smoke" }, DEFAULT_ROBOT_ID, "ppo");
assert.deepEqual(snapshot(wire)?.training, wire);
assert.equal(snapshot({ ...wire, sparseReward: "near-pay" }), null, "a near-pay wire value was accepted");
assert.equal(snapshot({ ...wire, sparseReward: "yes" }), null);
const presetWire: Record<string, unknown> = { ...wire, rewardPreset: "near-pay" };
delete presetWire.sparseReward;
assert.equal(snapshot(presetWire), null, "a rewardPreset wire field was accepted");

console.log("Reward preset smoke passed");
