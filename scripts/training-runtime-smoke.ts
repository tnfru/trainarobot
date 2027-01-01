import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { networkParameterCounts } from "../lib/algorithms.ts";
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import {
  beginComputeBackendInitialization,
  completeComputeBackendInitialization,
  computeBackendErrorDetail,
  createComputeBackendSelection,
  dismissComputeBackendError,
  failComputeBackendInitialization,
  observeActiveComputeBackend,
  selectComputeBackendPreference,
  shouldInitializeComputeBackend,
} from "../lib/compute-backend-selection.ts";
import {
  autoTrainingBackend,
  backendBenchmarkPlan,
  classifyWebGpuAdapter,
  classifyWebGpuAdapterWithLegacyInfo,
  isSoftwareWebGpuAdapter,
  requiresHardwareGpu,
} from "../lib/training-backend.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import { ppoUpdateMetricsFromLogProbabilities, shouldStopRemainingPpoEpochs } from "../lib/ppo.ts";
import type { TrainingEngineOptions } from "../lib/training-engine.ts";
import {
  classifyTrainingConfigTransition,
  DEFAULT_PPO_EPOCHS,
  DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
} from "../lib/training-parameters.ts";
import type { PpoUpdateDiagnostics } from "../lib/types.ts";
import {
  webGpuAdapterRequestFailureReason,
  webGpuAdapterUnavailableReason,
  webGpuEntryPointFailure,
  type WebGpuCapabilitySnapshot,
} from "../lib/webgpu-capability.ts";
import { labPageSource } from "./lab-page-source.ts";

assert.equal(autoTrainingBackend(2, 1), "webgpu");
assert.equal(autoTrainingBackend(1, 1), "js-cpu");
assert.equal(autoTrainingBackend(1, 2), "js-cpu");
assert.throws(() => autoTrainingBackend(Number.NaN, 1), /CPU benchmark/);
assert.throws(() => autoTrainingBackend(1, Number.POSITIVE_INFINITY), /GPU benchmark/);

assert.deepEqual(backendBenchmarkPlan(17_000), { warmupBatches: 3, benchmarkBatches: 8 });
assert.deepEqual(backendBenchmarkPlan(500_000), { warmupBatches: 1, benchmarkBatches: 4 });
assert.deepEqual(backendBenchmarkPlan(1_000_000), { warmupBatches: 1, benchmarkBatches: 2 });

assert.equal(isSoftwareWebGpuAdapter({ isFallbackAdapter: true }), true);
assert.equal(isSoftwareWebGpuAdapter({ info: { architecture: "SwiftShader" } }), true);
assert.equal(isSoftwareWebGpuAdapter({ info: { description: "Software Rasterizer" } }), true);
assert.equal(isSoftwareWebGpuAdapter({ info: { vendor: "NVIDIA", architecture: "Ada" } }), false);
assert.equal(classifyWebGpuAdapter({ info: { isFallbackAdapter: true } }), "software");
assert.equal(classifyWebGpuAdapter({ info: { architecture: "llvmpipe" } }), "software");
assert.equal(classifyWebGpuAdapter({ info: { architecture: "lavapipe" } }), "software");
assert.equal(classifyWebGpuAdapter({ info: { description: "Microsoft Basic Render Driver" } }), "software");
assert.equal(classifyWebGpuAdapter({ info: { isFallbackAdapter: false } }), "hardware");
assert.equal(classifyWebGpuAdapter({ isFallbackAdapter: false }), "hardware");
assert.equal(classifyWebGpuAdapter({ info: { vendor: "NVIDIA", architecture: "Ada" } }), "unverified");
assert.equal(classifyWebGpuAdapter({}), "unverified");
assert.equal(classifyWebGpuAdapter(Object.defineProperty({}, "info", {
  get() {
    throw new Error("adapter info blocked");
  },
})), "unverified");
assert.equal(await classifyWebGpuAdapterWithLegacyInfo({
  requestAdapterInfo: async () => ({ isFallbackAdapter: false, vendor: "amd" }),
}), "hardware");
assert.equal(await classifyWebGpuAdapterWithLegacyInfo({
  requestAdapterInfo: async () => ({ isFallbackAdapter: true, architecture: "SwiftShader" }),
}), "software");
assert.equal(await classifyWebGpuAdapterWithLegacyInfo({
  requestAdapterInfo: async () => {
    throw new Error("adapter info denied");
  },
}), "unverified");
assert.equal(requiresHardwareGpu("webgpu"), true);
assert.equal(requiresHardwareGpu("auto"), false);
assert.equal(requiresHardwareGpu("cpu"), false);

