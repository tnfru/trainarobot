// Checks the hand-written gradients of the CPU version against central differences, and its
// optimizers against PyTorch. Both run through the public training engine or optimizer.
//
// The engine does not expose gradients. After one Adam step from zero, the first moment is
// 0.1 times the gradient, so the test reads the gradient from the optimizer state.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { doubleDqnTarget } from "../lib/dqn.ts";
import { createOptimizer } from "../lib/optimizer.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import { generalizedAdvantagesByEnvironment } from "../lib/ppo.ts";
import type { SelectedTrainingAction, TrainingEngineOptions } from "../lib/training-engine.ts";

type Parameters = Float64Array[];

const ADAM_BETA_ONE = 0.9;
const DIFFERENCE_STEP = 1e-5;
const TOLERANCE = 1e-9;

const observationAt = (index: number) => [Math.sin(index * 0.37), Math.cos(index * 0.23), ((index % 7) - 3) / 3];
const rewardAt = (index: number) => ((index % 5) - 2) * 0.9 + (index % 3 === 0 ? 1.5 : 0);
const terminatedAt = (index: number) => index % 11 === 10;
const truncatedAt = (index: number) => index % 13 === 12;
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Forward pass written for this test: tanh in the hidden layers, linear output. */
function forward(parameters: Parameters, input: readonly number[]) {
  let values = [...input];
  for (let layer = 0; layer < parameters.length; layer += 2) {
    const [weights, biases] = [parameters[layer], parameters[layer + 1]];
    const inputs = values;
    values = Array.from(biases, (bias, output) => {
      const sum = inputs.reduce((total, value, index) => total + value * weights[output * inputs.length + index], bias);
      return layer === parameters.length - 2 ? sum : Math.tanh(sum);
    });
  }
  return values;
}

/** Compares every single parameter; `parameters` is changed in place and restored. */
function assertGradient(label: string, parameters: Parameters, gradient: Parameters, loss: () => number) {
  assert.deepEqual(gradient.map(({ length }) => length), parameters.map(({ length }) => length), `${label}: shapes`);
  let count = 0;
  let largest = 0;
  parameters.forEach((group, groupIndex) => group.forEach((original, index) => {
    group[index] = original + DIFFERENCE_STEP;
    const above = loss();
    group[index] = original - DIFFERENCE_STEP;
    const below = loss();
    group[index] = original;
    const expected = (above - below) / (2 * DIFFERENCE_STEP);
    const actual = gradient[groupIndex][index];
    assert.ok(Math.abs(actual - expected) < TOLERANCE, `${label}: group ${groupIndex}, parameter ${index} is ${actual}, central difference ${expected}`);
    largest = Math.max(largest, Math.abs(expected));
    count += 1;
  }));
  assert.ok(largest > 1e-2, `${label}: the gradient is too small for a meaningful comparison`);
  return count;
}

/** The gradient behind the newest Adam step, given the first moments before it. */
const gradientFromMoments = (after: Parameters, before?: Parameters) =>
  after.map((group, groupIndex) => group.map((moment, index) => (moment - ADAM_BETA_ONE * (before?.[groupIndex][index] ?? 0)) / (1 - ADAM_BETA_ONE)));

const commonOptions = {
  observationSize: 3,
  driveModel: "differential",
  networkPreset: "custom",
  networkDepth: 2,
  networkWidth: 8,
  // Large enough to reach the PPO clip range after one step, small enough to stay clear of
  // the engine's overflow guard, which limits the log ratio to 12 and gets its own check below.
  learningRate: 0.01,
  learningRateSchedule: "constant",
  optimizerId: "adam",
  // High enough to never clip, so the moments hold the plain gradient.
  maxGradientNorm: 1e9,
} satisfies Partial<TrainingEngineOptions>;

const ROLLOUT = 48;
const CLIP_RANGE = 0.2;
const ENTROPY_COEFFICIENT = 0.03;
const DISCOUNT = 0.95;
const LAMBDA = 0.9;

