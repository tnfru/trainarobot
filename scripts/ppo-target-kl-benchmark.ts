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
import type { TrainingEngine } from "../lib/training-engine.ts";
import type { LessonId, PpoUpdateDiagnostics, TrainingConfig } from "../lib/types.ts";

const DEFAULT_SEEDS = [17, 29, 47] as const;
const DEFAULT_LEVELS = [2, 4] as const satisfies readonly LessonId[];
const DEFAULT_TARGETS = [0, 0.01] as const;

type Options = {
  levels: LessonId[];
  seeds: number[];
  targets: number[];
  steps: number;
  evaluateEvery: number;
  evaluationEpisodes: number;
  epochs: number;
  outputPath: string;
  label: string;
};

type PolicySnapshot = {
  observationSize: number;
  hiddenLayers: number[];
  actionSize: number;
  actorGroups: Float64Array[];
};

type Evaluation = {
  sample: number;
  successRate: number;
  meanReward: number;
};

function option(args: string[], name: string) {
  const prefix = `--${name}=`;
  return args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

function positiveInteger(value: string | undefined, fallback: number, name: string) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`--${name} must be a positive integer`);
  return parsed;
}

function numberList(value: string | undefined, fallback: readonly number[], name: string) {
  const parsed = value === undefined ? [...fallback] : value.split(",").map(Number);
  if (!parsed.length || parsed.some((item) => !Number.isFinite(item) || item < 0)) {
    throw new Error(`--${name} must be a comma-separated non-negative number list`);
  }
  return parsed;
}

function parseOptions(args: string[]): Options {
  const levels = numberList(option(args, "levels"), DEFAULT_LEVELS, "levels") as LessonId[];
  if (levels.some((level) => level !== 2 && level !== 4)) throw new Error("--levels supports only 2 and 4");
  const steps = positiveInteger(option(args, "steps"), 60_000, "steps");
  if (steps % 4 !== 0) throw new Error("--steps must be divisible by four rollout environments");
  return {
    levels,
    seeds: numberList(option(args, "seeds"), DEFAULT_SEEDS, "seeds"),
    targets: numberList(option(args, "targets"), DEFAULT_TARGETS, "targets"),
    steps,
    evaluateEvery: positiveInteger(option(args, "eval-every"), 10_000, "eval-every"),
    evaluationEpisodes: positiveInteger(option(args, "eval-episodes"), 24, "eval-episodes"),
    epochs: positiveInteger(option(args, "epochs"), 2, "epochs"),
    outputPath: option(args, "output") ?? "experiments/ppo-target-kl/results.json",
    label: option(args, "label") ?? "controlled-main-comparison",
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

function percentile(values: readonly number[], quantile: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * quantile))];
}

function round(value: number, digits = 6) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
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
  };
}

function actorMean(snapshot: PolicySnapshot, observation: readonly number[]) {
  return denseOutput(observation, snapshot.actorGroups, [
    snapshot.observationSize,
    ...snapshot.hiddenLayers,
    snapshot.actionSize,
  ]);
}

function configForBenchmark(targetKl: number, epochs: number) {
  return normalizeTrainingConfig({
    ...DEFAULT_TRAINING_CONFIG,
    algorithmId: "ppo",
    computeBackend: "cpu",
    normalizeRewardMagnitude: false,
    rewardPreset: "product",
    rolloutEnvironments: 4,
    ppoRolloutSteps: 512,
    ppoEpochs: epochs,
    ppoMinibatchSize: 64,
    ppoTargetKl: targetKl,
    networkPreset: "custom",
    networkDepth: 2,
    networkWidth: 64,
  }, DEFAULT_ROBOT_ID);
}

function engineFor(config: TrainingConfig, seed: number) {
  return createTrainingEngine({
    ...config,
    algorithmId: "ppo",
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    driveModel: getRobotProfile(DEFAULT_ROBOT_ID).simulationSpec.drive.model,
    random: seededRandom(mixSeed(seed, 0x4b4c)),
  });
}

