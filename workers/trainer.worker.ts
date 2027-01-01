import { DEFAULT_ARENA, normalizeArenaDimensions } from "../lib/arena";
import { DEFAULT_CUSTOM_LEVEL, DEFAULT_TRAINING_CONFIG, cloneCustomLevel, normalizeCustomLevel, normalizeTrainingConfig } from "../lib/config";
import { observationSize } from "../lib/environment";
import { errorMessage } from "../lib/error-message";
import { environmentLayoutFingerprint } from "../lib/environment-identity";
import { EMPTY_LEADERBOARD_ROLLING_HISTORY, recordLeaderboardEpisode, type LeaderboardRollingHistory } from "../lib/leaderboard-window";
import { obstacleLayoutModeForScenario, validatedObstacleLayoutModeForLesson, type ScenarioObstacleLayoutMode } from "../lib/obstacle-layout";
import { shouldInitializeComputeBackend } from "../lib/compute-backend-selection";
import {
  REWARD_HISTORY_POINT_LIMIT,
  REWARD_MEAN_WINDOW,
  COMPLETED_EPISODE_WINDOW,
  appendBoundedSeries,
  rollingMean,
  sampleSeries,
} from "../lib/metrics";
import type { RolloutStepResult, RolloutWorkerInit } from "../lib/rollout-protocol";
import {
  DEFAULT_ROBOT_ID,
  defaultRobotSensorRigId,
  getRobotProfile,
  normalizeRobotId,
  robotSelectionProblems,
  type RobotId,
} from "../lib/robots";
import { createCpuRuntimeTrainingEngine, type MaybePromise, type RuntimeTrainingEngine } from "../lib/runtime-training-engine";
import type { ValueSnapshot } from "../lib/policy-snapshot";
import { rewardNormalizationStatsMustReset } from "../lib/reward-normalization";
import { leaderboardPolicyArtifact, leaderboardSettings, selectLeaderboardWindow } from "../lib/leaderboard";
import { seededRandom } from "../lib/seeded-random";
import { withFrameAction } from "../lib/course/action-trace";
import { courseRunConfig } from "../lib/course/run-config";
import { environmentSeed, trainerSeeds } from "../lib/trainer-seeds";
import { requiresHardwareGpu } from "../lib/training-backend";
import type { EngineTransition, TrainingEngineOptions, TrainingEngineRuntimeConfig } from "../lib/training-engine";
import { classifyTrainingConfigTransition } from "../lib/training-parameters";
import { readWebGpuCapabilitySnapshot, webGpuEntryPointFailure } from "../lib/webgpu-capability";
import type {
  ArenaDimensions,
  CompletedLeaderboardWindow,
  CustomLevel,
  EpisodeReplay,
  PolicyArtifactMetadata,
  ReplayFrame,
  RewardMeanPoint,
  ScenarioId,
  TrainerCommand,
  TrainerEvent,
  TrainerStats,
  TrainingConfig,
  TrainingConfigEvent,
  TrainingRuntimePhase,
  ObstacleLayoutMode,
} from "../lib/types";
import { selectComputeBackend } from "./compute-backend";
import { InlineRolloutClient, StaleCollectorError, WorkerRolloutClient, type RolloutClient } from "./rollout-clients";

const REWARD_CHART_POINTS = 80;
const TRAINING_CHUNK_BATCHES = 8;
const MAX_REPLAY_FRAMES = 720;

const scope = self as unknown as {
  postMessage(message: TrainerEvent): void;
  onmessage: ((event: MessageEvent<TrainerCommand>) => void) | null;
};

type EnvironmentSlot = {
  environmentId: number;
  client: RolloutClient;
  observation: number[];
  frames: ReplayFrame[];
  frameStride: number;
  reward: number;
  officeLayoutSeed: number | null;
};

class RolloutExecutionError extends Error {}

