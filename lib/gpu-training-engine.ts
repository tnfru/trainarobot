import { DqnWebGpuEngine } from "./dqn-webgpu-engine.ts";
import { PpoWebGpuEngine } from "./ppo-webgpu-engine.ts";
import type { RuntimeTrainingEngine } from "./runtime-training-engine.ts";
import type { TrainingEngineOptions } from "./training-engine.ts";
import { ensureWebGpuTrainingBackend } from "./webgpu-backend.ts";

export { WebGpuTrainingUnavailableError } from "./webgpu-backend.ts";

export async function createWebGpuRuntimeTrainingEngine(
  options: TrainingEngineOptions,
): Promise<RuntimeTrainingEngine> {
  await ensureWebGpuTrainingBackend();
  if (options.algorithmId === "ppo") return new PpoWebGpuEngine(options);
  if (options.algorithmId === "dqn") return new DqnWebGpuEngine(options);
  throw new Error(`Unsupported WebGPU training algorithm: ${String(options.algorithmId)}`);
}
