import { NeuralNetwork, type NetworkGradient } from "./neural.ts";
import { createOptimizer, type Optimizer } from "./optimizer.ts";
import { POLICY_SNAPSHOT_SCHEMA_VERSION, type PolicySnapshot, type ValueSnapshot } from "./policy-snapshot.ts";
import {
  LOG_STANDARD_DEVIATION_MAX,
  gaussianLogProbability,
  gaussianPolicyEntropy,
  generalizedAdvantagesByEnvironment,
  guardLogRatio,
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
  type PpoAdvantageTransition,
  type PpoSettings,
} from "./ppo.ts";
import { RewardNormalizer } from "./reward-normalization.ts";
import {
  CONTINUOUS_ACTION_SIZE,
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
import type { PolicyExportMetadata, PpoUpdateDiagnostics } from "./types.ts";

type CpuPpoActionContext = PpoActionContext & {
  value: number;
  /** The Gaussian the action was drawn from, for the course's action display. */
  mean: number[];
  sigma: number[];
};

type PpoTransition = PpoAdvantageTransition & {
  observation: number[];
  action: number[];
  logProbability: number;
};

export class PpoCpuEngine implements TrainingEngine {
  readonly algorithmId = "ppo" as const;
  private settings: PpoSettings;
  private readonly actor: NeuralNetwork;
  private readonly critic: NeuralNetwork;
  private readonly logStandardDeviations: Float64Array;
  private readonly random: () => number;
  private readonly policyMetadata: PolicyExportMetadata;
  private readonly rewardNormalizer: RewardNormalizer;
  private actorOptimizer: Optimizer;
  private criticOptimizer: Optimizer;
  private rollout: PpoTransition[] = [];
  private environmentSteps = 0;
  private updates = 0;
  private lastPpoUpdateDiagnostics: PpoUpdateDiagnostics | null = null;

  constructor(options: TrainingEngineOptions) {
    this.settings = ppoSettings(options);
    this.rewardNormalizer = new RewardNormalizer(rewardNormalizationConfig(this.settings));
    this.random = options.random ?? Math.random;
    this.policyMetadata = policyMetadataForOptions(options);
    const hiddenLayers = this.policyMetadata.hiddenLayers;
    this.actor = new NeuralNetwork([options.observationSize, ...hiddenLayers, CONTINUOUS_ACTION_SIZE], this.random);
    this.critic = new NeuralNetwork([options.observationSize, ...hiddenLayers, 1], this.random);
    this.actorOptimizer = createOptimizer(this.settings.optimizerId);
    this.criticOptimizer = createOptimizer(this.settings.optimizerId);
    this.logStandardDeviations = new Float64Array(CONTINUOUS_ACTION_SIZE).fill(initialPpoLogSigma(this.settings));
  }

  get updateCount() {
    return this.updates;
  }

  get bufferedSamples() {
    return this.rollout.length;
  }

  get ppoUpdateDiagnostics() {
    return this.lastPpoUpdateDiagnostics ? { ...this.lastPpoUpdateDiagnostics } : null;
  }

  selectAction(observation: number[]): SelectedTrainingAction {
    const actorPass = this.actor.forward(observation);
    const means = actorPass.activations.at(-1) ?? [];
    const action = means.map((mean, index) => mean + Math.exp(this.logStandardDeviations[index]) * randomNormal(this.random));
    const context: CpuPpoActionContext = {
      algorithmId: "ppo",
      action,
      logProbability: gaussianLogProbability(action, means, this.logStandardDeviations),
      value: this.critic.output(observation)[0],
      mean: [...means],
      sigma: Array.from(this.logStandardDeviations, Math.exp),
    };
    return { environmentAction: action, context };
  }

  recordTransition(transition: EngineTransition) {
    const context = transition.selectedAction.context as CpuPpoActionContext;
    if (context.algorithmId !== this.algorithmId) throw new Error("PPO received an action from another algorithm");
    this.rollout.push({
      environmentId: transition.environmentId,
      observation: transition.observation,
      action: context.action,
      logProbability: context.logProbability,
      value: context.value,
      reward: this.rewardNormalizer.observe(transition),
      terminated: transition.terminated,
      truncated: transition.truncated,
      nextValue: transition.terminated ? 0 : this.critic.output(transition.nextObservation)[0],
    });
    this.environmentSteps += 1;
    if (this.rollout.length < this.settings.rolloutSteps) return false;
    this.updatePolicy();
    return true;
  }

  reconfigure(config: TrainingEngineRuntimeConfig, resetOptimizer: boolean) {
    const previous = this.settings;
    this.settings = ppoSettings(config, previous);
    if (resetOptimizer || this.settings.optimizerId !== previous.optimizerId) {
      this.actorOptimizer = createOptimizer(this.settings.optimizerId);
      this.criticOptimizer = createOptimizer(this.settings.optimizerId);
    }
    this.rewardNormalizer.reconfigure(rewardNormalizationConfig(this.settings));
    this.keepLogStandardDeviationsInRange();
  }

  clearExperience() {
    this.rollout = [];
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
      policyParameters: [
        ...this.actor.parameterSnapshot(),
        ...this.critic.parameterSnapshot(),
        this.logStandardDeviations.slice(),
      ],
      optimizerStates: [this.actorOptimizer.snapshot(), this.criticOptimizer.snapshot()],
      rewardNormalization: this.rewardNormalizer.snapshot(),
      ppoUpdateDiagnostics: this.ppoUpdateDiagnostics,
      metadata: this.metadata(),
    };
  }

  policySnapshot(): PolicySnapshot {
    return {
      schemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION,
      metadata: this.metadata(),
      layers: this.actor.policyLayers(),
    };
  }

  valueSnapshot(): ValueSnapshot {
    return { schemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION, metadata: this.metadata(), readout: "critic", layers: this.critic.policyLayers() };
  }

  private updatePolicy() {
    const { advantages: rawAdvantages, returns } = generalizedAdvantagesByEnvironment(
      this.rollout,
      this.settings.discountFactor,
      this.settings.gaeLambda,
    );
    const advantages = normalizeAdvantages(rawAdvantages);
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
      metrics = this.measurePolicyUpdate();
      earlyStopped = shouldStopRemainingPpoEpochs(
        metrics.approximateKl,
        this.settings.targetKl,
        executedEpochs,
        this.settings.epochs,
      );
    }

    this.lastPpoUpdateDiagnostics = {
      ...metrics,
      executedEpochs,
      configuredEpochs: this.settings.epochs,
      targetKl: this.settings.targetKl,
      earlyStopped,
      minimumExplorationSigma: Math.min(...Array.from(this.logStandardDeviations, Math.exp)),
      policyEntropy: gaussianPolicyEntropy(this.logStandardDeviations),
      valueLoss: ppoValueLoss(
        this.rollout.map((transition) => this.critic.output(transition.observation)[0]),
        returns,
      ),
    };
    this.rollout = [];
    this.updates += 1;
  }

  private learnMinibatch(
    minibatch: readonly number[],
    advantages: readonly number[],
    returns: readonly number[],
    learningRate: number,
  ) {
    const actorGradient = this.actor.createGradient();
    const deviationGradient = new Float64Array(CONTINUOUS_ACTION_SIZE);
    const criticGradient = this.critic.createGradient();
    for (const index of minibatch) {
      this.addActorGradient(this.rollout[index], advantages[index], actorGradient, deviationGradient);
      this.addCriticGradient(this.rollout[index], returns[index], criticGradient);
    }

    const step = { samples: minibatch.length, maxGradientNorm: this.settings.maxGradientNorm };
    this.actorOptimizer.step([
      ...this.actor.parameterGroups(actorGradient),
      { parameters: this.logStandardDeviations, gradient: deviationGradient },
    ], { ...step, learningRate });
    this.criticOptimizer.step(this.critic.parameterGroups(criticGradient), {
      ...step,
      learningRate: learningRate * this.settings.valueCoefficient,
    });
    this.keepLogStandardDeviationsInRange();
  }

  /** Adds the gradient of -min(ratio * advantage, clippedRatio * advantage) - entropy bonus. */
  private addActorGradient(
    transition: PpoTransition,
    advantage: number,
    actorGradient: NetworkGradient,
    deviationGradient: Float64Array,
  ) {
    const actorPass = this.actor.forward(transition.observation);
    const means = actorPass.activations.at(-1) ?? [];
    const logRatio = gaussianLogProbability(transition.action, means, this.logStandardDeviations) - transition.logProbability;
    const guardedLogRatio = guardLogRatio(logRatio);
    const ratio = Math.exp(guardedLogRatio);
    const clippedRatio = Math.max(1 - this.settings.clipRange, Math.min(1 + this.settings.clipRange, ratio));
    const isClipped = ratio !== clippedRatio && clippedRatio * advantage < ratio * advantage;
    // A clipped or guarded ratio is a constant, so it has no gradient.
    const objectiveGradient = isClipped || logRatio !== guardedLogRatio ? 0 : -advantage * ratio;

    const outputGradient = new Array<number>(CONTINUOUS_ACTION_SIZE);
    for (let actionIndex = 0; actionIndex < CONTINUOUS_ACTION_SIZE; actionIndex += 1) {
      const variance = Math.exp(2 * this.logStandardDeviations[actionIndex]);
      const difference = transition.action[actionIndex] - means[actionIndex];
      outputGradient[actionIndex] = objectiveGradient * difference / variance;
      deviationGradient[actionIndex] += objectiveGradient * (difference * difference / variance - 1) - this.settings.entropyCoefficient;
    }
    this.actor.backward(actorPass, outputGradient, actorGradient);
  }

  /** Adds the gradient of 0.5 * (value - return)^2. */
  private addCriticGradient(transition: PpoTransition, target: number, criticGradient: NetworkGradient) {
    const criticPass = this.critic.forward(transition.observation);
    const predictedValue = criticPass.activations.at(-1)?.[0] ?? 0;
    this.critic.backward(criticPass, [predictedValue - target], criticGradient);
  }

  private keepLogStandardDeviationsInRange() {
    const minimum = minimumPpoLogSigma(this.settings.minimumExplorationSigma);
    for (let index = 0; index < this.logStandardDeviations.length; index += 1) {
      this.logStandardDeviations[index] = Math.max(
        minimum,
        Math.min(LOG_STANDARD_DEVIATION_MAX, this.logStandardDeviations[index]),
      );
    }
  }

  private measurePolicyUpdate() {
    return ppoUpdateMetricsFromLogProbabilities(
      this.rollout.map(({ logProbability }) => logProbability),
      this.rollout.map((transition) => gaussianLogProbability(
        transition.action,
        this.actor.output(transition.observation),
        this.logStandardDeviations,
      )),
      this.settings.clipRange,
    );
  }
}