function evaluate(
  snapshot: PolicySnapshot,
  config: TrainingConfig,
  level: LessonId,
  seed: number,
  sample: number,
  episodeCount: number,
): Evaluation {
  const rewards: number[] = [];
  let successes = 0;
  for (let episode = 0; episode < episodeCount; episode += 1) {
    const environment = new RobotEnvironment(
      level,
      seededRandom(mixSeed(mixSeed(seed, level), 20_000 + episode)),
      { arena: DEFAULT_ARENA, training: config },
    );
    let observation = environment.reset();
    let reward = 0;
    while (true) {
      const result = environment.step(actorMean(snapshot, observation));
      reward += result.reward;
      if (result.done) {
        if (result.success) successes += 1;
        rewards.push(reward);
        break;
      }
      observation = result.observation;
    }
  }
  return {
    sample,
    successRate: successes / episodeCount,
    meanReward: mean(rewards),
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

function run(level: LessonId, targetKl: number, seed: number, options: Options) {
  const started = performance.now();
  let evaluationMs = 0;
  const config = configForBenchmark(targetKl, options.epochs);
  const engine = engineFor(config, seed);
  const environments = Array.from({ length: config.rolloutEnvironments }, (_, environmentId) => {
    const environment = new RobotEnvironment(
      level,
      seededRandom(mixSeed(mixSeed(seed, level), environmentId)),
      { arena: DEFAULT_ARENA, training: config },
    );
    return { environmentId, environment, observation: environment.reset() };
  });
  const evaluations: Evaluation[] = [];
  const updateDiagnostics: PpoUpdateDiagnostics[] = [];
  let samples = 0;
  let nextEvaluation = 0;

  const evaluateCurrent = () => {
    const evaluationStarted = performance.now();
    evaluations.push(evaluate(
      policySnapshot(engine),
      config,
      level,
      seed,
      samples,
      options.evaluationEpisodes,
    ));
    evaluationMs += performance.now() - evaluationStarted;
  };

  while (samples < options.steps) {
    if (samples >= nextEvaluation) {
      evaluateCurrent();
      nextEvaluation += options.evaluateEvery;
    }
    for (const slot of environments) {
      const observation = slot.observation;
      const selectedAction = engine.selectAction(observation, slot.environmentId);
      const result = slot.environment.step(selectedAction.environmentAction);
      const updated = engine.recordTransition({
        environmentId: slot.environmentId,
        observation,
        selectedAction,
        reward: result.reward,
        nextObservation: result.observation,
        terminated: result.terminated,
        truncated: result.truncated,
      });
      if (updated && engine.ppoUpdateDiagnostics) updateDiagnostics.push(engine.ppoUpdateDiagnostics);
      slot.observation = result.done ? slot.environment.reset() : result.observation;
      samples += 1;
    }
  }
  if (evaluations.at(-1)?.sample !== samples) evaluateCurrent();
  const final = evaluations.at(-1)!;
  const peakSuccessRate = Math.max(...evaluations.map(({ successRate }) => successRate));
  const totalWallMs = performance.now() - started;
  return {
    level,
    targetKl,
    seed,
    samples,
    updates: engine.updateCount,
    evaluation: {
      final,
      successAuc: round(evaluationAuc(evaluations, options.steps)),
      peakSuccessRate: round(peakSuccessRate),
      peakToFinalDrawdown: round(peakSuccessRate - final.successRate),
      checkpoints: evaluations,
    },
    updatesDiagnostics: {
      observedUpdates: updateDiagnostics.length,
      meanApproximateKl: round(mean(updateDiagnostics.map(({ approximateKl }) => approximateKl))),
      medianApproximateKl: round(median(updateDiagnostics.map(({ approximateKl }) => approximateKl))),
      p95ApproximateKl: round(percentile(updateDiagnostics.map(({ approximateKl }) => approximateKl), 0.95)),
      maximumApproximateKl: round(Math.max(0, ...updateDiagnostics.map(({ approximateKl }) => approximateKl))),
      meanClipFraction: round(mean(updateDiagnostics.map(({ clipFraction }) => clipFraction))),
      meanExecutedEpochs: round(mean(updateDiagnostics.map(({ executedEpochs }) => executedEpochs))),
      earlyStopFrequency: round(updateDiagnostics.filter(({ earlyStopped }) => earlyStopped).length / Math.max(1, updateDiagnostics.length)),
    },
    runtime: {
      trainingWallMs: Math.round(totalWallMs - evaluationMs),
      evaluationWallMs: Math.round(evaluationMs),
      totalWallMs: Math.round(totalWallMs),
    },
  };
}

function aggregates(runs: ReturnType<typeof run>[]) {
  return Object.fromEntries([...new Set(runs.map(({ level }) => level))].map((level) => [
    level,
    Object.fromEntries([...new Set(runs.filter((run) => run.level === level).map(({ targetKl }) => targetKl))].map((targetKl) => {
      const group = runs.filter((run) => run.level === level && run.targetKl === targetKl);
      return [targetKl === 0 ? "disabled" : targetKl.toFixed(3), {
        seeds: group.length,
        medianFinalSuccess: round(median(group.map(({ evaluation }) => evaluation.final.successRate))),
        worstFinalSuccess: round(Math.min(...group.map(({ evaluation }) => evaluation.final.successRate))),
        medianSuccessAuc: round(median(group.map(({ evaluation }) => evaluation.successAuc))),
        medianPeakToFinalDrawdown: round(median(group.map(({ evaluation }) => evaluation.peakToFinalDrawdown))),
        medianApproximateKl: round(median(group.map(({ updatesDiagnostics }) => updatesDiagnostics.medianApproximateKl))),
        medianP95ApproximateKl: round(median(group.map(({ updatesDiagnostics }) => updatesDiagnostics.p95ApproximateKl))),
        medianClipFraction: round(median(group.map(({ updatesDiagnostics }) => updatesDiagnostics.meanClipFraction))),
        medianEarlyStopFrequency: round(median(group.map(({ updatesDiagnostics }) => updatesDiagnostics.earlyStopFrequency))),
        medianExecutedEpochs: round(median(group.map(({ updatesDiagnostics }) => updatesDiagnostics.meanExecutedEpochs))),
        medianTrainingWallMs: Math.round(median(group.map(({ runtime }) => runtime.trainingWallMs))),
      }];
    })),
  ]));
}

const options = parseOptions(process.argv.slice(2));
const sourceRevision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const outputPath = resolve(options.outputPath);
const runs: ReturnType<typeof run>[] = [];

for (const level of options.levels) {
  for (const targetKl of options.targets) {
    for (const seed of options.seeds) {
      const result = run(level, targetKl, seed, options);
      runs.push(result);
      const partial = {
        schemaVersion: 1,
        benchmark: "ppo-target-kl",
        partial: true,
        sourceRevision,
        options,
        aggregates: aggregates(runs),
        runs,
      };
      mkdirSync(dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, `${JSON.stringify(partial, null, 2)}\n`);
      process.stderr.write(
        `TARGET_KL_PROGRESS level=${level} target=${targetKl || "off"} seed=${seed} final=${result.evaluation.final.successRate.toFixed(3)} auc=${result.evaluation.successAuc.toFixed(3)} kl=${result.updatesDiagnostics.medianApproximateKl.toFixed(4)} stop=${result.updatesDiagnostics.earlyStopFrequency.toFixed(3)} wallMs=${result.runtime.trainingWallMs}\n`,
      );
    }
  }
}

const artifact = {
  schemaVersion: 1,
  benchmark: "ppo-target-kl",
  partial: false,
  sourceRevision,
  createdAt: new Date().toISOString(),
  runtime: { node: process.version, platform: process.platform, architecture: process.arch },
  protocol: {
    label: options.label,
    algorithm: "ppo",
    backend: "js-cpu",
    arena: DEFAULT_ARENA,
    robotId: DEFAULT_ROBOT_ID,
    rewardNormalization: false,
    network: [64, 64],
    epochs: options.epochs,
    rolloutSteps: 512,
    minibatchSize: 64,
    timeoutSemantics: "terminated-versus-truncated with timeout value bootstrapping",
    deterministicEvaluationEpisodes: options.evaluationEpisodes,
    fixedEnvironmentStepBudget: options.steps,
    freshPolicyPerRun: true,
  },
  options,
  aggregates: aggregates(runs),
  runs,
};
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`PPO_TARGET_KL_BENCHMARK ${JSON.stringify({ outputPath, aggregates: artifact.aggregates })}`);