const capability = (
  values: Partial<WebGpuCapabilitySnapshot> = {},
): WebGpuCapabilitySnapshot => ({
  secureContext: true,
  hasGpuEntryPoint: false,
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/152.0",
  platform: "Linux x86_64",
  executionContext: "dedicated-worker",
  ...values,
});

assert.match(
  webGpuEntryPointFailure(capability({ secureContext: false })) ?? "",
  /HTTPS or localhost/,
);
const firefoxLinuxFailure = webGpuEntryPointFailure(capability()) ?? "";
assert.match(firefoxLinuxFailure, /Firefox 152 on Linux/);
assert.match(firefoxLinuxFailure, /Windows 142\+/);
assert.match(firefoxLinuxFailure, /Apple-silicon macOS 147\+/);
assert.match(firefoxLinuxFailure, /Linux and other platforms require Firefox Nightly/);

const firefoxOldWindowsFailure = webGpuEntryPointFailure(capability({
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:141.0) Gecko/20100101 Firefox/141.0",
  platform: "Win32",
})) ?? "";
assert.match(firefoxOldWindowsFailure, /too old/);
assert.match(firefoxOldWindowsFailure, /Firefox 142 or newer/);

const firefoxWindowsFailure = webGpuEntryPointFailure(capability({
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0",
  platform: "Win32",
})) ?? "";
assert.match(firefoxWindowsFailure, /about:support → Graphics/);
assert.match(firefoxWindowsFailure, /driver block/);

const firefoxMacFailure = webGpuEntryPointFailure(capability({
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:152.0) Gecko/20100101 Firefox/152.0",
  platform: "MacIntel",
})) ?? "";
assert.match(firefoxMacFailure, /Apple silicon/);
assert.match(firefoxMacFailure, /Intel macOS requires Firefox Nightly/);

const chromiumFailure = webGpuEntryPointFailure(capability({
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/152.0.0.0 Safari/537.36",
})) ?? "";
assert.match(chromiumFailure, /Chromium 152/);
assert.doesNotMatch(chromiumFailure, /Firefox Release/);
assert.equal(webGpuEntryPointFailure(capability({ hasGpuEntryPoint: true })), null);
assert.match(webGpuAdapterUnavailableReason(capability()), /returned no GPU adapter/);
assert.match(webGpuAdapterUnavailableReason(capability()), /about:support → Graphics/);
const chromiumLinuxAdapterFailure = webGpuAdapterUnavailableReason(capability({
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/149.0.0.0 Safari/537.36",
}));
assert.match(chromiumLinuxAdapterFailure, /Chromium 149 on Linux/);
assert.match(chromiumLinuxAdapterFailure, /native Wayland/);
assert.match(chromiumLinuxAdapterFailure, /--ozone-platform=wayland/);
assert.match(
  webGpuAdapterRequestFailureReason(capability(), new DOMException("blocked", "OperationError")),
  /OperationError: blocked/,
);

let computeSelection = createComputeBackendSelection("auto", "js-cpu");
computeSelection = selectComputeBackendPreference(computeSelection, "webgpu");
assert.equal(computeSelection.preference, "webgpu");
assert.equal(computeSelection.phase, "staged");

