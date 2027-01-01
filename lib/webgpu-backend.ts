import * as tf from "@tensorflow/tfjs-core";
// Both imports register themselves with TensorFlow.js: the gradients and the WebGPU backend.
import "@tensorflow/tfjs-core/dist/register_all_gradients.js";
import "@tensorflow/tfjs-backend-webgpu";

import {
  classifyWebGpuAdapterWithLegacyInfo,
  type WebGpuAdapterDescriptor,
} from "./training-backend.ts";
import {
  readWebGpuCapabilitySnapshot,
  webGpuAdapterRequestFailureReason,
  webGpuAdapterUnavailableReason,
  webGpuEntryPointFailure,
} from "./webgpu-capability.ts";

export class WebGpuTrainingUnavailableError extends Error {
  readonly code: WebGpuTrainingFailureCode;

  constructor(code: WebGpuTrainingFailureCode, reason: string, options?: ErrorOptions) {
    super(`WebGPU training is unavailable: ${reason}`, options);
    this.name = "WebGpuTrainingUnavailableError";
    this.code = code;
  }
}

export type WebGpuTrainingFailureCode =
  | "WEBGPU_API_UNAVAILABLE"
  | "WEBGPU_ADAPTER_REQUEST_FAILED"
  | "WEBGPU_ADAPTER_UNAVAILABLE"
  | "WEBGPU_SOFTWARE_ADAPTER"
  | "WEBGPU_ADAPTER_UNVERIFIED"
  | "WEBGPU_TFJS_INITIALIZATION_FAILED"
  | "WEBGPU_TRAINING_PROBE_FAILED";
let webGpuProbe: Promise<void> | null = null;

async function verifyWebGpuTrainingBackend() {
  type WebGpuCapability = {
    requestAdapter(options?: { powerPreference?: "low-power" | "high-performance" }): Promise<WebGpuAdapterDescriptor | null>;
  };
  const capability = readWebGpuCapabilitySnapshot("dedicated-worker");
  const entryPointFailure = webGpuEntryPointFailure(capability);
  const browserNavigator = globalThis.navigator as (Navigator & { gpu?: WebGpuCapability }) | undefined;
  if (entryPointFailure || !browserNavigator?.gpu) {
    throw new WebGpuTrainingUnavailableError(
      "WEBGPU_API_UNAVAILABLE",
      entryPointFailure ?? "navigator.gpu is missing from the dedicated training worker.",
    );
  }

  const gpu = browserNavigator.gpu as unknown as WebGpuCapability;
  let adapter: WebGpuAdapterDescriptor | null;
  try {
    adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
  } catch (error) {
    throw new WebGpuTrainingUnavailableError(
      "WEBGPU_ADAPTER_REQUEST_FAILED",
      webGpuAdapterRequestFailureReason(capability, error),
      { cause: error },
    );
  }
  if (!adapter) {
    throw new WebGpuTrainingUnavailableError(
      "WEBGPU_ADAPTER_UNAVAILABLE",
      webGpuAdapterUnavailableReason(capability),
    );
  }
  const adapterClass = await classifyWebGpuAdapterWithLegacyInfo(adapter);
  if (adapterClass === "software") {
    throw new WebGpuTrainingUnavailableError(
      "WEBGPU_SOFTWARE_ADAPTER",
      "the browser selected a software fallback adapter such as SwiftShader. Train a Robot will report and use JS CPU instead of presenting software rendering as hardware GPU.",
    );
  }
  if (adapterClass === "unverified") {
    throw new WebGpuTrainingUnavailableError(
      "WEBGPU_ADAPTER_UNVERIFIED",
      "the browser did not expose fallback-adapter metadata, so Train a Robot cannot verify that this is hardware WebGPU. Auto safely uses JS CPU.",
    );
  }

  try {
    const activated = await tf.setBackend("webgpu");
    if (!activated) throw new Error("TensorFlow.js rejected the webgpu backend");
    await tf.ready();
    if (tf.getBackend() !== "webgpu") {
      throw new Error(`TensorFlow.js activated ${tf.getBackend() || "no backend"} instead of webgpu`);
    }
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new WebGpuTrainingUnavailableError(
      "WEBGPU_TFJS_INITIALIZATION_FAILED",
      `the hardware adapter passed verification, but TensorFlow.js 4.22 could not initialize its WebGPU backend (${reason}). Auto safely uses JS CPU.`,
      { cause: error },
    );
  }

  try {
    const probeVariable = tf.tidy(() => tf.variable(tf.scalar(2)));
    const optimizer = tf.train.sgd(0.1);
    let cost: tf.Scalar | null = null;
    try {
      cost = optimizer.minimize(() => tf.square(probeVariable), true, [probeVariable]);
      if (!cost) throw new Error("the training probe returned no loss tensor");
      const [lossValues, trainedValues] = await Promise.all([cost.data(), probeVariable.data()]);
      const loss = lossValues[0];
      const trainedValue = trainedValues[0];
      if (!Number.isFinite(loss) || !Number.isFinite(trainedValue) || trainedValue >= 2) {
        throw new Error(`the training probe produced invalid values (loss=${loss}, value=${trainedValue})`);
      }
    } finally {
      cost?.dispose();
      optimizer.dispose();
      probeVariable.dispose();
    }
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new WebGpuTrainingUnavailableError(
      "WEBGPU_TRAINING_PROBE_FAILED",
      `TensorFlow.js initialized WebGPU, but the real optimizer step failed (${reason}). No GPU backend will be reported until this training probe succeeds.`,
      { cause: error },
    );
  }
}

/** Resolves once a real optimizer step ran on a hardware GPU; rejects with the reason otherwise. */
export async function ensureWebGpuTrainingBackend() {
  if (webGpuProbe && tf.getBackend() !== "webgpu") webGpuProbe = null;
  webGpuProbe ??= verifyWebGpuTrainingBackend().catch((error) => {
    webGpuProbe = null;
    throw error;
  });
  await webGpuProbe;
}
