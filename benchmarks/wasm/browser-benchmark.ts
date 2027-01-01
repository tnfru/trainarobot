import { DEFAULT_CUSTOM_LEVEL, DEFAULT_TRAINING_CONFIG, cloneCustomLevel, normalizeTrainingConfig } from "../../lib/config.ts";
import { observationSize } from "../../lib/environment.ts";
import type {
  RolloutStepResult,
  RolloutWorkerCommand,
  RolloutWorkerEvent,
  RolloutWorkerInit,
  RolloutWorkerStep,
} from "../../lib/rollout-protocol.ts";
import {
  createCpuRuntimeTrainingEngine,
  type RuntimeTrainingEngine,
} from "../../lib/runtime-training-engine.ts";
import {
  defaultRobotSensorRigId,
  getRobotProfile,
} from "../../lib/robots.ts";
import { seededRandom } from "../../lib/seeded-random.ts";
import {
  SIMULATION_PROFILE_METRICS,
  type SimulationProfileSnapshot,
} from "../../lib/simulation-profiler.ts";
import type { EngineTransition } from "../../lib/training-engine.ts";
import type { ReplayFrame, TrainingConfig } from "../../lib/types.ts";
import RolloutWorker from "../../workers/rollout.worker?worker";
import {
  WASM_BENCHMARK_MATRIX,
  WASM_BENCHMARK_SCHEMA_VERSION,
  WASM_PRODUCTION_GATE_CASES,
  type WasmBenchmarkCase,
  wasmBenchmarkSeed,
} from "./cases.ts";

const WORKER_READY_TIMEOUT_MS = 15_000;
const MAX_REPLAY_FRAMES = 720;
const DEFAULT_STRUCTURED_CLONE_ITERATIONS = 64;
const CHECKSUM_NUMBER_VIEW = new DataView(new ArrayBuffer(8));

export type WasmBrowserBenchmarkScope = "smoke" | "gate" | "matrix";

export type WasmBrowserBenchmarkConfig = {
  scope: WasmBrowserBenchmarkScope;
  repetitions: number;
  samples: number;
  warmupSamples: number;
  capturePhaseTrace?: boolean;
  caseIds?: string[];
  structuredCloneIterations?: number;
};

type HostMemoryCheckpoint = {
  type: "memory-checkpoint";
  caseId: string;
  phase: "before-profile" | "after-profile";
};

type HostMemorySample = {
  capturedAt: string;
  rootPid: number;
  processCount: number;
  totalPssKiB: number;
  totalRssKiB: number;
  processes: Array<{
    pid: number;
    name: string | null;
    pssKiB: number;
    rssKiB: number;
  }>;
};

type BenchmarkProgress = {
  type: "case-start" | "case-complete";
  caseId: string;
  caseIndex: number;
  caseCount: number;
};

declare global {
  interface Window {
    __wasmBenchmark: {
      run(config: WasmBrowserBenchmarkConfig): Promise<WasmBrowserBenchmarkResult>;
    };
    __wasmBenchmarkHostSample?: (checkpoint: HostMemoryCheckpoint) => Promise<HostMemorySample | null>;
    __wasmBenchmarkProgress?: (progress: BenchmarkProgress) => Promise<void>;
  }

  interface Performance {
    memory?: {
      usedJSHeapSize: number;
      totalJSHeapSize: number;
      jsHeapSizeLimit: number;
    };
  }
}

type PhaseTotals = {
  learnerInferenceMs: number;
  workerRoundTripMs: number;
  learnerUpdateMs: number;
  bookkeepingMs: number;
  harnessResidualMs: number;
};

type StartupTimings = {
  learnerMs: number;
  workersCriticalPathMs: number;
  workerConstructionToReadyMs: number[];
};

type SupplementalHeapReading = {
  source: "performance.memory";
  usedBytes: number;
  totalBytes: number;
  limitBytes: number;
} | null;

type MemoryMeasurement = {
  primary: {
    source: "linux-process-tree-pss";
    before: HostMemorySample;
    after: HostMemorySample;
    deltaPssKiB: number;
    deltaRssKiB: number;
  } | null;
  supplemental: {
    before: SupplementalHeapReading;
    after: SupplementalHeapReading;
    deltaUsedBytes: number | null;
  };
};

