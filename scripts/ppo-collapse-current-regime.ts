import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";

import { DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../lib/config.ts";
import { observationSize, RobotEnvironment } from "../lib/environment.ts";
import { densePolicyOutput, type PolicySnapshot } from "../lib/policy-snapshot.ts";
import {
  DEFAULT_ROBOT_ID,
  defaultRobotSensorRigId,
  getRobotProfile,
} from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import type {
  LessonId,
  PpoUpdateDiagnostics,
  TrainingConfig,
} from "../lib/types.ts";
import {
  CHECKPOINT_GATE_THRESHOLDS,
  PRODUCT_GATE_THRESHOLDS,
  checkpointFeatureVerdict,
  checkpointGate,
  combinedAttributionGate,
  productGate,
  protocolSufficiency,
  type CollapseVariantId,
} from "./ppo-collapse-gates.ts";

const BENCHMARK_NAME = "ppo-collapse-current-regime";
const BENCHMARK_SCHEMA_VERSION = 1;
const CURRENT_LEVELS = [2, 4] as const satisfies readonly LessonId[];
const FULL_SEEDS = [17, 29, 47] as const;
const CANDIDATE_LR_FLOOR = 0.15;
const CANDIDATE_SIGMA_FLOOR = 0.1;
const TRAINING_POLICY_SEED_NAMESPACE = 0x504f4c49;
const TRAINING_ENVIRONMENT_SEED_NAMESPACE = 0x54524149;
const SELECTION_EVALUATION_SEED_NAMESPACE = 0x53454c45;
const CHECKPOINT_HOLDOUT_SEED_NAMESPACE = 0x484f4c44;
type BenchmarkMode = "smoke" | "full";
type VariantId = CollapseVariantId;

type BenchmarkOptions = {
  mode: BenchmarkMode;
  variants: VariantId[];
  levels: LessonId[];
  seeds: number[];
  steps: number;
  evaluateEvery: number;
  evaluationEpisodes: number;
  checkpointHoldoutEpisodes: number;
  candidateLearningRateFloorRatio: number;
  candidateMinimumExplorationSigma: number;
  outputDirectory: string;
  allowDirty: boolean;
};

type Variant = {
  id: VariantId;
  description: string;
  config: TrainingConfig;
  changedFields: Record<string, unknown>;
};

type EpisodeEvaluation = {
  episode: number;
  seed: number;
  reward: number;
  success: boolean;
  reason: "goal" | "collision" | "timeout" | null;
  steps: number;
};

type EvaluationMetrics = {
  successRate: number;
  meanReward: number;
};

type EvaluationSummary = EvaluationMetrics & {
  evaluationIndex: number;
  sample: number;
  updateCount: number;
  policyFingerprint: string;
  rawPath: string;
};

type RunMetrics = {
  finalSuccessRate: number;
  finalMeanReward: number;
  tailSuccessRate: number;
  tailMeanReward: number;
  successAuc: number;
  meanRewardAuc: number;
  peakSuccessRate: number;
  peakToFinalDrawdown: number;
};

type CheckpointComparison = {
  selectedAtSample: number;
  selectionSuccessRate: number;
  selectionMeanReward: number;
  selectedPolicyFingerprint: string;
  finalPolicyFingerprint: string;
  selected: EvaluationMetrics;
  final: EvaluationMetrics;
  successRateDelta: number;
  meanRewardDelta: number;
  rawPath: string;
};

type RunSummary = {
  variantId: VariantId;
  level: LessonId;
  seed: number;
  harnessRevision: string | null;
  productRevision: string;
  sourceOriginMainRevision: string | null;
  sourceOriginMainMergeBase: string | null;
  sourceDirty: boolean;
  resolvedConfig: TrainingConfig;
  resolvedConfigSha256: string;
  samples: number;
  updates: number;
  evaluations: EvaluationSummary[];
  metrics: RunMetrics;
  diagnostics: {
    observedUpdates: number;
    minimumSigma: number | null;
    finalSigma: number | null;
    maximumValueLoss: number | null;
    meanPolicyEntropy: number | null;
    earlyStopFrequency: number | null;
    meanExecutedEpochs: number | null;
  };
  checkpointComparison: CheckpointComparison;
  runtime: {
    trainingWallMs: number;
    selectionEvaluationWallMs: number;
    checkpointHoldoutWallMs: number;
    totalWallMs: number;
  };
  rawPath: string;
};

function option(args: readonly string[], name: string) {
  const prefix = `--${name}=`;
  return args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

function positiveInteger(value: string | undefined, fallback: number, name: string) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`--${name} must be a positive integer`);
  return parsed;
}

