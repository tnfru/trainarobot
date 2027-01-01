import { errorMessage } from "../lib/error-message";
import type { RuntimeTrainingEngine } from "../lib/runtime-training-engine";
import { autoTrainingBackend, backendBenchmarkPlan } from "../lib/training-backend";
import type { TrainingEngineOptions } from "../lib/training-engine";
import type { TrainingBackendPreference } from "../lib/types";
import { readWebGpuCapabilitySnapshot, webGpuEntryPointFailure } from "../lib/webgpu-capability";

type BackendSelection = {
  /** The engine to train with: a new WebGPU engine, or the given CPU engine. */
  engine: RuntimeTrainingEngine;
  /** What the interface says about the choice; null when a requested GPU simply runs. */
  note: string | null;
};

async function createGpuEngine(options: TrainingEngineOptions) {
  let createWebGpuRuntimeTrainingEngine: typeof import("../lib/gpu-training-engine")["createWebGpuRuntimeTrainingEngine"];
  try {
    // TensorFlow.js is large, so it loads only when a GPU is wanted.
    ({ createWebGpuRuntimeTrainingEngine } = await import("../lib/gpu-training-engine"));
  } catch (error) {
    throw new Error(
      `TensorFlow.js WebGPU module failed to load in the dedicated training worker (${errorMessage(error)}). Auto safely uses JS CPU.`,
      { cause: error },
    );
  }
  return createWebGpuRuntimeTrainingEngine(options);
}

async function averageInferenceMilliseconds(engine: RuntimeTrainingEngine, observationWidth: number, environmentCount: number) {
  const observations = Array.from({ length: environmentCount }, () => new Array<number>(observationWidth).fill(0));
  const environmentIds = observations.map((_, index) => index);
  const metadata = engine.metadata();
  const { warmupBatches, benchmarkBatches } = backendBenchmarkPlan(
    metadata.trainableParameterCount + metadata.auxiliaryParameterCount,
  );
  for (let index = 0; index < warmupBatches; index += 1) {
    await engine.selectActions(observations, environmentIds);
  }
  const startedAt = performance.now();
  for (let index = 0; index < benchmarkBatches; index += 1) {
    await engine.selectActions(observations, environmentIds);
  }
  return (performance.now() - startedAt) / benchmarkBatches;
}

/** Tries WebGPU for a fresh policy. `auto` keeps it only when it answers faster than the CPU. */
export async function selectComputeBackend(
  preference: TrainingBackendPreference,
  cpuEngine: RuntimeTrainingEngine,
  options: TrainingEngineOptions,
  environmentCount: number,
): Promise<BackendSelection> {
  const entryPointFailure = webGpuEntryPointFailure(readWebGpuCapabilitySnapshot("dedicated-worker"));
  if (entryPointFailure) return { engine: cpuEngine, note: `JS CPU ACTIVE · ${entryPointFailure}` };
  let gpuEngine: RuntimeTrainingEngine | null = null;
  try {
    gpuEngine = await createGpuEngine(options);
    if (preference !== "auto") return { engine: gpuEngine, note: null };
    const cpuMilliseconds = await averageInferenceMilliseconds(cpuEngine, options.observationSize, environmentCount);
    const gpuMilliseconds = await averageInferenceMilliseconds(gpuEngine, options.observationSize, environmentCount);
    const benchmark = `CPU ${cpuMilliseconds.toFixed(2)} ms/batch · GPU ${gpuMilliseconds.toFixed(2)} ms/batch`;
    if (autoTrainingBackend(cpuMilliseconds, gpuMilliseconds) === "webgpu") {
      return { engine: gpuEngine, note: `AUTO SELECTED HARDWARE GPU · ${benchmark}` };
    }
    await gpuEngine.dispose();
    return { engine: cpuEngine, note: `AUTO SELECTED JS CPU · ${benchmark}` };
  } catch (error) {
    await gpuEngine?.dispose();
    return { engine: cpuEngine, note: `JS CPU ACTIVE · ${errorMessage(error)}` };
  }
}