// A delayed worker-ready result for the previous Auto preference must never
// reset a newer explicit GPU selection.
const delayedAutoResult = Promise.resolve({ preference: "auto" as const, backend: "js-cpu" as const });
const autoResult = await delayedAutoResult;
computeSelection = completeComputeBackendInitialization(
  computeSelection,
  autoResult.preference,
  autoResult.backend,
);
assert.equal(computeSelection.preference, "webgpu");
assert.equal(computeSelection.phase, "staged");

computeSelection = beginComputeBackendInitialization(computeSelection, "webgpu");
assert.equal(computeSelection.phase, "initializing");
const successfulGpuResult = await Promise.resolve({ preference: "webgpu" as const, backend: "webgpu" as const });
computeSelection = completeComputeBackendInitialization(
  computeSelection,
  successfulGpuResult.preference,
  successfulGpuResult.backend,
);
assert.deepEqual(computeSelection, {
  preference: "webgpu",
  activeBackend: "webgpu",
  phase: "active",
  error: null,
});

let failedGpuSelection = beginComputeBackendInitialization(
  selectComputeBackendPreference(createComputeBackendSelection("auto", "js-cpu"), "webgpu"),
  "webgpu",
);
failedGpuSelection = failComputeBackendInitialization(
  failedGpuSelection,
  "webgpu",
  "js-cpu",
  "Chromium returned no GPU adapter. Check chrome://gpu and hardware acceleration.",
);
assert.equal(failedGpuSelection.preference, "webgpu");
assert.equal(failedGpuSelection.activeBackend, "js-cpu");
assert.equal(failedGpuSelection.phase, "error");
assert.match(failedGpuSelection.error ?? "", /chrome:\/\/gpu/);
assert.equal(
  computeBackendErrorDetail("JS CPU ACTIVE · Chromium returned no GPU adapter."),
  "Chromium returned no GPU adapter.",
);
assert.equal(
  computeBackendErrorDetail("Unrelated runtime failure"),
  "Unrelated runtime failure",
);

const persistentGpuFailure = observeActiveComputeBackend(failedGpuSelection, "js-cpu");
assert.equal(persistentGpuFailure.error, failedGpuSelection.error);
assert.equal(selectComputeBackendPreference(persistentGpuFailure, "webgpu").error, failedGpuSelection.error);
assert.equal(dismissComputeBackendError(persistentGpuFailure).error, null);
assert.equal(selectComputeBackendPreference(persistentGpuFailure, "cpu").error, null);

const failedCpuResume = failComputeBackendInitialization(
  beginComputeBackendInitialization(createComputeBackendSelection("cpu", "js-cpu"), "cpu"),
  "cpu",
  "js-cpu",
  "Unrelated optimizer failure",
);
assert.equal(failedCpuResume.error, null, "non-GPU failures must use the generic command error");

const mismatchedGpuSuccess = completeComputeBackendInitialization(
  beginComputeBackendInitialization(
    selectComputeBackendPreference(createComputeBackendSelection("auto", "js-cpu"), "webgpu"),
    "webgpu",
  ),
  "webgpu",
  "js-cpu",
);
assert.equal(mismatchedGpuSuccess.phase, "error");
assert.match(mismatchedGpuSuccess.error ?? "", /runtime is still using JavaScript CPU/);

assert.equal(shouldInitializeComputeBackend("webgpu", "js-cpu", true), true, "explicit retry must retry GPU");
assert.equal(shouldInitializeComputeBackend("auto", "js-cpu", true), false, "Auto only benchmarks once per session");
assert.equal(shouldInitializeComputeBackend("cpu", "js-cpu", false), false);
assert.equal(shouldInitializeComputeBackend("webgpu", "webgpu", true), false);

