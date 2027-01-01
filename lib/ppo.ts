import {
  DEFAULT_PPO_EPOCHS,
  DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
} from "./training-parameters.ts";
import { learnerSettings, type LearnerSettings, type TrainingEngineRuntimeConfig } from "./training-engine.ts";

// PPO's maths and settings, shared by the CPU and the WebGPU engine. Nothing here knows a network.

const PPO_ROLLOUT_SIZE = 512;
const PPO_MINIBATCH_SIZE = 64;
const PPO_GAMMA = 0.99;
const GAE_LAMBDA = 0.95;
const PPO_CLIP_RANGE = 0.2;
const PPO_TARGET_KL = 0.01;
const PPO_ENTROPY_COEFFICIENT = 0.002;
const PPO_VALUE_COEFFICIENT = 7 / 3;
const ADVANTAGE_VARIANCE_EPSILON = 1e-8;
// A zero UI sigma is valid. Keep the Gaussian math finite with a near-zero floor.
const LOG_STANDARD_DEVIATION_MIN = -12;
export const LOG_STANDARD_DEVIATION_MAX = 0;
/** exp(±12) keeps the probability ratio finite. Past this guard the ratio is a constant. */
export const LOG_RATIO_LIMIT = 12;

export function guardLogRatio(logRatio: number) {
  return Math.max(-LOG_RATIO_LIMIT, Math.min(LOG_RATIO_LIMIT, logRatio));
}

export type PpoSettings = LearnerSettings & {
  /** The action noise a fresh policy starts with. Training changes it from there. */
  exploration: number;
  gaeLambda: number;
  clipRange: number;
  targetKl: number;
  entropyCoefficient: number;
  minimumExplorationSigma: number;
  valueCoefficient: number;
  rolloutSteps: number;
  epochs: number;
  minibatchSize: number;
};

export function ppoSettings(config: TrainingEngineRuntimeConfig, previous?: PpoSettings): PpoSettings {
  if (previous && config.exploration !== previous.exploration) {
    throw new Error("Changing PPO exploration requires a fresh policy");
  }
  return {
    ...learnerSettings(config, PPO_GAMMA, previous),
    exploration: config.exploration,
    gaeLambda: config.ppoGaeLambda ?? GAE_LAMBDA,
    clipRange: config.ppoClipRange ?? PPO_CLIP_RANGE,
    targetKl: config.ppoTargetKl ?? previous?.targetKl ?? PPO_TARGET_KL,
    entropyCoefficient: config.ppoEntropyCoefficient ?? PPO_ENTROPY_COEFFICIENT,
    minimumExplorationSigma: config.ppoMinimumExplorationSigma ?? DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
    valueCoefficient: config.ppoValueCoefficient ?? PPO_VALUE_COEFFICIENT,
    rolloutSteps: config.ppoRolloutSteps ?? PPO_ROLLOUT_SIZE,
    epochs: config.ppoEpochs ?? DEFAULT_PPO_EPOCHS,
    minibatchSize: config.ppoMinibatchSize ?? PPO_MINIBATCH_SIZE,
  };
}

/** What an engine remembers of an action until its reward arrives. */
export type PpoActionContext = {
  algorithmId: "ppo";
  action: number[];
  logProbability: number;
};

export type PpoAdvantageTransition = {
  environmentId: number;
  value: number;
  reward: number;
  terminated: boolean;
  truncated: boolean;
  nextValue: number;
};

/** One draw from the standard normal distribution (Box-Muller). */
export function randomNormal(random: () => number) {
  const first = Math.max(random(), Number.EPSILON);
  const second = random();
  return Math.sqrt(-2 * Math.log(first)) * Math.cos(2 * Math.PI * second);
}

export function gaussianLogProbability(
  action: ArrayLike<number>,
  means: ArrayLike<number>,
  logStandardDeviations: ArrayLike<number>,
) {
  let probability = 0;
  for (let index = 0; index < action.length; index += 1) {
    const variance = Math.exp(2 * logStandardDeviations[index]);
    const difference = action[index] - means[index];
    probability += -0.5 * (difference * difference / variance + 2 * logStandardDeviations[index] + Math.log(2 * Math.PI));
  }
  return probability;
}