type PhaseTraceEntry = PhaseTotals & {
  batch: number;
  samplesCompleted: number;
  criticalPathWorkerComputeMs: number;
  residualMessagingSchedulingMs: number;
  workerComputeMs: number[];
};

type BatchAggregate = {
  samples: number;
  batches: number;
  elapsedMs: number;
  phases: PhaseTotals;
  checksum: string;
  updateCount: number;
  bufferedSamples: number;
  policyStateFingerprint: string | null;
  structuredCloneShapes: {
    command: RolloutWorkerStep;
    result: RolloutStepResult;
  } | null;
  profile: {
    simulation: SimulationProfileSnapshot;
    criticalPathWorkerComputeMs: number;
    residualMessagingSchedulingMs: number;
    aggregateWorkerComputeMs: number;
    trace: PhaseTraceEntry[] | null;
  } | null;
};

type StructuredCloneMeasurement = {
  iterations: number;
  command: {
    bytes: number;
    totalMs: number;
    millisecondsPerClone: number;
    checksum: string;
  };
  result: {
    bytes: number;
    totalMs: number;
    millisecondsPerClone: number;
    checksum: string;
  };
};

type ThroughputRepetition = {
  repetition: number;
  samples: number;
  batches: number;
  warmupSamples: number;
  elapsedMs: number;
  samplesPerSecond: number;
  startup: StartupTimings;
  phases: PhaseTotals;
  checksum: string;
  updateCount: number;
  bufferedSamples: number;
  policyStateFingerprint: string | null;
};

type BenchmarkCaseResult = {
  case: WasmBenchmarkCase;
  backend: "js";
  profilePass: {
    samples: number;
    batches: number;
    warmupSamples: number;
    elapsedMs: number;
    startup: StartupTimings;
    phases: PhaseTotals;
    checksum: string;
    simulation: SimulationProfileSnapshot;
    criticalPathWorkerComputeMs: number;
    residualMessagingSchedulingMs: number;
    aggregateWorkerComputeMs: number;
    phaseTrace: PhaseTraceEntry[] | null;
    memory: MemoryMeasurement;
  };
  throughputPasses: ThroughputRepetition[];
  throughputSummary: {
    medianSamplesPerSecond: number;
    minimumSamplesPerSecond: number;
    maximumSamplesPerSecond: number;
    deterministicChecksums: boolean;
  };
  structuredClone: StructuredCloneMeasurement;
};

export type WasmBrowserBenchmarkResult = {
  schemaVersion: typeof WASM_BENCHMARK_SCHEMA_VERSION;
  kind: "wasm-browser-baseline";
  backend: "js";
  startedAt: string;
  endedAt: string;
  config: Required<Omit<WasmBrowserBenchmarkConfig, "caseIds">> & { caseIds: string[] | null };
  runtime: {
    userAgent: string;
    hardwareConcurrency: number;
    crossOriginIsolated: boolean;
    devicePixelRatio: number;
    viewport: { width: number; height: number };
    performanceMemoryAvailable: boolean;
  };
  cases: BenchmarkCaseResult[];
};

type EnvironmentSlot = {
  environmentId: number;
  client: BenchmarkRolloutClient;
  observation: number[];
  frames: ReplayFrame[];
  frameStride: number;
  reward: number;
};

type Session = {
  engine: RuntimeTrainingEngine;
  slots: EnvironmentSlot[];
  startup: StartupTimings;
  terminate(): Promise<void>;
};

function assertPositiveInteger(name: string, value: number, allowZero = false) {
  if (!Number.isInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new Error(`${name} must be ${allowZero ? "a non-negative" : "a positive"} integer`);
  }
}

