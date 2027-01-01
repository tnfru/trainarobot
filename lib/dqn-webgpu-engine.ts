import * as tf from "@tensorflow/tfjs-core";

import { discreteActionsForDrive, type DiscreteAction } from "./discrete-actions.ts";
import {
  DQN_REPLAY_CAPACITY,
  DqnReplayBuffer,
  dqnSettings,
  epsilonAtStep,
  indexOfMaximum,
  shouldRunDqnUpdate,
  shouldSyncDqnTarget,
  type DqnActionContext,
  type DqnSettings,
} from "./dqn.ts";
import { POLICY_SNAPSHOT_SCHEMA_VERSION, type PolicySnapshot, type ValueSnapshot } from "./policy-snapshot.ts";
import { RewardNormalizer } from "./reward-normalization.ts";
import { TensorDenseNetwork, rowTensor } from "./tensor-network.ts";
import { createTensorOptimizer, type StatefulTensorOptimizer } from "./tensor-optimizer.ts";
import {
  learningRateAtStep,
  rewardNormalizationConfig,
  type EngineTransition,
  type TrainingEngineOptions,
  type TrainingEngineRuntimeConfig,
} from "./training-engine.ts";
import { BaseWebGpuTrainingEngine, assertFiniteVector } from "./webgpu-engine-base.ts";

export class DqnWebGpuEngine extends BaseWebGpuTrainingEngine {
  readonly algorithmId = "dqn" as const;
  private settings: DqnSettings;
  private readonly actionSet: readonly DiscreteAction[];
  private readonly onlineNetwork: TensorDenseNetwork;
  private readonly targetNetwork: TensorDenseNetwork;
  private readonly replay: DqnReplayBuffer;
  private readonly random: () => number;
  private readonly rewardNormalizer: RewardNormalizer;
  private optimizer: StatefulTensorOptimizer;

  constructor(options: TrainingEngineOptions) {
    super(options);
    this.settings = dqnSettings(options);
    this.rewardNormalizer = new RewardNormalizer(rewardNormalizationConfig(this.settings));
    this.random = options.random ?? Math.random;
    this.actionSet = discreteActionsForDrive(options.driveModel);
    const architecture = [
      this.observationSize,
      ...this.policyMetadata.hiddenLayers,
      this.actionSet.length,
    ];
    this.onlineNetwork = new TensorDenseNetwork(architecture, this.random);
    this.targetNetwork = new TensorDenseNetwork(architecture, this.random, false);
    this.targetNetwork.copyParametersFrom(this.onlineNetwork);
    this.replay = new DqnReplayBuffer(this.observationSize, options.dqnReplayCapacity ?? DQN_REPLAY_CAPACITY);
    this.optimizer = createTensorOptimizer(this.settings.optimizerId);
  }

  get bufferedSamples() {
    return this.replay.size;
  }

  get ppoUpdateDiagnostics() {
    return null;
  }

  async selectActions(
    observations: readonly number[][],
    environmentIds: readonly number[],
  ) {
    this.validateObservationBatch(observations, environmentIds);
    if (observations.length === 0) return [];
    const qValueTensor = tf.tidy(() => this.onlineNetwork.predict(rowTensor(observations, this.observationSize)));

    try {
      const qValues = await qValueTensor.array();
      const epsilon = epsilonAtStep(this.environmentSteps, this.settings.initialExploration, this.settings.explorationDecaySteps);
      return qValues.map((values) => {
        const actionIndex = this.random() < epsilon
          ? Math.min(this.actionSet.length - 1, Math.floor(this.random() * this.actionSet.length))
          : indexOfMaximum(values);
        const context: DqnActionContext = { algorithmId: "dqn", actionIndex };
        return { environmentAction: [...this.actionSet[actionIndex].command], context };
      });
    } finally {
      qValueTensor.dispose();
    }
  }