export function gaussianPolicyEntropy(logStandardDeviations: ArrayLike<number>) {
  return Array.from(logStandardDeviations).reduce(
    (entropy, logSigma) => entropy + logSigma + 0.5 * Math.log(2 * Math.PI * Math.E),
    0,
  );
}

export function minimumPpoLogSigma(configuredFloor: number) {
  return Math.max(
    LOG_STANDARD_DEVIATION_MIN,
    configuredFloor > 0 ? Math.log(configuredFloor) : LOG_STANDARD_DEVIATION_MIN,
  );
}

export function initialPpoLogSigma(settings: PpoSettings) {
  return Math.log(Math.max(settings.exploration, Math.exp(minimumPpoLogSigma(settings.minimumExplorationSigma))));
}

/**
 * Generalized advantage estimation. A crash or a goal ends the future (no bootstrap); a time
 * limit only ends the trace, because the state it stopped in still has a value.
 */
export function generalizedAdvantagesByEnvironment(
  transitions: readonly PpoAdvantageTransition[],
  gamma = PPO_GAMMA,
  lambda = GAE_LAMBDA,
) {
  const advantages = new Array<number>(transitions.length);
  const returns = new Array<number>(transitions.length);
  const nextAdvantageByEnvironment = new Map<number, number>();
  for (let index = transitions.length - 1; index >= 0; index -= 1) {
    const transition = transitions[index];
    const bootstrap = transition.terminated ? 0 : 1;
    const continueTrace = transition.terminated || transition.truncated ? 0 : 1;
    const delta = transition.reward + gamma * transition.nextValue * bootstrap - transition.value;
    const nextAdvantage = nextAdvantageByEnvironment.get(transition.environmentId) ?? 0;
    const advantage = delta + gamma * lambda * continueTrace * nextAdvantage;
    nextAdvantageByEnvironment.set(transition.environmentId, advantage);
    advantages[index] = advantage;
    returns[index] = advantage + transition.value;
  }
  return { advantages, returns };
}

export function normalizeAdvantages(advantages: readonly number[]) {
  const mean = advantages.reduce((sum, value) => sum + value, 0) / advantages.length;
  const variance = advantages.reduce((sum, value) => sum + (value - mean) ** 2, 0) / advantages.length;
  const deviation = Math.sqrt(variance + ADVANTAGE_VARIANCE_EPSILON);
  return advantages.map((value) => (value - mean) / deviation);
}

export function ppoUpdateMetricsFromLogProbabilities(
  oldLogProbabilities: readonly number[],
  newLogProbabilities: readonly number[],
  clipRange: number,
) {
  if (oldLogProbabilities.length !== newLogProbabilities.length || oldLogProbabilities.length === 0) {
    throw new Error("PPO update metrics need matching non-empty log-probability vectors");
  }
  let approximateKl = 0;
  let clipped = 0;
  for (let index = 0; index < oldLogProbabilities.length; index += 1) {
    const logRatio = guardLogRatio(newLogProbabilities[index] - oldLogProbabilities[index]);
    const ratio = Math.exp(logRatio);
    approximateKl += (ratio - 1) - logRatio;
    if (Math.abs(ratio - 1) > clipRange) clipped += 1;
  }
  return {
    approximateKl: approximateKl / oldLogProbabilities.length,
    clipFraction: clipped / oldLogProbabilities.length,
  };
}

export function shouldStopRemainingPpoEpochs(
  approximateKl: number,
  targetKl: number,
  executedEpochs: number,
  configuredEpochs: number,
) {
  return targetKl > 0
    && executedEpochs < configuredEpochs
    && approximateKl > 1.5 * targetKl;
}

export function ppoValueLoss(predictions: readonly number[], returns: readonly number[]) {
  if (predictions.length !== returns.length || predictions.length === 0) {
    throw new Error("PPO value loss needs matching non-empty vectors");
  }
  return predictions.reduce(
    (loss, prediction, index) => loss + 0.5 * (prediction - returns[index]) ** 2,
    0,
  ) / predictions.length;
}

export function shuffleIndicesInPlace(values: number[], random: () => number) {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [values[index], values[swapIndex]] = [values[swapIndex], values[index]];
  }
}