function boundedNumber(value: string | undefined, fallback: number, name: string, minimum: number, maximum: number) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`--${name} must be between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function integerList(value: string | undefined, fallback: readonly number[], name: string) {
  const parsed = value === undefined ? [...fallback] : value.split(",").map(Number);
  if (!parsed.length || parsed.some((item) => !Number.isSafeInteger(item) || item < 0)) {
    throw new Error(`--${name} must be a comma-separated non-negative integer list`);
  }
  if (new Set(parsed).size !== parsed.length) throw new Error(`--${name} must not contain duplicates`);
  return parsed;
}

function parseOptions(args: readonly string[], createdAt: string): BenchmarkOptions {
  const knownArguments = [
    "mode",
    "variants",
    "levels",
    "seeds",
    "steps",
    "eval-every",
    "eval-episodes",
    "checkpoint-holdout-episodes",
    "candidate-lr-floor",
    "candidate-sigma-floor",
    "output",
  ];
  for (const argument of args) {
    if (argument === "--allow-dirty") continue;
    if (!knownArguments.some((name) => argument.startsWith(`--${name}=`))) {
      throw new Error(`Unknown benchmark argument: ${argument}`);
    }
  }

  const mode = option(args, "mode") ?? "smoke";
  if (mode !== "smoke" && mode !== "full") throw new Error("--mode must be smoke or full");
  const variants = (option(args, "variants") ?? "current-defaults,lr-floor-only,sigma-floor-only,combined")
    .split(",") as VariantId[];
  const validVariants = new Set<VariantId>(["current-defaults", "lr-floor-only", "sigma-floor-only", "combined"]);
  if (!variants.length || variants.some((variant) => !validVariants.has(variant))) {
    throw new Error("--variants contains an unknown benchmark variant");
  }
  if (new Set(variants).size !== variants.length) throw new Error("--variants must not contain duplicates");
  if (!variants.includes("current-defaults")) throw new Error("--variants must include current-defaults as the paired control");
  const defaults = mode === "full"
    ? { levels: CURRENT_LEVELS, seeds: FULL_SEEDS, steps: 500_000, evaluateEvery: 25_000, evaluationEpisodes: 48, holdoutEpisodes: 96 }
    : { levels: [2] as const, seeds: [17] as const, steps: 2_048, evaluateEvery: 1_024, evaluationEpisodes: 2, holdoutEpisodes: 2 };
  const levels = integerList(option(args, "levels"), defaults.levels, "levels") as LessonId[];
  if (levels.some((level) => !CURRENT_LEVELS.includes(level as 2 | 4))) {
    throw new Error("--levels supports the controlled current-regime levels 2 and 4 only");
  }
  const timestamp = createdAt.replace(/[:.]/g, "-");
  return {
    mode,
    variants,
    levels,
    seeds: integerList(option(args, "seeds"), defaults.seeds, "seeds"),
    steps: positiveInteger(option(args, "steps"), defaults.steps, "steps"),
    evaluateEvery: positiveInteger(option(args, "eval-every"), defaults.evaluateEvery, "eval-every"),
    evaluationEpisodes: positiveInteger(option(args, "eval-episodes"), defaults.evaluationEpisodes, "eval-episodes"),
    checkpointHoldoutEpisodes: positiveInteger(
      option(args, "checkpoint-holdout-episodes"),
      defaults.holdoutEpisodes,
      "checkpoint-holdout-episodes",
    ),
    candidateLearningRateFloorRatio: boundedNumber(
      option(args, "candidate-lr-floor"),
      CANDIDATE_LR_FLOOR,
      "candidate-lr-floor",
      0.05,
      0.5,
    ),
    candidateMinimumExplorationSigma: boundedNumber(
      option(args, "candidate-sigma-floor"),
      CANDIDATE_SIGMA_FLOOR,
      "candidate-sigma-floor",
      0,
      0.5,
    ),
    outputDirectory: resolve(
      option(args, "output") ?? `experiments/ppo-collapse-current-regime/results/${timestamp}-${mode}`,
    ),
    allowDirty: args.includes("--allow-dirty"),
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

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function policyFingerprint(snapshot: PolicySnapshot) {
  return sha256(JSON.stringify(snapshot));
}

function gitOutput(args: string[]) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function sourceState() {
  const status = gitOutput(["status", "--short"]);
  return {
    revision: gitOutput(["rev-parse", "HEAD"]),
    originMainRevision: gitOutput(["rev-parse", "origin/main"]),
    originMainMergeBase: gitOutput(["merge-base", "HEAD", "origin/main"]),
    mergeHead: gitOutput(["rev-parse", "--verify", "MERGE_HEAD"]),
    dirty: status === null || status.length > 0,
    status: status ? status.split("\n") : [],
  };
}

function atomicWriteJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const temporaryPath = resolve(dirname(path), `.${basename(path)}.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  renameSync(temporaryPath, path);
}