let lesson: ScenarioId = 2;
let customLevel: CustomLevel = cloneCustomLevel(DEFAULT_CUSTOM_LEVEL);
let arena: ArenaDimensions = { ...DEFAULT_ARENA };
let trainingConfig: TrainingConfig = { ...DEFAULT_TRAINING_CONFIG };
let robotId: RobotId = DEFAULT_ROBOT_ID;
let sensorRigId = defaultRobotSensorRigId(DEFAULT_ROBOT_ID);
let obstacleLayoutMode: ObstacleLayoutMode = "fixed";
let phase: TrainingRuntimePhase = "idle";
let scheduled = false;
let trainingLoopGeneration = 0;
let activeTrainingChunk: Promise<void> | null = null;
let engine!: RuntimeTrainingEngine;
let environments: EnvironmentSlot[] = [];
let collectorGeneration = 0;
let rolloutWorkerFallback: string | null = null;
let runtimeBackendFallback: string | null = null;
let backendAttemptedForSession = false;
let episodeCount = 0;
let challengeStatsStartEpisode = 0;
let sampleCount = 0;
let bestSteps: number | null = null;
let rewardHistory: number[] = [];
let rewardMeanHistory: RewardMeanPoint[] = [];
let rewardMeanMinimum: number | null = null;
let rewardMeanMaximum: number | null = null;
let successHistory: boolean[] = [];
let leaderboardWindowsByProfile = new Map<string, { meanReward: CompletedLeaderboardWindow | null; successRate: CompletedLeaderboardWindow | null }>();
// Score submission must describe one applied configuration, never a mixed window.
let leaderboardRollingHistory: LeaderboardRollingHistory = EMPTY_LEADERBOARD_ROLLING_HISTORY;
let configEvents: TrainingConfigEvent[] = [];
let sessionId = 0;
// A course run's own seed and sample budget; null in the lab.
let runSeed: number | null = null;
let runSampleBudget: number | null = null;
// Lesson 6: the run sends its value network at the start and, with the actor, at the budget.
let runValueSnapshots = false;
/** A course run whose policy at the budget is tested afterwards (Lesson 7's frozen test). */
let runFinalPolicy = false;
let policyVersion = 0;
let configVersion = 1;
let configAppliedAtSample = 0;
let activeTrainingMs = 0;
/** The step count when the training clock last started from zero. */
let clockStartSample = 0;
let activeRunStartedAt: number | null = null;
let highestRequestId = 0;
const requestResponses = new Map<number, TrainerEvent>();

function currentSeed() {
  return trainerSeeds(runSeed, sessionId).seed;
}

function runBudgetReached() {
  return runSampleBudget !== null && sampleCount >= runSampleBudget;
}

function isPromise<T>(value: MaybePromise<T>): value is Promise<T> {
  return typeof (value as Promise<T> | undefined)?.then === "function";
}

function continueWith<T, R>(value: MaybePromise<T>, next: () => MaybePromise<R>): MaybePromise<R> {
  return isPromise(value) ? value.then(next) : next();
}

function engineRuntimeConfig(config: TrainingConfig): TrainingEngineRuntimeConfig {
  return {
    ...config,
  };
}

function engineOptions(config: TrainingConfig): TrainingEngineOptions {
  const robotProfile = getRobotProfile(robotId);
  return {
    algorithmId: config.algorithmId,
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    lidarFrameStack: config.lidarFrameStack,
    ...engineRuntimeConfig(config),
    networkPreset: config.networkPreset,
    networkDepth: config.networkDepth,
    networkWidth: config.networkWidth,
    driveModel: robotProfile.simulationSpec.drive.model,
    // In the lab the session identity changes only for explicit/incompatible policy resets.
    random: seededRandom(trainerSeeds(runSeed, sessionId).engine),
  };
}

function rolloutInit(environmentId: number, generation: number): RolloutWorkerInit {
  return {
    type: "init",
    generation,
    environmentId,
    lesson,
    customLevel,
    arena,
    trainingConfig,
    robotId,
    sensorRigId,
    obstacleLayoutMode,
    seed: environmentSeed(currentSeed(), environmentId),
  };
}

function terminateEnvironments() {
  for (const slot of environments) slot.client.terminate();
  environments = [];
}

function slotsFromClients(clients: RolloutClient[]): EnvironmentSlot[] {
  return clients.map((client) => ({
    environmentId: client.environmentId,
    client,
    observation: client.observation,
    frames: [client.initialFrame],
    frameStride: 2,
    reward: 0,
    officeLayoutSeed: client.officeLayoutSeed,
  }));
}

function createEnvironments(forceInline = false): MaybePromise<void> {
  terminateEnvironments();
  const generation = ++collectorGeneration;
  rolloutWorkerFallback = null;
  const commands = Array.from({ length: trainingConfig.rolloutEnvironments }, (_, environmentId) => rolloutInit(environmentId, generation));

  if (forceInline || typeof Worker !== "function") {
    rolloutWorkerFallback = forceInline
      ? "A rollout worker stopped. Physics recovered inside the trainer worker."
      : "Nested Web Workers are unavailable; physics is running inside the trainer worker.";
    environments = slotsFromClients(commands.map((command) => new InlineRolloutClient(command)));
    return;
  }

  const clients = commands.map((command) => new WorkerRolloutClient(command));
  return Promise.all(clients.map((client) => client.waitUntilReady()))
    .then(() => {
      if (generation !== collectorGeneration) {
        clients.forEach((client) => client.terminate());
        return;
      }
      environments = slotsFromClients(clients);
    })
    .catch((error) => {
      clients.forEach((client) => client.terminate());
      if (generation !== collectorGeneration) return;
      rolloutWorkerFallback = `Parallel rollout workers unavailable: ${errorMessage(error)}`;
      environments = slotsFromClients(commands.map((command) => new InlineRolloutClient(command)));
    });
}

