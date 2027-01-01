import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";

import { DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../lib/config.ts";
import { observationSize, RobotEnvironment } from "../lib/environment.ts";
import { DEFAULT_ROBOT_ID, getRobotProfile } from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import { generalizedAdvantagesByEnvironment } from "../lib/ppo.ts";
import type { TrainingEngine } from "../lib/training-engine.ts";
import type { LessonId, TrainingConfig } from "../lib/types.ts";

const DEFAULT_HORIZONS = [360, 540, 720, 1_080] as const;
const DEFAULT_SEEDS = [17, 29, 47] as const;
const DEFAULT_LEVELS = [2] as const satisfies readonly LessonId[];
const ROLLING_WINDOW = 250;

type Options = {
  horizons: number[];
  seeds: number[];
  levels: LessonId[];
  steps: number;
  evaluateEvery: number;
  evaluationEpisodes: number;
  outputPath: string;
};

type PolicySnapshot = {
  observationSize: number;
  hiddenLayers: number[];
  actionSize: number;
  actorGroups: Float64Array[];
  criticGroups: Float64Array[];
};

type RolloutTransition = {
  environmentId: number;
  value: number;
  reward: number;
  terminated: boolean;
  truncated: boolean;
  nextObservation: number[];
  observation: number[];
};

type Episode = {
  reward: number;
  success: boolean;
  reason: "goal" | "collision" | "timeout";
  steps: number;
};

type Evaluation = {
  sample: number;
  successRate: number;
  meanReward: number;
  reasonShares: ReturnType<typeof reasonShares>;
};

function option(args: string[], name: string) {
  const prefix = `--${name}=`;
  return args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

function integer(value: string | undefined, fallback: number, name: string) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`--${name} must be a positive integer`);
  return parsed;
}

function integerList(value: string | undefined, fallback: readonly number[], name: string) {
  const parsed = value === undefined ? [...fallback] : value.split(",").map(Number);
  if (!parsed.length || parsed.some((item) => !Number.isSafeInteger(item) || item < 1)) {
    throw new Error(`--${name} must be a comma-separated positive integer list`);
  }
  return parsed;
}

function parseOptions(args: string[]): Options {
  const levels = integerList(option(args, "levels"), DEFAULT_LEVELS, "levels") as LessonId[];
  if (levels.some((level) => level !== 2 && level !== 4)) throw new Error("--levels supports only 2 and 4");
  const steps = integer(option(args, "steps"), 60_000, "steps");
  if (steps % DEFAULT_TRAINING_CONFIG.rolloutEnvironments !== 0) {
    throw new Error(`--steps must be divisible by ${DEFAULT_TRAINING_CONFIG.rolloutEnvironments}`);
  }
  return {
    horizons: integerList(option(args, "horizons"), DEFAULT_HORIZONS, "horizons"),
    seeds: integerList(option(args, "seeds"), DEFAULT_SEEDS, "seeds"),
    levels,
    steps,
    evaluateEvery: integer(option(args, "eval-every"), 10_000, "eval-every"),
    evaluationEpisodes: integer(option(args, "eval-episodes"), 24, "eval-episodes"),
    outputPath: option(args, "output") ?? "experiments/horizon-sweep/results.json",
  };
}

function mixSeed(seed: number, value: number) {
  let mixed = (seed ^ Math.imul(value + 1, 0x9e3779b9)) >>> 0;
  mixed ^= mixed >>> 16;
  mixed = Math.imul(mixed, 0x85ebca6b) >>> 0;
  return (mixed ^ (mixed >>> 13)) >>> 0;
}

