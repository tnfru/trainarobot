import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, release } from "node:os";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import {
  WASM_BENCHMARK_MATRIX,
  WASM_BENCHMARK_SCHEMA_VERSION,
  WASM_PRODUCTION_GATE_CASES,
  wasmBenchmarkSeed,
  type WasmBenchmarkCase,
} from "../benchmarks/wasm/cases.ts";
import { DEFAULT_CUSTOM_LEVEL, DEFAULT_TRAINING_CONFIG, cloneCustomLevel, normalizeTrainingConfig } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import type { RolloutStepResult, RolloutWorkerInit, RolloutWorkerStep } from "../lib/rollout-protocol.ts";
import {
  defaultRobotSensorRigId,
  getRobotProfile,
  type RobotId,
} from "../lib/robots.ts";
import { createCpuRuntimeTrainingEngine } from "../lib/runtime-training-engine.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { SIMULATION_PROFILE_METRICS, SimulationProfiler } from "../lib/simulation-profiler.ts";
import type { ReplayFrame, TrainingConfig } from "../lib/types.ts";

type Scope = "smoke" | "gate" | "full";

const argumentsByName = Object.fromEntries(process.argv.slice(2).map((argument) => {
  const [name, value] = argument.replace(/^--/, "").split("=", 2);
  return [name, value ?? "true"];
}));
const scope = (argumentsByName.scope ?? "full") as Scope;
if (!["smoke", "gate", "full"].includes(scope)) throw new Error("--scope must be smoke, gate, or full");
if (!argumentsByName.output) throw new Error("--output=<path> is required so benchmark evidence is durable");

function positiveInteger(name: string, fallback: number) {
  const value = Number(argumentsByName[name] ?? fallback);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`--${name} must be a positive integer`);
  return value;
}

const profileSteps = positiveInteger("profile-steps", scope === "smoke" ? 96 : scope === "gate" ? 4_096 : 1_024);
const learnerSamples = positiveInteger("learner-samples", scope === "smoke" ? 128 : 4_096);
const cloneIterations = positiveInteger("clone-iterations", scope === "smoke" ? 128 : 4_096);
const warmupSteps = Math.min(256, Math.max(32, Math.floor(profileSteps / 8)));
const repositoryRoot = resolve(".");

function gitOutput(...args: string[]) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function cpuAffinity() {
  try {
    const status = readFileSync("/proc/self/status", "utf8");
    return /^Cpus_allowed_list:\s*(.+)$/m.exec(status)?.[1] ?? null;
  } catch {
    return null;
  }
}

function readOptional(path: string) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

function memorySnapshot() {
  const memory = process.memoryUsage();
  return {
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    heapTotalBytes: memory.heapTotal,
    arrayBufferBytes: memory.arrayBuffers,
    externalBytes: memory.external,
  };
}

function memoryDelta(after: ReturnType<typeof memorySnapshot>, before: ReturnType<typeof memorySnapshot>) {
  return Object.fromEntries(Object.keys(after).map((key) => [
    key,
    after[key as keyof typeof after] - before[key as keyof typeof before],
  ]));
}

function benchmarkConfig(caseValue: WasmBenchmarkCase): TrainingConfig {
  return normalizeTrainingConfig({
    ...DEFAULT_TRAINING_CONFIG,
    algorithmId: "ppo",
    computeBackend: "cpu",
    lidarRays: caseValue.lidarRays,
    rolloutEnvironments: caseValue.workerCount,
    ppoRolloutSteps: 512,
    ppoEpochs: 4,
    ppoMinibatchSize: 64,
    networkPreset: "balanced",
    networkDepth: 2,
    networkWidth: 32,
  }, caseValue.robotId);
}

function actionForStep(step: number, environmentId = 0) {
  const phase = step * 0.017 + environmentId * 0.41;
  return [Math.sin(phase) * 0.82, Math.cos(phase * 0.73) * 0.67];
}

function checksumNumbers(values: readonly number[], previousChecksum: number) {
  let checksum = previousChecksum;
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  for (const value of values) {
    view.setFloat64(0, value, true);
    for (let index = 0; index < 8; index += 1) {
      checksum ^= view.getUint8(index);
      checksum = Math.imul(checksum, 0x01000193) >>> 0;
    }
  }
  return checksum >>> 0;
}