function createRuntime(): MaybePromise<void> {
  const previous = engine;
  engine = createCpuRuntimeTrainingEngine(engineOptions(trainingConfig));
  if (previous) void previous.dispose();
  runtimeBackendFallback = trainingConfig.computeBackend === "cpu"
    ? null
    : webGpuEntryPointFailure(readWebGpuCapabilitySnapshot("dedicated-worker"));
  backendAttemptedForSession = trainingConfig.computeBackend === "cpu";
  return createEnvironments();
}

async function ensurePreferredBackend() {
  if (!shouldInitializeComputeBackend(trainingConfig.computeBackend, engine.backend, backendAttemptedForSession)) return;
  backendAttemptedForSession = true;
  const selection = await selectComputeBackend(
    trainingConfig.computeBackend,
    engine,
    engineOptions(trainingConfig),
    trainingConfig.rolloutEnvironments,
  );
  runtimeBackendFallback = selection.note;
  if (selection.engine !== engine) {
    const previous = engine;
    engine = selection.engine;
    await previous.dispose();
  } else if (requiresHardwareGpu(trainingConfig.computeBackend)) {
    throw new Error(selection.note ?? "WebGPU training is unavailable");
  }
}

function stopActiveClock() {
  if (activeRunStartedAt === null) return;
  activeTrainingMs += performance.now() - activeRunStartedAt;
  activeRunStartedAt = null;
}

function startActiveClock() {
  if (activeRunStartedAt === null) activeRunStartedAt = performance.now();
}

function invalidateTrainingLoop() {
  trainingLoopGeneration += 1;
  scheduled = false;
}

/** Stops the training loop and its clock; an in-flight chunk ends at its next check. */
function haltTraining(nextPhase: TrainingRuntimePhase) {
  stopActiveClock();
  phase = nextPhase;
  invalidateTrainingLoop();
}

/** `prepare` changes the environment or settings once the in-flight chunk has ended. */
function resetTrainer(prepare?: () => void): MaybePromise<void> {
  haltTraining("idle");
  return continueWith(activeTrainingChunk ?? undefined, () => {
    prepare?.();
    episodeCount = 0;
    challengeStatsStartEpisode = 0;
    sampleCount = 0;
    bestSteps = null;
    rewardHistory = [];
    rewardMeanHistory = [];
    rewardMeanMinimum = null;
    rewardMeanMaximum = null;
    successHistory = [];
    leaderboardWindowsByProfile = new Map();
    leaderboardRollingHistory = EMPTY_LEADERBOARD_ROLLING_HISTORY;
    configEvents = [];
    sessionId += 1;
    policyVersion += 1;
    configVersion = 1;
    configAppliedAtSample = 0;
    activeTrainingMs = 0;
    clockStartSample = 0;
    return createRuntime();
  });
}

/**
 * A floor change changes the data distribution, not the policy architecture.
 * Keep weights/optimizer state, but never train a PPO rollout or DQN replay
 * containing transitions collected on the previous floor.
 */
function resetChallenge(): MaybePromise<void> {
  const previousPhase = phase;
  const resumeAfterChange = previousPhase === "running";
  haltTraining("paused");
  const reset = continueWith(activeTrainingChunk ?? undefined, () => {
    challengeStatsStartEpisode = episodeCount;
    bestSteps = null;
    rewardHistory = [];
    rewardMeanHistory = [];
    successHistory = [];
    leaderboardRollingHistory = EMPTY_LEADERBOARD_ROLLING_HISTORY;
    activeTrainingMs = 0;
    clockStartSample = sampleCount;
    return continueWith(engine.clearExperience("all"), () => (
      continueWith(engine.resetRewardNormalization(), () => createEnvironments())
    ));
  });
  return continueWith(reset, () => {
    phase = resumeAfterChange ? "running" : previousPhase;
    if (resumeAfterChange) {
      startActiveClock();
      scheduleTraining();
    }
  });
}

function policyArtifactMetadata(layoutMode: ScenarioObstacleLayoutMode = obstacleLayoutModeForScenario(lesson, obstacleLayoutMode)): PolicyArtifactMetadata {
  return {
    ...engine.metadata(),
    environment: {
      schemaVersion: 2,
      arena: { ...arena },
      scenario: lesson,
      layoutFingerprint: environmentLayoutFingerprint(lesson, customLevel, layoutMode),
      obstacleLayoutMode: layoutMode,
      robotId,
      sensorRigId,
      seed: currentSeed(),
      observationNormalizationVersion: 2,
      rewardContractVersion: 2,
    },
  };
}

