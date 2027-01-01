import type { TrainingConfig } from "./types";

// Per-step terms of the product reward: 90 points per metre of progress (Φ(s′) − Φ(s) with
// Φ = −90·d), a small cost per step and per rad/s of turning. The time-limit cost is shared
// by every preset. Changing any number changes the leaderboard reward contract.
const PROGRESS_POINTS_PER_METER = 90;
const STEP_COST = 0.012;
const TURN_COST_PER_RADIAN_PER_SECOND = 0.0025;
const TIMEOUT_COST = 2;

export type StepRewardInput = {
  oldDistance: number;
  newDistance: number;
  angular: number;
  /** Diagonal of the arena in metres, the `near-pay` distance scale. */
  arenaDiagonal: number;
  ending: "collision" | "goal" | "timeout" | null;
};

/** The terms of one step's reward; they sum to the reward. Lesson 1 shows them as a ticker. */
export type RewardTerms = {
  /** Points for getting closer to the goal (`near-pay`: for being near it). */
  progress: number;
  /** The small cost per step (with its turning share) and the time-limit cost. */
  time: number;
  crash: number;
  goal: number;
};

/** The reward of one environment step under the config's reward preset, and its terms. */
export function stepRewardTerms(training: Pick<TrainingConfig, "rewardPreset" | "goalReward" | "collisionPenalty">, input: StepRewardInput) {
  const product = training.rewardPreset === "product";
  const progress = product
    ? (input.oldDistance - input.newDistance) * PROGRESS_POINTS_PER_METER
    : training.rewardPreset === "near-pay"
      ? 1 - input.newDistance / input.arenaDiagonal
      : 0;
  const terms: RewardTerms = { progress, time: product ? -STEP_COST - Math.abs(input.angular) * TURN_COST_PER_RADIAN_PER_SECOND : 0, crash: 0, goal: 0 };
  // The reward keeps its own evaluation order (progress, then step cost, then turn cost), so
  // splitting it into terms changes no training number; the terms sum to it up to rounding.
  const shaping = product ? progress - STEP_COST - Math.abs(input.angular) * TURN_COST_PER_RADIAN_PER_SECOND : progress;
  if (input.ending === "collision") {
    terms.crash = -training.collisionPenalty;
    return { reward: shaping - training.collisionPenalty, terms };
  }
  if (input.ending === "goal") {
    terms.goal = training.goalReward;
    return { reward: shaping + training.goalReward, terms };
  }
  if (input.ending === "timeout") {
    terms.time -= TIMEOUT_COST;
    return { reward: shaping - TIMEOUT_COST, terms };
  }
  return { reward: shaping, terms };
}

/** The reward of one environment step under the config's reward preset. */
export function stepReward(training: Pick<TrainingConfig, "rewardPreset" | "goalReward" | "collisionPenalty">, input: StepRewardInput) {
  return stepRewardTerms(training, input).reward;
}