function mean(values: readonly number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function median(values: readonly number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function round(value: number, digits = 6) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function variance(values: readonly number[]) {
  const average = mean(values);
  return mean(values.map((value) => (value - average) ** 2));
}

function reasonShares(episodes: readonly Pick<Episode, "reason">[]) {
  const count = Math.max(episodes.length, 1);
  return {
    goal: episodes.filter(({ reason }) => reason === "goal").length / count,
    collision: episodes.filter(({ reason }) => reason === "collision").length / count,
    timeout: episodes.filter(({ reason }) => reason === "timeout").length / count,
  };
}

function denseOutput(input: readonly number[], groups: readonly Float64Array[], sizes: readonly number[]) {
  let values = [...input];
  for (let layer = 0; layer < sizes.length - 1; layer += 1) {
    const inputSize = sizes[layer];
    const outputSize = sizes[layer + 1];
    const weights = groups[layer * 2];
    const biases = groups[layer * 2 + 1];
    const output = new Array<number>(outputSize);
    const finalLayer = layer === sizes.length - 2;
    for (let outputIndex = 0; outputIndex < outputSize; outputIndex += 1) {
      let sum = biases[outputIndex];
      const offset = outputIndex * inputSize;
      for (let inputIndex = 0; inputIndex < inputSize; inputIndex += 1) {
        sum += weights[offset + inputIndex] * values[inputIndex];
      }
      output[outputIndex] = finalLayer ? sum : Math.tanh(sum);
    }
    values = output;
  }
  return values;
}

function policySnapshot(engine: TrainingEngine): PolicySnapshot {
  const diagnostics = engine.diagnostics();
  const metadata = diagnostics.metadata;
  const groupsPerNetwork = (metadata.hiddenLayers.length + 1) * 2;
  if (diagnostics.algorithmId !== "ppo" || diagnostics.policyParameters.length !== groupsPerNetwork * 2 + 1) {
    throw new Error("Could not decode PPO policy diagnostics");
  }
  return {
    observationSize: metadata.observationSize,
    hiddenLayers: [...metadata.hiddenLayers],
    actionSize: metadata.actionSize,
    actorGroups: diagnostics.policyParameters.slice(0, groupsPerNetwork),
    criticGroups: diagnostics.policyParameters.slice(groupsPerNetwork, groupsPerNetwork * 2),
  };
}

function actorMean(snapshot: PolicySnapshot, observation: readonly number[]) {
  return denseOutput(observation, snapshot.actorGroups, [
    snapshot.observationSize,
    ...snapshot.hiddenLayers,
    snapshot.actionSize,
  ]);
}

function criticValue(snapshot: PolicySnapshot, observation: readonly number[]) {
  return denseOutput(observation, snapshot.criticGroups, [
    snapshot.observationSize,
    ...snapshot.hiddenLayers,
    1,
  ])[0];
}

function configForBenchmark() {
  return normalizeTrainingConfig({
    ...DEFAULT_TRAINING_CONFIG,
    algorithmId: "ppo",
    computeBackend: "cpu",
    normalizeRewardMagnitude: false,
    rewardPreset: "product",
  }, DEFAULT_ROBOT_ID);
}

function engineFor(config: TrainingConfig, seed: number) {
  const profile = getRobotProfile(DEFAULT_ROBOT_ID);
  return createTrainingEngine({
    ...config,
    algorithmId: "ppo",
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    driveModel: profile.simulationSpec.drive.model,
    random: seededRandom(mixSeed(seed, 0x50504f)),
  });
}

function stepWithHorizon(environment: RobotEnvironment, action: number[], horizon: number) {
  const result = environment.step(action);
  if (result.terminated) return result;
  if (environment.steps === horizon && !result.truncated) {
    return {
      ...result,
      reward: result.reward - 2,
      done: true,
      terminated: false,
      truncated: true,
      reason: "timeout" as const,
    };
  }
  if (result.truncated && environment.steps < horizon) {
    return {
      ...result,
      reward: result.reward + 2,
      done: false,
      terminated: false,
      truncated: false,
      reason: null,
    };
  }
  return result;
}

function evaluate(
  snapshot: PolicySnapshot,
  config: TrainingConfig,
  level: LessonId,
  horizon: number,
  seed: number,
  sample: number,
  episodeCount: number,
): Evaluation {
  const episodes: Episode[] = [];
  for (let episode = 0; episode < episodeCount; episode += 1) {
    const environment = new RobotEnvironment(
      level,
      seededRandom(mixSeed(mixSeed(seed, level), 20_000 + episode)),
      { arena: DEFAULT_ARENA, training: config },
    );
    let observation = environment.reset();
    let reward = 0;
    while (true) {
      const result = stepWithHorizon(environment, actorMean(snapshot, observation), horizon);
      reward += result.reward;
      if (result.done) {
        episodes.push({
          reward,
          success: result.success,
          reason: result.reason ?? "timeout",
          steps: environment.steps,
        });
        break;
      }
      observation = result.observation;
    }
  }
  return {
    sample,
    successRate: episodes.filter(({ success }) => success).length / episodes.length,
    meanReward: mean(episodes.map(({ reward }) => reward)),
    reasonShares: reasonShares(episodes),
  };
}

function updateTelemetry(
  transitions: readonly RolloutTransition[],
  before: PolicySnapshot,
  after: PolicySnapshot,
  config: TrainingConfig,
) {
  const { returns } = generalizedAdvantagesByEnvironment(transitions.map((transition) => ({
    environmentId: transition.environmentId,
    value: transition.value,
    reward: transition.reward,
    terminated: transition.terminated,
    truncated: transition.truncated,
    nextValue: transition.terminated ? 0 : criticValue(before, transition.nextObservation),
  })), config.discountFactor, config.ppoGaeLambda);
  const predictionsBefore = transitions.map(({ observation }) => criticValue(before, observation));
  const predictionsAfter = transitions.map(({ observation }) => criticValue(after, observation));
  const errorsBefore = returns.map((value, index) => value - predictionsBefore[index]);
  const errorsAfter = returns.map((value, index) => value - predictionsAfter[index]);
  const returnVariance = variance(returns);
  return {
    valueLossBefore: mean(errorsBefore.map((error) => error ** 2)) / 2,
    valueLossAfter: mean(errorsAfter.map((error) => error ** 2)) / 2,
    explainedVarianceBefore: returnVariance > 1e-12 ? 1 - variance(errorsBefore) / returnVariance : 0,
    explainedVarianceAfter: returnVariance > 1e-12 ? 1 - variance(errorsAfter) / returnVariance : 0,
  };
}

function evaluationAuc(evaluations: readonly Evaluation[], budget: number) {
  let area = 0;
  for (let index = 1; index < evaluations.length; index += 1) {
    const previous = evaluations[index - 1];
    const current = evaluations[index];
    area += (current.sample - previous.sample) * (current.successRate + previous.successRate) / 2;
  }
  return area / budget;
}

function run(level: LessonId, horizon: number, seed: number, options: Options) {
  const started = performance.now();
  const config = configForBenchmark();
  const engine = engineFor(config, seed);
  const environments = Array.from({ length: config.rolloutEnvironments }, (_, environmentId) => {
    const environment = new RobotEnvironment(
      level,
      seededRandom(mixSeed(mixSeed(seed, level), environmentId)),
      { arena: DEFAULT_ARENA, training: config },
    );
    return {
      environmentId,
      environment,
      observation: environment.reset(),
      reward: 0,
    };
  });
  const episodes: Episode[] = [];
  const evaluations: Evaluation[] = [];
  const telemetry: ReturnType<typeof updateTelemetry>[] = [];
  let transitions: RolloutTransition[] = [];
  let before = policySnapshot(engine);
  let samples = 0;
  let nextEvaluation = 0;

  const evaluateCurrent = () => evaluations.push(evaluate(
    policySnapshot(engine),
    config,
    level,
    horizon,
    seed,
    samples,
    options.evaluationEpisodes,
  ));

  while (samples < options.steps) {
    if (samples >= nextEvaluation) {
      evaluateCurrent();
      nextEvaluation += options.evaluateEvery;
    }
    for (const slot of environments) {
      const observation = slot.observation;
      const selectedAction = engine.selectAction(observation, slot.environmentId);
      const context = selectedAction.context as { value: number };
      const result = stepWithHorizon(slot.environment, selectedAction.environmentAction, horizon);
      transitions.push({
        environmentId: slot.environmentId,
        value: context.value,
        reward: result.reward,
        terminated: result.terminated,
        truncated: result.truncated,
        nextObservation: result.observation,
        observation,
      });
      const updated = engine.recordTransition({
        environmentId: slot.environmentId,
        observation,
        selectedAction,
        reward: result.reward,
        nextObservation: result.observation,
        terminated: result.terminated,
        truncated: result.truncated,
      });
      slot.reward += result.reward;
      if (updated) {
        const after = policySnapshot(engine);
        telemetry.push(updateTelemetry(transitions, before, after, config));
        transitions = [];
        before = after;
      }
      if (result.done) {
        episodes.push({
          reward: slot.reward,
          success: result.success,
          reason: result.reason ?? "timeout",
          steps: slot.environment.steps,
        });
        slot.observation = slot.environment.reset();
        slot.reward = 0;
      } else {
        slot.observation = result.observation;
      }
      samples += 1;
    }
  }
  if (evaluations.at(-1)?.sample !== samples) evaluateCurrent();
  const tail = episodes.slice(-ROLLING_WINDOW);
  return {
    level,
    horizon,
    seed,
    samples,
    updates: engine.updateCount,
    evaluation: {
      final: evaluations.at(-1),
      successAuc: round(evaluationAuc(evaluations, options.steps)),
      checkpoints: evaluations,
    },
    training: {
      episodes: episodes.length,
      finalRollingSuccess: round(tail.filter(({ success }) => success).length / Math.max(tail.length, 1)),
      finalRollingMeanReward: round(mean(tail.map(({ reward }) => reward))),
      reasonShares: reasonShares(tail),
    },
    critic: {
      medianValueLossBefore: round(median(telemetry.map(({ valueLossBefore }) => valueLossBefore))),
      medianValueLossAfter: round(median(telemetry.map(({ valueLossAfter }) => valueLossAfter))),
      medianExplainedVarianceBefore: round(median(telemetry.map(({ explainedVarianceBefore }) => explainedVarianceBefore))),
      medianExplainedVarianceAfter: round(median(telemetry.map(({ explainedVarianceAfter }) => explainedVarianceAfter))),
    },
    wallMs: Math.round(performance.now() - started),
  };
}

function aggregates(runs: ReturnType<typeof run>[]) {
  return Object.fromEntries([...new Set(runs.map(({ level }) => level))].map((level) => [
    level,
    Object.fromEntries([...new Set(runs.filter((run) => run.level === level).map(({ horizon }) => horizon))].map((horizon) => {
      const group = runs.filter((run) => run.level === level && run.horizon === horizon);
      return [horizon, {
        seeds: group.length,
        medianFinalEvaluationSuccess: round(median(group.map(({ evaluation }) => evaluation.final?.successRate ?? 0))),
        medianEvaluationSuccessAuc: round(median(group.map(({ evaluation }) => evaluation.successAuc))),
        medianTrainingSuccess: round(median(group.map(({ training }) => training.finalRollingSuccess))),
        medianGoalShare: round(median(group.map(({ training }) => training.reasonShares.goal))),
        medianCollisionShare: round(median(group.map(({ training }) => training.reasonShares.collision))),
        medianTimeoutShare: round(median(group.map(({ training }) => training.reasonShares.timeout))),
        medianValueLossBefore: round(median(group.map(({ critic }) => critic.medianValueLossBefore))),
        medianExplainedVarianceBefore: round(median(group.map(({ critic }) => critic.medianExplainedVarianceBefore))),
        medianWallMs: round(median(group.map(({ wallMs }) => wallMs)), 0),
      }];
    })),
  ]));
}

const options = parseOptions(process.argv.slice(2));
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const outputPath = resolve(options.outputPath);
const runs: ReturnType<typeof run>[] = [];

for (const level of options.levels) {
  for (const horizon of options.horizons) {
    for (const seed of options.seeds) {
      const result = run(level, horizon, seed, options);
      runs.push(result);
      mkdirSync(dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, `${JSON.stringify({
        schemaVersion: 1,
        partial: true,
        sourceRevision: revision,
        options,
        config: configForBenchmark(),
        aggregates: aggregates(runs),
        runs,
      }, null, 2)}\n`);
      process.stderr.write(
        `HORIZON_PROGRESS level=${level} horizon=${horizon} seed=${seed} eval=${result.evaluation.final?.successRate.toFixed(3)} auc=${result.evaluation.successAuc.toFixed(3)} timeout=${result.training.reasonShares.timeout.toFixed(3)} wallMs=${result.wallMs}\n`,
      );
    }
  }
}

const artifact = {
  schemaVersion: 1,
  benchmark: "timeout-truncation-horizon-sweep",
  partial: false,
  sourceRevision: revision,
  createdAt: new Date().toISOString(),
  runtime: { node: process.version, platform: process.platform, architecture: process.arch },
  protocol: {
    algorithm: "ppo",
    backend: "js-cpu",
    arena: DEFAULT_ARENA,
    robotId: DEFAULT_ROBOT_ID,
    rewardNormalization: false,
    deterministicEvaluationEpisodes: options.evaluationEpisodes,
    fixedEnvironmentStepBudget: options.steps,
    freshPolicyPerRun: true,
  },
  options,
  config: configForBenchmark(),
  aggregates: aggregates(runs),
  runs,
};
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`HORIZON_SWEEP ${JSON.stringify({ outputPath, aggregates: artifact.aggregates })}`);