function leaderboardProfileKey() {
  const layoutMode = obstacleLayoutModeForScenario(lesson, obstacleLayoutMode);
  return [lesson, robotId, sensorRigId, trainingConfig.algorithmId, arena.widthMeters, arena.heightMeters, layoutMode, environmentLayoutFingerprint(lesson, customLevel, layoutMode)].join(":");
}

function leaderboardPolicyIdentity() { return `p:${sessionId}:${policyVersion}`; }
function currentLeaderboardConfigIdentity() { return `c:${configVersion}`; }

/** Null when the reward preset is not leaderboard-eligible (Lesson 4's near-pay). */
function leaderboardSettingsSnapshot() {
  return leaderboardSettings({ configVersion, training: trainingConfig, metadata: policyArtifactMetadata(), robotId, sensorRigId });
}

async function handlePolicySnapshot(requestId: number) {
  if (replayResponse(requestId)) return;
  if (!Number.isInteger(requestId) || requestId <= highestRequestId) {
    rememberResponse({ type: "policy-snapshot-rejected", requestId, reason: "Stale policy snapshot request" });
    return;
  }
  if (typeof lesson !== "number") {
    rememberResponse({ type: "policy-snapshot-rejected", requestId, reason: "Custom levels do not have a verified leaderboard" });
    return;
  }
  const settings = leaderboardSettingsSnapshot();
  if (!settings) {
    rememberResponse({ type: "policy-snapshot-rejected", requestId, reason: "This reward preset does not have a verified leaderboard" });
    return;
  }
  const resumeAfterSnapshot = phase === "running";
  if (resumeAfterSnapshot) invalidateTrainingLoop();
  await (activeTrainingChunk ?? Promise.resolve());
  const layoutMode = obstacleLayoutModeForScenario(lesson, obstacleLayoutMode);
  if (layoutMode === "custom") throw new Error("Custom policy snapshot reached the built-in leaderboard path");
  const artifact = leaderboardPolicyArtifact({
    settings,
    level: lesson,
    robotId,
    sensorRigId,
    obstacleLayoutMode: layoutMode,
    customLevel,
    arena,
    policy: await engine.policySnapshot(),
  });
  rememberResponse({ type: "policy-snapshot", requestId, artifact });
  if (resumeAfterSnapshot && phase === "running") scheduleTraining();
}

function stats(): TrainerStats {
  const recentRewards = rewardHistory.slice(-COMPLETED_EPISODE_WINDOW);
  const recentSuccesses = successHistory.slice(-COMPLETED_EPISODE_WINDOW);
  const rewardMeanPoints = sampleSeries(rewardMeanHistory, REWARD_CHART_POINTS);
  const elapsedMs = activeTrainingMs + (activeRunStartedAt === null ? 0 : performance.now() - activeRunStartedAt);
  const seconds = Math.max(elapsedMs / 1000, 0.01);
  const leaderboardWindows = leaderboardWindowsByProfile.get(leaderboardProfileKey()) ?? { meanReward: null, successRate: null };
  return {
    algorithmId: trainingConfig.algorithmId,
    sessionId,
    policyVersion,
    policyStateFingerprint: engine.policyStateFingerprint?.() ?? null,
    configVersion,
    configAppliedAtSample,
    runtimeBackend: engine.backend,
    runtimeBackendFallback,
    environmentCount: trainingConfig.rolloutEnvironments,
    rolloutWorkerCount: environments.filter(({ client }) => client.workerBacked).length,
    rolloutWorkerFallback,
    runtimeTensorCount: engine.tensorCount,
    ppoUpdateDiagnostics: engine.ppoUpdateDiagnostics,
    policyMetadata: policyArtifactMetadata(),
    episode: episodeCount,
    challengeStatsStartEpisode,
    updates: engine.updateCount,
    samples: sampleCount,
    samplesPerSecond: Math.round((sampleCount - clockStartSample) / seconds),
    successRate: recentSuccesses.length ? recentSuccesses.filter(Boolean).length / recentSuccesses.length : 0,
    meanReward: recentRewards.length ? recentRewards.reduce((sum, value) => sum + value, 0) / recentRewards.length : 0,
    leaderboardWindows: {
      meanReward: leaderboardWindows.meanReward && { ...leaderboardWindows.meanReward, settings: { ...leaderboardWindows.meanReward.settings, training: { ...leaderboardWindows.meanReward.settings.training } } },
      successRate: leaderboardWindows.successRate && { ...leaderboardWindows.successRate, settings: { ...leaderboardWindows.successRate.settings, training: { ...leaderboardWindows.successRate.settings.training } } },
    },
    bestSteps,
    rewardMeans: rewardMeanPoints.map(({ value }) => value),
    rewardMeanPoints,
    rewardMeanMinimum,
    rewardMeanMaximum,
    configEvents: configEvents.map((event) => ({ ...event, changes: event.changes.map((change) => ({ ...change })) })),
    phase,
    running: phase === "running",
    arena: { ...arena },
    seed: currentSeed(),
  };
}

