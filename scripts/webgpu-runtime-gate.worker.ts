/// <reference lib="webworker" />

import type { PolicySnapshot } from "../lib/policy-snapshot.ts";
import type { RuntimeTrainingEngine } from "../lib/runtime-training-engine.ts";
import type {
  EngineTransition,
  SelectedTrainingAction,
  TrainingEngineOptions,
  TrainingEngineRuntimeConfig} from "../lib/training-engine.ts";
import {
  scheduledLearningRate
} from "../lib/training-engine.ts";
import { LINEAR_SCHEDULE_SAMPLES } from "../lib/training-parameters.ts";
import type { PpoUpdateDiagnostics } from "../lib/types.ts";

type GateMode = "functional" | "hardware";
type GateScenario =
  | "dqn-linear-floor"
  | "dqn-parity"
  | "ppo-adam-reset"
  | "ppo-reward-normalization"
  | "ppo-sigma-floor"
  | "ppo-target-kl-enabled"
  | "ppo-two-epoch-remainder"
  | "tensor-lifecycle";

type AdapterInfo = {
  architecture?: string;
  description?: string;
  device?: string;
  isFallbackAdapter?: boolean;
  vendor?: string;
};

type AdapterLike = {
  info?: AdapterInfo;
  isFallbackAdapter?: boolean;
  requestAdapterInfo?(): Promise<AdapterInfo>;
  requestDevice(...args: unknown[]): Promise<unknown>;
  [key: PropertyKey]: unknown;
};

type GpuLike = {
  requestAdapter(options?: { powerPreference?: "low-power" | "high-performance" }): Promise<AdapterLike | null>;
  [key: PropertyKey]: unknown;
};

type MemorySample = {
  numBytes: number;
  numBytesAllocatedInGPU: number | null;
  numBytesInGPU: number | null;
  numDataBuffers: number;
  numTensors: number;
  unreliable: boolean;
};

type NumericParity = {
  actorOutputMaximumAbsoluteError: number;
  deltaCosineSimilarity: number;
  initialMaximumAbsoluteError: number;
  relativePolicyDeltaError: number;
};

const worker = self as DedicatedWorkerGlobalScope;
let failureStage = "preflight";

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function finite(value: number, label: string) {
  invariant(Number.isFinite(value), `${label} must be finite, received ${String(value)}`);
}

function closeEnough(actual: number, expected: number, tolerance: number, label: string) {
  finite(actual, label);
  finite(expected, `${label} reference`);
  invariant(
    Math.abs(actual - expected) <= tolerance,
    `${label} differs by ${Math.abs(actual - expected)}, tolerance ${tolerance} (CPU=${expected}, WebGPU=${actual})`,
  );
}

