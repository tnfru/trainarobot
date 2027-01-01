import { arenaDiagonal } from "../arena.ts";
import { observationSize } from "../environment.ts";
import type { PolicySnapshot, ValueSnapshot } from "../policy-snapshot.ts";
import { getRobotProfile, type RobotId } from "../robots.ts";
import { createCpuRuntimeTrainingEngine, type RuntimeTrainingEngine } from "../runtime-training-engine.ts";
import { seededRandom } from "../seeded-random.ts";
import { policyMetadataForOptions, type SelectedTrainingAction } from "../training-engine.ts";
import { environmentSeed, trainerSeeds } from "../trainer-seeds.ts";
import type { CustomLevel, LessonId, ObstacleLayoutMode, TrainingConfig } from "../types.ts";
import { createCourseEnvironment } from "./course-environment.ts";
import { policySigma } from "./policy-sigma.ts";
import { LESSON_SUCCESS_WINDOW, RunTracker, type RunProgress } from "./run-tracker.ts";
import { TRAIL_FAN_SIZE } from "./trails.ts";
import { TryBehaviour, type TrySummary } from "./try-behaviour.ts";

export type SimulatedRunOptions = {
  scenario: LessonId;
  /** A fixed level that replaces the scenario's floor, as a lesson run's `level` does in the trainer worker. */
  level?: CustomLevel;
  /** "randomized" draws a new obstacle layout every try, as the trainer worker's start-run does. */
  floors?: ObstacleLayoutMode;
  robotId: RobotId;
  /** Already normalized, e.g. by `courseRunConfig`. */
  config: TrainingConfig;
  /** The run seed; null runs the lab's session-id derivation for `sessionId`. */
  seed: number | null;
  sessionId?: number;
  sampleBudget: number;
  /** Sample counts at which to keep the value and actor snapshots (Lesson 6's map during the run). */
  snapshotsAt?: readonly number[];
  /** Runs after every batch; `scripts/value-map-slowdown.ts` times Lesson 6's map refresh with it. */
  onBatch?: (engine: RuntimeTrainingEngine, samples: number) => void;
};

export type RunSnapshot = { samples: number; policy: PolicySnapshot; value: ValueSnapshot };

export type SimulatedRun = RunProgress & {
  collisionShare: number;
  /** CPU engine state after the run (policy and optimizer), for determinism checks. */
  policyStateFingerprint: string;
  /** The trained policy at the budget, as the trainer worker exports it. */
  policy: PolicySnapshot;
  /** The value network at the budget, for Lesson 6's value map. */
  value: ValueSnapshot;
  /** One entry per `snapshotsAt` count, taken after the first batch that reaches it. */
  snapshots: RunSnapshot[];
  /** State right after the first PPO update. */
  firstUpdateFingerprint: string | null;
  approximateKls: number[];
  /** Behaviour of the last `LESSON_SUCCESS_WINDOW` tries, means per try. */
  pathLength: number;
  meanTurnRate: number;
  nearPayReturn: number;
  /** Mean wobble of the last `TRAIL_FAN_SIZE` tries, the trails the fan shows. */
  trailWobble: number;
};

function meanOf(summaries: readonly TrySummary[], key: keyof TrySummary) {
  return summaries.length ? summaries.reduce((sum, summary) => sum + summary[key], 0) / summaries.length : 0;
}

/**
 * One course run in Node, step for step what `workers/trainer.worker.ts` does with the JS
 * CPU engine: batched action selection over the rollout environments, then physics, then
 * the transitions, and the budget checked after every batch. The browser and the course
 * benchmark therefore see the same numbers on the same seed.
 */