function immutableWriteJson(path: string, value: unknown) {
  if (existsSync(path)) throw new Error(`Refusing to overwrite durable benchmark evidence: ${path}`);
  atomicWriteJson(path, value);
}

function changedFields(baseline: TrainingConfig, candidate: TrainingConfig) {
  const baselineRecord = baseline as unknown as Record<string, unknown>;
  const candidateRecord = candidate as unknown as Record<string, unknown>;
  const changes: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(baselineRecord), ...Object.keys(candidateRecord)])) {
    if (candidateRecord[key] !== baselineRecord[key]) changes[key] = candidateRecord[key];
  }
  return changes;
}

function variantsFor(options: BenchmarkOptions) {
  const baseline = normalizeTrainingConfig(DEFAULT_TRAINING_CONFIG, DEFAULT_ROBOT_ID);
  if (baseline.algorithmId !== "ppo") throw new Error("The current product default is no longer PPO; update this protocol deliberately");
  const definitions: { id: VariantId; description: string; overrides: Record<string, unknown> }[] = [
    {
      id: "current-defaults",
      description: "Exact normalized current product defaults.",
      overrides: {},
    },
    {
      id: "lr-floor-only",
      description: "The PR #13 learning-rate intervention only: enable the supported 100k linear decay and use its candidate floor.",
      overrides: {
        learningRateSchedule: "linear-100k",
        learningRateFloorRatio: options.candidateLearningRateFloorRatio,
      },
    },
    {
      id: "sigma-floor-only",
      description: "The PR #13 PPO sigma-floor intervention only.",
      overrides: { ppoMinimumExplorationSigma: options.candidateMinimumExplorationSigma },
    },
    {
      id: "combined",
      description: "Both PR #13 interventions with every other setting left at the current product default.",
      overrides: {
        learningRateSchedule: "linear-100k",
        learningRateFloorRatio: options.candidateLearningRateFloorRatio,
        ppoMinimumExplorationSigma: options.candidateMinimumExplorationSigma,
      },
    },
  ];
  return definitions.filter(({ id }) => options.variants.includes(id)).map(({ id, description, overrides }): Variant => {
    const config = normalizeTrainingConfig({
      ...baseline,
      ...overrides,
    }, DEFAULT_ROBOT_ID);
    const changes = changedFields(baseline, config);
    if ((id === "lr-floor-only" || id === "combined")
      && ((config as unknown as Record<string, unknown>).learningRateFloorRatio !== options.candidateLearningRateFloorRatio
        || config.learningRateSchedule !== "linear-100k")) {
      throw new Error("This revision does not support the configurable learning-rate-floor candidate");
    }
    if ((id === "sigma-floor-only" || id === "combined")
      && (config as unknown as Record<string, unknown>).ppoMinimumExplorationSigma !== options.candidateMinimumExplorationSigma) {
      throw new Error("This revision does not support the configurable PPO sigma-floor candidate");
    }
    return { id, description, config, changedFields: changes };
  });
}

const robotProfile = getRobotProfile(DEFAULT_ROBOT_ID);
const sensorRigId = defaultRobotSensorRigId(DEFAULT_ROBOT_ID);

function engineFor(config: TrainingConfig, level: LessonId, seed: number) {
  return createTrainingEngine({
    ...config,
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    lidarFrameStack: config.lidarFrameStack,
    driveModel: robotProfile.simulationSpec.drive.model,
    random: seededRandom(mixSeed(mixSeed(seed, level), TRAINING_POLICY_SEED_NAMESPACE)),
  });
}

function trainingSlots(config: TrainingConfig, level: LessonId, seed: number) {
  return Array.from({ length: config.rolloutEnvironments }, (_, environmentId) => {
    const environmentSeed = mixSeed(
      mixSeed(mixSeed(seed, level), TRAINING_ENVIRONMENT_SEED_NAMESPACE),
      environmentId,
    );
    const environment = new RobotEnvironment(level, seededRandom(environmentSeed), {
      arena: DEFAULT_ARENA,
      training: config,
      robotProfile,
      sensorRigId,
      seed: environmentSeed,
    });
    return { environmentId, environment, observation: environment.reset() };
  });
}

function evaluationSeed(seed: number, level: LessonId, episode: number, namespace: number) {
  return mixSeed(mixSeed(mixSeed(seed, level), namespace), episode);
}