  async recordTransitions(transitions: readonly EngineTransition[]) {
    this.assertActive();
    let updated = false;

    for (const transition of transitions) {
      assertFiniteVector(transition.observation, this.observationSize, "DQN observation");
      assertFiniteVector(transition.nextObservation, this.observationSize, "DQN next observation");
      const context = transition.selectedAction.context as Partial<DqnActionContext>;
      if (
        context.algorithmId !== "dqn"
        || !Number.isInteger(context.actionIndex)
        || context.actionIndex === undefined
        || context.actionIndex < 0
        || context.actionIndex >= this.actionSet.length
      ) {
        throw new Error("DQN received an invalid action context");
      }
      this.rewardNormalizer.observe(transition);
      this.replay.add({
        observation: transition.observation,
        actionIndex: context.actionIndex,
        reward: transition.reward,
        nextObservation: transition.nextObservation,
        terminated: transition.terminated,
      });
      this.environmentSteps += 1;
      if (shouldRunDqnUpdate(this.replay.size, this.environmentSteps, this.settings.warmupTransitions, this.settings.learnEverySteps)) {
        this.updatePolicy();
        updated = true;
      }
    }

    return updated;
  }

  reconfigure(config: TrainingEngineRuntimeConfig, resetOptimizer: boolean) {
    this.assertActive();
    const previous = this.settings;
    this.settings = dqnSettings(config, previous);
    if (resetOptimizer || this.settings.optimizerId !== previous.optimizerId) {
      this.optimizer.dispose();
      this.optimizer = createTensorOptimizer(this.settings.optimizerId);
    }
    this.rewardNormalizer.reconfigure(rewardNormalizationConfig(this.settings));
  }

  clearExperience(scope: "collector" | "all") {
    this.assertActive();
    if (scope === "all") this.replay.clear();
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
      layers: await this.onlineNetwork.policyLayers(),
    };
  }

  async valueSnapshot(): Promise<ValueSnapshot> {
    return { ...(await this.policySnapshot()), readout: "max-q" };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.replay.clear();
    this.optimizer.dispose();
    this.onlineNetwork.dispose();
    this.targetNetwork.dispose();
  }

  private updatePolicy() {
    const batch = this.replay.sample(this.settings.batchSize, this.random);
    tf.tidy(() => {
      const observations = rowTensor(batch.map(({ observation }) => observation), this.observationSize);
      const nextObservations = rowTensor(batch.map(({ nextObservation }) => nextObservation), this.observationSize);
      const actions = tf.tensor1d(batch.map(({ actionIndex }) => actionIndex), "int32");
      const rewards = tf.tensor1d(batch.map(({ reward }) => (
        this.rewardNormalizer.normalizeStoredReward(reward)
      )));
      const continuing = tf.tensor1d(batch.map(({ terminated }) => terminated ? 0 : 1));

      // The action choice comes from the online network, while its value comes
      // from the frozen target network. Building this outside variableGrads
      // keeps the Double-DQN target constant during the online update.
      const nextOnlineQValues = this.onlineNetwork.predict(nextObservations);
      const nextActionIndices = tf.argMax(nextOnlineQValues, 1);
      const nextTargetQValues = this.targetNetwork.predict(nextObservations);
      const nextActionMask = tf.oneHot(nextActionIndices, this.actionSet.length);
      const selectedNextQValues = tf.sum(tf.mul(nextTargetQValues, nextActionMask), 1);
      const targets = tf.add(
        rewards,
        tf.mul(tf.mul(selectedNextQValues, continuing), this.settings.discountFactor),
      );

      const gradients = tf.variableGrads(() => {
        const qValues = this.onlineNetwork.predict(observations);
        const actionMask = tf.oneHot(actions, this.actionSet.length);
        const selectedQValues = tf.sum(tf.mul(qValues, actionMask), 1);
        const absoluteError = tf.abs(tf.sub(selectedQValues, targets));
        const quadratic = tf.minimum(absoluteError, 1);
        const linear = tf.sub(absoluteError, quadratic);
        return tf.mean<tf.Scalar>(tf.add(tf.mul(tf.square(quadratic), 0.5), linear));
      }, [...this.onlineNetwork.parameters]);
      this.optimizer.apply(
        gradients.grads,
        this.onlineNetwork.parameters,
        learningRateAtStep(this.settings, this.environmentSteps),
        this.settings.maxGradientNorm,
      );
    });

    this.updates += 1;
    if (shouldSyncDqnTarget(this.updates, this.settings.targetSyncUpdates)) {
      this.targetNetwork.copyParametersFrom(this.onlineNetwork);
    }
  }
}
