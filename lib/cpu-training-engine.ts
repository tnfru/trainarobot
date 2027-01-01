import type { AlgorithmId } from "./algorithms.ts";
import { DqnCpuEngine } from "./dqn-cpu-engine.ts";
import { PpoCpuEngine } from "./ppo-cpu-engine.ts";
import type { TrainingEngine, TrainingEngineOptions } from "./training-engine.ts";

const TRAINING_ENGINE_FACTORIES = {
  ppo: (options) => new PpoCpuEngine(options),
  dqn: (options) => new DqnCpuEngine(options),
} satisfies Record<AlgorithmId, (options: TrainingEngineOptions) => TrainingEngine>;

export function createTrainingEngine(options: TrainingEngineOptions): TrainingEngine {
  return TRAINING_ENGINE_FACTORIES[options.algorithmId](options);
}