const pageSource = labPageSource;
assert.match(pageSource, /const controlsDisabled = !ready \|\|/, "compute controls must stay disabled until worker ready");
assert.match(pageSource, /\{ \.\.\.message\.config, \.\.\.trainingConfigRef\.current \}/, "delayed worker events must preserve staged settings");
assert.match(pageSource, /GPU INITIALIZATION FAILED/, "GPU failures must remain visible and identify the active backend");
assert.match(pageSource, /computeBackendErrorDetail\(computeSelection\.error\)/, "GPU error detail must not repeat the active-backend label");
assert.match(pageSource, />DISMISS<\//, "persistent compute errors need an explicit dismissal action");

const commonOptions = {
  observationSize: 65,
  driveModel: "differential",
  networkPreset: "custom",
  networkDepth: 3,
  networkWidth: 48,
  learningRate: 0.0003,
  optimizerId: "adam",
  maxGradientNorm: 0.7,
  learningRateSchedule: "constant",
  random: () => 0.42,
} as const;

for (const algorithmId of ["ppo", "dqn"] as const) {
  const options: TrainingEngineOptions = {
    ...commonOptions,
    algorithmId,
    exploration: algorithmId === "ppo" ? 0.7 : 1,
  };
  const engine = createTrainingEngine(options);
  const diagnostics = engine.diagnostics();
  const metadata = diagnostics.metadata;
  const expected = networkParameterCounts(
    algorithmId,
    options.observationSize,
    metadata.actionSize,
    [48, 48, 48],
  );
  assert.deepEqual(metadata.hiddenLayers, [48, 48, 48]);
  assert.equal(metadata.trainableParameterCount, expected.trainableParameterCount);
  assert.equal(metadata.auxiliaryParameterCount, expected.auxiliaryParameterCount);
  assert.equal(
    diagnostics.policyParameters.reduce((sum, parameters) => sum + parameters.length, 0),
    expected.totalModelParameterCount,
  );
}

const zeroExplorationPpo = createTrainingEngine({
  ...commonOptions,
  algorithmId: "ppo",
  exploration: 0,
});
assert.ok(
  zeroExplorationPpo.diagnostics().policyParameters.every((parameters) => (
    Array.from(parameters).every(Number.isFinite)
  )),
  "Zero PPO exploration must retain finite Gaussian policy parameters",
);

const analyticKl = ppoUpdateMetricsFromLogProbabilities(
  [0, 0, 0],
  [Math.log(1.3), Math.log(0.7), 0],
  0.2,
);
const expectedKl = (((1.3 - 1) - Math.log(1.3)) + ((0.7 - 1) - Math.log(0.7))) / 3;
assert.ok(Math.abs(analyticKl.approximateKl - expectedKl) < 1e-12);
assert.equal(analyticKl.clipFraction, 2 / 3);
assert.deepEqual(ppoUpdateMetricsFromLogProbabilities([1, -2], [1, -2], 0.2), {
  approximateKl: 0,
  clipFraction: 0,
});
assert.equal(shouldStopRemainingPpoEpochs(0.015, 0.01, 1, 4), false, "Target-KL uses a strict 1.5× threshold");
assert.equal(shouldStopRemainingPpoEpochs(0.01501, 0.01, 1, 4), true);
assert.equal(shouldStopRemainingPpoEpochs(1, 0, 1, 4), false, "Zero must explicitly disable Target-KL");
assert.equal(shouldStopRemainingPpoEpochs(1, 0.01, 4, 4), false, "No stop is reported after the final epoch");

const seededProbeRandom = (initialSeed: number) => {
  let seed = initialSeed;
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
};

const recordPpoProbeRollout = (
  engine: ReturnType<typeof createTrainingEngine>,
  rolloutSteps = 8,
) => {
  let updated = false;
  for (let index = 0; index < rolloutSteps; index += 1) {
    const observation = [index / rolloutSteps, Math.sin(index), Math.cos(index)];
    const selectedAction = engine.selectAction(observation, index % 2);
    updated = engine.recordTransition({
      environmentId: index % 2,
      observation,
      selectedAction,
      reward: index % 3 === 0 ? 4 : -1,
      nextObservation: [(index + 1) / rolloutSteps, Math.sin(index + 1), Math.cos(index + 1)],
      terminated: index === rolloutSteps - 1,
      truncated: false,
    }) || updated;
  }
  assert.equal(updated, true, "the probe must complete a PPO update");
};

const assertSanePpoDiagnostics = (diagnostics: PpoUpdateDiagnostics) => {
  for (const value of [
    diagnostics.approximateKl,
    diagnostics.clipFraction,
    diagnostics.targetKl,
    diagnostics.minimumExplorationSigma,
    diagnostics.policyEntropy,
    diagnostics.valueLoss,
  ]) assert.equal(Number.isFinite(value), true, "PPO update diagnostics must stay finite");
  assert.ok(diagnostics.approximateKl >= -1e-12, "reverse-KL approximation must not be materially negative");
  assert.ok(diagnostics.clipFraction >= 0 && diagnostics.clipFraction <= 1);
  assert.ok(Number.isInteger(diagnostics.executedEpochs) && diagnostics.executedEpochs >= 1);
  assert.ok(Number.isInteger(diagnostics.configuredEpochs) && diagnostics.executedEpochs <= diagnostics.configuredEpochs);
  assert.ok(diagnostics.targetKl >= 0);
  assert.equal(diagnostics.earlyStopped, diagnostics.executedEpochs < diagnostics.configuredEpochs);
  assert.ok(diagnostics.minimumExplorationSigma > 0 && diagnostics.minimumExplorationSigma <= 1);
  assert.ok(diagnostics.valueLoss >= 0);
};

const runTargetKlProbe = (targetKl: number, ppoEpochs: number | undefined) => {
  const engine = createTrainingEngine({
    ...commonOptions,
    algorithmId: "ppo",
    observationSize: 3,
    exploration: 0.7,
    learningRate: 0.01,
    maxGradientNorm: 2,
    ppoTargetKl: targetKl,
    ppoRolloutSteps: 8,
    ppoEpochs,
    ppoMinibatchSize: 4,
    random: seededProbeRandom(37),
  });
  recordPpoProbeRollout(engine);
  return engine.ppoUpdateDiagnostics;
};
const disabledKlProbe = runTargetKlProbe(0, 4);
const guardedKlProbe = runTargetKlProbe(1e-8, 4);
const defaultEpochProbe = runTargetKlProbe(0, undefined);
assert.ok(disabledKlProbe && guardedKlProbe && defaultEpochProbe);
assertSanePpoDiagnostics(disabledKlProbe);
assertSanePpoDiagnostics(guardedKlProbe);
assertSanePpoDiagnostics(defaultEpochProbe);
assert.equal(disabledKlProbe.executedEpochs, 4);
assert.equal(disabledKlProbe.earlyStopped, false);
assert.equal(guardedKlProbe.earlyStopped, true);
assert.ok(guardedKlProbe.executedEpochs < guardedKlProbe.configuredEpochs);
assert.ok(Number.isFinite(guardedKlProbe.approximateKl) && Number.isFinite(guardedKlProbe.clipFraction));
assert.equal(defaultEpochProbe.configuredEpochs, DEFAULT_PPO_EPOCHS);
assert.equal(defaultEpochProbe.executedEpochs, DEFAULT_PPO_EPOCHS);

const runSigmaFloorProbe = (ppoMinimumExplorationSigma: number | undefined, seed: number) => {
  const engine = createTrainingEngine({
    ...commonOptions,
    algorithmId: "ppo",
    observationSize: 3,
    exploration: 0,
    ppoTargetKl: 0,
    ppoMinimumExplorationSigma,
    ppoRolloutSteps: 8,
    ppoEpochs: DEFAULT_PPO_EPOCHS,
    ppoMinibatchSize: 4,
    random: seededProbeRandom(seed),
  });
  recordPpoProbeRollout(engine);
  return engine.ppoUpdateDiagnostics;
};
const configuredSigmaFloor = 0.2;
const flooredSigmaProbe = runSigmaFloorProbe(configuredSigmaFloor, 41);
const defaultSigmaProbe = runSigmaFloorProbe(undefined, 43);
assert.ok(flooredSigmaProbe && defaultSigmaProbe);
assertSanePpoDiagnostics(flooredSigmaProbe);
assertSanePpoDiagnostics(defaultSigmaProbe);
assert.ok(flooredSigmaProbe.minimumExplorationSigma >= configuredSigmaFloor, "a configured PPO sigma floor must survive the optimizer update");
assert.equal(DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA, 0, "the product default must leave the configurable floor off");
assert.ok(defaultSigmaProbe.minimumExplorationSigma >= Math.exp(-12), "the off/default setting must retain the numerical Gaussian safety floor");

const sigmaFloorTransition = classifyTrainingConfigTransition(DEFAULT_TRAINING_CONFIG, {
  ...DEFAULT_TRAINING_CONFIG,
  ppoMinimumExplorationSigma: configuredSigmaFloor,
});
assert.deepEqual(sigmaFloorTransition.changes, [{
  parameterId: "ppoMinimumExplorationSigma",
  previousValue: DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
  nextValue: configuredSigmaFloor,
  effect: "reset-collectors",
}]);
assert.equal(sigmaFloorTransition.keepsPolicy, true);
assert.equal(sigmaFloorTransition.resetsCollectors, true);
assert.equal(sigmaFloorTransition.resetsOptimizer, false);
assert.equal(sigmaFloorTransition.resetsExperience, false);
assert.equal(sigmaFloorTransition.startsFreshPolicy, false);

const rejectedReconfigureProbe = createTrainingEngine({
  ...commonOptions,
  algorithmId: "ppo",
  observationSize: 3,
  exploration: 0.7,
  ppoTargetKl: 0,
  ppoRolloutSteps: 8,
  ppoEpochs: DEFAULT_PPO_EPOCHS,
  ppoMinibatchSize: 4,
  random: seededProbeRandom(47),
});
recordPpoProbeRollout(rejectedReconfigureProbe);
const diagnosticsBeforeRejectedReconfigure = rejectedReconfigureProbe.diagnostics();
assert.ok(diagnosticsBeforeRejectedReconfigure.optimizerStates.every(({ step }) => step > 0), "the rejection probe must have live optimizer state");
assert.throws(() => rejectedReconfigureProbe.reconfigure({
  learningRate: commonOptions.learningRate,
  exploration: 0.5,
  optimizerId: commonOptions.optimizerId,
  maxGradientNorm: commonOptions.maxGradientNorm,
  learningRateSchedule: commonOptions.learningRateSchedule,
  ppoMinimumExplorationSigma: DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
  ppoTargetKl: 0,
  ppoRolloutSteps: 8,
  ppoEpochs: DEFAULT_PPO_EPOCHS,
  ppoMinibatchSize: 4,
}, true), /fresh policy/);
assert.deepEqual(
  rejectedReconfigureProbe.diagnostics(),
  diagnosticsBeforeRejectedReconfigure,
  "a rejected live PPO exploration change must not reset optimizer state or mutate policy diagnostics",
);

const webGpuPpoSource = readFileSync(new URL("../lib/ppo-webgpu-engine.ts", import.meta.url), "utf8");
for (const shared of ["ppoSettings", "generalizedAdvantagesByEnvironment", "ppoUpdateMetricsFromLogProbabilities", "shouldStopRemainingPpoEpochs", "rewardNormalizer.observe"]) {
  assert.ok(webGpuPpoSource.includes(`${shared}(`), `WebGPU PPO must call the shared ${shared}`);
}

console.log("Training runtime smoke checks passed.");