function finishEpisode(slot: EnvironmentSlot, result: RolloutStepResult) {
  episodeCount += 1;
  rewardHistory.push(slot.reward);
  const rewardMean = rollingMean(rewardHistory, REWARD_MEAN_WINDOW).at(-1) ?? slot.reward;
  rewardMeanMinimum = Math.min(rewardMeanMinimum ?? Infinity, rewardMean);
  rewardMeanMaximum = Math.max(rewardMeanMaximum ?? -Infinity, rewardMean);
  appendBoundedSeries(
    rewardMeanHistory,
    { episode: episodeCount, sample: sampleCount, value: rewardMean, configVersion },
    REWARD_HISTORY_POINT_LIMIT,
  );
  successHistory.push(result.success);
  rewardHistory = rewardHistory.slice(-COMPLETED_EPISODE_WINDOW);
  successHistory = successHistory.slice(-COMPLETED_EPISODE_WINDOW);
  const configIdentity = currentLeaderboardConfigIdentity();
  const scoredWindow = recordLeaderboardEpisode(leaderboardRollingHistory, configIdentity, slot.reward, result.success, COMPLETED_EPISODE_WINDOW);
  leaderboardRollingHistory = scoredWindow.history;
  const settings = scoredWindow.meanReward !== null && scoredWindow.successRate !== null ? leaderboardSettingsSnapshot() : null;
  if (scoredWindow.meanReward !== null && scoredWindow.successRate !== null && settings) {
    const completedWindow = {
      episodeStart: episodeCount - COMPLETED_EPISODE_WINDOW + 1,
      episode: episodeCount,
      meanReward: scoredWindow.meanReward,
      successRate: scoredWindow.successRate,
      policyIdentity: leaderboardPolicyIdentity(),
      configIdentity,
      settings,
    };
    const profileKey = leaderboardProfileKey();
    const leaderboardWindows = leaderboardWindowsByProfile.get(profileKey) ?? { meanReward: null, successRate: null };
    leaderboardWindows.meanReward = selectLeaderboardWindow(leaderboardWindows.meanReward, completedWindow, "meanReward");
    leaderboardWindows.successRate = selectLeaderboardWindow(leaderboardWindows.successRate, completedWindow, "successRate");
    leaderboardWindowsByProfile.set(profileKey, leaderboardWindows);
  }
  if (result.success && (bestSteps === null || result.steps < bestSteps)) bestSteps = result.steps;

  const layoutMode = obstacleLayoutModeForScenario(lesson, obstacleLayoutMode);
  const replay: EpisodeReplay = {
    schemaVersion: 4,
    algorithmId: trainingConfig.algorithmId,
    sessionId,
    policyVersion,
    configVersion,
    configAppliedAtSample,
    runtimeBackend: engine.backend,
    environmentId: slot.environmentId,
    environmentCount: trainingConfig.rolloutEnvironments,
    rolloutWorkerCount: environments.filter(({ client }) => client.workerBacked).length,
    policyMetadata: policyArtifactMetadata(layoutMode),
    episode: episodeCount,
    lesson,
    robotId,
    sensorRigId,
    arena: { ...arena },
    coordinateSpace: "meters",
    seed: currentSeed(),
    obstacleLayoutMode: layoutMode,
    officeLayoutSeed: slot.officeLayoutSeed ?? undefined,
    frames: slot.frames,
    reward: slot.reward,
    success: result.success,
    reason: result.reason ?? "timeout",
    steps: result.steps,
  };
  scope.postMessage({ type: "episode", replay, stats: stats() });
  slot.observation = result.collectorObservation;
  slot.frames = result.resetFrame ? [result.resetFrame] : [];
  slot.officeLayoutSeed = result.resetOfficeLayoutSeed;
  slot.frameStride = 2;
  slot.reward = 0;
}