function runRolloutStep(environment: RobotEnvironment, step: number) {
  const result = environment.step(actionForStep(step));
  let checksum = checksumNumbers(result.observation, 0x811c9dc5);
  let frame: ReplayFrame | null = null;
  let resetFrame: ReplayFrame | null = null;
  if (environment.steps % 2 === 0 || result.done) {
    frame = environment.frame();
    checksum = checksumNumbers(frame.lidar, checksum);
  }
  if (result.done) {
    checksum = checksumNumbers(environment.reset(), checksum);
    resetFrame = environment.frame();
    checksum = checksumNumbers(resetFrame.lidar, checksum);
  }
  return { result, frame, resetFrame, checksum };
}

function simulationCases() {
  if (scope === "smoke") return WASM_PRODUCTION_GATE_CASES.slice(0, 1);
  if (scope === "gate") return WASM_PRODUCTION_GATE_CASES;
  // Worker count does not change an isolated environment. Browser runs cover the full 480-case worker matrix.
  return WASM_BENCHMARK_MATRIX.filter(({ workerCount }) => workerCount === 1);
}

function profileSimulation(caseValue: WasmBenchmarkCase) {
  const profiler = new SimulationProfiler();
  const config = benchmarkConfig(caseValue);
  const environment = new RobotEnvironment(
    caseValue.movement === "moving" ? 4 : 2,
    seededRandom(wasmBenchmarkSeed(caseValue, 0)),
    {
      arena: caseValue.arena,
      training: config,
      robotId: caseValue.robotId,
      sensorRigId: defaultRobotSensorRigId(caseValue.robotId),
      obstacleLayoutMode: "fixed",
      seed: wasmBenchmarkSeed(caseValue, 0),
      profiler,
    },
  );
  for (let step = 0; step < warmupSteps; step += 1) runRolloutStep(environment, step);
  environment.reset();
  profiler.reset();
  const beforeMemory = memorySnapshot();
  let checksum = 0x811c9dc5;
  let terminalSteps = 0;
  const startedAt = performance.now();
  for (let step = 0; step < profileSteps; step += 1) {
    const response = runRolloutStep(environment, step + warmupSteps);
    checksum ^= response.checksum;
    checksum = Math.imul(checksum, 0x01000193) >>> 0;
    if (response.result.done) terminalSteps += 1;
  }
  const wallMs = performance.now() - startedAt;
  const afterMemory = memorySnapshot();
  const profile = profiler.snapshot();
  const outerMs = profile.durationsMs.environmentStep
    + profile.durationsMs.environmentReset
    + profile.durationsMs.environmentFrame;
  const componentDurationsMs = {
    moverInterpolation: profile.durationsMs.moverInterpolation,
    collisionPhysics: profile.durationsMs.collisionPhysics,
    lidar: profile.durationsMs.lidar,
    observationAssembly: profile.durationsMs.observationAssembly,
  };
  const attributedMs = Object.values(componentDurationsMs).reduce((sum, value) => sum + value, 0);
  const dominantComponent = Object.entries(componentDurationsMs)
    .sort((first, second) => second[1] - first[1])[0][0];
  return {
    case: caseValue,
    samples: profileSteps,
    terminalSteps,
    wallMs,
    samplesPerSecond: profileSteps / (wallMs / 1_000),
    checksum: checksum.toString(16).padStart(8, "0"),
    profile,
    outerProfiledMs: outerMs,
    componentDurationsMs,
    unattributedSimulationMs: Math.max(0, outerMs - attributedMs),
    componentShareOfProfiledOuter: Object.fromEntries(Object.entries(componentDurationsMs).map(
      ([name, duration]) => [name, outerMs > 0 ? duration / outerMs : 0],
    )),
    dominantComponent,
    memoryBefore: beforeMemory,
    memoryAfter: afterMemory,
    memoryDelta: memoryDelta(afterMemory, beforeMemory),
  };
}