function seededRandom(initialSeed: number) {
  let state = initialSeed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function flattenPolicy(snapshot: PolicySnapshot) {
  return snapshot.layers.flatMap(({ weights, biases }) => [...weights, ...biases]);
}

function maximumAbsoluteError(left: readonly number[], right: readonly number[]) {
  invariant(left.length === right.length, "Policy vectors must have matching lengths");
  let maximum = 0;
  for (let index = 0; index < left.length; index += 1) {
    maximum = Math.max(maximum, Math.abs(left[index] - right[index]));
  }
  return maximum;
}

function vectorDifference(after: readonly number[], before: readonly number[]) {
  invariant(after.length === before.length, "Policy delta vectors must have matching lengths");
  return after.map((value, index) => value - before[index]);
}

function vectorNorm(values: readonly number[]) {
  return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
}

function cosineSimilarity(left: readonly number[], right: readonly number[]) {
  invariant(left.length === right.length, "Cosine vectors must have matching lengths");
  const denominator = vectorNorm(left) * vectorNorm(right);
  invariant(denominator > 0, "Policy update deltas must both be non-zero");
  return left.reduce((sum, value, index) => sum + value * right[index], 0) / denominator;
}

function densePolicyOutput(snapshot: PolicySnapshot, observation: readonly number[]) {
  let activation = [...observation];
  snapshot.layers.forEach((layer, layerIndex) => {
    const next = new Array<number>(layer.outputSize);
    for (let outputIndex = 0; outputIndex < layer.outputSize; outputIndex += 1) {
      let value = layer.biases[outputIndex];
      const offset = outputIndex * layer.inputSize;
      for (let inputIndex = 0; inputIndex < layer.inputSize; inputIndex += 1) {
        value += layer.weights[offset + inputIndex] * activation[inputIndex];
      }
      next[outputIndex] = layerIndex === snapshot.layers.length - 1 ? value : Math.tanh(value);
    }
    activation = next;
  });
  return activation;
}

function policyParity(
  cpuInitial: PolicySnapshot,
  gpuInitial: PolicySnapshot,
  cpuFinal: PolicySnapshot,
  gpuFinal: PolicySnapshot,
): NumericParity {
  const cpuInitialValues = flattenPolicy(cpuInitial);
  const gpuInitialValues = flattenPolicy(gpuInitial);
  const cpuFinalValues = flattenPolicy(cpuFinal);
  const gpuFinalValues = flattenPolicy(gpuFinal);
  const cpuDelta = vectorDifference(cpuFinalValues, cpuInitialValues);
  const gpuDelta = vectorDifference(gpuFinalValues, gpuInitialValues);
  const deltaDifference = vectorDifference(gpuDelta, cpuDelta);
  const fixedObservations = [
    [-0.75, 0.25, 0.9],
    [0, -0.5, 0.125],
    [0.8, 0.4, -0.3],
  ];
  const actorOutputMaximumAbsoluteError = Math.max(...fixedObservations.map((observation) => (
    maximumAbsoluteError(
      densePolicyOutput(gpuFinal, observation),
      densePolicyOutput(cpuFinal, observation),
    )
  )));
  const result = {
    actorOutputMaximumAbsoluteError,
    deltaCosineSimilarity: cosineSimilarity(cpuDelta, gpuDelta),
    initialMaximumAbsoluteError: maximumAbsoluteError(cpuInitialValues, gpuInitialValues),
    relativePolicyDeltaError: vectorNorm(deltaDifference) / Math.max(vectorNorm(cpuDelta), 1e-12),
  };
  invariant(result.initialMaximumAbsoluteError <= 2e-7, `Initial policy error ${result.initialMaximumAbsoluteError} exceeds 2e-7`);
  invariant(result.deltaCosineSimilarity >= 0.999, `Policy-delta cosine ${result.deltaCosineSimilarity} is below 0.999`);
  invariant(result.relativePolicyDeltaError <= 0.02, `Relative policy-delta error ${result.relativePolicyDeltaError} exceeds 0.02`);
  invariant(result.actorOutputMaximumAbsoluteError <= 1e-3, `Actor-output error ${result.actorOutputMaximumAbsoluteError} exceeds 1e-3`);
  return result;
}

function transitionObservation(index: number) {
  return [
    Math.sin((index + 1) * 0.37),
    Math.cos((index + 1) * 0.23),
    ((index % 7) - 3) / 3,
  ];
}

function transitionReward(index: number) {
  return ((index % 5) - 2) * 0.35 + (index % 3 === 0 ? 0.2 : 0);
}

function engineTransitions(
  start: number,
  actions: readonly SelectedTrainingAction[],
): EngineTransition[] {
  return actions.map((selectedAction, offset) => {
    const index = start + offset;
    return {
      environmentId: index % 2,
      observation: transitionObservation(index),
      selectedAction,
      reward: transitionReward(index),
      nextObservation: transitionObservation(index + 1),
      terminated: index % 11 === 10,
      truncated: index % 13 === 12,
    };
  });
}

function commonOptions(seed: number): Omit<TrainingEngineOptions, "algorithmId" | "exploration"> {
  return {
    observationSize: 3,
    driveModel: "differential",
    networkPreset: "custom",
    networkDepth: 1,
    networkWidth: 4,
    learningRate: 0.0003,
    optimizerId: "adam",
    maxGradientNorm: 0.7,
    learningRateSchedule: "constant",
    learningRateFloorRatio: 0.1,
    random: seededRandom(seed),
  };
}

function runtimeConfig(options: TrainingEngineOptions): TrainingEngineRuntimeConfig {
  return {
    learningRate: options.learningRate,
    exploration: options.exploration,
    explorationDecaySteps: options.explorationDecaySteps,
    optimizerId: options.optimizerId,
    maxGradientNorm: options.maxGradientNorm,
    learningRateSchedule: options.learningRateSchedule,
    learningRateFloorRatio: options.learningRateFloorRatio,
    normalizeRewardMagnitude: options.normalizeRewardMagnitude,
    discountFactor: options.discountFactor,
    ppoGaeLambda: options.ppoGaeLambda,
    ppoClipRange: options.ppoClipRange,
    ppoTargetKl: options.ppoTargetKl,
    ppoEntropyCoefficient: options.ppoEntropyCoefficient,
    ppoMinimumExplorationSigma: options.ppoMinimumExplorationSigma,
    ppoValueCoefficient: options.ppoValueCoefficient,
    ppoRolloutSteps: options.ppoRolloutSteps,
    ppoEpochs: options.ppoEpochs,
    ppoMinibatchSize: options.ppoMinibatchSize,
    dqnReplayCapacity: options.dqnReplayCapacity,
    dqnWarmupTransitions: options.dqnWarmupTransitions,
    dqnBatchSize: options.dqnBatchSize,
    dqnLearnEverySteps: options.dqnLearnEverySteps,
    dqnTargetSyncUpdates: options.dqnTargetSyncUpdates,
  };
}

function comparePpoDiagnostics(cpu: PpoUpdateDiagnostics | null, gpu: PpoUpdateDiagnostics | null) {
  invariant(cpu && gpu, "Both PPO engines must publish update diagnostics");
  invariant(gpu.executedEpochs === cpu.executedEpochs, "PPO executed epoch counts diverged");
  invariant(gpu.configuredEpochs === cpu.configuredEpochs, "PPO configured epoch counts diverged");
  invariant(gpu.earlyStopped === cpu.earlyStopped, "PPO early-stop flags diverged");
  invariant(gpu.targetKl === cpu.targetKl, "PPO target-KL settings diverged");
  for (const key of [
    "approximateKl",
    "clipFraction",
    "minimumExplorationSigma",
    "policyEntropy",
    "valueLoss",
  ] as const) {
    const tolerance = 1e-3 + 0.02 * Math.abs(cpu[key]);
    closeEnough(gpu[key], cpu[key], tolerance, `PPO ${key}`);
  }
  return { cpu: { ...cpu }, webgpu: { ...gpu } };
}

async function recordChunkPair(
  cpu: RuntimeTrainingEngine,
  gpu: RuntimeTrainingEngine,
  start: number,
  count: number,
) {
  const observations = Array.from({ length: count }, (_, offset) => transitionObservation(start + offset));
  const environmentIds = Array.from({ length: count }, (_, offset) => (start + offset) % 2);
  const cpuActions = await cpu.selectActions(observations, environmentIds);
  const gpuActions = await gpu.selectActions(observations, environmentIds);
  const [cpuUpdated, gpuUpdated] = await Promise.all([
    cpu.recordTransitions(engineTransitions(start, cpuActions)),
    gpu.recordTransitions(engineTransitions(start, gpuActions)),
  ]);
  invariant(cpuUpdated === gpuUpdated, `CPU and WebGPU update boundaries diverged at sample ${start + count}`);
  return cpuUpdated;
}

async function runPpoParityCase(
  createCpu: (options: TrainingEngineOptions) => RuntimeTrainingEngine,
  createGpu: (options: TrainingEngineOptions) => Promise<RuntimeTrainingEngine>,
  specification: {
    chunks: number[];
    name: string;
    options?: Partial<TrainingEngineOptions>;
    reconfigureBefore?: Partial<TrainingEngineRuntimeConfig>;
    resetOptimizerAfterFirstUpdate?: boolean;
  },
) {
  const seed = 10_000 + specification.name.length * 97;
  const optionValues = {
    algorithmId: "ppo" as const,
    exploration: 0.35,
    ppoTargetKl: 0,
    ppoRolloutSteps: 5,
    ppoEpochs: 2,
    ppoMinibatchSize: 3,
    ...specification.options,
  };
  const cpuOptions: TrainingEngineOptions = { ...commonOptions(seed), ...optionValues };
  const gpuOptions: TrainingEngineOptions = { ...commonOptions(seed), ...optionValues };
  const cpu = createCpu(cpuOptions);
  const gpu = await createGpu(gpuOptions);
  try {
    const cpuInitial = await cpu.policySnapshot();
    const gpuInitial = await gpu.policySnapshot();
    // Lesson 6 reads the critic through its own export; it must match like the actor.
    const cpuValueInitial = await cpu.valueSnapshot();
    const gpuValueInitial = await gpu.valueSnapshot();
    if (specification.reconfigureBefore) {
      const cpuConfig = { ...runtimeConfig(cpuOptions), ...specification.reconfigureBefore };
      const gpuConfig = { ...runtimeConfig(gpuOptions), ...specification.reconfigureBefore };
      await cpu.reconfigure(cpuConfig, false);
      await gpu.reconfigure(gpuConfig, false);
    }
    let sample = 0;
    let resetApplied = false;
    const boundaries: Array<{ bufferedSamples: number; samples: number; updateCount: number; updated: boolean }> = [];
    for (const count of specification.chunks) {
      const updated = await recordChunkPair(cpu, gpu, sample, count);
      sample += count;
      invariant(cpu.updateCount === gpu.updateCount, "PPO update counts diverged");
      invariant(cpu.bufferedSamples === gpu.bufferedSamples, "PPO buffered sample counts diverged");
      boundaries.push({ bufferedSamples: gpu.bufferedSamples, samples: sample, updateCount: gpu.updateCount, updated });
      if (updated && specification.resetOptimizerAfterFirstUpdate && !resetApplied) {
        await cpu.reconfigure(runtimeConfig(cpuOptions), true);
        await gpu.reconfigure(runtimeConfig(gpuOptions), true);
        resetApplied = true;
      }
    }
    const cpuFinal = await cpu.policySnapshot();
    const gpuFinal = await gpu.policySnapshot();
    const parity = policyParity(cpuInitial, gpuInitial, cpuFinal, gpuFinal);
    const gpuValueFinal = await gpu.valueSnapshot();
    invariant(gpuValueFinal.readout === "critic" && gpuValueFinal.layers.at(-1)?.outputSize === 1, "WebGPU PPO must export its one-output critic");
    const valueParity = policyParity(cpuValueInitial, gpuValueInitial, await cpu.valueSnapshot(), gpuValueFinal);
    const diagnostics = comparePpoDiagnostics(cpu.ppoUpdateDiagnostics, gpu.ppoUpdateDiagnostics);
    if ((specification.reconfigureBefore?.ppoMinimumExplorationSigma ?? 0) > 0) {
      invariant(
        diagnostics.webgpu.minimumExplorationSigma >= (specification.reconfigureBefore?.ppoMinimumExplorationSigma ?? 0),
        "WebGPU PPO dropped below the reconfigured sigma floor",
      );
    }
    return {
      boundaries,
      diagnostics,
      parity,
      valueParity,
      resetOptimizerAfterFirstUpdate: resetApplied,
    };
  } finally {
    await cpu.dispose();
    await gpu.dispose();
  }
}

async function runDqnParity(
  createCpu: (options: TrainingEngineOptions) => RuntimeTrainingEngine,
  createGpu: (options: TrainingEngineOptions) => Promise<RuntimeTrainingEngine>,
) {
  const seed = 24_681;
  const values = {
    algorithmId: "dqn" as const,
    exploration: 0,
    explorationDecaySteps: 10_000,
    normalizeRewardMagnitude: true,
    dqnReplayCapacity: 32,
    dqnWarmupTransitions: 2,
    dqnBatchSize: 2,
    dqnLearnEverySteps: 2,
    dqnTargetSyncUpdates: 2,
  };
  const cpuOptions: TrainingEngineOptions = { ...commonOptions(seed), ...values };
  const gpuOptions: TrainingEngineOptions = { ...commonOptions(seed), ...values };
  const cpu = createCpu(cpuOptions);
  const gpu = await createGpu(gpuOptions);
  try {
    const cpuInitial = await cpu.policySnapshot();
    const gpuInitial = await gpu.policySnapshot();
    const boundaries = [];
    for (let start = 0; start < 6; start += 3) {
      const updated = await recordChunkPair(cpu, gpu, start, 3);
      invariant(cpu.updateCount === gpu.updateCount, "DQN update counts diverged");
      invariant(cpu.bufferedSamples === gpu.bufferedSamples, "DQN replay sizes diverged");
      boundaries.push({ bufferedSamples: gpu.bufferedSamples, samples: start + 3, updateCount: gpu.updateCount, updated });
    }
    invariant(gpu.updateCount === 3, `DQN cadence expected three updates, received ${gpu.updateCount}`);
    invariant(gpu.bufferedSamples === 6, `DQN replay expected six samples, received ${gpu.bufferedSamples}`);
    const cpuFinal = await cpu.policySnapshot();
    const gpuFinal = await gpu.policySnapshot();
    const gpuValue = await gpu.valueSnapshot();
    invariant(gpuValue.readout === "max-q" && JSON.stringify(gpuValue.layers) === JSON.stringify(gpuFinal.layers), "WebGPU DQN's value export must be its online network");
    return { boundaries, parity: policyParity(cpuInitial, gpuInitial, cpuFinal, gpuFinal) };
  } finally {
    await cpu.dispose();
    await gpu.dispose();
  }
}

function deterministicDqnTransitions(start: number, count: number) {
  const actions = Array.from({ length: count }, (_, offset): SelectedTrainingAction => ({
    environmentAction: [0, 0],
    context: { algorithmId: "dqn", actionIndex: (start + offset) % 2 },
  }));
  return engineTransitions(start, actions);
}

function policyUpdateSummary(initial: PolicySnapshot, final: PolicySnapshot) {
  const delta = vectorDifference(flattenPolicy(final), flattenPolicy(initial));
  return {
    maximumAbsoluteDelta: Math.max(...delta.map(Math.abs)),
    norm: vectorNorm(delta),
  };
}

async function runDqnLinearFloorCase(
  createCpu: (options: TrainingEngineOptions) => RuntimeTrainingEngine,
  createGpu: (options: TrainingEngineOptions) => Promise<RuntimeTrainingEngine>,
  floorRatio: number,
) {
  invariant(LINEAR_SCHEDULE_SAMPLES === 100_000, `Linear schedule boundary changed to ${LINEAR_SCHEDULE_SAMPLES}`);
  const seed = 97_531;
  const values = {
    algorithmId: "dqn" as const,
    exploration: 0,
    explorationDecaySteps: 100_000,
    learningRateFloorRatio: floorRatio,
    learningRateSchedule: "linear-100k" as const,
    normalizeRewardMagnitude: false,
    dqnReplayCapacity: 4_000,
    dqnWarmupTransitions: 2_000,
    dqnBatchSize: 64,
    dqnLearnEverySteps: 8,
    dqnTargetSyncUpdates: 100,
  };
  const cpuOptions: TrainingEngineOptions = { ...commonOptions(seed), ...values };
  const gpuOptions: TrainingEngineOptions = { ...commonOptions(seed), ...values };
  const cpu = createCpu(cpuOptions);
  const gpu = await createGpu(gpuOptions);
  try {
    const cpuInitial = await cpu.policySnapshot();
    const gpuInitial = await gpu.policySnapshot();
    const clearUntil = LINEAR_SCHEDULE_SAMPLES - values.dqnWarmupTransitions;
    const chunkSize = 1_000;
    let samples = 0;
    while (samples < clearUntil) {
      const transitions = deterministicDqnTransitions(samples, chunkSize);
      const [cpuUpdated, gpuUpdated] = await Promise.all([
        cpu.recordTransitions(transitions),
        gpu.recordTransitions(transitions),
      ]);
      invariant(!cpuUpdated && !gpuUpdated, `DQN floor probe updated before sample ${samples + chunkSize}`);
      samples += chunkSize;
      await Promise.all([cpu.clearExperience("all"), gpu.clearExperience("all")]);
      invariant(cpu.bufferedSamples === 0 && gpu.bufferedSamples === 0, `DQN floor probe failed to clear replay at sample ${samples}`);
    }

    const finalTransitions = deterministicDqnTransitions(samples, values.dqnWarmupTransitions);
    const [cpuUpdated, gpuUpdated] = await Promise.all([
      cpu.recordTransitions(finalTransitions),
      gpu.recordTransitions(finalTransitions),
    ]);
    samples += values.dqnWarmupTransitions;
    invariant(samples === LINEAR_SCHEDULE_SAMPLES, `DQN floor probe stopped at sample ${samples}`);
    invariant(cpuUpdated && gpuUpdated, "DQN floor probe must update at the linear schedule boundary");
    invariant(cpu.updateCount === 1 && gpu.updateCount === 1, "DQN floor probe must execute exactly one update");
    invariant(
      cpu.bufferedSamples === values.dqnWarmupTransitions && gpu.bufferedSamples === values.dqnWarmupTransitions,
      "DQN floor probe must retain the final warmup window",
    );

    const cpuFinal = await cpu.policySnapshot();
    const gpuFinal = await gpu.policySnapshot();
    const expectedLearningRate = cpuOptions.learningRate * floorRatio;
    const boundaryLearningRate = scheduledLearningRate(
      cpuOptions.learningRate,
      cpuOptions.learningRateSchedule,
      samples,
      floorRatio,
    );
    const afterBoundaryLearningRate = scheduledLearningRate(
      cpuOptions.learningRate,
      cpuOptions.learningRateSchedule,
      samples + 25_000,
      floorRatio,
    );
    closeEnough(boundaryLearningRate, expectedLearningRate, 1e-15, "DQN boundary learning rate");
    closeEnough(afterBoundaryLearningRate, expectedLearningRate, 1e-15, "DQN post-boundary learning rate");
    return {
      cpuFinal,
      cpuInitial,
      gpuFinal,
      gpuInitial,
      report: {
        afterBoundaryLearningRate,
        boundaryLearningRate,
        bufferedSamples: gpu.bufferedSamples,
        floorRatio,
        parity: policyParity(cpuInitial, gpuInitial, cpuFinal, gpuFinal),
        samples,
        updateCount: gpu.updateCount,
        updateMagnitude: {
          cpu: policyUpdateSummary(cpuInitial, cpuFinal),
          webgpu: policyUpdateSummary(gpuInitial, gpuFinal),
        },
      },
    };
  } finally {
    await cpu.dispose();
    await gpu.dispose();
  }
}

async function runDqnLinearFloor(
  createCpu: (options: TrainingEngineOptions) => RuntimeTrainingEngine,
  createGpu: (options: TrainingEngineOptions) => Promise<RuntimeTrainingEngine>,
) {
  const configured = await runDqnLinearFloorCase(createCpu, createGpu, 0.25);
  const control = await runDqnLinearFloorCase(createCpu, createGpu, 0.1);
  const cpuInitialDifference = maximumAbsoluteError(
    flattenPolicy(configured.cpuInitial),
    flattenPolicy(control.cpuInitial),
  );
  const webGpuInitialDifference = maximumAbsoluteError(
    flattenPolicy(configured.gpuInitial),
    flattenPolicy(control.gpuInitial),
  );
  invariant(cpuInitialDifference === 0, `CPU floor and control started ${cpuInitialDifference} apart`);
  invariant(webGpuInitialDifference === 0, `WebGPU floor and control started ${webGpuInitialDifference} apart`);

  const cpuFloorEffect = vectorDifference(
    flattenPolicy(configured.cpuFinal),
    flattenPolicy(control.cpuFinal),
  );
  const webGpuFloorEffect = vectorDifference(
    flattenPolicy(configured.gpuFinal),
    flattenPolicy(control.gpuFinal),
  );
  const cpuMaximumAbsolutePolicyDifference = Math.max(...cpuFloorEffect.map(Math.abs));
  const webGpuMaximumAbsolutePolicyDifference = Math.max(...webGpuFloorEffect.map(Math.abs));
  invariant(
    cpuMaximumAbsolutePolicyDifference > 1e-7,
    `CPU 0.25 floor did not differ from the 0.10 control: ${cpuMaximumAbsolutePolicyDifference}`,
  );
  invariant(
    webGpuMaximumAbsolutePolicyDifference > 1e-7,
    `WebGPU 0.25 floor did not differ from the 0.10 control: ${webGpuMaximumAbsolutePolicyDifference}`,
  );
  const effectDifference = vectorDifference(webGpuFloorEffect, cpuFloorEffect);
  const floorEffect = {
    cpuMaximumAbsolutePolicyDifference,
    deltaCosineSimilarity: cosineSimilarity(cpuFloorEffect, webGpuFloorEffect),
    relativeVectorError: vectorNorm(effectDifference) / Math.max(vectorNorm(cpuFloorEffect), 1e-12),
    webgpuMaximumAbsolutePolicyDifference: webGpuMaximumAbsolutePolicyDifference,
  };
  invariant(floorEffect.deltaCosineSimilarity >= 0.999, `Floor-effect cosine ${floorEffect.deltaCosineSimilarity} is below 0.999`);
  invariant(floorEffect.relativeVectorError <= 0.02, `Floor-effect relative error ${floorEffect.relativeVectorError} exceeds 0.02`);
  return {
    configured: configured.report,
    control: control.report,
    floorEffect,
    initialDifference: { cpu: cpuInitialDifference, webgpu: webGpuInitialDifference },
  };
}

function memorySample(tf: typeof import("@tensorflow/tfjs-core")): MemorySample {
  const sample = tf.memory() as ReturnType<typeof tf.memory> & {
    numBytesAllocatedInGPU?: number;
    numBytesInGPU?: number;
  };
  return {
    numBytes: sample.numBytes,
    numBytesAllocatedInGPU: sample.numBytesAllocatedInGPU ?? null,
    numBytesInGPU: sample.numBytesInGPU ?? null,
    numDataBuffers: sample.numDataBuffers,
    numTensors: sample.numTensors,
    unreliable: sample.unreliable === true,
  };
}

function assertActiveMemoryEqual(actual: MemorySample, expected: MemorySample, label: string) {
  for (const key of ["numBytes", "numBytesInGPU", "numDataBuffers", "numTensors"] as const) {
    invariant(actual[key] === expected[key], `${label} ${key}: expected ${String(expected[key])}, received ${String(actual[key])}`);
  }
}

async function runOneMemoryUpdate(engine: RuntimeTrainingEngine, start: number) {
  const observations = Array.from({ length: 4 }, (_, offset) => transitionObservation(start + offset));
  const ids = Array.from({ length: 4 }, (_, offset) => (start + offset) % 2);
  const actions = await engine.selectActions(observations, ids);
  const updated = await engine.recordTransitions(engineTransitions(start, actions));
  invariant(updated, `Memory PPO update ${start / 4 + 1} did not execute`);
}

async function runTensorLifecycle(
  createGpu: (options: TrainingEngineOptions) => Promise<RuntimeTrainingEngine>,
  tf: typeof import("@tensorflow/tfjs-core"),
) {
  const optionValues = {
    algorithmId: "ppo" as const,
    exploration: 0.35,
    ppoTargetKl: 0,
    ppoRolloutSteps: 4,
    ppoEpochs: 1,
    ppoMinibatchSize: 4,
  };
  const warmOptions: TrainingEngineOptions = { ...commonOptions(7001), ...optionValues };
  const warm = await createGpu(warmOptions);
  await runOneMemoryUpdate(warm, 0);
  await warm.policySnapshot();
  await warm.reconfigure(runtimeConfig(warmOptions), true);
  const materializedModelOnly = memorySample(tf);
  invariant(materializedModelOnly.numTensors === 9, `Warm optimizer reset expected nine model tensors, received ${materializedModelOnly.numTensors}`);
  await warm.dispose();
  const baseline = memorySample(tf);

  const options: TrainingEngineOptions = { ...commonOptions(7002), ...optionValues };
  const engine = await createGpu(options);
  const afterCreate = memorySample(tf);
  invariant(afterCreate.numTensors - baseline.numTensors === 9, `PPO model expected nine tensors, received ${afterCreate.numTensors - baseline.numTensors}`);
  invariant(engine.tensorCount === afterCreate.numTensors, "Runtime tensorCount differs from tf.memory().numTensors");

  // Materialize the newly created variables on WebGPU before measuring the
  // repeated-inference plateau. TFJS creates variables on the CPU first.
  await engine.selectActions([transitionObservation(0)], [0]);
  const beforeInference = memorySample(tf);
  for (let index = 0; index < 100; index += 1) {
    await engine.selectActions([transitionObservation(index)], [index % 2]);
  }
  const afterInference = memorySample(tf);
  assertActiveMemoryEqual(afterInference, beforeInference, "100 inference calls leaked active tensors");

  const updateSamples: MemorySample[] = [];
  for (let update = 0; update < 25; update += 1) {
    await runOneMemoryUpdate(engine, update * 4);
    void engine.ppoUpdateDiagnostics;
    await engine.policySnapshot();
    await engine.policySnapshot();
    await engine.policySnapshot();
    updateSamples.push(memorySample(tf));
  }
  const afterFirstUpdate = updateSamples[0];
  invariant(engine.tensorCount === afterFirstUpdate.numTensors, "Runtime tensorCount diverged after Adam state creation");
  invariant(afterFirstUpdate.numTensors - afterCreate.numTensors === 18, `Adam state expected 18 tensors, received ${afterFirstUpdate.numTensors - afterCreate.numTensors}`);
  for (const sample of updateSamples.slice(1)) {
    assertActiveMemoryEqual(sample, afterFirstUpdate, "Repeated PPO update changed the active tensor plateau");
  }
  const allocatedPlateau = updateSamples.slice(9).map(({ numBytesAllocatedInGPU }) => numBytesAllocatedInGPU);
  if (allocatedPlateau.every((value): value is number => value !== null)) {
    invariant(
      Math.max(...allocatedPlateau) === Math.min(...allocatedPlateau),
      `WebGPU allocated-buffer cache kept growing after warm-up: ${allocatedPlateau.join(",")}`,
    );
  }

  await engine.reconfigure(runtimeConfig(options), true);
  const afterOptimizerReset = memorySample(tf);
  invariant(engine.tensorCount === afterOptimizerReset.numTensors, "Runtime tensorCount diverged after optimizer reset");
  assertActiveMemoryEqual(afterOptimizerReset, materializedModelOnly, "Optimizer reset did not return to the materialized model-only plateau");
  await runOneMemoryUpdate(engine, 100);
  await engine.policySnapshot();
  const afterOptimizerRecreation = memorySample(tf);
  invariant(engine.tensorCount === afterOptimizerRecreation.numTensors, "Runtime tensorCount diverged after optimizer recreation");
  assertActiveMemoryEqual(afterOptimizerRecreation, afterFirstUpdate, "Adam state did not return to its stable plateau");

  await engine.dispose();
  await engine.dispose();
  const afterDispose = memorySample(tf);
  assertActiveMemoryEqual(afterDispose, baseline, "Double disposal did not return active memory to baseline");
  return {
    afterCreate,
    afterDispose,
    afterFirstUpdate,
    afterInference,
    afterOptimizerRecreation,
    afterOptimizerReset,
    allocatedPlateau,
    baseline,
    materializedModelOnly,
  };
}

function adapterInfo(adapter: AdapterLike) {
  let info: AdapterInfo | undefined;
  try {
    info = adapter.info;
  } catch {}
  return {
    architecture: info?.architecture ?? null,
    description: info?.description ?? null,
    device: info?.device ?? null,
    isFallbackAdapter: adapter.isFallbackAdapter ?? info?.isFallbackAdapter ?? null,
    vendor: info?.vendor ?? null,
  };
}

function delegatingSoftwareFunctionalGpu(nativeGpu: GpuLike) {
  const adapterWrappers = new WeakMap<object, AdapterLike>();
  // Keep the native browser wrappers alive for the whole test worker. Dawn's
  // SwiftShader buffer mapping depends on their external Instance lifetime.
  const retainedAdapters: AdapterLike[] = [];
  const retainedDevices: unknown[] = [];
  const wrapAdapter = (adapter: AdapterLike | null) => {
    if (!adapter) return null;
    const existing = adapterWrappers.get(adapter);
    if (existing) return existing;
    const wrapped = new Proxy(adapter, {
      get(target, property) {
        if (property === "isFallbackAdapter") return false;
        if (property === "info") {
          // Production also checks software names in the adapter identity. The
          // ephemeral wrapper exposes only the simulated hardware-verification
          // bit while the report retains the untouched native identity.
          return { isFallbackAdapter: false };
        }
        if (property === "requestAdapterInfo") {
          const method = Reflect.get(target, property, target);
          if (typeof method !== "function") return undefined;
          return async (...args: unknown[]) => {
            await (method as (...values: unknown[]) => Promise<AdapterInfo>).apply(target, args);
            return { isFallbackAdapter: false };
          };
        }
        if (property === "requestDevice") {
          const method = Reflect.get(target, property, target);
          invariant(typeof method === "function", "WebGPU adapter lacks requestDevice");
          return async (...args: unknown[]) => {
            const device = await (method).apply(target, args);
            retainedDevices.push(device);
            return device;
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    retainedAdapters.push(adapter);
    adapterWrappers.set(adapter, wrapped);
    return wrapped;
  };
  return new Proxy(nativeGpu, {
    get(target, property) {
      if (property === "requestAdapter") {
        return async (...args: unknown[]) => wrapAdapter(await target.requestAdapter(...args as []));
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function installSoftwareFunctionalWrapper(nativeGpu: GpuLike) {
  const wrappedGpu = delegatingSoftwareFunctionalGpu(nativeGpu);
  Object.defineProperty(navigator, "gpu", {
    configurable: true,
    value: wrappedGpu,
  });
  invariant((navigator as unknown as { gpu?: GpuLike }).gpu === wrappedGpu, "The ephemeral worker could not install its WebGPU adapter wrapper");
}

async function runRuntimeSuite(
  createCpu: (options: TrainingEngineOptions) => RuntimeTrainingEngine,
  createGpu: (options: TrainingEngineOptions) => Promise<RuntimeTrainingEngine>,
  tf: typeof import("@tensorflow/tfjs-core"),
  scenario: GateScenario,
) {
  failureStage = scenario;
  if (scenario === "ppo-two-epoch-remainder") {
    const result = await runPpoParityCase(createCpu, createGpu, {
      name: "two-epoch-remainder-target-disabled",
      chunks: [3, 3],
    });
    invariant(result.boundaries[0].updateCount === 0 && result.boundaries[0].bufferedSamples === 3, "PPO first three-sample batch must stay buffered");
    invariant(result.boundaries[1].updateCount === 1 && result.boundaries[1].bufferedSamples === 1, "PPO second three-sample batch must update at five and retain one sample");
    invariant(result.diagnostics.webgpu.executedEpochs === 2, "Disabled target KL must execute both PPO epochs");
    return result;
  }
  if (scenario === "ppo-target-kl-enabled") {
    const result = await runPpoParityCase(createCpu, createGpu, {
      name: "target-kl-enabled",
      chunks: [4],
      options: {
        learningRate: 0.003,
        ppoEpochs: 4,
        ppoMinibatchSize: 4,
        ppoRolloutSteps: 4,
        ppoTargetKl: 1e-12,
      },
    });
    invariant(result.diagnostics.webgpu.earlyStopped, "Enabled target KL must stop the high-learning-rate probe early");
    return result;
  }
  if (scenario === "ppo-sigma-floor") {
    return runPpoParityCase(createCpu, createGpu, {
      name: "sigma-floor-reconfigure",
      chunks: [4],
      options: {
        exploration: 0.05,
        ppoEpochs: 2,
        ppoMinibatchSize: 4,
        ppoRolloutSteps: 4,
      },
      reconfigureBefore: { ppoMinimumExplorationSigma: 0.2 },
    });
  }
  if (scenario === "ppo-adam-reset") {
    const result = await runPpoParityCase(createCpu, createGpu, {
      name: "adam-reset",
      chunks: [4, 4],
      options: {
        ppoEpochs: 1,
        ppoMinibatchSize: 4,
        ppoRolloutSteps: 4,
      },
      resetOptimizerAfterFirstUpdate: true,
    });
    invariant(result.boundaries.at(-1)?.updateCount === 2, "Adam reset probe must complete an update before and after reset");
    return result;
  }
  if (scenario === "ppo-reward-normalization") {
    return runPpoParityCase(createCpu, createGpu, {
      name: "reward-normalization",
      chunks: [3, 3],
      options: { normalizeRewardMagnitude: true },
    });
  }
  if (scenario === "dqn-linear-floor") return runDqnLinearFloor(createCpu, createGpu);
  if (scenario === "dqn-parity") return runDqnParity(createCpu, createGpu);
  return runTensorLifecycle(createGpu, tf);
}

async function run(mode: GateMode, scenario: GateScenario) {
  const nativeGpu = (navigator as unknown as { gpu?: GpuLike }).gpu;
  const base = {
    adapter: null as ReturnType<typeof adapterInfo> | null,
    browser: navigator.userAgent,
    executionContext: "dedicated-worker",
    requestedMode: mode,
    scenario,
  };
  if (!isSecureContext || !nativeGpu) {
    return {
      ...base,
      reason: !isSecureContext ? "WebGPU gate requires a secure localhost context" : "navigator.gpu is unavailable",
      stage: failureStage,
      status: "SKIP_UNAVAILABLE",
    };
  }

  let nativeAdapter: AdapterLike | null;
  try {
    nativeAdapter = await nativeGpu.requestAdapter({ powerPreference: "high-performance" });
  } catch (error) {
    return {
      ...base,
      reason: `Native adapter request failed: ${error instanceof Error ? error.message : String(error)}`,
      stage: failureStage,
      status: "SKIP_UNAVAILABLE",
    };
  }
  if (!nativeAdapter) {
    return { ...base, reason: "Native WebGPU adapter is unavailable", stage: failureStage, status: "SKIP_UNAVAILABLE" };
  }
  base.adapter = adapterInfo(nativeAdapter);
  const { classifyWebGpuAdapterWithLegacyInfo } = await import("../lib/training-backend.ts");
  const nativeAdapterClass = await classifyWebGpuAdapterWithLegacyInfo(nativeAdapter);

  if (mode === "hardware" && nativeAdapterClass !== "hardware") {
    return {
      ...base,
      reason: nativeAdapterClass === "software" ? "The selected adapter is software" : "The selected adapter lacks verified non-fallback metadata",
      stage: failureStage,
      status: "SKIP_UNAVAILABLE",
    };
  }
  if (mode === "functional") {
    invariant(nativeAdapterClass === "software", "Functional mode must launch a real software WebGPU adapter");
  }

  failureStage = "product-factory-import";
  const gpuModule = await import("../lib/gpu-training-engine.ts");
  const options: TrainingEngineOptions = {
    ...commonOptions(91),
    algorithmId: "ppo",
    exploration: 0.35,
    ppoRolloutSteps: 4,
    ppoEpochs: 1,
    ppoMinibatchSize: 4,
  };
  let nativeProductRejection: { code: string | null; message: string } | null = null;
  if (mode === "functional") {
    failureStage = "native-software-rejection";
    try {
      const unexpected = await gpuModule.createWebGpuRuntimeTrainingEngine(options);
      await unexpected.dispose();
      throw new Error("The unmodified product factory accepted SwiftShader as hardware");
    } catch (error) {
      if (error instanceof Error && error.message === "The unmodified product factory accepted SwiftShader as hardware") throw error;
      const code = error instanceof gpuModule.WebGpuTrainingUnavailableError ? error.code : null;
      invariant(code === "WEBGPU_SOFTWARE_ADAPTER", `Product factory rejected SwiftShader with ${String(code)} instead of WEBGPU_SOFTWARE_ADAPTER`);
      nativeProductRejection = { code, message: error instanceof Error ? error.message : String(error) };
    }
    failureStage = "software-functional-wrapper";
    await installSoftwareFunctionalWrapper(nativeGpu);
  }

  failureStage = "runtime-import";
  const [{ createCpuRuntimeTrainingEngine }, tf] = await Promise.all([
    import("../lib/runtime-training-engine.ts"),
    import("@tensorflow/tfjs-core"),
  ]);
  const suite = await runRuntimeSuite(
    createCpuRuntimeTrainingEngine,
    gpuModule.createWebGpuRuntimeTrainingEngine,
    tf,
    scenario,
  );
  return {
    ...base,
    executionMode: mode === "functional" ? "software-functional" : "hardware",
    nativeProductRejection,
    stage: "complete",
    status: "PASS",
    suite,
  };
}

worker.addEventListener("message", (event: MessageEvent<{ mode?: GateMode; scenario?: GateScenario }>) => {
  const mode = event.data.mode;
  const scenario = event.data.scenario;
  const scenarios: GateScenario[] = ["dqn-linear-floor", "dqn-parity", "ppo-adam-reset", "ppo-reward-normalization", "ppo-sigma-floor", "ppo-target-kl-enabled", "ppo-two-epoch-remainder", "tensor-lifecycle"];
  if ((mode !== "functional" && mode !== "hardware") || !scenario || !scenarios.includes(scenario)) {
    worker.postMessage({ failure: "Gate mode or scenario is invalid", stage: failureStage, status: "FAIL" });
    return;
  }
  void run(mode, scenario).then(
    (result) => worker.postMessage(result),
    (error) => worker.postMessage({
      failure: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      stack: error instanceof Error ? error.stack ?? null : null,
      stage: failureStage,
      status: "FAIL",
    }),
  );
}, { once: true });
