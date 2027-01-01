import type { TrainingConfig } from "./types.ts";

export const REWARD_NORMALIZATION_EPSILON = 1e-8;

export type RewardNormalizationConfig = {
  enabled: boolean;
  discountFactor: number;
  epsilon?: number;
};

export type RewardObservation = {
  environmentId: number;
  reward: number;
  terminated: boolean;
  truncated: boolean;
};

export type RunningMeanVarianceSnapshot = {
  count: number;
  mean: number;
  variance: number;
};

export type RewardNormalizationSnapshot = RunningMeanVarianceSnapshot & {
  enabled: boolean;
  scale: number;
  activeReturns: number;
};

/** Numerically stable population moments using Welford's online update. */
export class RunningMeanVariance {
  private sampleCount = 0;
  private runningMean = 0;
  private sumSquaredDeviation = 0;

  observe(value: number) {
    if (!Number.isFinite(value)) throw new Error("Running statistics require a finite value");
    this.sampleCount += 1;
    const delta = value - this.runningMean;
    this.runningMean += delta / this.sampleCount;
    const nextDelta = value - this.runningMean;
    this.sumSquaredDeviation += delta * nextDelta;
  }

  reset() {
    this.sampleCount = 0;
    this.runningMean = 0;
    this.sumSquaredDeviation = 0;
  }

  get variance() {
    return this.sampleCount === 0 ? 0 : Math.max(0, this.sumSquaredDeviation / this.sampleCount);
  }

  snapshot(): RunningMeanVarianceSnapshot {
    return {
      count: this.sampleCount,
      mean: this.runningMean,
      variance: this.variance,
    };
  }
}

/**
 * Tracks discounted returns per rollout environment. Learner rewards are
 * divided by their running return deviation. Raw rewards stay untouched.
 */
export class RewardNormalizer {
  private readonly moments = new RunningMeanVariance();
  private readonly discountedReturns = new Map<number, number>();
  private enabled: boolean;
  private discountFactor: number;
  private readonly epsilon: number;

  constructor(config: RewardNormalizationConfig) {
    this.enabled = config.enabled;
    this.discountFactor = config.discountFactor;
    this.epsilon = config.epsilon ?? REWARD_NORMALIZATION_EPSILON;
    if (!Number.isFinite(this.discountFactor) || this.discountFactor < 0 || this.discountFactor > 1) {
      throw new Error("Reward normalization discount factor must be between zero and one");
    }
    if (!Number.isFinite(this.epsilon) || this.epsilon <= 0) {
      throw new Error("Reward normalization epsilon must be positive");
    }
  }

  reconfigure(config: Omit<RewardNormalizationConfig, "epsilon">) {
    if (config.discountFactor !== this.discountFactor) this.reset();
    this.enabled = config.enabled;
    this.discountFactor = config.discountFactor;
  }

  observe(observation: RewardObservation) {
    if (!this.enabled) return observation.reward;
    if (!Number.isFinite(observation.reward)) throw new Error("Reward normalization requires finite rewards");
    const previousReturn = this.discountedReturns.get(observation.environmentId) ?? 0;
    const discountedReturn = observation.reward + this.discountFactor * previousReturn;
    this.moments.observe(discountedReturn);
    if (observation.terminated || observation.truncated) this.discountedReturns.delete(observation.environmentId);
    else this.discountedReturns.set(observation.environmentId, discountedReturn);
    return this.normalizeStoredReward(observation.reward);
  }

  normalizeStoredReward(reward: number) {
    if (!this.enabled) return reward;
    return reward / this.scale();
  }

  clearDiscountedReturns() {
    this.discountedReturns.clear();
  }

  reset() {
    this.moments.reset();
    this.discountedReturns.clear();
  }

  snapshot(): RewardNormalizationSnapshot {
    const moments = this.moments.snapshot();
    return {
      ...moments,
      enabled: this.enabled,
      scale: this.scale(),
      activeReturns: this.discountedReturns.size,
    };
  }

  /**
   * After the first reward the variance is still 0, so that one reward grows 10,000-fold. Keeping
   * it unscaled instead taught Lesson 6 worse: 70 % instead of 76 % success, mean of five seeds.
   */
  private scale() {
    return Math.sqrt(this.moments.variance + this.epsilon);
  }
}

const REWARD_SEMANTICS_PARAMETERS = [
  "goalReward",
  "collisionPenalty",
  "rewardPreset",
  "discountFactor",
] as const satisfies readonly (keyof TrainingConfig)[];

export function rewardNormalizationStatsMustReset(previous: TrainingConfig, next: TrainingConfig) {
  return REWARD_SEMANTICS_PARAMETERS.some((parameterId) => previous[parameterId] !== next[parameterId]);
}