function selectedCases(config: WasmBrowserBenchmarkConfig) {
  const candidates = config.scope === "matrix"
    ? WASM_BENCHMARK_MATRIX
    : config.scope === "gate"
      ? WASM_PRODUCTION_GATE_CASES
      : [WASM_PRODUCTION_GATE_CASES[1]];
  if (!config.caseIds?.length) return [...candidates];
  const requested = new Set(config.caseIds);
  const selected = candidates.filter(({ id }) => requested.has(id));
  const missing = [...requested].filter((id) => !selected.some((candidate) => candidate.id === id));
  if (missing.length) throw new Error(`Unknown ${config.scope} benchmark case(s): ${missing.join(", ")}`);
  return selected;
}

function validateConfig(config: WasmBrowserBenchmarkConfig) {
  if (!["smoke", "gate", "matrix"].includes(config.scope)) throw new Error(`Unknown benchmark scope: ${config.scope}`);
  assertPositiveInteger("repetitions", config.repetitions);
  assertPositiveInteger("samples", config.samples);
  assertPositiveInteger("warmupSamples", config.warmupSamples, true);
  assertPositiveInteger("structuredCloneIterations", config.structuredCloneIterations ?? DEFAULT_STRUCTURED_CLONE_ITERATIONS);
  if (config.capturePhaseTrace && config.scope !== "gate") {
    throw new Error("Phase traces are only supported for the fixed gate scope");
  }
}

function emptyProfileValues() {
  return Object.fromEntries(SIMULATION_PROFILE_METRICS.map((metric) => [metric, 0])) as SimulationProfileSnapshot["durationsMs"];
}

function emptySimulationProfile(): SimulationProfileSnapshot {
  return { durationsMs: emptyProfileValues(), counts: emptyProfileValues() };
}

function addSimulationProfile(target: SimulationProfileSnapshot, value: SimulationProfileSnapshot) {
  for (const metric of SIMULATION_PROFILE_METRICS) {
    target.durationsMs[metric] += value.durationsMs[metric];
    target.counts[metric] += value.counts[metric];
  }
}

function topLevelWorkerComputeMs(profile: SimulationProfileSnapshot) {
  return profile.durationsMs.environmentStep
    + profile.durationsMs.environmentReset
    + profile.durationsMs.environmentFrame;
}

function emptyPhaseTotals(): PhaseTotals {
  return {
    learnerInferenceMs: 0,
    workerRoundTripMs: 0,
    learnerUpdateMs: 0,
    bookkeepingMs: 0,
    harnessResidualMs: 0,
  };
}

function addPhaseTotals(target: PhaseTotals, value: PhaseTotals) {
  target.learnerInferenceMs += value.learnerInferenceMs;
  target.workerRoundTripMs += value.workerRoundTripMs;
  target.learnerUpdateMs += value.learnerUpdateMs;
  target.bookkeepingMs += value.bookkeepingMs;
  target.harnessResidualMs += value.harnessResidualMs;
}

function median(values: number[]) {
  if (!values.length) throw new Error("Cannot compute a median of no values");
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function fnvMix(hash: number, value: number) {
  return Math.imul(hash ^ (value >>> 0), 0x01000193) >>> 0;
}

function checksumNumber(hash: number, value: number) {
  CHECKSUM_NUMBER_VIEW.setFloat64(0, value);
  let next = hash;
  next = fnvMix(next, CHECKSUM_NUMBER_VIEW.getUint32(0));
  next = fnvMix(next, CHECKSUM_NUMBER_VIEW.getUint32(4));
  return next;
}

function resultChecksum(hash: number, result: RolloutStepResult) {
  const observation = result.collectorObservation;
  let next = checksumNumber(hash, result.environmentId);
  next = checksumNumber(next, result.reward);
  next = checksumNumber(next, result.steps);
  next = checksumNumber(next, result.done ? 1 : 0);
  next = checksumNumber(next, observation[0] ?? 0);
  next = checksumNumber(next, observation[Math.floor(observation.length / 2)] ?? 0);
  next = checksumNumber(next, observation.at(-1) ?? 0);
  return next;
}

function checksumString(value: unknown) {
  const serialized = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < serialized.length; index += 1) hash = fnvMix(hash, serialized.charCodeAt(index));
  return hash.toString(16).padStart(8, "0");
}