async function collectBatch(generation: number) {
  const slots = environments;
  if (!slots.length) throw new Error("No rollout collectors are active");
  const previousObservations = slots.map((slot) => slot.observation);
  const selectedActions = await engine.selectActions(previousObservations, slots.map((slot) => slot.environmentId));
  if (generation !== collectorGeneration) throw new StaleCollectorError("Collector generation changed during inference");
  if (selectedActions.length !== slots.length) throw new Error("Network returned the wrong action batch size");
  let results: RolloutStepResult[];
  try {
    results = await Promise.all(slots.map((slot, index) => slot.client.step(selectedActions[index].environmentAction)));
  } catch (error) {
    throw new RolloutExecutionError(errorMessage(error));
  }
  if (generation !== collectorGeneration) throw new StaleCollectorError("Collector generation changed during physics step");

  const transitions: EngineTransition[] = results.map((result, index) => ({
    environmentId: slots[index].environmentId,
    observation: previousObservations[index],
    selectedAction: selectedActions[index],
    reward: result.reward,
    nextObservation: result.nextObservation,
    terminated: result.terminated,
    truncated: result.truncated,
  }));
  const updated = await engine.recordTransitions(transitions);
  if (generation !== collectorGeneration) throw new StaleCollectorError("Collector generation changed during network update");

  sampleCount += results.length;
  results.forEach((result, index) => {
    const slot = slots[index];
    slot.observation = result.collectorObservation;
    slot.reward += result.reward;
    if (result.frame && (result.done || result.steps % slot.frameStride === 0)) {
      // Course runs keep what the policy did on each recorded step, for Lesson 7's action display.
      slot.frames.push(runSampleBudget !== null ? withFrameAction(result.frame, selectedActions[index], sampleCount) : result.frame);
    }
    if (slot.frames.length >= MAX_REPLAY_FRAMES) {
      slot.frames = slot.frames.filter((_, frameIndex) => frameIndex % 2 === 0);
      slot.frameStride *= 2;
    }
    if (result.done) finishEpisode(slot, result);
  });
  return updated;
}

async function trainChunk(loopGeneration: number) {
  if (loopGeneration !== trainingLoopGeneration) return;
  scheduled = false;
  if (phase !== "running") return;
  const generation = collectorGeneration;
  try {
    let updated = false;
    for (
      let batch = 0;
      batch < TRAINING_CHUNK_BATCHES
        && phase === "running"
        && loopGeneration === trainingLoopGeneration
        && !runBudgetReached();
      batch += 1
    ) {
      updated = await collectBatch(generation) || updated;
    }
    if (updated) scope.postMessage({ type: "stats", stats: stats() });
    if (phase === "running" && loopGeneration === trainingLoopGeneration && runBudgetReached()) {
      // A course run stops itself at its budget, exactly, so every run is compared at equal samples.
      haltTraining("paused");
      const snapshot = runValueSnapshots ? { policy: await engine.policySnapshot(), value: await engine.valueSnapshot() } : null;
      const policy = runFinalPolicy ? snapshot?.policy ?? await engine.policySnapshot() : null;
      scope.postMessage({ type: "run-complete", stats: stats(), ...(snapshot ? { snapshot } : {}), ...(policy ? { policy } : {}) });
      return;
    }
  } catch (error) {
    if (
      error instanceof StaleCollectorError
      || generation !== collectorGeneration
      || loopGeneration !== trainingLoopGeneration
    ) return;
    if (error instanceof RolloutExecutionError && environments.some(({ client }) => client.workerBacked)) {
      try {
        await engine.clearExperience("collector");
        await createEnvironments(true);
        scope.postMessage({ type: "stats", stats: stats() });
        if (phase === "running") scheduleTraining();
        return;
      } catch (fallbackError) {
        error = fallbackError;
      }
    }
    haltTraining("paused");
    runtimeBackendFallback = engine.backend === "webgpu"
      ? `WebGPU runtime stopped safely: ${errorMessage(error)}`
      : runtimeBackendFallback;
    scope.postMessage({ type: "runtime-error", reason: errorMessage(error), stats: stats(), config: trainingConfig });
    return;
  }
  if (phase === "running" && loopGeneration === trainingLoopGeneration) scheduleTraining();
}

function scheduleTraining() {
  if (scheduled) return;
  scheduled = true;
  const loopGeneration = trainingLoopGeneration;
  setTimeout(() => {
    if (loopGeneration !== trainingLoopGeneration) return;
    const chunk = trainChunk(loopGeneration);
    activeTrainingChunk = chunk;
    const clearActiveChunk = () => {
      if (activeTrainingChunk === chunk) activeTrainingChunk = null;
    };
    void chunk.then(clearActiveChunk, clearActiveChunk);
  }, 0);
}

function rememberResponse(event: TrainerEvent & { requestId: number }) {
  if (Number.isInteger(event.requestId) && event.requestId > highestRequestId) highestRequestId = event.requestId;
  requestResponses.set(event.requestId, event);
  if (requestResponses.size > 24) requestResponses.delete(Math.min(...requestResponses.keys()));
  scope.postMessage(event);
}

