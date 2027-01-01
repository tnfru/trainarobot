import { createTrainingEngine } from "./cpu-training-engine.ts";
import type { EngineTransition, SelectedTrainingAction, TrainingEngineOptions, TrainingEngineRuntimeConfig } from "./training-engine.ts";
import type { PolicyExportMetadata, PpoUpdateDiagnostics, TrainingRuntimeBackend } from "./types.ts";
import type { PolicySnapshot, ValueSnapshot } from "./policy-snapshot.ts";

export type MaybePromise<T> = T | Promise<T>;

export type RuntimeTrainingEngine = {
  readonly backend: TrainingRuntimeBackend;
  readonly updateCount: number;
  readonly bufferedSamples: number;
  readonly tensorCount: number;
  readonly ppoUpdateDiagnostics: PpoUpdateDiagnostics | null;
  selectActions(observations: readonly number[][], environmentIds: readonly number[]): MaybePromise<SelectedTrainingAction[]>;
  recordTransitions(transitions: readonly EngineTransition[]): MaybePromise<boolean>;
  reconfigure(options: TrainingEngineRuntimeConfig, resetOptimizer: boolean): MaybePromise<void>;
  clearExperience(scope: "collector" | "all"): MaybePromise<void>;
  resetRewardNormalization(): MaybePromise<void>;
  metadata(): PolicyExportMetadata;
  policySnapshot(): MaybePromise<PolicySnapshot>;
  /** Lesson 6's value map; never part of a leaderboard artifact. */
  valueSnapshot(): MaybePromise<ValueSnapshot>;
  /** Deterministic CPU-only state fingerprint used by worker regression tests. */
  policyStateFingerprint?(): string;
  dispose(): MaybePromise<void>;
};

function fingerprintNumbers(values: readonly Float64Array[]) {
  let hash = 2166136261;
  const mix = (value: number) => {
    hash ^= value;
    hash = Math.imul(hash, 16777619) >>> 0;
  };
  const bytes = new Uint8Array(new ArrayBuffer(8));
  const view = new DataView(bytes.buffer);
  for (const vector of values) {
    for (const value of vector) {
      view.setFloat64(0, value);
      for (const byte of bytes) mix(byte);
    }
  }
  return hash.toString(16).padStart(8, "0");
}

export function createCpuRuntimeTrainingEngine(options: TrainingEngineOptions): RuntimeTrainingEngine {
  const engine = createTrainingEngine(options);
  return {
    backend: "js-cpu",
    get updateCount() {
      return engine.updateCount;
    },
    get bufferedSamples() {
      return engine.bufferedSamples;
    },
    get tensorCount() {
      return 0;
    },
    get ppoUpdateDiagnostics() {
      return engine.ppoUpdateDiagnostics;
    },
    selectActions(observations, environmentIds) {
      return observations.map((observation, index) => engine.selectAction(observation, environmentIds[index]));
    },
    recordTransitions(transitions) {
      let updated = false;
      for (const transition of transitions) updated = engine.recordTransition(transition) || updated;
      return updated;
    },
    reconfigure(options, resetOptimizer) {
      engine.reconfigure(options, resetOptimizer);
    },
    clearExperience(scope) {
      engine.clearExperience(scope);
    },
    resetRewardNormalization() {
      engine.resetRewardNormalization();
    },
    metadata() {
      return engine.metadata();
    },
    policySnapshot() {
      return engine.policySnapshot();
    },
    valueSnapshot() {
      return engine.valueSnapshot();
    },
    policyStateFingerprint() {
      const diagnostics = engine.diagnostics();
      return fingerprintNumbers([
        ...diagnostics.policyParameters,
        ...diagnostics.optimizerStates.flatMap((state) => [...state.firstMoments, ...state.secondMoments]),
      ]);
    },
    dispose() {},
  };
}
