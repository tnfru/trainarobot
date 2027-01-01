// Reward normalization changes only what the network learns from. An engine that normalizes must
// learn exactly what an engine without it learns from rewards that were divided beforehand.
import assert from "node:assert/strict";
import type { AlgorithmId } from "../lib/algorithms.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import { REWARD_NORMALIZATION_EPSILON, RewardNormalizer, RunningMeanVariance } from "../lib/reward-normalization.ts";
import { seededRandom } from "../lib/seeded-random.ts";

const STEPS = 16;
const DISCOUNT_FACTOR = 0.99;
// DQN's replay buffer keeps rewards as 32-bit numbers, so dividing before or after differs there.
const TOLERANCE = 1e-5;

const observationAt = (index: number) => [Math.sin(index), Math.cos(index), (index % 5) / 5];
const rewards = Array.from({ length: STEPS }, (_, index) => (index % 4) * 30 - 40);
const terminatedAt = (index: number) => index % 6 === 5;

/** The policy after one update on `STEPS` transitions. */
function trainedParameters(algorithmId: AlgorithmId, normalizeRewardMagnitude: boolean, rewardAt: (index: number) => number) {
  const engine = createTrainingEngine({
    algorithmId,
    observationSize: 3,
    driveModel: "differential",
    networkPreset: "custom",
    networkDepth: 1,
    networkWidth: 16,
    learningRate: 0.01,
    exploration: 0.5,
    optimizerId: "adam",
    maxGradientNorm: 100,
    learningRateSchedule: "constant",
    discountFactor: DISCOUNT_FACTOR,
    normalizeRewardMagnitude,
    ppoRolloutSteps: STEPS,
    dqnWarmupTransitions: STEPS,
    dqnLearnEverySteps: STEPS,
    random: seededRandom(3),
  });
  for (let index = 0; index < STEPS; index += 1) {
    engine.recordTransition({
      environmentId: 0,
      observation: observationAt(index),
      selectedAction: engine.selectAction(observationAt(index)),
      reward: rewardAt(index),
      nextObservation: observationAt(index + 1),
      terminated: terminatedAt(index),
      truncated: false,
    });
  }
  assert.equal(engine.updateCount, 1);
  return engine.diagnostics().policyParameters.flatMap((values) => [...values]);
}

const normalizer = new RewardNormalizer({ enabled: true, discountFactor: DISCOUNT_FACTOR });
/** PPO divides each reward by the scale known at its step. */
const normalizedOnArrival = rewards.map((reward, index) => normalizer.observe({
  environmentId: 0,
  reward,
  terminated: terminatedAt(index),
  truncated: false,
}));
/** DQN stores raw rewards and divides by the scale known when it replays them. */
const normalizedOnReplay = rewards.map((reward) => normalizer.normalizeStoredReward(reward));

for (const [algorithmId, normalizedRewards] of [["ppo", normalizedOnArrival], ["dqn", normalizedOnReplay]] as const) {
  const actual = trainedParameters(algorithmId, true, (index) => rewards[index]);
  const expected = trainedParameters(algorithmId, false, (index) => normalizedRewards[index]);
  const raw = trainedParameters(algorithmId, false, (index) => rewards[index]);
  const largestDifference = (values: number[]) => Math.max(...values.map((value, index) => Math.abs(value - actual[index])));
  assert.ok(largestDifference(expected) < TOLERANCE, `${algorithmId} must learn from normalized rewards (off by ${largestDifference(expected)})`);
  assert.ok(largestDifference(raw) > 100 * TOLERANCE, `${algorithmId}: normalization must change the update, else this test shows nothing`);
}

// The running scale itself.
const stableMoments = new RunningMeanVariance();
for (const value of [1_000_000_000_004, 1_000_000_000_007, 1_000_000_000_013, 1_000_000_000_016]) {
  stableMoments.observe(value);
}
const stableSnapshot = stableMoments.snapshot();
if (stableSnapshot.count !== 4
  || stableSnapshot.mean !== 1_000_000_000_010
  || Math.abs(stableSnapshot.variance - 22.5) > 1e-12) {
  throw new Error("Discounted-return running moments lost numerical stability");
}

const disabledRewardNormalizer = new RewardNormalizer({ enabled: false, discountFactor: 0.9 });
const identityRewards = [
  disabledRewardNormalizer.observe({ environmentId: 0, reward: 7, terminated: false, truncated: false }),
  disabledRewardNormalizer.observe({ environmentId: 0, reward: -3, terminated: true, truncated: false }),
];
if (identityRewards.join(",") !== "7,-3" || disabledRewardNormalizer.snapshot().count !== 0) {
  throw new Error("Default-off reward normalization changed learner rewards");
}