function replayResponse(requestId: number) {
  const previous = requestResponses.get(requestId);
  if (!previous) return false;
  scope.postMessage(previous);
  return true;
}

function rejectCommand(requestId: number, reason: string) {
  rememberResponse({ type: "command-rejected", requestId, reason, stats: stats(), config: trainingConfig });
}

/** Replays the answer to a repeated request and rejects a stale one; true for a new request. */
function admitCommand(requestId: number, staleReason: string) {
  if (replayResponse(requestId)) return false;
  if (!Number.isInteger(requestId) || requestId <= highestRequestId) {
    rejectCommand(requestId, staleReason);
    return false;
  }
  return true;
}

function handlePause(requestId: number): MaybePromise<void> {
  if (!admitCommand(requestId, "Stale control request")) return;
  haltTraining("paused");
  return continueWith(activeTrainingChunk ?? undefined, () => {
    rememberResponse({ type: "paused", requestId, stats: stats() });
  });
}

function finishResume(command: Extract<TrainerCommand, { type: "resume" }>, transition: ReturnType<typeof classifyTrainingConfigTransition>) {
  invalidateTrainingLoop();
  phase = "running";
  startActiveClock();
  rememberResponse({
    type: "resumed",
    requestId: command.requestId,
    config: trainingConfig,
    transition,
    stats: stats(),
  });
  scheduleTraining();
}

function handleResume(command: Extract<TrainerCommand, { type: "resume" }>): MaybePromise<void> {
  if (!admitCommand(command.requestId, "Stale control request")) return;
  if (phase === "running") {
    rejectCommand(command.requestId, "Pause training before applying settings");
    return;
  }
  if (command.expectedSessionId !== sessionId || command.expectedConfigVersion !== configVersion) {
    rejectCommand(command.requestId, "Training state changed before these settings could be applied");
    return;
  }

  const nextConfig = normalizeTrainingConfig(command.config, robotId);
  const transition = classifyTrainingConfigTransition(trainingConfig, nextConfig);
  if (transition.startsFreshPolicy) {
    trainingConfig = nextConfig;
    return continueWith(resetTrainer(), () => continueWith(ensurePreferredBackend(), () => finishResume(command, transition)));
  }

  const resetsRewardNormalization = rewardNormalizationStatsMustReset(trainingConfig, nextConfig);
  trainingConfig = nextConfig;
  let operation: MaybePromise<void> = ensurePreferredBackend();
  operation = continueWith(operation, () => engine.reconfigure(engineRuntimeConfig(nextConfig), transition.resetsOptimizer));
  if (transition.resetsExperience) operation = continueWith(operation, () => engine.clearExperience("all"));
  else if (transition.resetsCollectors) operation = continueWith(operation, () => engine.clearExperience("collector"));
  if (resetsRewardNormalization) operation = continueWith(operation, () => engine.resetRewardNormalization());
  operation = continueWith(operation, () => {
    if (transition.changes.length) {
      configVersion += 1;
      configAppliedAtSample = sampleCount;
      configEvents.push({
        configVersion,
        policyVersion,
        sample: sampleCount,
        episode: episodeCount,
        challengeStatsStartEpisode,
        changes: transition.changes,
      });
    }
    return transition.resetsCollectors ? createEnvironments() : undefined;
  });
  return continueWith(operation, () => finishResume(command, transition));
}

/** A course run: fresh policy, its own seed, the JS CPU engine, and a stop at the budget. */
function handleStartRun(command: Extract<TrainerCommand, { type: "start-run" }>): MaybePromise<void> {
  if (!admitCommand(command.requestId, "Stale run request")) return;
  const nextRobotId = normalizeRobotId(command.robotId);
  const problems = robotSelectionProblems(command.robotId, defaultRobotSensorRigId(nextRobotId));
  if (problems.length > 0) {
    rejectCommand(command.requestId, problems.join(" "));
    return;
  }
  // Course runs drive the level's own floors, Stone garden fixed or randomised; a run's own
  // level (Lesson 5's detour floor) has fixed obstacles only.
  const floors = command.level ? (command.obstacleLayoutMode === "fixed" ? "fixed" : null)
    : typeof command.scenario === "number" ? validatedObstacleLayoutModeForLesson(command.scenario, command.obstacleLayoutMode) : null;
  if (!Number.isSafeInteger(command.seed) || !Number.isSafeInteger(command.sampleBudget) || command.sampleBudget <= 0
    || (floors !== "fixed" && floors !== "randomized")) {
    rejectCommand(command.requestId, "Invalid course run");
    return;
  }
  const prepare = () => {
    // As `createCourseEnvironment` builds it, so the benchmark measures this run.
    lesson = command.level ? "custom" : command.scenario;
    robotId = nextRobotId;
    sensorRigId = defaultRobotSensorRigId(nextRobotId);
    arena = { ...(command.level?.arena ?? DEFAULT_ARENA) };
    customLevel = cloneCustomLevel(command.level ?? DEFAULT_CUSTOM_LEVEL);
    obstacleLayoutMode = floors;
    runSeed = command.seed;
    runSampleBudget = command.sampleBudget;
    runValueSnapshots = command.valueSnapshots === true;
    runFinalPolicy = command.finalPolicy === true;
    trainingConfig = courseRunConfig(command.config, nextRobotId);
  };
  const started = (value?: ValueSnapshot) => {
    phase = "running";
    startActiveClock();
    rememberResponse({ type: "run-started", requestId: command.requestId, stats: stats(), config: trainingConfig, ...(value ? { value } : {}) });
    scheduleTraining();
  };
  return continueWith(resetTrainer(prepare), () => {
    if (!runValueSnapshots) return started();
    const value = engine.valueSnapshot();
    return isPromise(value) ? value.then(started) : started(value);
  });
}