function createEnvironment(caseValue: WasmBenchmarkCase, environmentId: number, config: TrainingConfig) {
  const seed = wasmBenchmarkSeed(caseValue, environmentId);
  const environment = new RobotEnvironment(caseValue.movement === "moving" ? 4 : 2, seededRandom(seed), {
    arena: caseValue.arena,
    training: config,
    robotId: caseValue.robotId,
    sensorRigId: defaultRobotSensorRigId(caseValue.robotId),
    obstacleLayoutMode: "fixed",
    seed,
  });
  return { environment, observation: environment.reset() };
}

function createEngine(caseValue: WasmBenchmarkCase, config: TrainingConfig, initialObservation: number[]) {
  const profile = getRobotProfile(caseValue.robotId);
  return createCpuRuntimeTrainingEngine({
    ...config,
    algorithmId: "ppo",
    observationSize: initialObservation.length,
    lidarFrameStack: config.lidarFrameStack,
    driveModel: profile.simulationSpec.drive.model,
    networkPreset: config.networkPreset,
    networkDepth: config.networkDepth,
    networkWidth: config.networkWidth,
    random: seededRandom(wasmBenchmarkSeed(caseValue, 0x7fff)),
  });
}

function runLearnerProfile(caseValue: WasmBenchmarkCase) {
  const config = benchmarkConfig(caseValue);
  const slots = Array.from({ length: caseValue.workerCount }, (_, environmentId) => (
    createEnvironment(caseValue, environmentId, config)
  ));
  const engineStartedAt = performance.now();
  const engine = createEngine(caseValue, config, slots[0].observation);
  const engineStartupMs = performance.now() - engineStartedAt;
  const runBatch = (batch: number, measure: boolean) => {
    const previousObservations = slots.map(({ observation }) => observation);
    const inferenceStartedAt = performance.now();
    const selectedActions = engine.selectActions(previousObservations, slots.map((_, index) => index));
    if (selectedActions instanceof Promise) throw new Error("Node profile expected the synchronous JS CPU learner");
    const actions = selectedActions;
    const inferenceMs = performance.now() - inferenceStartedAt;
    const simulationStartedAt = performance.now();
    const results = slots.map((slot, index) => slot.environment.step(actions[index].environmentAction));
    const simulationMs = performance.now() - simulationStartedAt;
    const transitions = results.map((result, index) => ({
      environmentId: index,
      observation: previousObservations[index],
      selectedAction: actions[index],
      reward: result.reward,
      nextObservation: result.observation,
      terminated: result.terminated,
      truncated: result.truncated,
    }));
    const recordStartedAt = performance.now();
    const recorded = engine.recordTransitions(transitions);
    if (recorded instanceof Promise) throw new Error("Node profile expected synchronous JS CPU transition recording");
    const updated = recorded;
    const recordMs = performance.now() - recordStartedAt;
    for (let index = 0; index < slots.length; index += 1) {
      slots[index].observation = results[index].done ? slots[index].environment.reset() : results[index].observation;
    }
    return measure ? { inferenceMs, simulationMs, recordMs, updated, batch } : null;
  };

  const warmupBatches = Math.ceil(Math.min(256, learnerSamples / 4) / caseValue.workerCount);
  for (let batch = 0; batch < warmupBatches; batch += 1) runBatch(batch, false);
  void engine.clearExperience("all");
  const measuredBatches = Math.ceil(learnerSamples / caseValue.workerCount);
  const beforeMemory = memorySnapshot();
  let inferenceMs = 0;
  let simulationMs = 0;
  let transitionMs = 0;
  let updateMs = 0;
  let updates = 0;
  const startedAt = performance.now();
  for (let batch = 0; batch < measuredBatches; batch += 1) {
    const result = runBatch(batch, true)!;
    inferenceMs += result.inferenceMs;
    simulationMs += result.simulationMs;
    if (result.updated) {
      updateMs += result.recordMs;
      updates += 1;
    } else {
      transitionMs += result.recordMs;
    }
  }
  const wallMs = performance.now() - startedAt;
  const afterMemory = memorySnapshot();
  const samples = measuredBatches * caseValue.workerCount;
  const seconds = {
    learnerInference: inferenceMs / 1_000,
    simulation: simulationMs / 1_000,
    transition: transitionMs / 1_000,
    learnerUpdate: updateMs / 1_000,
    unattributed: Math.max(0, wallMs - inferenceMs - simulationMs - transitionMs - updateMs) / 1_000,
  };
  return {
    case: caseValue,
    samples,
    updates,
    engineStartupMs,
    wallMs,
    samplesPerSecond: samples / (wallMs / 1_000),
    seconds,
    share: Object.fromEntries(Object.entries(seconds).map(([name, value]) => [name, value / (wallMs / 1_000)])),
    theoreticalMaximumThroughputGainPercentFromFreeSimulation:
      (1 / Math.max(1 - simulationMs / wallMs, Number.EPSILON) - 1) * 100,
    memoryBefore: beforeMemory,
    memoryAfter: afterMemory,
    memoryDelta: memoryDelta(afterMemory, beforeMemory),
  };
}