function supplementalHeap(): SupplementalHeapReading {
  const memory = performance.memory;
  return memory
    ? {
        source: "performance.memory",
        usedBytes: memory.usedJSHeapSize,
        totalBytes: memory.totalJSHeapSize,
        limitBytes: memory.jsHeapSizeLimit,
      }
    : null;
}

async function hostMemory(checkpoint: HostMemoryCheckpoint) {
  return window.__wasmBenchmarkHostSample?.(checkpoint) ?? null;
}

async function progress(value: BenchmarkProgress) {
  await window.__wasmBenchmarkProgress?.(value);
}

function trainingConfigForCase(caseValue: WasmBenchmarkCase): TrainingConfig {
  return normalizeTrainingConfig({
    ...DEFAULT_TRAINING_CONFIG,
    computeBackend: "cpu",
    lidarRays: caseValue.lidarRays,
    rolloutEnvironments: caseValue.workerCount,
  }, caseValue.robotId);
}

function rolloutInit(
  caseValue: WasmBenchmarkCase,
  trainingConfig: TrainingConfig,
  environmentId: number,
  generation: number,
  profiling: boolean,
): RolloutWorkerInit {
  return {
    type: "init",
    generation,
    environmentId,
    lesson: caseValue.movement === "moving" ? 4 : 2,
    customLevel: cloneCustomLevel(DEFAULT_CUSTOM_LEVEL),
    arena: { ...caseValue.arena },
    trainingConfig,
    robotId: caseValue.robotId,
    sensorRigId: defaultRobotSensorRigId(caseValue.robotId),
    obstacleLayoutMode: "fixed",
    seed: wasmBenchmarkSeed(caseValue, environmentId),
    profiling,
  };
}

class BenchmarkRolloutClient {
  readonly environmentId: number;
  readonly constructionStartedAt: number;
  readonly worker: Worker;
  observation: number[] = [];
  initialFrame!: ReplayFrame;
  constructionToReadyMs = 0;
  lastCommand: RolloutWorkerStep | null = null;
  private readonly generation: number;
  private requestId = 0;
  private ready = false;
  private closed = false;
  private pending: {
    requestId: number;
    resolve: (result: RolloutStepResult) => void;
    reject: (error: Error) => void;
  } | null = null;
  private readonly readyPromise: Promise<void>;
  private readyResolve!: () => void;
  private readyReject!: (error: Error) => void;

  constructor(command: RolloutWorkerInit) {
    this.environmentId = command.environmentId;
    this.generation = command.generation;
    this.constructionStartedAt = performance.now();
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    this.worker = new RolloutWorker({ name: `wasm-benchmark-rollout-${command.environmentId}` });
    this.worker.onmessage = (event: MessageEvent<RolloutWorkerEvent>) => this.handleEvent(event.data);
    this.worker.onerror = (event) => this.fail(new Error(event.message || "Rollout worker crashed"));
    this.worker.onmessageerror = () => this.fail(new Error("Rollout worker returned an unreadable message"));
    this.worker.postMessage(command satisfies RolloutWorkerCommand);
  }