/** Lesson 6's map refresh: reads the value network between batches and never pauses training. */
function handleValueSnapshot(command: Extract<TrainerCommand, { type: "value-snapshot" }>): MaybePromise<void> {
  if (command.sessionId !== sessionId || phase !== "running") return;
  const post = (value: ValueSnapshot) => {
    scope.postMessage({ type: "value-snapshot", sessionId, samples: sampleCount, value });
  };
  const value = engine.valueSnapshot();
  return isPromise(value) ? value.then(post) : post(value);
}

function postReset(requestId: number) {
  rememberResponse({ type: "reset", requestId, stats: stats(), config: trainingConfig });
}

function handleEnvironment(command: Exclude<TrainerCommand, { type: "policy-snapshot" | "pause" | "resume" | "start-run" | "value-snapshot" }>): MaybePromise<void> {
  if (!admitCommand(command.requestId, "Stale environment request")) return;

  const preservesPolicy = command.type === "lesson" || command.type === "custom-level" || command.type === "arena" || command.type === "obstacle-layout";
  if (command.type === "lesson") {
    lesson = command.lesson;
  } else if (command.type === "custom-level") {
    lesson = "custom";
    customLevel = normalizeCustomLevel(command.level, robotId);
    arena = { ...customLevel.arena };
  } else if (command.type === "arena") {
    arena = normalizeArenaDimensions(command.arena);
    customLevel = normalizeCustomLevel({ ...customLevel, arena }, robotId);
  } else if (command.type === "obstacle-layout") {
    obstacleLayoutMode = command.mode;
  } else if (command.type === "robot") {
    const problems = robotSelectionProblems(command.robotId, command.sensorRigId);
    if (problems.length > 0) {
      rejectCommand(command.requestId, problems.join(" "));
      return;
    }
    robotId = normalizeRobotId(command.robotId);
    sensorRigId = command.sensorRigId;
    customLevel = normalizeCustomLevel(customLevel, robotId);
    trainingConfig = normalizeTrainingConfig(trainingConfig, robotId);
  }
  return continueWith(preservesPolicy ? resetChallenge() : resetTrainer(), () => postReset(command.requestId));
}

function handleCommand(command: TrainerCommand): MaybePromise<void> {
  if (command.type === "policy-snapshot") return handlePolicySnapshot(command.requestId);
  if (command.type === "pause") return handlePause(command.requestId);
  if (command.type === "resume") return handleResume(command);
  if (command.type === "start-run") return handleStartRun(command);
  if (command.type === "value-snapshot") return handleValueSnapshot(command);
  return handleEnvironment(command);
}

function reportCommandFailure(error: unknown) {
  haltTraining("paused");
  scope.postMessage({ type: "runtime-error", reason: errorMessage(error), stats: stats(), config: trainingConfig });
}

const pendingCommands: TrainerCommand[] = [];
let commandBusy = true;

function drainCommands() {
  while (!commandBusy && pendingCommands.length) {
    const command = pendingCommands.shift();
    if (!command) return;
    try {
      const result = handleCommand(command);
      if (!isPromise(result)) continue;
      commandBusy = true;
      void result
        .catch((error) => reportCommandFailure(error))
        .finally(() => {
          commandBusy = false;
          drainCommands();
        });
    } catch (error) {
      reportCommandFailure(error);
    }
  }
}

scope.onmessage = (event) => {
  pendingCommands.push(event.data);
  drainCommands();
};

Promise.resolve(resetTrainer())
  .then(() => {
    scope.postMessage({ type: "ready", stats: stats(), config: trainingConfig });
    commandBusy = false;
    drainCommands();
  })
  .catch((error) => reportCommandFailure(error));

export {};