export function simulateRun(options: SimulatedRunOptions): SimulatedRun {
  const { config, robotId, scenario, sampleBudget } = options;
  const seeds = trainerSeeds(options.seed, options.sessionId ?? 0);
  const engine = createCpuRuntimeTrainingEngine({
    ...config,
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    driveModel: getRobotProfile(robotId).simulationSpec.drive.model,
    random: seededRandom(seeds.engine),
  });
  const { actionSize } = policyMetadataForOptions({ ...config, observationSize: observationSize(config.lidarRays, config.lidarFrameStack), driveModel: getRobotProfile(robotId).simulationSpec.drive.model });
  const slots = Array.from({ length: config.rolloutEnvironments }, (_, environmentId) => {
    const seed = environmentSeed(seeds.seed, environmentId);
    const environment = createCourseEnvironment(scenario, robotId, config, seed, { level: options.level, floors: options.floors });
    const observation = environment.reset();
    return { environmentId, environment, observation, reward: 0, behaviour: new TryBehaviour(environment, arenaDiagonal(environment.arena)) };
  });
  const summaries: TrySummary[] = [];
  const tracker = new RunTracker(sampleBudget);
  const approximateKls: number[] = [];
  let collisions = 0;
  let samples = 0;
  let firstUpdateFingerprint: string | null = null;
  const snapshots: RunSnapshot[] = [];
  const pendingSnapshots = [...(options.snapshotsAt ?? [])].sort((a, b) => a - b);
  const takeSnapshots = () => {
    while (pendingSnapshots.length && samples >= pendingSnapshots[0]) {
      pendingSnapshots.shift();
      // The CPU engine answers synchronously; reading the networks changes no state.
      snapshots.push({ samples, policy: engine.policySnapshot() as PolicySnapshot, value: engine.valueSnapshot() as ValueSnapshot });
    }
  };
  takeSnapshots();
  while (samples < sampleBudget) {
    const observations = slots.map((slot) => slot.observation);
    // The CPU engine answers synchronously.
    const actions = engine.selectActions(observations, slots.map((slot) => slot.environmentId)) as SelectedTrainingAction[];
    const results = slots.map((slot, index) => slot.environment.step(actions[index].environmentAction));
    const updated = engine.recordTransitions(results.map((result, index) => ({
      environmentId: slots[index].environmentId,
      observation: observations[index],
      selectedAction: actions[index],
      reward: result.reward,
      nextObservation: result.observation,
      terminated: result.terminated,
      truncated: result.truncated,
    }))) as boolean;
    samples += results.length;
    if (updated) {
      const diagnostics = engine.ppoUpdateDiagnostics;
      if (diagnostics) {
        approximateKls.push(diagnostics.approximateKl);
        tracker.recordUpdate(diagnostics.approximateKl, samples, policySigma(diagnostics, actionSize));
      }
      firstUpdateFingerprint ??= engine.policyStateFingerprint?.() ?? null;
    }
    results.forEach((result, index) => {
      const slot = slots[index];
      slot.reward += result.reward;
      slot.behaviour.step(slot.environment);
      if (!result.done) {
        slot.observation = result.observation;
        return;
      }
      if (result.reason === "collision") collisions += 1;
      tracker.recordTry(result.success, samples, slot.reward, result.reason ?? "timeout");
      summaries.push(slot.behaviour.summary());
      slot.observation = slot.environment.reset();
      slot.reward = 0;
      slot.behaviour = new TryBehaviour(slot.environment, arenaDiagonal(slot.environment.arena));
    });
    tracker.recordSamples(samples);
    takeSnapshots();
    options.onBatch?.(engine, samples);
  }
  const progress = tracker.progress();
  return {
    ...progress,
    collisionShare: progress.tries ? collisions / progress.tries : 0,
    policyStateFingerprint: engine.policyStateFingerprint?.() ?? "",
    // The CPU engine answers synchronously.
    policy: engine.policySnapshot() as PolicySnapshot,
    value: engine.valueSnapshot() as ValueSnapshot,
    snapshots,
    firstUpdateFingerprint,
    approximateKls,
    pathLength: meanOf(summaries.slice(-LESSON_SUCCESS_WINDOW), "pathLength"),
    meanTurnRate: meanOf(summaries.slice(-LESSON_SUCCESS_WINDOW), "meanTurnRate"),
    nearPayReturn: meanOf(summaries.slice(-LESSON_SUCCESS_WINDOW), "nearPayReturn"),
    trailWobble: meanOf(summaries.slice(-TRAIL_FAN_SIZE), "wobble"),
  };
}