  async waitUntilReady() {
    let timeoutId: number | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = window.setTimeout(
        () => reject(new Error(`Rollout worker ${this.environmentId} did not become ready within ${WORKER_READY_TIMEOUT_MS} ms`)),
        WORKER_READY_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([this.readyPromise, timeout]);
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
  }

  step(action: number[]) {
    if (!this.ready || this.closed) return Promise.reject(new Error(`Rollout worker ${this.environmentId} is not active`));
    if (this.pending) return Promise.reject(new Error(`Rollout worker ${this.environmentId} received overlapping steps`));
    const command = {
      type: "step",
      generation: this.generation,
      requestId: ++this.requestId,
      action,
    } satisfies RolloutWorkerStep;
    this.lastCommand = command;
    return new Promise<RolloutStepResult>((resolve, reject) => {
      this.pending = { requestId: command.requestId, resolve, reject };
      this.worker.postMessage(command satisfies RolloutWorkerCommand);
    });
  }

  terminate() {
    if (this.closed) return;
    this.closed = true;
    const error = new Error(`Rollout worker ${this.environmentId} was terminated`);
    if (!this.ready) this.readyReject(error);
    this.pending?.reject(error);
    this.pending = null;
    this.worker.terminate();
  }

  private handleEvent(event: RolloutWorkerEvent) {
    if (this.closed || event.generation !== this.generation || event.environmentId !== this.environmentId) return;
    if (event.type === "error") {
      this.fail(new Error(event.reason));
      return;
    }
    if (event.type === "ready") {
      this.observation = event.observation;
      this.initialFrame = event.frame;
      this.constructionToReadyMs = performance.now() - this.constructionStartedAt;
      this.ready = true;
      this.readyResolve();
      return;
    }
    if (!this.pending || event.requestId !== this.pending.requestId) return;
    const pending = this.pending;
    this.pending = null;
    pending.resolve(event);
  }

  private fail(error: Error) {
    if (!this.ready) this.readyReject(error);
    this.pending?.reject(error);
    this.pending = null;
  }
}

async function createSession(caseValue: WasmBenchmarkCase, generation: number, profiling: boolean): Promise<Session> {
  const config = trainingConfigForCase(caseValue);
  const profile = getRobotProfile(caseValue.robotId);
  const learnerStartedAt = performance.now();
  const engine = createCpuRuntimeTrainingEngine({
    ...config,
    algorithmId: config.algorithmId,
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    lidarFrameStack: config.lidarFrameStack,
    networkPreset: config.networkPreset,
    networkDepth: config.networkDepth,
    networkWidth: config.networkWidth,
    driveModel: profile.simulationSpec.drive.model,
    random: seededRandom(wasmBenchmarkSeed(caseValue, 0x7fffffff)),
  });
  const learnerMs = performance.now() - learnerStartedAt;
  const workerGroupStartedAt = performance.now();
  const clients = Array.from(
    { length: caseValue.workerCount },
    (_, environmentId) => new BenchmarkRolloutClient(rolloutInit(caseValue, config, environmentId, generation, profiling)),
  );
  try {
    await Promise.all(clients.map((client) => client.waitUntilReady()));
  } catch (error) {
    clients.forEach((client) => client.terminate());
    await engine.dispose();
    throw error;
  }
  const startup = {
    learnerMs,
    workersCriticalPathMs: performance.now() - workerGroupStartedAt,
    workerConstructionToReadyMs: clients.map((client) => client.constructionToReadyMs),
  };
  return {
    engine,
    slots: clients.map((client) => ({
      environmentId: client.environmentId,
      client,
      observation: client.observation,
      frames: [client.initialFrame],
      frameStride: 2,
      reward: 0,
    })),
    startup,
    async terminate() {
      clients.forEach((client) => client.terminate());
      await engine.dispose();
    },
  };
}

function updateSlot(slot: EnvironmentSlot, result: RolloutStepResult) {
  slot.observation = result.collectorObservation;
  slot.reward += result.reward;
  if (result.frame && (result.done || result.steps % slot.frameStride === 0)) slot.frames.push(result.frame);
  if (slot.frames.length >= MAX_REPLAY_FRAMES) {
    slot.frames = slot.frames.filter((_, frameIndex) => frameIndex % 2 === 0);
    slot.frameStride *= 2;
  }
  if (!result.done) return;
  slot.frames = result.resetFrame ? [result.resetFrame] : [];
  slot.frameStride = 2;
  slot.reward = 0;
}

async function runBatches(
  session: Session,
  requestedSamples: number,
  profiling: boolean,
  captureTrace: boolean,
): Promise<BatchAggregate> {
  if (requestedSamples % session.slots.length !== 0) {
    throw new Error(`Sample count ${requestedSamples} must be divisible by worker count ${session.slots.length}`);
  }
  const phases = emptyPhaseTotals();
  const simulation = emptySimulationProfile();
  const trace: PhaseTraceEntry[] | null = captureTrace ? [] : null;
  let criticalPathWorkerComputeMs = 0;
  let residualMessagingSchedulingMs = 0;
  let aggregateWorkerComputeMs = 0;
  let checksum = 0x811c9dc5;
  let structuredCloneShapes: BatchAggregate["structuredCloneShapes"] = null;
  const batches = requestedSamples / session.slots.length;
  const runStartedAt = performance.now();

  for (let batch = 0; batch < batches; batch += 1) {
    const batchStartedAt = performance.now();
    const previousObservations = session.slots.map((slot) => slot.observation);
    const environmentIds = session.slots.map((slot) => slot.environmentId);

    const inferenceStartedAt = performance.now();
    const selectedActions = await session.engine.selectActions(previousObservations, environmentIds);
    const learnerInferenceMs = performance.now() - inferenceStartedAt;
    if (selectedActions.length !== session.slots.length) throw new Error("Learner returned the wrong action batch size");

    const workerStartedAt = performance.now();
    const results = await Promise.all(session.slots.map((slot, index) => (
      slot.client.step(selectedActions[index].environmentAction)
    )));
    const workerRoundTripMs = performance.now() - workerStartedAt;

    const transitionAssemblyStartedAt = performance.now();
    const transitions: EngineTransition[] = results.map((result, index) => ({
      environmentId: session.slots[index].environmentId,
      observation: previousObservations[index],
      selectedAction: selectedActions[index],
      reward: result.reward,
      nextObservation: result.nextObservation,
      terminated: result.terminated,
      truncated: result.truncated,
    }));
    let bookkeepingMs = performance.now() - transitionAssemblyStartedAt;

    const updateStartedAt = performance.now();
    await session.engine.recordTransitions(transitions);
    const learnerUpdateMs = performance.now() - updateStartedAt;

    const bookkeepingStartedAt = performance.now();
    results.forEach((result, index) => {
      updateSlot(session.slots[index], result);
      checksum = resultChecksum(checksum, result);
    });
    bookkeepingMs += performance.now() - bookkeepingStartedAt;

    if (!structuredCloneShapes) {
      const command = session.slots.find((slot) => slot.client.lastCommand)?.client.lastCommand;
      if (command) structuredCloneShapes = { command, result: results[0] };
    } else if (!structuredCloneShapes.result.frame) {
      const previousShapes: NonNullable<BatchAggregate["structuredCloneShapes"]> = structuredCloneShapes;
      const framedResult = results.find((result) => result.frame !== null || result.resetFrame !== null);
      if (framedResult) structuredCloneShapes = { command: previousShapes.command, result: framedResult };
    }

    const phaseValue: PhaseTotals = {
      learnerInferenceMs,
      workerRoundTripMs,
      learnerUpdateMs,
      bookkeepingMs,
      harnessResidualMs: 0,
    };
    phaseValue.harnessResidualMs = Math.max(
      0,
      performance.now() - batchStartedAt
        - learnerInferenceMs
        - workerRoundTripMs
        - learnerUpdateMs
        - bookkeepingMs,
    );
    addPhaseTotals(phases, phaseValue);

    if (profiling) {
      const profiles = results.map((result) => {
        if (!result.profile) throw new Error("Profiled rollout result did not include a simulation profile");
        addSimulationProfile(simulation, result.profile);
        return result.profile;
      });
      const workerComputeMs = profiles.map(topLevelWorkerComputeMs);
      const criticalMs = Math.max(...workerComputeMs);
      const residualMs = Math.max(0, workerRoundTripMs - criticalMs);
      criticalPathWorkerComputeMs += criticalMs;
      residualMessagingSchedulingMs += residualMs;
      aggregateWorkerComputeMs += workerComputeMs.reduce((total, value) => total + value, 0);
      trace?.push({
        batch,
        samplesCompleted: (batch + 1) * session.slots.length,
        ...phaseValue,
        criticalPathWorkerComputeMs: criticalMs,
        residualMessagingSchedulingMs: residualMs,
        workerComputeMs,
      });
    }
  }

  const elapsedMs = performance.now() - runStartedAt;
  const fingerprint = session.engine.policyStateFingerprint?.() ?? null;
  if (fingerprint) checksum = fnvMix(checksum, Number.parseInt(checksumString(fingerprint), 16));
  return {
    samples: requestedSamples,
    batches,
    elapsedMs,
    phases,
    checksum: checksum.toString(16).padStart(8, "0"),
    updateCount: session.engine.updateCount,
    bufferedSamples: session.engine.bufferedSamples,
    policyStateFingerprint: fingerprint,
    structuredCloneShapes,
    profile: profiling
      ? {
          simulation,
          criticalPathWorkerComputeMs,
          residualMessagingSchedulingMs,
          aggregateWorkerComputeMs,
          trace,
        }
      : null,
  };
}

async function warmup(session: Session, samples: number, profiling: boolean) {
  if (samples === 0) return;
  await runBatches(session, samples, profiling, false);
}

function cloneTiming<T>(value: T, iterations: number) {
  let cloned: T = value;
  const startedAt = performance.now();
  for (let iteration = 0; iteration < iterations; iteration += 1) cloned = structuredClone(value);
  const totalMs = performance.now() - startedAt;
  return {
    bytes: new TextEncoder().encode(JSON.stringify(value)).byteLength,
    totalMs,
    millisecondsPerClone: totalMs / iterations,
    checksum: checksumString(cloned),
  };
}

function measureStructuredClone(
  shapes: NonNullable<BatchAggregate["structuredCloneShapes"]>,
  iterations: number,
): StructuredCloneMeasurement {
  return {
    iterations,
    command: cloneTiming(shapes.command, iterations),
    result: cloneTiming(shapes.result, iterations),
  };
}

async function runProfilePass(
  caseValue: WasmBenchmarkCase,
  generation: number,
  samples: number,
  warmupSamples: number,
  captureTrace: boolean,
) {
  const session = await createSession(caseValue, generation, true);
  try {
    await warmup(session, warmupSamples, true);
    const supplementalBefore = supplementalHeap();
    const hostBefore = await hostMemory({ type: "memory-checkpoint", caseId: caseValue.id, phase: "before-profile" });
    const aggregate = await runBatches(session, samples, true, captureTrace);
    const hostAfter = await hostMemory({ type: "memory-checkpoint", caseId: caseValue.id, phase: "after-profile" });
    const supplementalAfter = supplementalHeap();
    if (!aggregate.profile) throw new Error("Profile pass produced no profile aggregate");
    return {
      aggregate,
      startup: session.startup,
      memory: {
        primary: hostBefore && hostAfter
          ? {
              source: "linux-process-tree-pss" as const,
              before: hostBefore,
              after: hostAfter,
              deltaPssKiB: hostAfter.totalPssKiB - hostBefore.totalPssKiB,
              deltaRssKiB: hostAfter.totalRssKiB - hostBefore.totalRssKiB,
            }
          : null,
        supplemental: {
          before: supplementalBefore,
          after: supplementalAfter,
          deltaUsedBytes: supplementalBefore && supplementalAfter
            ? supplementalAfter.usedBytes - supplementalBefore.usedBytes
            : null,
        },
      } satisfies MemoryMeasurement,
    };
  } finally {
    await session.terminate();
  }
}

async function runThroughputRepetition(
  caseValue: WasmBenchmarkCase,
  generation: number,
  repetition: number,
  samples: number,
  warmupSamples: number,
) {
  const session = await createSession(caseValue, generation, false);
  try {
    await warmup(session, warmupSamples, false);
    const aggregate = await runBatches(session, samples, false, false);
    return {
      repetition,
      aggregate,
      startup: session.startup,
    };
  } finally {
    await session.terminate();
  }
}

async function runCase(
  caseValue: WasmBenchmarkCase,
  config: Required<Omit<WasmBrowserBenchmarkConfig, "caseIds">>,
  caseIndex: number,
  caseCount: number,
): Promise<BenchmarkCaseResult> {
  await progress({ type: "case-start", caseId: caseValue.id, caseIndex, caseCount });
  let generation = caseIndex * (config.repetitions + 2) + 1;
  const profilePass = await runProfilePass(
    caseValue,
    generation++,
    config.samples,
    config.warmupSamples,
    config.capturePhaseTrace,
  );
  const throughputRuns = [];
  for (let repetition = 0; repetition < config.repetitions; repetition += 1) {
    throughputRuns.push(await runThroughputRepetition(
      caseValue,
      generation++,
      repetition + 1,
      config.samples,
      config.warmupSamples,
    ));
  }
  const cloneShapes = throughputRuns.find(({ aggregate }) => aggregate.structuredCloneShapes)?.aggregate.structuredCloneShapes;
  if (!cloneShapes) throw new Error(`No structured-clone shapes were captured for ${caseValue.id}`);
  const throughputPasses = throughputRuns.map(({ repetition, aggregate, startup }) => ({
    repetition,
    samples: aggregate.samples,
    batches: aggregate.batches,
    warmupSamples: config.warmupSamples,
    elapsedMs: aggregate.elapsedMs,
    samplesPerSecond: aggregate.samples / (aggregate.elapsedMs / 1_000),
    startup,
    phases: aggregate.phases,
    checksum: aggregate.checksum,
    updateCount: aggregate.updateCount,
    bufferedSamples: aggregate.bufferedSamples,
    policyStateFingerprint: aggregate.policyStateFingerprint,
  }));
  const throughputs = throughputPasses.map(({ samplesPerSecond }) => samplesPerSecond);
  const checksums = throughputPasses.map(({ checksum, policyStateFingerprint }) => `${checksum}:${policyStateFingerprint}`);
  await progress({ type: "case-complete", caseId: caseValue.id, caseIndex, caseCount });
  return {
    case: caseValue,
    backend: "js",
    profilePass: {
      samples: profilePass.aggregate.samples,
      batches: profilePass.aggregate.batches,
      warmupSamples: config.warmupSamples,
      elapsedMs: profilePass.aggregate.elapsedMs,
      startup: profilePass.startup,
      phases: profilePass.aggregate.phases,
      checksum: profilePass.aggregate.checksum,
      simulation: profilePass.aggregate.profile!.simulation,
      criticalPathWorkerComputeMs: profilePass.aggregate.profile!.criticalPathWorkerComputeMs,
      residualMessagingSchedulingMs: profilePass.aggregate.profile!.residualMessagingSchedulingMs,
      aggregateWorkerComputeMs: profilePass.aggregate.profile!.aggregateWorkerComputeMs,
      phaseTrace: profilePass.aggregate.profile!.trace,
      memory: profilePass.memory,
    },
    throughputPasses,
    throughputSummary: {
      medianSamplesPerSecond: median(throughputs),
      minimumSamplesPerSecond: Math.min(...throughputs),
      maximumSamplesPerSecond: Math.max(...throughputs),
      deterministicChecksums: new Set(checksums).size === 1,
    },
    structuredClone: measureStructuredClone(cloneShapes, config.structuredCloneIterations),
  };
}

export async function runWasmBrowserBenchmark(config: WasmBrowserBenchmarkConfig): Promise<WasmBrowserBenchmarkResult> {
  validateConfig(config);
  const cases = selectedCases(config);
  const normalizedConfig = {
    scope: config.scope,
    repetitions: config.repetitions,
    samples: config.samples,
    warmupSamples: config.warmupSamples,
    capturePhaseTrace: config.capturePhaseTrace ?? false,
    structuredCloneIterations: config.structuredCloneIterations ?? DEFAULT_STRUCTURED_CLONE_ITERATIONS,
  };
  const startedAt = new Date().toISOString();
  const results: BenchmarkCaseResult[] = [];
  for (let caseIndex = 0; caseIndex < cases.length; caseIndex += 1) {
    results.push(await runCase(cases[caseIndex], normalizedConfig, caseIndex, cases.length));
  }
  return {
    schemaVersion: WASM_BENCHMARK_SCHEMA_VERSION,
    kind: "wasm-browser-baseline",
    backend: "js",
    startedAt,
    endedAt: new Date().toISOString(),
    config: {
      ...normalizedConfig,
      caseIds: config.caseIds?.length ? [...config.caseIds] : null,
    },
    runtime: {
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      crossOriginIsolated,
      devicePixelRatio,
      viewport: { width: innerWidth, height: innerHeight },
      performanceMemoryAvailable: performance.memory !== undefined,
    },
    cases: results,
  };
}
