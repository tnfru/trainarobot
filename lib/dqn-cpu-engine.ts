import { discreteActionsForDrive, type DiscreteAction } from "./discrete-actions.ts";
import {
  DQN_REPLAY_CAPACITY,
  DqnReplayBuffer,
  doubleDqnTarget,
  dqnSettings,
  epsilonAtStep,
  huberGradient,
  indexOfMaximum,
  shouldRunDqnUpdate,
  shouldSyncDqnTarget,
  type DqnActionContext,
  type DqnSettings,
} from "./dqn.ts";
import { NeuralNetwork } from "./neural.ts";
import { createOptimizer, type Optimizer } from "./optimizer.ts";
import { POLICY_SNAPSHOT_SCHEMA_VERSION, type PolicySnapshot, type ValueSnapshot } from "./policy-snapshot.ts";
import { RewardNormalizer } from "./reward-normalization.ts";
import {
  learningRateAtStep,
  policyMetadataForOptions,
  rewardNormalizationConfig,
  type EngineTransition,
  type SelectedTrainingAction,
  type TrainingEngine,
  type TrainingEngineDiagnostics,
  type TrainingEngineOptions,
  type TrainingEngineRuntimeConfig,
} from "./training-engine.ts";
import type { PolicyExportMetadata } from "./types.ts";

type CpuDqnActionContext = DqnActionContext & {
  /** Every command's Q-value and whether ε picked at random, for the course's action display. */
  qValues: number[];
  epsilon: number;
  explored: boolean;
};

export class DqnCpuEngine implements TrainingEngine {
  readonly algorithmId = "dqn" as const;
  private settings: DqnSettings;
  private readonly actionSet: readonly DiscreteAction[];
  private readonly onlineNetwork: NeuralNetwork;
  private readonly targetNetwork: NeuralNetwork;
  private readonly replay: DqnReplayBuffer;
  private readonly random: () => number;
  private readonly policyMetadata: PolicyExportMetadata;
  private readonly rewardNormalizer: RewardNormalizer;
  private optimizer: Optimizer;
  private environmentSteps = 0;
  private updates = 0;

  constructor(options: TrainingEngineOptions) {
    this.settings = dqnSettings(options);
    this.rewardNormalizer = new RewardNormalizer(rewardNormalizationConfig(this.settings));
    this.random = options.random ?? Math.random;
    this.actionSet = discreteActionsForDrive(options.driveModel);
    this.policyMetadata = policyMetadataForOptions(options);
    const architecture = [options.observationSize, ...this.policyMetadata.hiddenLayers, this.actionSet.length];
    this.onlineNetwork = new NeuralNetwork(architecture, this.random);
    this.targetNetwork = new NeuralNetwork(architecture, this.random);
    this.targetNetwork.copyParametersFrom(this.onlineNetwork);
    this.replay = new DqnReplayBuffer(options.observationSize, options.dqnReplayCapacity ?? DQN_REPLAY_CAPACITY);
    this.optimizer = createOptimizer(this.settings.optimizerId);
  }

  get updateCount() {
    return this.updates;
  }

  get bufferedSamples() {
    return this.replay.size;
  }

  get ppoUpdateDiagnostics() {
    return null;
  }

  selectAction(observation: number[]): SelectedTrainingAction {
    const epsilon = epsilonAtStep(this.environmentSteps, this.settings.initialExploration, this.settings.explorationDecaySteps);
    const explored = this.random() < epsilon;
    // A forward pass draws no random numbers, so reading Q on a random pick leaves training as it was.
    const qValues = this.onlineNetwork.output(observation);
    const actionIndex = explored
      ? Math.min(this.actionSet.length - 1, Math.floor(this.random() * this.actionSet.length))
      : indexOfMaximum(qValues);
    const context: CpuDqnActionContext = { algorithmId: "dqn", actionIndex, qValues, epsilon, explored };
    return { environmentAction: [...this.actionSet[actionIndex].command], context };
  }

  recordTransition(transition: EngineTransition) {
    const context = transition.selectedAction.context as CpuDqnActionContext;
    if (context.algorithmId !== this.algorithmId) throw new Error("DQN received an action from another algorithm");
    this.rewardNormalizer.observe(transition);
    this.replay.add({
      observation: transition.observation,
      actionIndex: context.actionIndex,
      reward: transition.reward,
      nextObservation: transition.nextObservation,
      terminated: transition.terminated,
    });
    this.environmentSteps += 1;
    if (!shouldRunDqnUpdate(this.replay.size, this.environmentSteps, this.settings.warmupTransitions, this.settings.learnEverySteps)) return false;
    this.updatePolicy();
    return true;
  }

  reconfigure(config: TrainingEngineRuntimeConfig, resetOptimizer: boolean) {
    const previous = this.settings;
    this.settings = dqnSettings(config, previous);
    if (resetOptimizer || this.settings.optimizerId !== previous.optimizerId) {
      this.optimizer = createOptimizer(this.settings.optimizerId);
    }
    this.rewardNormalizer.reconfigure(rewardNormalizationConfig(this.settings));
  }

  clearExperience(scope: "collector" | "all") {
    if (scope === "all") this.replay.clear();
    this.rewardNormalizer.clearDiscountedReturns();
  }

  resetRewardNormalization() {
    this.rewardNormalizer.reset();
  }

  metadata() {
    return this.policyMetadata;
  }

  diagnostics(): TrainingEngineDiagnostics {
    return {
      algorithmId: this.algorithmId,
      environmentSteps: this.environmentSteps,
      bufferedSamples: this.bufferedSamples,
      policyParameters: [...this.onlineNetwork.parameterSnapshot(), ...this.targetNetwork.parameterSnapshot()],
      optimizerStates: [this.optimizer.snapshot()],
      rewardNormalization: this.rewardNormalizer.snapshot(),
      ppoUpdateDiagnostics: null,
      metadata: this.metadata(),
    };
  }

  policySnapshot(): PolicySnapshot {
    return {
      schemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION,
      metadata: this.metadata(),
      layers: this.onlineNetwork.policyLayers(),
    };
  }

  valueSnapshot(): ValueSnapshot {
    return { ...this.policySnapshot(), readout: "max-q" };
  }

  private updatePolicy() {
    const batch = this.replay.sample(this.settings.batchSize, this.random);
    const gradient = this.onlineNetwork.createGradient();

    for (const transition of batch) {
      const onlinePass = this.onlineNetwork.forward(transition.observation);
      const qValues = onlinePass.activations.at(-1) ?? [];
      const target = doubleDqnTarget(
        this.rewardNormalizer.normalizeStoredReward(transition.reward),
        transition.terminated,
        this.onlineNetwork.output(transition.nextObservation),
        this.targetNetwork.output(transition.nextObservation),
        this.settings.discountFactor,
      );
      const outputGradient = new Array<number>(this.actionSet.length).fill(0);
      outputGradient[transition.actionIndex] = huberGradient(qValues[transition.actionIndex] - target);
      this.onlineNetwork.backward(onlinePass, outputGradient, gradient);
    }

    this.optimizer.step(this.onlineNetwork.parameterGroups(gradient), {
      learningRate: learningRateAtStep(this.settings, this.environmentSteps),
      samples: batch.length,
      maxGradientNorm: this.settings.maxGradientNorm,
    });
    this.updates += 1;
    if (shouldSyncDqnTarget(this.updates, this.settings.targetSyncUpdates)) this.targetNetwork.copyParametersFrom(this.onlineNetwork);
  }
}