function sampleWorkerPayload(robotId: RobotId, lidarRays: number) {
  const gateCase = { ...WASM_PRODUCTION_GATE_CASES[1], robotId, lidarRays } as WasmBenchmarkCase;
  const config = benchmarkConfig(gateCase);
  const seed = wasmBenchmarkSeed(gateCase, 0);
  const environment = createEnvironment(gateCase, 0, config).environment;
  const result = environment.step([0.31, -0.22]);
  const frame = environment.frame();
  const init: RolloutWorkerInit = {
    type: "init",
    generation: 1,
    environmentId: 0,
    lesson: gateCase.movement === "moving" ? 4 : 2,
    customLevel: cloneCustomLevel(DEFAULT_CUSTOM_LEVEL),
    arena: { ...gateCase.arena },
    trainingConfig: config,
    robotId,
    sensorRigId: defaultRobotSensorRigId(robotId),
    obstacleLayoutMode: "fixed",
    seed,
  };
  const step: RolloutWorkerStep = { type: "step", generation: 1, requestId: 1, action: [0.31, -0.22] };
  const response: RolloutStepResult = {
    type: "step-result",
    generation: 1,
    requestId: 1,
    environmentId: 0,
    nextObservation: result.observation,
    collectorObservation: result.observation,
    reward: result.reward,
    done: result.done,
    terminated: result.terminated,
    truncated: result.truncated,
    success: result.success,
    reason: result.reason,
    steps: environment.steps,
    frame,
    resetFrame: null,
    resetOfficeLayoutSeed: null,
  };
  return { init, step, response, frame };
}

function serializationProfile() {
  return [24, 60, 120, 360].map((lidarRays) => {
    const payload = sampleWorkerPayload("picar-x", lidarRays);
    for (let iteration = 0; iteration < 64; iteration += 1) {
      structuredClone(payload.init);
      structuredClone(payload.step);
      structuredClone(payload.response);
    }
    let checksum = 0;
    const initStartedAt = performance.now();
    for (let iteration = 0; iteration < cloneIterations; iteration += 1) {
      checksum += structuredClone(payload.init).trainingConfig.lidarRays;
    }
    const initMs = performance.now() - initStartedAt;
    const stepStartedAt = performance.now();
    for (let iteration = 0; iteration < cloneIterations; iteration += 1) {
      checksum += structuredClone(payload.step).action[0];
    }
    const stepMs = performance.now() - stepStartedAt;
    const resultStartedAt = performance.now();
    for (let iteration = 0; iteration < cloneIterations; iteration += 1) {
      checksum += structuredClone(payload.response).nextObservation[0];
    }
    const resultMs = performance.now() - resultStartedAt;

    const obstacles = payload.frame.obstacles;
    const packedObstacles = new Float32Array(obstacles.length * 4);
    const packedOutput = new Float32Array(lidarRays);
    const packingStartedAt = performance.now();
    for (let iteration = 0; iteration < cloneIterations; iteration += 1) {
      for (let index = 0; index < obstacles.length; index += 1) {
        const offset = index * 4;
        const obstacle = obstacles[index];
        packedObstacles[offset] = obstacle.x;
        packedObstacles[offset + 1] = obstacle.y;
        packedObstacles[offset + 2] = obstacle.width;
        packedObstacles[offset + 3] = obstacle.height;
      }
      for (let index = 0; index < lidarRays; index += 1) packedOutput[index] = payload.frame.lidar[index] ?? 0;
      checksum += packedObstacles[0] + packedOutput[0];
    }
    const typedBufferPackingMs = performance.now() - packingStartedAt;
    return {
      lidarRays,
      obstacles: obstacles.length,
      iterations: cloneIterations,
      totalMs: { init: initMs, step: stepMs, result: resultMs, typedBufferPacking: typedBufferPackingMs },
      microsecondsPerOperation: {
        initClone: initMs * 1_000 / cloneIterations,
        stepClone: stepMs * 1_000 / cloneIterations,
        resultClone: resultMs * 1_000 / cloneIterations,
        typedBufferPacking: typedBufferPackingMs * 1_000 / cloneIterations,
      },
      checksum,
    };
  });
}

