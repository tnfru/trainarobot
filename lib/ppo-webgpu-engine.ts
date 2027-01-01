import * as tf from "@tensorflow/tfjs-core";

import { POLICY_SNAPSHOT_SCHEMA_VERSION, type PolicySnapshot, type ValueSnapshot } from "./policy-snapshot.ts";
import {
  LOG_RATIO_LIMIT,
  LOG_STANDARD_DEVIATION_MAX,
  gaussianLogProbability,
  gaussianPolicyEntropy,
  generalizedAdvantagesByEnvironment,
  initialPpoLogSigma,
  minimumPpoLogSigma,
  normalizeAdvantages,
  ppoSettings,
  ppoUpdateMetricsFromLogProbabilities,
  ppoValueLoss,
  randomNormal,
  shouldStopRemainingPpoEpochs,
  shuffleIndicesInPlace,
  type PpoActionContext,
  type PpoSettings,
} from "./ppo.ts";
import { RewardNormalizer } from "./reward-normalization.ts";
import { TensorDenseNetwork, rowTensor } from "./tensor-network.ts";
import { createTensorOptimizer, type StatefulTensorOptimizer } from "./tensor-optimizer.ts";
import {
  CONTINUOUS_ACTION_SIZE,
  learningRateAtStep,
  rewardNormalizationConfig,
  type EngineTransition,
  type TrainingEngineOptions,
  type TrainingEngineRuntimeConfig,
} from "./training-engine.ts";
import type { PpoUpdateDiagnostics } from "./types.ts";
import { BaseWebGpuTrainingEngine, assertFiniteVector } from "./webgpu-engine-base.ts";

type PpoTransition = {
  environmentId: number;
  observation: number[];
  action: number[];
  logProbability: number;
  reward: number;
  terminated: boolean;
  truncated: boolean;
  nextObservation: number[];
};

export class PpoWebGpuEngine extends BaseWebGpuTrainingEngine {
  readonly algorithmId = "ppo" as const;
  private settings: PpoSettings;
  private readonly actor: TensorDenseNetwork;
  private readonly critic: TensorDenseNetwork;
  private readonly logStandardDeviationVariable: tf.Variable<tf.Rank.R1>;
  /** The variable's values on the CPU, where actions are drawn. */
  private logStandardDeviations: number[];
  private readonly random: () => number;
  private readonly rewardNormalizer: RewardNormalizer;
  private actorOptimizer: StatefulTensorOptimizer;
  private criticOptimizer: StatefulTensorOptimizer;
  private rollout: PpoTransition[] = [];
  private lastPpoUpdateDiagnostics: PpoUpdateDiagnostics | null = null;

  constructor(options: TrainingEngineOptions) {
    super(options);
    this.settings = ppoSettings(options);
    this.rewardNormalizer = new RewardNormalizer(rewardNormalizationConfig(this.settings));
    this.random = options.random ?? Math.random;
    const hiddenLayers = this.policyMetadata.hiddenLayers;
    this.actor = new TensorDenseNetwork([this.observationSize, ...hiddenLayers, CONTINUOUS_ACTION_SIZE], this.random);
    this.critic = new TensorDenseNetwork([this.observationSize, ...hiddenLayers, 1], this.random);
    this.logStandardDeviations = new Array<number>(CONTINUOUS_ACTION_SIZE).fill(initialPpoLogSigma(this.settings));
    this.logStandardDeviationVariable = tf.tidy(() => tf.variable(tf.tensor1d(this.logStandardDeviations), true));
    this.actorOptimizer = createTensorOptimizer(this.settings.optimizerId);
    this.criticOptimizer = createTensorOptimizer(this.settings.optimizerId);
  }

  get bufferedSamples() {
    return this.rollout.length;
  }

  get ppoUpdateDiagnostics() {
    return this.lastPpoUpdateDiagnostics ? { ...this.lastPpoUpdateDiagnostics } : null;
  }

  async selectActions(
    observations: readonly number[][],
    environmentIds: readonly number[],
  ) {
    this.validateObservationBatch(observations, environmentIds);
    if (observations.length === 0) return [];

    const meanTensor = tf.tidy(() => this.actor.predict(rowTensor(observations, this.observationSize)));

    try {
      const means = await meanTensor.array();
      return means.map((mean) => {
        const action = mean.map((value, actionIndex) => (
          value + Math.exp(this.logStandardDeviations[actionIndex]) * randomNormal(this.random)
        ));
        const context: PpoActionContext = {
          algorithmId: "ppo",
          action,
          logProbability: gaussianLogProbability(action, mean, this.logStandardDeviations),
        };
        return { environmentAction: action, context };
      });
    } finally {
      meanTensor.dispose();
    }
  }