function evaluatePolicy(
  snapshot: PolicySnapshot,
  config: TrainingConfig,
  level: LessonId,
  seed: number,
  episodeCount: number,
  namespace: number,
) {
  const episodes: EpisodeEvaluation[] = [];
  for (let episode = 0; episode < episodeCount; episode += 1) {
    const seedForEpisode = evaluationSeed(seed, level, episode, namespace);
    const environment = new RobotEnvironment(level, seededRandom(seedForEpisode), {
      arena: DEFAULT_ARENA,
      training: config,
      robotProfile,
      sensorRigId,
      seed: seedForEpisode,
    });
    let observation = environment.reset();
    let reward = 0;
    while (true) {
      const result = environment.step(densePolicyOutput(snapshot, observation));
      reward += result.reward;
      if (result.done) {
        episodes.push({
          episode,
          seed: seedForEpisode,
          reward,
          success: result.success,
          reason: result.reason,
          steps: environment.steps,
        });
        break;
      }
      observation = result.observation;
    }
  }
  const metrics = {
    successRate: episodes.filter(({ success }) => success).length / episodes.length,
    meanReward: mean(episodes.map(({ reward }) => reward)),
  };
  return { metrics, episodes };
}

function normalizedAuc(evaluations: readonly EvaluationSummary[], budget: number, field: "successRate" | "meanReward") {
  let area = 0;
  for (let index = 1; index < evaluations.length; index += 1) {
    const previous = evaluations[index - 1];
    const current = evaluations[index];
    area += (current.sample - previous.sample) * (current[field] + previous[field]) / 2;
  }
  return area / budget;
}

function summarizeRun(evaluations: readonly EvaluationSummary[], budget: number): RunMetrics {
  const final = evaluations.at(-1)!;
  const tail = evaluations.filter(({ sample }) => sample >= budget * 0.8);
  const peakSuccessRate = Math.max(...evaluations.map(({ successRate }) => successRate));
  return {
    finalSuccessRate: final.successRate,
    finalMeanReward: final.meanReward,
    tailSuccessRate: mean(tail.map(({ successRate }) => successRate)),
    tailMeanReward: mean(tail.map(({ meanReward }) => meanReward)),
    successAuc: normalizedAuc(evaluations, budget, "successRate"),
    meanRewardAuc: normalizedAuc(evaluations, budget, "meanReward"),
    peakSuccessRate,
    peakToFinalDrawdown: peakSuccessRate - final.successRate,
  };
}

