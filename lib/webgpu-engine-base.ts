import * as tf from "@tensorflow/tfjs-core";

import type { AlgorithmId } from "./algorithms.ts";
import type { PolicySnapshot, ValueSnapshot } from "./policy-snapshot.ts";
import type { RuntimeTrainingEngine } from "./runtime-training-engine.ts";
import {
  policyMetadataForOptions,
  type EngineTransition,
  type SelectedTrainingAction,
  type TrainingEngineOptions,
  type TrainingEngineRuntimeConfig,
} from "./training-engine.ts";
import type { PolicyExportMetadata, PpoUpdateDiagnostics } from "./types.ts";

export function assertFiniteVector(values: readonly number[], width: number, label: string) {
  if (values.length !== width || values.some((value) => !Number.isFinite(value))) {
    throw new Error(`${label} must contain exactly ${width} finite values`);
  }
}

export abstract class BaseWebGpuTrainingEngine implements RuntimeTrainingEngine {
  abstract readonly algorithmId: AlgorithmId;
  readonly backend = "webgpu" as const;
  protected readonly observationSize: number;
  protected readonly policyMetadata: PolicyExportMetadata;
  protected disposed = false;
  protected updates = 0;
  protected environmentSteps = 0;

  constructor(options: TrainingEngineOptions) {
    if (!Number.isInteger(options.observationSize) || options.observationSize <= 0) {
      throw new Error("Training observations need a positive integer width");
    }
    this.observationSize = options.observationSize;
    this.policyMetadata = policyMetadataForOptions(options);
  }

  get updateCount() {
    return this.updates;
  }

  get tensorCount() {
    return tf.memory().numTensors;
  }

  abstract get bufferedSamples(): number;
  abstract get ppoUpdateDiagnostics(): PpoUpdateDiagnostics | null;
  abstract selectActions(
    observations: readonly number[][],
    environmentIds: readonly number[],
  ): Promise<SelectedTrainingAction[]>;
  abstract recordTransitions(transitions: readonly EngineTransition[]): Promise<boolean>;
  abstract reconfigure(options: TrainingEngineRuntimeConfig, resetOptimizer: boolean): void | Promise<void>;
  abstract clearExperience(scope: "collector" | "all"): void;
  abstract resetRewardNormalization(): void;
  abstract policySnapshot(): Promise<PolicySnapshot>;
  abstract valueSnapshot(): Promise<ValueSnapshot>;
  abstract dispose(): void;

  metadata() {
    return this.policyMetadata;
  }

  protected assertActive() {
    if (this.disposed) throw new Error("Cannot use a disposed WebGPU training engine");
    if (tf.getBackend() !== "webgpu") {
      throw new Error(`WebGPU training engine lost its backend (active backend: ${tf.getBackend() || "none"})`);
    }
  }

  protected validateObservationBatch(
    observations: readonly number[][],
    environmentIds: readonly number[],
  ) {
    this.assertActive();
    if (observations.length !== environmentIds.length) {
      throw new Error("Each observation needs one environment id");
    }
    observations.forEach((observation) => {
      assertFiniteVector(observation, this.observationSize, "Training observation");
    });
  }
}
