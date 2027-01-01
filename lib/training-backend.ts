import type { TrainingBackendPreference, TrainingRuntimeBackend } from "./types.ts";

export type WebGpuAdapterDescriptor = {
  isFallbackAdapter?: boolean;
  info?: {
    architecture?: string;
    description?: string;
    device?: string;
    isFallbackAdapter?: boolean;
    vendor?: string;
  };
  requestAdapterInfo?(): Promise<WebGpuAdapterDescriptor["info"]>;
};

export type WebGpuAdapterClass = "hardware" | "software" | "unverified";

function adapterDetails(adapter: WebGpuAdapterDescriptor) {
  try {
    return adapter.info;
  } catch {
    return undefined;
  }
}

export function classifyWebGpuAdapter(adapter: WebGpuAdapterDescriptor): WebGpuAdapterClass {
  const info = adapterDetails(adapter);
  const identity = [
    info?.architecture,
    info?.description,
    info?.device,
    info?.vendor,
  ].filter(Boolean).join(" ").toLowerCase();
  const softwareMarkers = [
    "swiftshader",
    "software",
    "llvmpipe",
    "lavapipe",
    "microsoft basic render",
    "warp adapter",
  ];
  if (
    adapter.isFallbackAdapter === true
    || info?.isFallbackAdapter === true
    || softwareMarkers.some((marker) => identity.includes(marker))
  ) return "software";
  if (
    adapter.isFallbackAdapter === false
    || info?.isFallbackAdapter === false
  ) return "hardware";
  return "unverified";
}

export async function classifyWebGpuAdapterWithLegacyInfo(
  adapter: WebGpuAdapterDescriptor,
): Promise<WebGpuAdapterClass> {
  const direct = classifyWebGpuAdapter(adapter);
  if (direct !== "unverified" || typeof adapter.requestAdapterInfo !== "function") return direct;
  try {
    const info = await adapter.requestAdapterInfo();
    return classifyWebGpuAdapter({ isFallbackAdapter: adapter.isFallbackAdapter, info });
  } catch {
    return "unverified";
  }
}

export function isSoftwareWebGpuAdapter(adapter: WebGpuAdapterDescriptor) {
  return classifyWebGpuAdapter(adapter) === "software";
}

export function autoTrainingBackend(
  cpuMillisecondsPerBatch: number,
  gpuMillisecondsPerBatch: number,
): TrainingRuntimeBackend {
  if (!Number.isFinite(cpuMillisecondsPerBatch) || cpuMillisecondsPerBatch < 0) {
    throw new Error("CPU benchmark must be a finite non-negative duration");
  }
  if (!Number.isFinite(gpuMillisecondsPerBatch) || gpuMillisecondsPerBatch < 0) {
    throw new Error("GPU benchmark must be a finite non-negative duration");
  }
  return gpuMillisecondsPerBatch < cpuMillisecondsPerBatch ? "webgpu" : "js-cpu";
}

export function backendBenchmarkPlan(trainableParameterCount: number) {
  if (!Number.isFinite(trainableParameterCount) || trainableParameterCount < 0) {
    throw new Error("Parameter count must be finite and non-negative");
  }
  return {
    warmupBatches: trainableParameterCount >= 500_000 ? 1 : 3,
    benchmarkBatches: trainableParameterCount >= 1_000_000
      ? 2
      : trainableParameterCount >= 250_000 ? 4 : 8,
  };
}

export function requiresHardwareGpu(preference: TrainingBackendPreference) {
  return preference === "webgpu";
}