function diagnosticsSummary(diagnostics: readonly PpoUpdateDiagnostics[]) {
  if (!diagnostics.length) {
    return {
      observedUpdates: 0,
      minimumSigma: null,
      finalSigma: null,
      maximumValueLoss: null,
      meanPolicyEntropy: null,
      earlyStopFrequency: null,
      meanExecutedEpochs: null,
    };
  }
  const finiteField = (diagnostic: PpoUpdateDiagnostics, field: string) => {
    const value = (diagnostic as unknown as Record<string, unknown>)[field];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  const sigmas = diagnostics.map((diagnostic) => finiteField(diagnostic, "minimumExplorationSigma")).filter((value): value is number => value !== null);
  const valueLosses = diagnostics.map((diagnostic) => finiteField(diagnostic, "valueLoss")).filter((value): value is number => value !== null);
  const policyEntropies = diagnostics.map((diagnostic) => finiteField(diagnostic, "policyEntropy")).filter((value): value is number => value !== null);
  return {
    observedUpdates: diagnostics.length,
    minimumSigma: sigmas.length ? Math.min(...sigmas) : null,
    finalSigma: finiteField(diagnostics.at(-1)!, "minimumExplorationSigma"),
    maximumValueLoss: valueLosses.length ? Math.max(...valueLosses) : null,
    meanPolicyEntropy: policyEntropies.length ? mean(policyEntropies) : null,
    earlyStopFrequency: diagnostics.filter(({ earlyStopped }) => earlyStopped).length / diagnostics.length,
    meanExecutedEpochs: mean(diagnostics.map(({ executedEpochs }) => executedEpochs)),
  };
}

function runKey(variantId: VariantId, level: LessonId, seed: number) {
  return `${variantId}-level-${level}-seed-${seed}`;
}

function runBenchmark(
  variant: Variant,
  level: LessonId,
  seed: number,
  options: BenchmarkOptions,
  source: ReturnType<typeof sourceState>,
  productRevision: string,
): RunSummary {
  const started = performance.now();
  let selectionEvaluationWallMs = 0;
  let checkpointHoldoutWallMs = 0;
  const engine = engineFor(variant.config, level, seed);
  const slots = trainingSlots(variant.config, level, seed);
  const evaluations: EvaluationSummary[] = [];
  const allDiagnostics: PpoUpdateDiagnostics[] = [];
  let diagnosticsSincePreviousEvaluation: PpoUpdateDiagnostics[] = [];
  let samples = 0;
  let nextEvaluation = 0;
  let evaluationIndex = 0;
  const checkpointState: {
    selected: {
      snapshot: PolicySnapshot;
      sample: number;
      successRate: number;
      meanReward: number;
      fingerprint: string;
    } | null;
    final: PolicySnapshot | null;
  } = { selected: null, final: null };
  const resolvedConfigSha256 = sha256(JSON.stringify(variant.config));

  const evaluateCurrent = () => {
    const evaluationStarted = performance.now();
    const snapshot = engine.policySnapshot();
    const fingerprint = policyFingerprint(snapshot);
    const evaluation = evaluatePolicy(
      snapshot,
      variant.config,
      level,
      seed,
      options.evaluationEpisodes,
      SELECTION_EVALUATION_SEED_NAMESPACE,
    );
    const rawPath = resolve(
      options.outputDirectory,
      "raw",
      variant.id,
      `level-${level}`,
      `seed-${seed}`,
      `evaluation-${String(evaluationIndex).padStart(3, "0")}-sample-${String(samples).padStart(9, "0")}.json`,
    );
    immutableWriteJson(rawPath, {
      schemaVersion: BENCHMARK_SCHEMA_VERSION,
      benchmark: BENCHMARK_NAME,
      suite: "checkpoint-selection",
      variantId: variant.id,
      level,
      seed,
      evaluationIndex,
      sample: samples,
      updateCount: engine.updateCount,
      harnessRevision: source.revision,
      productRevision,
      sourceOriginMainRevision: source.originMainRevision,
      sourceOriginMainMergeBase: source.originMainMergeBase,
      sourceDirty: source.dirty,
      resolvedConfig: variant.config,
      resolvedConfigSha256,
      policyFingerprint: fingerprint,
      metrics: evaluation.metrics,
      episodes: evaluation.episodes,
      latestTrainingDiagnostics: engine.ppoUpdateDiagnostics,
      trainingDiagnosticsSincePreviousEvaluation: diagnosticsSincePreviousEvaluation,
    });
    evaluations.push({
      evaluationIndex,
      sample: samples,
      updateCount: engine.updateCount,
      policyFingerprint: fingerprint,
      rawPath: relative(options.outputDirectory, rawPath),
      ...evaluation.metrics,
    });
    if (checkpointState.selected === null || evaluation.metrics.successRate > checkpointState.selected.successRate) {
      checkpointState.selected = {
        snapshot,
        sample: samples,
        successRate: evaluation.metrics.successRate,
        meanReward: evaluation.metrics.meanReward,
        fingerprint,
      };
      const checkpointPath = resolve(
        options.outputDirectory,
        "checkpoints",
        variant.id,
        `level-${level}`,
        `seed-${seed}`,
        `sample-${String(samples).padStart(9, "0")}.json`,
      );
      immutableWriteJson(checkpointPath, {
        schemaVersion: BENCHMARK_SCHEMA_VERSION,
        benchmark: BENCHMARK_NAME,
        selectionRule: "strictly-higher fixed-suite success rate; ties retain the earlier boundary",
        variantId: variant.id,
        level,
        seed,
        sample: samples,
        harnessRevision: source.revision,
        productRevision,
        sourceOriginMainRevision: source.originMainRevision,
        sourceOriginMainMergeBase: source.originMainMergeBase,
        sourceDirty: source.dirty,
        resolvedConfig: variant.config,
        resolvedConfigSha256,
        selectionMetrics: evaluation.metrics,
        policyFingerprint: fingerprint,
        policy: snapshot,
      });
    }
    checkpointState.final = snapshot;
    diagnosticsSincePreviousEvaluation = [];
    evaluationIndex += 1;
    selectionEvaluationWallMs += performance.now() - evaluationStarted;
  };

  while (samples < options.steps) {
    if (samples === nextEvaluation) {
      evaluateCurrent();
      nextEvaluation += options.evaluateEvery;
    }
    const observations = slots.map(({ observation }) => observation);
    const selectedActions = slots.map((slot, index) => engine.selectAction(observations[index], slot.environmentId));
    const results = slots.map((slot, index) => slot.environment.step(selectedActions[index].environmentAction));
    results.forEach((result, index) => {
      const updated = engine.recordTransition({
        environmentId: slots[index].environmentId,
        observation: observations[index],
        selectedAction: selectedActions[index],
        reward: result.reward,
        nextObservation: result.observation,
        terminated: result.terminated,
        truncated: result.truncated,
      });
      if (updated && engine.ppoUpdateDiagnostics) {
        const diagnostics = engine.ppoUpdateDiagnostics;
        allDiagnostics.push(diagnostics);
        diagnosticsSincePreviousEvaluation.push(diagnostics);
      }
      slots[index].observation = result.done ? slots[index].environment.reset() : result.observation;
    });
    samples += slots.length;
  }
  if (evaluations.at(-1)?.sample !== samples) evaluateCurrent();
  const selectedCheckpoint = checkpointState.selected;
  const finalSnapshot = checkpointState.final;
  if (!selectedCheckpoint || !finalSnapshot) throw new Error("Checkpoint protocol did not capture a policy boundary");

  const holdoutStarted = performance.now();
  const selectedHoldout = evaluatePolicy(
    selectedCheckpoint.snapshot,
    variant.config,
    level,
    seed,
    options.checkpointHoldoutEpisodes,
    CHECKPOINT_HOLDOUT_SEED_NAMESPACE,
  );
  const finalHoldout = evaluatePolicy(
    finalSnapshot,
    variant.config,
    level,
    seed,
    options.checkpointHoldoutEpisodes,
    CHECKPOINT_HOLDOUT_SEED_NAMESPACE,
  );
  checkpointHoldoutWallMs += performance.now() - holdoutStarted;
  const checkpointRawPath = resolve(
    options.outputDirectory,
    "raw",
    variant.id,
    `level-${level}`,
    `seed-${seed}`,
    "checkpoint-holdout.json",
  );
  immutableWriteJson(checkpointRawPath, {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    benchmark: BENCHMARK_NAME,
    suite: "checkpoint-holdout",
    selectionSuiteSeedNamespace: SELECTION_EVALUATION_SEED_NAMESPACE,
    holdoutSuiteSeedNamespace: CHECKPOINT_HOLDOUT_SEED_NAMESPACE,
    variantId: variant.id,
    level,
    seed,
    harnessRevision: source.revision,
    productRevision,
    sourceOriginMainRevision: source.originMainRevision,
    sourceOriginMainMergeBase: source.originMainMergeBase,
    sourceDirty: source.dirty,
    resolvedConfig: variant.config,
    resolvedConfigSha256,
    selectedCheckpoint: {
      sample: selectedCheckpoint.sample,
      selectionSuccessRate: selectedCheckpoint.successRate,
      selectionMeanReward: selectedCheckpoint.meanReward,
      policyFingerprint: selectedCheckpoint.fingerprint,
      holdout: selectedHoldout,
    },
    finalPolicy: {
      sample: samples,
      policyFingerprint: policyFingerprint(finalSnapshot),
      holdout: finalHoldout,
    },
    delta: {
      successRate: selectedHoldout.metrics.successRate - finalHoldout.metrics.successRate,
      meanReward: selectedHoldout.metrics.meanReward - finalHoldout.metrics.meanReward,
    },
  });

  const totalWallMs = performance.now() - started;
  const summaryPath = resolve(options.outputDirectory, "runs", `${runKey(variant.id, level, seed)}.json`);
  const run: RunSummary = {
    variantId: variant.id,
    level,
    seed,
    harnessRevision: source.revision,
    productRevision,
    sourceOriginMainRevision: source.originMainRevision,
    sourceOriginMainMergeBase: source.originMainMergeBase,
    sourceDirty: source.dirty,
    resolvedConfig: variant.config,
    resolvedConfigSha256,
    samples,
    updates: engine.updateCount,
    evaluations,
    metrics: summarizeRun(evaluations, options.steps),
    diagnostics: diagnosticsSummary(allDiagnostics),
    checkpointComparison: {
      selectedAtSample: selectedCheckpoint.sample,
      selectionSuccessRate: selectedCheckpoint.successRate,
      selectionMeanReward: selectedCheckpoint.meanReward,
      selectedPolicyFingerprint: selectedCheckpoint.fingerprint,
      finalPolicyFingerprint: policyFingerprint(finalSnapshot),
      selected: selectedHoldout.metrics,
      final: finalHoldout.metrics,
      successRateDelta: selectedHoldout.metrics.successRate - finalHoldout.metrics.successRate,
      meanRewardDelta: selectedHoldout.metrics.meanReward - finalHoldout.metrics.meanReward,
      rawPath: relative(options.outputDirectory, checkpointRawPath),
    },
    runtime: {
      trainingWallMs: Math.round(totalWallMs - selectionEvaluationWallMs - checkpointHoldoutWallMs),
      selectionEvaluationWallMs: Math.round(selectionEvaluationWallMs),
      checkpointHoldoutWallMs: Math.round(checkpointHoldoutWallMs),
      totalWallMs: Math.round(totalWallMs),
    },
    rawPath: relative(options.outputDirectory, summaryPath),
  };
  immutableWriteJson(summaryPath, run);
  return run;
}

function variantAggregates(runs: readonly RunSummary[]) {
  return Object.fromEntries((["current-defaults", "lr-floor-only", "sigma-floor-only", "combined"] as const).map((variantId) => {
    const variantRuns = runs.filter(({ variantId: id }) => id === variantId);
    if (!variantRuns.length) return [variantId, { runs: 0 }];
    return [variantId, {
      runs: variantRuns.length,
      medianFinalSuccessRate: round(median(variantRuns.map(({ metrics }) => metrics.finalSuccessRate))),
      worstFinalSuccessRate: round(Math.min(...variantRuns.map(({ metrics }) => metrics.finalSuccessRate))),
      medianTailSuccessRate: round(median(variantRuns.map(({ metrics }) => metrics.tailSuccessRate))),
      medianSuccessAuc: round(median(variantRuns.map(({ metrics }) => metrics.successAuc))),
      medianPeakToFinalDrawdown: round(median(variantRuns.map(({ metrics }) => metrics.peakToFinalDrawdown))),
      medianFinalMeanReward: round(median(variantRuns.map(({ metrics }) => metrics.finalMeanReward))),
    }];
  }));
}

function validateBatchBoundaries(options: BenchmarkOptions, config: TrainingConfig) {
  if (options.steps % config.rolloutEnvironments !== 0) {
    throw new Error(`--steps must be divisible by the current ${config.rolloutEnvironments} rollout environments`);
  }
  if (options.evaluateEvery % config.rolloutEnvironments !== 0) {
    throw new Error(`--eval-every must be divisible by the current ${config.rolloutEnvironments} rollout environments`);
  }
}

function main() {
  const createdAt = new Date().toISOString();
  const options = parseOptions(process.argv.slice(2), createdAt);
  const source = sourceState();
  if (!source.revision) throw new Error("The benchmark must run from a Git worktree");
  const productRevision = source.revision;
  if (options.mode === "full" && (source.revision === null || source.dirty) && !options.allowDirty) {
    throw new Error("Full evidence runs require a clean committed source. Use --allow-dirty only for explicitly non-gating diagnostics.");
  }
  if (existsSync(options.outputDirectory)) {
    throw new Error(`Refusing to reuse benchmark output directory: ${options.outputDirectory}`);
  }
  mkdirSync(options.outputDirectory, { recursive: true });
  const variants = variantsFor(options);
  validateBatchBoundaries(options, variants[0].config);
  const sufficiency = protocolSufficiency({
    mode: options.mode,
    variantCount: options.variants.length,
    levels: options.levels,
    requiredLevels: CURRENT_LEVELS,
    seeds: options.seeds,
    requiredSeeds: FULL_SEEDS,
    steps: options.steps,
    evaluateEvery: options.evaluateEvery,
    evaluationEpisodes: options.evaluationEpisodes,
    checkpointHoldoutEpisodes: options.checkpointHoldoutEpisodes,
    candidateLearningRateFloorRatio: options.candidateLearningRateFloorRatio,
    expectedLearningRateFloorRatio: CANDIDATE_LR_FLOOR,
    candidateMinimumExplorationSigma: options.candidateMinimumExplorationSigma,
    expectedMinimumExplorationSigma: CANDIDATE_SIGMA_FLOOR,
    sourceRevision: source.revision,
    sourceDirty: source.dirty,
    harnessOnlyProductDelta: true,
    productRevision,
    // No revision counts as the baseline, so a run of the control alone never passes the gates.
    exactMainBaselineRevision: "",
  });
  const manifestPath = resolve(options.outputDirectory, "manifest.json");
  const runs: RunSummary[] = [];
  const manifestBase = {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    benchmark: BENCHMARK_NAME,
    createdAt,
    provenance: {
      harnessRevision: source.revision,
      productRevision,
      productToHarnessChangedPaths: [],
      harnessOnlyProductDelta: true,
    },
    source,
    options,
    protocol: {
      algorithm: "ppo",
      implementation: "product JavaScript CPU training engine",
      currentProductDefaults: variants[0].config,
      currentProductDefaultsSha256: sha256(JSON.stringify(variants[0].config)),
      arena: DEFAULT_ARENA,
      robotId: DEFAULT_ROBOT_ID,
      sensorRigId,
      trainingBatchSemantics: "all collector actions are selected before the batch is stepped and recorded",
      evaluationPolicy: "deterministic actor mean",
      evaluationIsolation: {
        freshEnvironmentPerEpisode: true,
        fixedSelectionEpisodesAcrossBoundariesAndVariants: true,
        disjointCheckpointHoldoutEpisodes: true,
        separateSeedNamespaces: true,
        consumesTrainingPolicyRandomState: false,
        recordsEvaluationTransitionsIntoTraining: false,
      },
      checkpointSelection: {
        fixedSampleBoundariesOnly: true,
        immutableActorExportSnapshots: true,
        rule: "strictly higher fixed-selection-suite success rate; equal success retains the earlier boundary",
        comparison: "selected versus final on one disjoint deterministic holdout suite",
        productMutation: "none",
      },
      productGateThresholds: PRODUCT_GATE_THRESHOLDS,
      checkpointGateThresholds: CHECKPOINT_GATE_THRESHOLDS,
      gateProtocolSufficiency: sufficiency,
    },
    variants: variants.map(({ id, description, config, changedFields: changes }) => ({
      id,
      description,
      changedFields: changes,
      resolvedConfig: config,
    })),
  };
  atomicWriteJson(manifestPath, { ...manifestBase, status: "running", completedRuns: 0 });

  try {
    for (const level of options.levels) {
      for (const seed of options.seeds) {
        for (const variant of variants) {
          const result = runBenchmark(variant, level, seed, options, source, productRevision);
          runs.push(result);
          atomicWriteJson(resolve(options.outputDirectory, "progress.json"), {
            schemaVersion: BENCHMARK_SCHEMA_VERSION,
            benchmark: BENCHMARK_NAME,
            partial: true,
            completedRuns: runs.length,
            totalRuns: options.levels.length * options.seeds.length * variants.length,
            aggregates: variantAggregates(runs),
            runs,
          });
          process.stderr.write(
            `PPO_COLLAPSE_PROGRESS variant=${variant.id} level=${level} seed=${seed} final=${result.metrics.finalSuccessRate.toFixed(3)} tail=${result.metrics.tailSuccessRate.toFixed(3)} drawdown=${result.metrics.peakToFinalDrawdown.toFixed(3)} checkpointDelta=${result.checkpointComparison.successRateDelta.toFixed(3)} wallMs=${result.runtime.totalWallMs}\n`,
          );
        }
      }
    }

    const notRunGate = { status: "not-run", eligibleForDefault: null } as const;
    const productGates = {
      "lr-floor-only": options.variants.includes("lr-floor-only")
        ? productGate(runs, "lr-floor-only", sufficiency.sufficient, CURRENT_LEVELS)
        : notRunGate,
      "sigma-floor-only": options.variants.includes("sigma-floor-only")
        ? productGate(runs, "sigma-floor-only", sufficiency.sufficient, CURRENT_LEVELS)
        : notRunGate,
      combined: options.variants.includes("combined")
        ? productGate(runs, "combined", sufficiency.sufficient, CURRENT_LEVELS)
        : notRunGate,
    };
    const checkpointGates = Object.fromEntries(variants.map(({ id }) => [
      id,
      checkpointGate(runs, id, sufficiency.sufficient, CURRENT_LEVELS),
    ]));
    const currentDefaultsCheckpointGate = checkpointGates["current-defaults"];
    const checkpointVerdict = checkpointFeatureVerdict(currentDefaultsCheckpointGate);
    const summary = {
      schemaVersion: BENCHMARK_SCHEMA_VERSION,
      benchmark: BENCHMARK_NAME,
      partial: false,
      createdAt,
      completedAt: new Date().toISOString(),
      provenance: manifestBase.provenance,
      source,
      options,
      protocolSufficiency: sufficiency,
      aggregates: variantAggregates(runs),
      productGates,
      combinedAttributionGate: combinedAttributionGate(sufficiency.sufficient, productGates),
      checkpointGates,
      checkpointFeatureVerdict: checkpointVerdict,
      runs,
    };
    immutableWriteJson(resolve(options.outputDirectory, "summary.json"), summary);
    atomicWriteJson(manifestPath, {
      ...manifestBase,
      status: "complete",
      completedAt: summary.completedAt,
      completedRuns: runs.length,
      summaryPath: "summary.json",
    });
    console.log(`PPO_COLLAPSE_CURRENT_REGIME ${JSON.stringify({
      outputDirectory: options.outputDirectory,
      protocolSufficient: sufficiency.sufficient,
      productGates,
      checkpointFeatureVerdict: summary.checkpointFeatureVerdict,
    })}`);
  } catch (error) {
    atomicWriteJson(manifestPath, {
      ...manifestBase,
      status: "failed",
      failedAt: new Date().toISOString(),
      completedRuns: runs.length,
      reason: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

main();
