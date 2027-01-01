import { ALGORITHM_PROFILES } from "./algorithms.ts";
import { learnerSettings, type LearnerSettings, type TrainingEngineRuntimeConfig } from "./training-engine.ts";

export const DQN_REPLAY_CAPACITY = 12_000;
export const DQN_WARMUP_TRANSITIONS = 1_000;
export const DQN_BATCH_SIZE = 64;
const DQN_GAMMA = 0.99;
const DQN_LEARN_EVERY_STEPS = 8;
const DQN_TARGET_SYNC_UPDATES = 500;

export type DqnSettings = LearnerSettings & {
  /** The share of random actions at the start; it falls over `explorationDecaySteps`. */
  initialExploration: number;
  explorationDecaySteps: number;
  warmupTransitions: number;
  batchSize: number;
  learnEverySteps: number;
  targetSyncUpdates: number;
};

export function dqnSettings(config: TrainingEngineRuntimeConfig, previous?: DqnSettings): DqnSettings {
  return {
    ...learnerSettings(config, DQN_GAMMA, previous),
    initialExploration: config.exploration,
    explorationDecaySteps: config.explorationDecaySteps ?? ALGORITHM_PROFILES.dqn.exploration.decaySteps,
    warmupTransitions: config.dqnWarmupTransitions ?? DQN_WARMUP_TRANSITIONS,
    batchSize: config.dqnBatchSize ?? DQN_BATCH_SIZE,
    learnEverySteps: config.dqnLearnEverySteps ?? DQN_LEARN_EVERY_STEPS,
    targetSyncUpdates: config.dqnTargetSyncUpdates ?? DQN_TARGET_SYNC_UPDATES,
  };
}

/** What an engine remembers of an action until its reward arrives. */
export type DqnActionContext = {
  algorithmId: "dqn";
  actionIndex: number;
};

export type DqnTransition = {
  observation: number[];
  actionIndex: number;
  reward: number;
  nextObservation: number[];
  terminated: boolean;
};

export function epsilonAtStep(
  environmentSteps: number,
  initialEpsilon: number = ALGORITHM_PROFILES.dqn.exploration.start,
  decaySteps: number = ALGORITHM_PROFILES.dqn.exploration.decaySteps,
) {
  const exploration = ALGORITHM_PROFILES.dqn.exploration;
  const normalizedDecaySteps = Number.isFinite(decaySteps)
    ? Math.max(10_000, Math.min(300_000, decaySteps))
    : exploration.decaySteps;
  const progress = Math.max(0, Math.min(1, environmentSteps / normalizedDecaySteps));
  const requestedInitial = Number.isFinite(initialEpsilon) ? initialEpsilon : exploration.start;
  const normalizedInitial = Math.max(
    exploration.minimum,
    Math.min(exploration.maximum, requestedInitial),
  );
  const finalEpsilon = Math.min(exploration.end, normalizedInitial);
  return normalizedInitial + (finalEpsilon - normalizedInitial) * progress;
}

export function indexOfMaximum(values: readonly number[]) {
  if (!values.length) throw new Error("Cannot select an action from an empty Q-value array");
  let bestIndex = 0;
  for (let index = 1; index < values.length; index += 1) {
    if (values[index] > values[bestIndex]) bestIndex = index;
  }
  return bestIndex;
}

export function doubleDqnTarget(
  reward: number,
  terminated: boolean,
  onlineNextQValues: readonly number[],
  targetNextQValues: readonly number[],
  gamma = DQN_GAMMA,
) {
  if (terminated) return reward;
  if (onlineNextQValues.length !== targetNextQValues.length) {
    throw new Error("Online and target Q-value arrays must have the same length");
  }
  const selectedAction = indexOfMaximum(onlineNextQValues);
  return reward + gamma * targetNextQValues[selectedAction];
}

export function huberGradient(error: number, delta = 1) {
  if (Math.abs(error) <= delta) return error;
  return Math.sign(error) * delta;
}

export function shouldRunDqnUpdate(
  replaySize: number,
  environmentSteps: number,
  warmup = DQN_WARMUP_TRANSITIONS,
  cadence = DQN_LEARN_EVERY_STEPS,
) {
  return replaySize >= warmup && environmentSteps % cadence === 0;
}

export function shouldSyncDqnTarget(updateCount: number, cadence = DQN_TARGET_SYNC_UPDATES) {
  return updateCount > 0 && updateCount % cadence === 0;
}

export class DqnReplayBuffer {
  readonly observationSize: number;
  readonly capacity: number;
  private readonly observations: Float32Array;
  private readonly nextObservations: Float32Array;
  private readonly actions: Uint8Array;
  private readonly rewards: Float32Array;
  private readonly terminations: Uint8Array;
  private cursor = 0;
  private length = 0;

  constructor(observationSize: number, capacity = DQN_REPLAY_CAPACITY) {
    if (!Number.isInteger(observationSize) || observationSize <= 0) throw new Error("Replay observations need a positive width");
    if (!Number.isInteger(capacity) || capacity <= 0) throw new Error("Replay capacity must be positive");
    this.observationSize = observationSize;
    this.capacity = capacity;
    this.observations = new Float32Array(observationSize * capacity);
    this.nextObservations = new Float32Array(observationSize * capacity);
    this.actions = new Uint8Array(capacity);
    this.rewards = new Float32Array(capacity);
    this.terminations = new Uint8Array(capacity);
  }

  get size() {
    return this.length;
  }

  clear() {
    this.cursor = 0;
    this.length = 0;
  }

  add(transition: DqnTransition) {
    this.assertObservation(transition.observation);
    this.assertObservation(transition.nextObservation);
    const offset = this.cursor * this.observationSize;
    this.observations.set(transition.observation, offset);
    this.nextObservations.set(transition.nextObservation, offset);
    this.actions[this.cursor] = transition.actionIndex;
    this.rewards[this.cursor] = transition.reward;
    this.terminations[this.cursor] = transition.terminated ? 1 : 0;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.length = Math.min(this.length + 1, this.capacity);
  }

  sample(batchSize: number, random = Math.random): DqnTransition[] {
    if (!Number.isInteger(batchSize) || batchSize <= 0) throw new Error("Replay batch size must be positive");
    if (this.length === 0) throw new Error("Cannot sample an empty replay buffer");
    const batch: DqnTransition[] = [];
    for (let sample = 0; sample < batchSize; sample += 1) {
      const index = Math.min(this.length - 1, Math.floor(random() * this.length));
      const offset = index * this.observationSize;
      batch.push({
        observation: Array.from(this.observations.subarray(offset, offset + this.observationSize)),
        actionIndex: this.actions[index],
        reward: this.rewards[index],
        nextObservation: Array.from(this.nextObservations.subarray(offset, offset + this.observationSize)),
        terminated: this.terminations[index] === 1,
      });
    }
    return batch;
  }

  private assertObservation(observation: number[]) {
    if (observation.length !== this.observationSize || observation.some((value) => !Number.isFinite(value))) {
      throw new Error(`Replay observation must contain ${this.observationSize} finite values`);
    }
  }
}