  async recordTransitions(transitions: readonly EngineTransition[]) {
    this.assertActive();
    if (transitions.length === 0) return false;
    const contexts = transitions.map((transition) => {
      assertFiniteVector(transition.observation, this.observationSize, "PPO observation");
      assertFiniteVector(transition.nextObservation, this.observationSize, "PPO next observation");
      const context = transition.selectedAction.context as Partial<PpoActionContext>;
      if (context.algorithmId !== "ppo" || !context.action) {
        throw new Error("PPO received an action from another algorithm");
      }
      assertFiniteVector(context.action, CONTINUOUS_ACTION_SIZE, "PPO action");
      if (
        typeof context.logProbability !== "number"
        || !Number.isFinite(context.logProbability)
      ) {
        throw new Error("PPO action context contains non-finite policy outputs");
      }
      return context as PpoActionContext;
    });

    let updated = false;
    for (let index = 0; index < transitions.length; index += 1) {
      const transition = transitions[index];
      const context = contexts[index];
      this.rollout.push({
        environmentId: transition.environmentId,
        observation: [...transition.observation],
        action: [...context.action],
        logProbability: context.logProbability,
        reward: this.rewardNormalizer.observe(transition),
        terminated: transition.terminated,
        truncated: transition.truncated,
        nextObservation: [...transition.nextObservation],
      });
      this.environmentSteps += 1;
      if (this.rollout.length >= this.settings.rolloutSteps) {
        await this.updatePolicy();
        updated = true;
      }
    }

    return updated;
  }

  async reconfigure(config: TrainingEngineRuntimeConfig, resetOptimizer: boolean) {
    this.assertActive();
    const previous = this.settings;
    this.settings = ppoSettings(config, previous);
    if (resetOptimizer || this.settings.optimizerId !== previous.optimizerId) {
      this.actorOptimizer.dispose();
      this.criticOptimizer.dispose();
      this.actorOptimizer = createTensorOptimizer(this.settings.optimizerId);
      this.criticOptimizer = createTensorOptimizer(this.settings.optimizerId);
    }
    this.rewardNormalizer.reconfigure(rewardNormalizationConfig(this.settings));
    tf.tidy(() => this.keepLogStandardDeviationsInRange());
    this.logStandardDeviations = Array.from(await this.logStandardDeviationVariable.data());
  }

  clearExperience() {
    this.assertActive();
    this.rollout = [];
    this.rewardNormalizer.clearDiscountedReturns();
  }

  resetRewardNormalization() {
    this.assertActive();
    this.rewardNormalizer.reset();
  }

  async policySnapshot(): Promise<PolicySnapshot> {
    this.assertActive();
    return {
      schemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION,
      metadata: this.metadata(),
      layers: await this.actor.policyLayers(),
    };
  }

  async valueSnapshot(): Promise<ValueSnapshot> {
    this.assertActive();
    return { schemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION, metadata: this.metadata(), readout: "critic", layers: await this.critic.policyLayers() };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.rollout = [];
    this.actorOptimizer.dispose();
    this.criticOptimizer.dispose();
    this.actor.dispose();
    this.critic.dispose();
    this.logStandardDeviationVariable.dispose();
  }

  private async updatePolicy() {
    const { advantages, returns } = await this.measureAdvantages();
    const learningRate = learningRateAtStep(this.settings, this.environmentSteps);
    const indices = this.rollout.map((_, index) => index);

    let executedEpochs = 0;
    let metrics = { approximateKl: 0, clipFraction: 0 };
    let earlyStopped = false;
    while (executedEpochs < this.settings.epochs && !earlyStopped) {
      shuffleIndicesInPlace(indices, this.random);
      for (let start = 0; start < indices.length; start += this.settings.minibatchSize) {
        this.learnMinibatch(indices.slice(start, start + this.settings.minibatchSize), advantages, returns, learningRate);
      }
      executedEpochs += 1;
      metrics = await this.measurePolicyUpdate();
      earlyStopped = shouldStopRemainingPpoEpochs(
        metrics.approximateKl,
        this.settings.targetKl,
        executedEpochs,
        this.settings.epochs,
      );
    }

    this.logStandardDeviations = Array.from(await this.logStandardDeviationVariable.data());
    this.lastPpoUpdateDiagnostics = {
      ...metrics,
      executedEpochs,
      configuredEpochs: this.settings.epochs,
      targetKl: this.settings.targetKl,
      earlyStopped,
      minimumExplorationSigma: Math.min(...this.logStandardDeviations.map(Math.exp)),
      policyEntropy: gaussianPolicyEntropy(this.logStandardDeviations),
      valueLoss: ppoValueLoss(await this.criticValues(this.rollout.map(({ observation }) => observation)), returns),
    };
    this.rollout = [];
    this.updates += 1;
  }