const discountedReturnNormalizer = new RewardNormalizer({ enabled: true, discountFactor: 0.5 });
discountedReturnNormalizer.observe({ environmentId: 0, reward: 1, terminated: false, truncated: false });
discountedReturnNormalizer.observe({ environmentId: 1, reward: 10, terminated: false, truncated: false });
discountedReturnNormalizer.observe({ environmentId: 0, reward: 2, terminated: true, truncated: false });
const discountedReturnSnapshot = discountedReturnNormalizer.snapshot();
if (discountedReturnSnapshot.count !== 3
  || Math.abs(discountedReturnSnapshot.mean - 4.5) > 1e-12
  || Math.abs(discountedReturnSnapshot.variance - 15.5) > 1e-12
  || discountedReturnSnapshot.activeReturns !== 1) {
  throw new Error("Reward normalization did not track discounted returns per environment");
}

const nearConstantNormalizer = new RewardNormalizer({ enabled: true, discountFactor: 0, epsilon: REWARD_NORMALIZATION_EPSILON });
const firstNearConstant = nearConstantNormalizer.observe({ environmentId: 0, reward: 1, terminated: true, truncated: false });
const secondNearConstant = nearConstantNormalizer.observe({ environmentId: 0, reward: 1 + 1e-10, terminated: true, truncated: false });
if (!Number.isFinite(firstNearConstant)
  || !Number.isFinite(secondNearConstant)
  || nearConstantNormalizer.snapshot().variance >= REWARD_NORMALIZATION_EPSILON) {
  throw new Error("Reward normalization was unsafe below epsilon or at zero variance");
}
const rawPositiveReward = 4;
const magnitudeOnlyReward = nearConstantNormalizer.normalizeStoredReward(rawPositiveReward);
if (!(magnitudeOnlyReward > 0)
  || Math.abs(magnitudeOnlyReward - rawPositiveReward / nearConstantNormalizer.snapshot().scale) > 1e-12) {
  throw new Error("Reward normalization subtracted a mean or clipped the learner reward");
}

const normalizerWithHistory = new RewardNormalizer({ enabled: true, discountFactor: 0.97 });
for (const observation of [
  { environmentId: 0, reward: 1, terminated: false, truncated: false },
  { environmentId: 1, reward: -2, terminated: false, truncated: false },
  { environmentId: 0, reward: 3, terminated: true, truncated: false },
  { environmentId: 1, reward: 4, terminated: false, truncated: true },
]) normalizerWithHistory.observe(observation);

const retainedRewardStats = normalizerWithHistory.snapshot();
normalizerWithHistory.clearDiscountedReturns();
if (normalizerWithHistory.snapshot().count !== retainedRewardStats.count
  || normalizerWithHistory.snapshot().activeReturns !== 0) {
  throw new Error("Collector reset discarded compatible reward-normalization statistics");
}
normalizerWithHistory.reconfigure({ enabled: false, discountFactor: 0.97 });
if (normalizerWithHistory.snapshot().count !== retainedRewardStats.count
  || normalizerWithHistory.observe({ environmentId: 0, reward: 9, terminated: true, truncated: false }) !== 9
  || normalizerWithHistory.snapshot().count !== retainedRewardStats.count) {
  throw new Error("Reward-normalization toggle did not preserve statistics or default-off identity");
}
normalizerWithHistory.reconfigure({ enabled: true, discountFactor: 0.97 });
if (!Number.isFinite(normalizerWithHistory.observe({ environmentId: 0, reward: 5, terminated: true, truncated: false }))
  || normalizerWithHistory.snapshot().count !== retainedRewardStats.count + 1) {
  throw new Error("Reward normalization did not resume from preserved statistics");
}
normalizerWithHistory.reconfigure({ enabled: true, discountFactor: 0.9 });
if (normalizerWithHistory.snapshot().count !== 0) {
  throw new Error("Discount-factor change retained incompatible discounted-return statistics");
}
normalizerWithHistory.observe({ environmentId: 0, reward: 2, terminated: false, truncated: false });
normalizerWithHistory.reset();
if (normalizerWithHistory.snapshot().count !== 0 || normalizerWithHistory.snapshot().activeReturns !== 0) {
  throw new Error("Explicit reward-normalization reset retained stale state");
}

console.log("Reward normalization passed: PPO divides on arrival, DQN on replay");