/** One PPO update on the whole rollout per epoch. Every call sees the same rollout. The shift changes the recorded log probabilities. */
function runPpo(epochs: number, logProbabilityShift = 0) {
  const engine = createTrainingEngine({
    ...commonOptions,
    algorithmId: "ppo",
    exploration: 0.5,
    random: seededRandom(17),
    discountFactor: DISCOUNT,
    ppoGaeLambda: LAMBDA,
    ppoClipRange: CLIP_RANGE,
    ppoEntropyCoefficient: ENTROPY_COEFFICIENT,
    ppoTargetKl: 0,
    ppoRolloutSteps: ROLLOUT,
    ppoMinibatchSize: ROLLOUT,
    ppoEpochs: epochs,
  });
  const initial = engine.diagnostics().policyParameters;
  const actions: SelectedTrainingAction[] = [];
  for (let index = 0; index < ROLLOUT; index += 1) {
    const selectedAction = engine.selectAction(observationAt(index));
    actions.push(selectedAction);
    const context = selectedAction.context as { logProbability: number };
    const updated = engine.recordTransition({
      environmentId: 0,
      observation: observationAt(index),
      selectedAction: { ...selectedAction, context: { ...context, logProbability: context.logProbability + logProbabilityShift } },
      reward: rewardAt(index),
      nextObservation: observationAt(index + 1),
      terminated: terminatedAt(index),
      truncated: truncatedAt(index),
    });
    assert.equal(updated, index === ROLLOUT - 1);
  }
  const { policyParameters, optimizerStates } = engine.diagnostics();
  return { initial, actions, parameters: policyParameters, moments: optimizerStates.map(({ firstMoments }) => firstMoments) };
}

const split = (parameters: Parameters) => ({
  actor: parameters.slice(0, 6),
  critic: parameters.slice(6, 12),
  logSigma: parameters[12],
});
const logProbability = (action: readonly number[], means: readonly number[], logSigma: Float64Array) =>
  action.reduce((sum, value, index) => sum
    - 0.5 * ((value - means[index]) / Math.exp(logSigma[index])) ** 2 - logSigma[index] - 0.5 * Math.log(2 * Math.PI), 0);

const firstEpoch = runPpo(1);
const secondEpoch = runPpo(2);
const start = split(firstEpoch.initial);
const oldLogProbabilities = firstEpoch.actions.map(({ environmentAction }, index) =>
  logProbability(environmentAction, forward(start.actor, observationAt(index)), start.logSigma));
const { advantages: rawAdvantages, returns } = generalizedAdvantagesByEnvironment(firstEpoch.actions.map((_, index) => ({
  environmentId: 0,
  value: forward(start.critic, observationAt(index))[0],
  reward: rewardAt(index),
  terminated: terminatedAt(index),
  truncated: truncatedAt(index),
  nextValue: terminatedAt(index) ? 0 : forward(start.critic, observationAt(index + 1))[0],
})), DISCOUNT, LAMBDA);
const advantageMean = mean(rawAdvantages);
const advantageDeviation = Math.sqrt(mean(rawAdvantages.map((value) => (value - advantageMean) ** 2)) + 1e-8);
const advantages = rawAdvantages.map((value) => (value - advantageMean) / advantageDeviation);

let checked = 0;
function checkPpo(label: string, parameters: Parameters, actorGradient: Parameters, criticGradient: Parameters) {
  const { actor, critic, logSigma } = split(parameters);
  const ratios = () => firstEpoch.actions.map(({ environmentAction }, index) =>
    Math.exp(logProbability(environmentAction, forward(actor, observationAt(index)), logSigma) - oldLogProbabilities[index]));
  const policyLoss = () => {
    const entropy = logSigma.reduce((sum, value) => sum + value + 0.5 * Math.log(2 * Math.PI * Math.E), 0);
    return mean(ratios().map((ratio, index) => -Math.min(
      ratio * advantages[index],
      Math.min(1 + CLIP_RANGE, Math.max(1 - CLIP_RANGE, ratio)) * advantages[index],
    ))) - ENTROPY_COEFFICIENT * entropy;
  };
  const valueLoss = () => mean(returns.map((target, index) => 0.5 * (forward(critic, observationAt(index))[0] - target) ** 2));
  checked += assertGradient(`${label}, policy`, [...actor, logSigma], actorGradient, policyLoss);
  checked += assertGradient(`${label}, value`, critic, criticGradient, valueLoss);
  return ratios().filter((ratio, index) => advantages[index] > 0 ? ratio > 1 + CLIP_RANGE : ratio < 1 - CLIP_RANGE).length;
}

checkPpo("PPO, first epoch", firstEpoch.initial, gradientFromMoments(firstEpoch.moments[0]), gradientFromMoments(firstEpoch.moments[1]));
// In the first epoch every ratio is 1. Only the second one reaches the clipped branch.
const clipped = checkPpo(
  "PPO, second epoch",
  firstEpoch.parameters,
  gradientFromMoments(secondEpoch.moments[0], firstEpoch.moments[0]),
  gradientFromMoments(secondEpoch.moments[1], firstEpoch.moments[1]),
);
assert.ok(clipped > 0 && clipped < ROLLOUT, `the second epoch must cover both branches of the PPO objective, clipped ${clipped} of ${ROLLOUT}`);