  private async measureAdvantages() {
    const [values, nextValues] = await Promise.all([
      this.criticValues(this.rollout.map(({ observation }) => observation)),
      this.criticValues(this.rollout.map(({ nextObservation }) => nextObservation)),
    ]);
    const { advantages, returns } = generalizedAdvantagesByEnvironment(
      this.rollout.map((transition, index) => ({
        ...transition,
        value: values[index],
        nextValue: transition.terminated ? 0 : nextValues[index],
      })),
      this.settings.discountFactor,
      this.settings.gaeLambda,
    );
    return { advantages: normalizeAdvantages(advantages), returns };
  }

  private learnMinibatch(
    minibatch: readonly number[],
    advantages: readonly number[],
    returns: readonly number[],
    learningRate: number,
  ) {
    tf.tidy(() => {
      const transitions = minibatch.map((index) => this.rollout[index]);
      const observations = rowTensor(transitions.map(({ observation }) => observation), this.observationSize);
      const actions = rowTensor(transitions.map(({ action }) => action), CONTINUOUS_ACTION_SIZE);
      const oldLogProbabilities = tf.tensor1d(transitions.map(({ logProbability }) => logProbability));
      const advantageTensor = tf.tensor1d(minibatch.map((index) => advantages[index]));
      const returnTensor = tf.tensor1d(minibatch.map((index) => returns[index]));

      const actorParameters = [...this.actor.parameters, this.logStandardDeviationVariable];
      const actorGradients = tf.variableGrads(
        () => this.actorLoss(observations, actions, oldLogProbabilities, advantageTensor),
        actorParameters,
      );
      this.actorOptimizer.apply(actorGradients.grads, actorParameters, learningRate, this.settings.maxGradientNorm);

      const criticGradients = tf.variableGrads(() => {
        const predictedValues = tf.reshape(this.critic.predict(observations), [minibatch.length]);
        return tf.mean<tf.Scalar>(tf.mul(tf.square(tf.sub(predictedValues, returnTensor)), 0.5));
      }, [...this.critic.parameters]);
      this.criticOptimizer.apply(
        criticGradients.grads,
        this.critic.parameters,
        learningRate * this.settings.valueCoefficient,
        this.settings.maxGradientNorm,
      );
      this.keepLogStandardDeviationsInRange();
    });
  }

  /** -mean(min(ratio * advantage, clippedRatio * advantage)) - entropy bonus, as on the CPU. */
  private actorLoss(
    observations: tf.Tensor2D,
    actions: tf.Tensor2D,
    oldLogProbabilities: tf.Tensor1D,
    advantages: tf.Tensor1D,
  ) {
    const variance = tf.exp(tf.mul(this.logStandardDeviationVariable, 2));
    const difference = tf.sub(actions, this.actor.predict(observations));
    const logProbabilityTerms = tf.add(
      tf.add(tf.div(tf.square(difference), variance), tf.mul(this.logStandardDeviationVariable, 2)),
      Math.log(2 * Math.PI),
    );
    const newLogProbabilities = tf.sum(tf.mul(logProbabilityTerms, -0.5), 1);
    const ratio = tf.exp(tf.clipByValue(
      tf.sub(newLogProbabilities, oldLogProbabilities),
      -LOG_RATIO_LIMIT,
      LOG_RATIO_LIMIT,
    ));
    const clippedRatio = tf.clipByValue(ratio, 1 - this.settings.clipRange, 1 + this.settings.clipRange);
    const objective = tf.minimum(tf.mul(ratio, advantages), tf.mul(clippedRatio, advantages));
    const entropyBonus = tf.mul(tf.sum(this.logStandardDeviationVariable), this.settings.entropyCoefficient);
    return tf.sub<tf.Scalar>(tf.neg(tf.mean(objective)), entropyBonus);
  }

  /** Call inside `tf.tidy`: the clipped copy is a tensor of its own. */
  private keepLogStandardDeviationsInRange() {
    this.logStandardDeviationVariable.assign(tf.clipByValue(
      this.logStandardDeviationVariable,
      minimumPpoLogSigma(this.settings.minimumExplorationSigma),
      LOG_STANDARD_DEVIATION_MAX,
    ));
  }

  private async measurePolicyUpdate() {
    const meanTensor = tf.tidy(() => (
      this.actor.predict(rowTensor(this.rollout.map(({ observation }) => observation), this.observationSize))
    ));
    try {
      const [means, logStandardDeviations] = await Promise.all([
        meanTensor.array(),
        this.logStandardDeviationVariable.data(),
      ]);
      return ppoUpdateMetricsFromLogProbabilities(
        this.rollout.map(({ logProbability }) => logProbability),
        this.rollout.map(({ action }, index) => gaussianLogProbability(action, means[index], logStandardDeviations)),
        this.settings.clipRange,
      );
    } finally {
      meanTensor.dispose();
    }
  }

  private async criticValues(observations: readonly number[][]) {
    const valueTensor = tf.tidy(() => this.critic.predict(rowTensor(observations, this.observationSize)));
    try {
      return Array.from(await valueTensor.data());
    } finally {
      valueTensor.dispose();
    }
  }
}
