// DQN's learning target, exploration schedule and replay memory.
import { discreteActionsForDrive } from "../lib/discrete-actions.ts";
import {
  doubleDqnTarget,
  DQN_BATCH_SIZE,
  DQN_REPLAY_CAPACITY,
  DQN_WARMUP_TRANSITIONS,
  DqnReplayBuffer,
  epsilonAtStep,
  huberGradient,
  shouldRunDqnUpdate,
  shouldSyncDqnTarget,
} from "../lib/dqn.ts";
import { RewardNormalizer } from "../lib/reward-normalization.ts";

if (epsilonAtStep(0, Number.NaN) !== 1 || epsilonAtStep(0, 1.2) !== 1 || epsilonAtStep(0, -0.1) !== 0) {
  throw new Error("DQN runtime epsilon boundary did not stay finite and normalized");
}
if (Math.abs(epsilonAtStep(60_000, 1, 120_000) - 0.525) > 1e-12
  || Math.abs(epsilonAtStep(120_000, 1, 120_000) - 0.05) > 1e-12) {
  throw new Error("DQN epsilon decay duration did not control the schedule");
}

const differentialActions = discreteActionsForDrive("differential");
const ackermannActions = discreteActionsForDrive("ackermann");
if (differentialActions.length !== 7 || ackermannActions.length !== 7) throw new Error("DQN drive action sets must contain seven actions");
if (!differentialActions.some((action) => action.id === "rotate-left") || differentialActions.some((action) => action.id === "reverse-left")) {
  throw new Error("Differential DQN actions do not match differential-drive motion");
}
if (!ackermannActions.some((action) => action.id === "reverse-left") || ackermannActions.some((action) => action.id === "rotate-left")) {
  throw new Error("Ackermann DQN actions do not match car-like motion");
}
for (const actionSet of [differentialActions, ackermannActions]) {
  if (new Set(actionSet.map((action) => action.id)).size !== actionSet.length) throw new Error("DQN action IDs are not unique");
  if (actionSet.some((action) => action.command.length !== 2 || action.command.some((value) => !Number.isFinite(value)))) {
    throw new Error("DQN action mapping emitted an invalid policy command");
  }
}

const doubleTarget = doubleDqnTarget(2, false, [1, 5, 4], [100, 7, 9]);
if (Math.abs(doubleTarget - (2 + 0.99 * 7)) > 1e-12) throw new Error("Double DQN target did not select with online Q and evaluate with target Q");
if (doubleDqnTarget(-3, true, [9], [100]) !== -3) throw new Error("Terminal DQN target bootstrapped past the episode boundary");
if (doubleDqnTarget(-3, false, [9], [100]) !== -3 + 0.99 * 100) throw new Error("Truncated DQN target failed to bootstrap");
if (huberGradient(0.4) !== 0.4 || huberGradient(4) !== 1 || huberGradient(-4) !== -1) throw new Error("DQN Huber gradient is incorrect");
if (epsilonAtStep(0) !== 1 || Math.abs(epsilonAtStep(60_000) - 0.05) > 1e-12 || Math.abs(epsilonAtStep(120_000) - 0.05) > 1e-12) {
  throw new Error("DQN epsilon schedule is incorrect");
}
if (Math.abs(epsilonAtStep(0, 0.8) - 0.8) > 1e-12 || Math.abs(epsilonAtStep(60_000, 0.8) - 0.05) > 1e-12) {
  throw new Error("DQN did not honor its remembered initial epsilon");
}
if (shouldRunDqnUpdate(DQN_WARMUP_TRANSITIONS - 1, 1_000)
  || shouldRunDqnUpdate(DQN_WARMUP_TRANSITIONS, 1_001)
  || !shouldRunDqnUpdate(DQN_WARMUP_TRANSITIONS, 1_000)) {
  throw new Error("DQN warmup or eight-step learning cadence is incorrect");
}
if (shouldSyncDqnTarget(499) || !shouldSyncDqnTarget(500) || shouldSyncDqnTarget(0)) throw new Error("DQN target sync cadence is incorrect");
if (DQN_REPLAY_CAPACITY !== 12_000 || DQN_BATCH_SIZE !== 64) throw new Error("DQN replay constants changed unexpectedly");

const typedReplay = new DqnReplayBuffer(2, 2);
typedReplay.add({ observation: [1, 2], actionIndex: 1, reward: 1, nextObservation: [2, 3], terminated: false });
typedReplay.add({ observation: [3, 4], actionIndex: 2, reward: 2, nextObservation: [4, 5], terminated: false });
typedReplay.add({ observation: [5, 6], actionIndex: 3, reward: 3, nextObservation: [6, 7], terminated: true });
const wrappedReplaySample = typedReplay.sample(1, () => 0)[0];
if (typedReplay.size !== 2 || wrappedReplaySample.observation.join(",") !== "5,6" || wrappedReplaySample.terminated !== true) {
  throw new Error("Typed DQN replay did not overwrite its oldest transition");
}
const dqnRewardNormalizer = new RewardNormalizer({ enabled: true, discountFactor: 0.99 });
dqnRewardNormalizer.observe({ environmentId: 0, reward: 1, terminated: false, truncated: false });
dqnRewardNormalizer.observe({ environmentId: 0, reward: 4, terminated: true, truncated: false });
if (wrappedReplaySample.reward !== 3
  || dqnRewardNormalizer.normalizeStoredReward(wrappedReplaySample.reward) !== 3 / dqnRewardNormalizer.snapshot().scale) {
  throw new Error("DQN replay failed to retain raw rewards for current-factor sampling");
}
typedReplay.clear();
const clearedReplaySize = ((buffer: DqnReplayBuffer) => buffer.size)(typedReplay);
if (clearedReplaySize !== 0) throw new Error("Typed DQN replay did not clear between training sessions");

console.log("DQN passed");