// Past the overflow guard the ratio is a constant, so the policy gets no gradient from it, only
// from the entropy. PyTorch and TensorFlow.js derive the same from the clipped log ratio.
for (const shift of [-13, 13]) {
  const [policyGradient] = runPpo(1, shift).moments.map((moments) => gradientFromMoments(moments));
  const [logSigmaGradient] = policyGradient.slice(-1);
  assert.ok(policyGradient.slice(0, -1).every((group) => group.every((value) => value === 0)), `log ratio ${-shift}: the guard has no slope, the network must get no gradient`);
  assert.ok(logSigmaGradient.every((value) => Math.abs(value + ENTROPY_COEFFICIENT) < TOLERANCE), `log ratio ${-shift}: only the entropy moves sigma`);
}

// DQN: Huber loss on a sampled batch. The target is a constant, as in the algorithm.
const BATCH = 32;
const draws: number[] = [];
const dqnRandom = seededRandom(29);
const dqn = createTrainingEngine({
  ...commonOptions,
  algorithmId: "dqn",
  exploration: 1,
  random: () => { const value = dqnRandom(); draws.push(value); return value; },
  discountFactor: DISCOUNT,
  dqnReplayCapacity: BATCH,
  dqnWarmupTransitions: BATCH,
  dqnBatchSize: BATCH,
  dqnLearnEverySteps: BATCH,
  dqnTargetSyncUpdates: 100,
});
const dqnParameters = dqn.diagnostics().policyParameters;
const [online, frozen] = [dqnParameters.slice(0, 6), dqnParameters.slice(6)];
const dqnActions: number[] = [];
for (let index = 0; index < BATCH; index += 1) {
  const selectedAction = dqn.selectAction(observationAt(index));
  dqnActions.push((selectedAction.context as { actionIndex: number }).actionIndex);
  draws.length = 0;
  dqn.recordTransition({
    environmentId: 0,
    observation: observationAt(index),
    selectedAction,
    reward: rewardAt(index),
    nextObservation: observationAt(index + 1),
    terminated: terminatedAt(index),
    truncated: truncatedAt(index),
  });
}
assert.equal(dqn.updateCount, 1);
assert.equal(draws.length, BATCH, "the update draws one number per sampled transition");
// The replay memory stores 32-bit numbers.
const stored = (observation: number[]) => Array.from(Float32Array.from(observation));
const batch = draws.map((draw) => Math.floor(draw * BATCH)).map((index) => {
  const next = stored(observationAt(index + 1));
  return {
    observation: stored(observationAt(index)),
    actionIndex: dqnActions[index],
    target: doubleDqnTarget(Math.fround(rewardAt(index)), terminatedAt(index), forward(online, next), forward(frozen, next), DISCOUNT),
  };
});
const errors = () => batch.map(({ observation, actionIndex, target }) => forward(online, observation)[actionIndex] - target);
const huberLoss = () => mean(errors().map((error) => Math.abs(error) <= 1 ? 0.5 * error * error : Math.abs(error) - 0.5));
checked += assertGradient("DQN", online, gradientFromMoments(dqn.diagnostics().optimizerStates[0].firstMoments), huberLoss);
const linear = errors().filter((error) => Math.abs(error) > 1).length;
assert.ok(linear > 0 && linear < BATCH, `the batch must cover both branches of the Huber loss, linear ${linear} of ${BATCH}`);

// Optimizers: four steps, two of them above the gradient norm limit.
type Reference = {
  learningRate: number;
  maxGradientNorm: number;
  start: number[][];
  gradients: number[][][];
  adam: number[][][];
  rmsprop: number[][][];
};
const reference = JSON.parse(readFileSync(new URL("../experiments/pytorch/fixtures/optimizer-reference.json", import.meta.url), "utf8")) as Reference;
for (const optimizerId of ["adam", "rmsprop"] as const) {
  const optimizer = createOptimizer(optimizerId);
  const parameters = reference.start.map((group) => Float64Array.from(group));
  reference.gradients.forEach((gradients, step) => {
    optimizer.step(
      parameters.map((group, index) => ({ parameters: group, gradient: Float64Array.from(gradients[index]) })),
      { learningRate: reference.learningRate, samples: 1, maxGradientNorm: reference.maxGradientNorm },
    );
    parameters.forEach((group, groupIndex) => group.forEach((value, index) => {
      const expected = reference[optimizerId][step][groupIndex][index];
      // PyTorch adds 1e-6 to the norm when it clips, this project 1e-8.
      assert.ok(Math.abs(value - expected) < 1e-7, `${optimizerId}, step ${step + 1}: ${value}, PyTorch ${expected}`);
    }));
  });
}

console.log(`Gradient check passed: ${checked} partial derivatives of PPO and DQN match central differences, Adam and RMSprop match PyTorch`);