function clockOverhead() {
  const iterations = 1_000_000;
  let checksum = 0;
  const startedAt = performance.now();
  for (let iteration = 0; iteration < iterations; iteration += 1) checksum += performance.now() > 0 ? 1 : 0;
  const elapsedMs = performance.now() - startedAt;
  return { iterations, elapsedMs, nanosecondsPerCall: elapsedMs * 1_000_000 / iterations, checksum };
}

const startedAt = new Date().toISOString();
const profiles = simulationCases().map(profileSimulation);
const aggregateComponentDurationsMs = Object.fromEntries([
  "moverInterpolation",
  "collisionPhysics",
  "lidar",
  "observationAssembly",
].map((name) => [
  name,
  profiles.reduce((sum, profile) => sum + profile.componentDurationsMs[name as keyof typeof profile.componentDurationsMs], 0),
]));
const aggregateOuterMs = profiles.reduce((sum, profile) => sum + profile.outerProfiledMs, 0);
const dominantComponent = Object.entries(aggregateComponentDurationsMs)
  .sort((first, second) => second[1] - first[1])[0][0];
const learnerProfiles = (scope === "smoke" ? WASM_PRODUCTION_GATE_CASES.slice(0, 1) : WASM_PRODUCTION_GATE_CASES)
  .map(runLearnerProfile);
const artifact = {
  schemaVersion: WASM_BENCHMARK_SCHEMA_VERSION,
  kind: "node-profile",
  scope,
  startedAt,
  finishedAt: new Date().toISOString(),
  source: {
    revision: gitOutput("rev-parse", "HEAD"),
    branch: gitOutput("branch", "--show-current"),
    dirty: gitOutput("status", "--porcelain").length > 0,
  },
  runtime: {
    node: process.version,
    npm: execFileSync("npm", ["--version"], { encoding: "utf8" }).trim(),
    v8: process.versions.v8,
    platform: platform(),
    release: release(),
    architecture: process.arch,
    cpuModel: cpus()[0]?.model ?? "unknown",
    logicalCpuCount: cpus().length,
    cpuAffinity: cpuAffinity(),
    cpuGovernor: readOptional("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor"),
    cpuEnergyPerformancePreference: readOptional("/sys/devices/system/cpu/cpu0/cpufreq/energy_performance_preference"),
    cpuBoost: readOptional("/sys/devices/system/cpu/cpufreq/boost")
      ?? readOptional("/sys/devices/system/cpu/amd_pstate/cpb_boost"),
  },
  command: process.argv.map((argument) => argument.replace(repositoryRoot, ".")),
  settings: { profileSteps, learnerSamples, cloneIterations, warmupSteps },
  profilerClockOverhead: clockOverhead(),
  simulationProfiles: profiles,
  simulationSummary: {
    caseCount: profiles.length,
    aggregateOuterProfiledMs: aggregateOuterMs,
    aggregateComponentDurationsMs,
    aggregateComponentShare: Object.fromEntries(Object.entries(aggregateComponentDurationsMs).map(
      ([name, duration]) => [name, aggregateOuterMs > 0 ? duration / aggregateOuterMs : 0],
    )),
    dominantComponent,
    metricNames: SIMULATION_PROFILE_METRICS,
  },
  learnerProfiles,
  serializationProfiles: serializationProfile(),
};

const outputPath = resolve(argumentsByName.output);
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`WASM_NODE_PROFILE ${JSON.stringify({
  output: outputPath,
  scope,
  simulationCases: profiles.length,
  dominantComponent,
  dominantShare: artifact.simulationSummary.aggregateComponentShare[dominantComponent],
  learnerCases: learnerProfiles.length,
})}`);
