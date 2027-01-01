import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  checkpointFeatureVerdict,
  checkpointGate,
  combinedAttributionGate,
  productGate,
  protocolSufficiency,
  type CollapseGateRun,
  type CollapseVariantId,
} from "./ppo-collapse-gates.ts";

const BENCHMARK_NAME = "ppo-collapse-current-regime";
const EXACT_MAIN_REVISION = "7072529d47563745e52e934b00a3c25189dde837";
const FEATURE_REVISION = "83e36f10e1674efefd1d7970668b06de03558a2e";
const MAIN_RESULT_DIRECTORY = "main-7072529";
const FEATURE_RESULT_DIRECTORY = "feature-83e36f1";
const LEVELS = [2, 4] as const;
const SEEDS = [17, 29, 47] as const;
const ALL_VARIANTS = ["current-defaults", "lr-floor-only", "sigma-floor-only", "combined"] as const;
const EXPECTED_LR_FLOOR = 0.15;
const EXPECTED_SIGMA_FLOOR = 0.1;
const RESULTS_DIRECTORY = fileURLToPath(new URL(
  "../experiments/ppo-collapse-current-regime/results/",
  import.meta.url,
));

type BenchmarkOptions = {
  mode: "smoke" | "full";
  variants: CollapseVariantId[];
  levels: number[];
  seeds: number[];
  steps: number;
  evaluateEvery: number;
  evaluationEpisodes: number;
  checkpointHoldoutEpisodes: number;
  candidateLearningRateFloorRatio: number;
  candidateMinimumExplorationSigma: number;
};

type SourceState = {
  revision: string | null;
  originMainRevision: string | null;
  originMainMergeBase: string | null;
  dirty: boolean;
};

type Provenance = {
  harnessRevision: string;
  productRevision: string;
  harnessOnlyProductDelta: boolean;
};

type BenchmarkManifest = {
  schemaVersion: number;
  benchmark: string;
  status: string;
  completedRuns: number;
  summaryPath: string;
  source: SourceState;
  options: BenchmarkOptions;
  provenance: Provenance;
  protocol: {
    currentProductDefaults: Record<string, unknown>;
    currentProductDefaultsSha256: string;
    gateProtocolSufficiency: unknown;
  };
  variants: Array<{
    id: CollapseVariantId;
    resolvedConfig: Record<string, unknown>;
  }>;
};

type EvaluationSummary = {
  evaluationIndex: number;
  sample: number;
  updateCount: number;
  policyFingerprint: string;
  rawPath: string;
  successRate: number;
  meanReward: number;
};

type RunMetrics = CollapseGateRun["metrics"] & {
  peakSuccessRate: number;
};

type CheckpointComparison = CollapseGateRun["checkpointComparison"] & {
  selectedAtSample: number;
  selectionSuccessRate: number;
  selectionMeanReward: number;
  selectedPolicyFingerprint: string;
  finalPolicyFingerprint: string;
  selected: { successRate: number; meanReward: number };
  final: { successRate: number; meanReward: number };
  rawPath: string;
};

type BenchmarkRun = CollapseGateRun & {
  harnessRevision: string;
  productRevision: string;
  sourceOriginMainRevision: string | null;
  sourceOriginMainMergeBase: string | null;
  sourceDirty: boolean;
  resolvedConfig: Record<string, unknown>;
  resolvedConfigSha256: string;
  samples: number;
  updates: number;
  evaluations: EvaluationSummary[];
  metrics: RunMetrics;
  checkpointComparison: CheckpointComparison;
  rawPath: string;
};

type BenchmarkSummary = {
  schemaVersion: number;
  benchmark: string;
  partial: boolean;
  source: SourceState;
  options: BenchmarkOptions;
  provenance: Provenance;
  protocolSufficiency: unknown;
  aggregates: unknown;
  productGates: Record<string, unknown>;
  combinedAttributionGate: unknown;
  checkpointGates: Record<string, unknown>;
  checkpointFeatureVerdict: unknown;
  runs?: BenchmarkRun[];
  curatedEvidence?: {
    bulkFieldsOmitted: string[];
    runSummaryPaths: string[];
  };
};

type Comparison = {
  schemaVersion: number;
  retainedEvidenceIntegrity: {
    algorithm: string;
    main: EvidenceIntegrity;
    feature: EvidenceIntegrity;
  };
  sourceFullRunIntegrity: {
    retained: boolean;
    algorithm: string;
    main: EvidenceIntegrity;
    feature: EvidenceIntegrity;
  };
  exactMain: {
    productRevision: string;
    harnessRevision: string;
    summary: string;
    protocolSufficient: boolean;
  };
  feature: {
    productRevision: string;
    harnessRevision: string;
    summary: string;
    protocolSufficient: boolean;
  };
  currentDefaultsEquivalence: {
    runsCompared: number;
    retainedEvaluationSummariesCompared: number;
    prePruningRawValidation: {
      behaviorFilesCompared: number;
      behaviorMismatches: number;
    };
    allMetricsEqual: boolean;
    allEvaluationsEqual: boolean;
    allCheckpointComparisonsEqual: boolean;
    allSamplesEqual: boolean;
    allUpdatesEqual: boolean;
    allFinalPolicyFingerprintsEqual: boolean;
    allSelectedPolicyFingerprintsEqual: boolean;
    expectedConfigurationOnlyDifferences: unknown;
    runs: Array<{
      level: number;
      seed: number;
      finalPolicyFingerprint: string;
      selectedPolicyFingerprint: string;
    }>;
  };
  decisions: {
    learningRateFloorCandidateEligibleForDefault: boolean;
    ppoSigmaFloorCandidateEligibleForDefault: boolean;
    combinedCandidateEligibleForDefault: boolean;
    defaultsChanged: boolean;
    checkpointFeatureVerdict: string;
    sessionBestChartIsCheckpointEvidence: boolean;
  };
};

type Evidence = {
  directoryName: string;
  manifest: BenchmarkManifest;
  summary: BenchmarkSummary;
  runs: BenchmarkRun[];
  runPaths: string[];
};

type EvidenceIntegrity = {
  files: number;
  bytes: number;
  inventorySha256: string;
};

function readJson<T>(path: string): T {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return parsed as T;
}

function sha256Json(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function evidenceIntegrity(directoryName: string): EvidenceIntegrity {
  const root = join(RESULTS_DIRECTORY, directoryName);
  assert.deepEqual(
    readdirSync(root, { withFileTypes: true }).map((entry) => `${entry.isDirectory() ? "d" : "f"}:${entry.name}`).sort(),
    ["d:runs", "f:manifest.json", "f:summary.json"],
    `${directoryName}: retained top-level structure`,
  );
  const files: Array<{ path: string; bytes: number; sha256: string }> = [];
  const visit = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolutePath, relativePath);
      } else {
        assert(entry.isFile(), `${directoryName}: unsupported entry ${relativePath}`);
        const content = readFileSync(absolutePath);
        files.push({
          path: relativePath,
          bytes: content.byteLength,
          sha256: createHash("sha256").update(content).digest("hex"),
        });
      }
    }
  };
  visit(root, "");
  files.sort((first, second) => first.path.localeCompare(second.path));
  const inventory = files.map(({ path, sha256 }) => `${sha256}  ${path}\n`).join("");
  return {
    files: files.length,
    bytes: files.reduce((total, file) => total + file.bytes, 0),
    inventorySha256: createHash("sha256").update(inventory).digest("hex"),
  };
}

function median(values: readonly number[]) {
  assert(values.length > 0, "Cannot calculate a median for an empty run set");
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mean(values: readonly number[]) {
  assert(values.length > 0, "Cannot calculate a mean for an empty value set");
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value: number, digits = 6) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function normalizedAuc(
  evaluations: readonly EvaluationSummary[],
  budget: number,
  field: "successRate" | "meanReward",
) {
  let area = 0;
  for (let index = 1; index < evaluations.length; index += 1) {
    const previous = evaluations[index - 1];
    const current = evaluations[index];
    area += (current.sample - previous.sample) * (current[field] + previous[field]) / 2;
  }
  return area / budget;
}

function recomputeRunMetrics(run: BenchmarkRun): RunMetrics {
  const final = run.evaluations.at(-1);
  assert(final, `Missing evaluations for ${run.rawPath}`);
  const tail = run.evaluations.filter(({ sample }) => sample >= run.samples * 0.8);
  const peakSuccessRate = Math.max(...run.evaluations.map(({ successRate }) => successRate));
  return {
    finalSuccessRate: final.successRate,
    finalMeanReward: final.meanReward,
    tailSuccessRate: mean(tail.map(({ successRate }) => successRate)),
    tailMeanReward: mean(tail.map(({ meanReward }) => meanReward)),
    successAuc: normalizedAuc(run.evaluations, run.samples, "successRate"),
    meanRewardAuc: normalizedAuc(run.evaluations, run.samples, "meanReward"),
    peakSuccessRate,
    peakToFinalDrawdown: peakSuccessRate - final.successRate,
  };
}

function variantAggregates(runs: readonly BenchmarkRun[]) {
  return Object.fromEntries(ALL_VARIANTS.map((variantId) => {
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

function runKey(run: Pick<BenchmarkRun, "variantId" | "level" | "seed">) {
  return `${run.variantId}/level-${run.level}/seed-${run.seed}`;
}

function sortedRuns(runs: readonly BenchmarkRun[]) {
  return [...runs].sort((first, second) => runKey(first).localeCompare(runKey(second)));
}

function loadEvidence(directoryName: string): Evidence {
  const resultDirectory = join(RESULTS_DIRECTORY, directoryName);
  const runDirectory = join(resultDirectory, "runs");
  const filenames = readdirSync(runDirectory)
    .filter((filename) => filename.endsWith(".json"))
    .sort();
  return {
    directoryName,
    manifest: readJson<BenchmarkManifest>(join(resultDirectory, "manifest.json")),
    summary: readJson<BenchmarkSummary>(join(resultDirectory, "summary.json")),
    runs: filenames.map((filename) => readJson<BenchmarkRun>(join(runDirectory, filename))),
    runPaths: filenames.map((filename) => `runs/${filename}`),
  };
}

function recomputeProtocol(evidence: Evidence) {
  const { manifest } = evidence;
  return protocolSufficiency({
    mode: manifest.options.mode,
    variantCount: manifest.options.variants.length,
    levels: manifest.options.levels,
    requiredLevels: LEVELS,
    seeds: manifest.options.seeds,
    requiredSeeds: SEEDS,
    steps: manifest.options.steps,
    evaluateEvery: manifest.options.evaluateEvery,
    evaluationEpisodes: manifest.options.evaluationEpisodes,
    checkpointHoldoutEpisodes: manifest.options.checkpointHoldoutEpisodes,
    candidateLearningRateFloorRatio: manifest.options.candidateLearningRateFloorRatio,
    expectedLearningRateFloorRatio: EXPECTED_LR_FLOOR,
    candidateMinimumExplorationSigma: manifest.options.candidateMinimumExplorationSigma,
    expectedMinimumExplorationSigma: EXPECTED_SIGMA_FLOOR,
    sourceRevision: manifest.source.revision,
    sourceDirty: manifest.source.dirty,
    harnessOnlyProductDelta: manifest.provenance.harnessOnlyProductDelta,
    productRevision: manifest.provenance.productRevision,
    exactMainBaselineRevision: EXACT_MAIN_REVISION,
  });
}

function verifyRunInternals(run: BenchmarkRun, evidence: Evidence) {
  const label = `${evidence.directoryName}/${runKey(run)}`;
  assert.equal(run.samples, evidence.manifest.options.steps, `${label}: sample budget`);
  assert.equal(run.evaluations.length, evidence.manifest.options.steps / evidence.manifest.options.evaluateEvery + 1, `${label}: evaluation count`);
  assert.deepEqual(run.metrics, recomputeRunMetrics(run), `${label}: metrics`);
  assert.equal(run.resolvedConfigSha256, sha256Json(run.resolvedConfig), `${label}: config digest`);
  assert.equal(run.harnessRevision, evidence.manifest.provenance.harnessRevision, `${label}: harness revision`);
  assert.equal(run.productRevision, evidence.manifest.provenance.productRevision, `${label}: product revision`);
  assert.equal(run.sourceOriginMainRevision, evidence.manifest.source.originMainRevision, `${label}: origin/main revision`);
  assert.equal(run.sourceOriginMainMergeBase, evidence.manifest.source.originMainMergeBase, `${label}: merge base`);
  assert.equal(run.sourceDirty, evidence.manifest.source.dirty, `${label}: source dirty state`);
  assert.equal(run.rawPath, `runs/${run.variantId}-level-${run.level}-seed-${run.seed}.json`, `${label}: run path`);

  run.evaluations.forEach((evaluation, index) => {
    assert.equal(evaluation.evaluationIndex, index, `${label}: evaluation index ${index}`);
    assert.equal(evaluation.sample, Math.min(index * evidence.manifest.options.evaluateEvery, run.samples), `${label}: evaluation sample ${index}`);
  });
  const finalEvaluation = run.evaluations.at(-1)!;
  assert.equal(finalEvaluation.sample, run.samples, `${label}: final sample`);
  assert.equal(finalEvaluation.updateCount, run.updates, `${label}: final update count`);
  assert.equal(run.checkpointComparison.finalPolicyFingerprint, finalEvaluation.policyFingerprint, `${label}: final fingerprint`);
  assert.equal(
    run.checkpointComparison.successRateDelta,
    run.checkpointComparison.selected.successRate - run.checkpointComparison.final.successRate,
    `${label}: checkpoint success delta`,
  );
  assert.equal(
    run.checkpointComparison.meanRewardDelta,
    run.checkpointComparison.selected.meanReward - run.checkpointComparison.final.meanReward,
    `${label}: checkpoint reward delta`,
  );
  const selectedEvaluation = run.evaluations.find(({ sample }) => sample === run.checkpointComparison.selectedAtSample);
  assert(selectedEvaluation, `${label}: selected checkpoint boundary`);
  const expectedSelectedEvaluation = run.evaluations.reduce((selected, evaluation) => (
    evaluation.successRate > selected.successRate ? evaluation : selected
  ));
  assert.equal(selectedEvaluation.evaluationIndex, expectedSelectedEvaluation.evaluationIndex, `${label}: checkpoint selection rule`);
  assert.equal(run.checkpointComparison.selectedPolicyFingerprint, selectedEvaluation.policyFingerprint, `${label}: selected fingerprint`);
  assert.equal(run.checkpointComparison.selectionSuccessRate, selectedEvaluation.successRate, `${label}: selection success`);
  assert.equal(run.checkpointComparison.selectionMeanReward, selectedEvaluation.meanReward, `${label}: selection reward`);
}

function verifyEvidence(evidence: Evidence, expectedVariants: readonly CollapseVariantId[]) {
  const { manifest, summary, runs } = evidence;
  assert.equal(manifest.schemaVersion, 1, `${evidence.directoryName}: manifest schema`);
  assert.equal(summary.schemaVersion, 1, `${evidence.directoryName}: summary schema`);
  assert.equal(manifest.benchmark, BENCHMARK_NAME, `${evidence.directoryName}: manifest benchmark`);
  assert.equal(summary.benchmark, BENCHMARK_NAME, `${evidence.directoryName}: summary benchmark`);
  assert.equal(manifest.status, "complete", `${evidence.directoryName}: manifest status`);
  assert.equal(summary.partial, false, `${evidence.directoryName}: summary completeness`);
  assert.equal(manifest.summaryPath, "summary.json", `${evidence.directoryName}: summary path`);
  assert.deepEqual(manifest.options, summary.options, `${evidence.directoryName}: options`);
  assert.deepEqual(manifest.source, summary.source, `${evidence.directoryName}: source`);
  assert.deepEqual(manifest.provenance, summary.provenance, `${evidence.directoryName}: provenance`);
  assert.deepEqual(manifest.options.variants, expectedVariants, `${evidence.directoryName}: variants`);
  assert.deepEqual(manifest.options.levels, LEVELS, `${evidence.directoryName}: levels`);
  assert.deepEqual(manifest.options.seeds, SEEDS, `${evidence.directoryName}: seeds`);
  assert.equal(manifest.source.originMainRevision, EXACT_MAIN_REVISION, `${evidence.directoryName}: exact origin/main revision`);
  assert.equal(manifest.source.originMainMergeBase, EXACT_MAIN_REVISION, `${evidence.directoryName}: exact origin/main merge base`);
  assert.equal(manifest.completedRuns, expectedVariants.length * LEVELS.length * SEEDS.length, `${evidence.directoryName}: manifest run count`);
  assert.equal(runs.length, manifest.completedRuns, `${evidence.directoryName}: retained run count`);

  const expectedKeys = expectedVariants.flatMap((variantId) => LEVELS.flatMap((level) => (
    SEEDS.map((seed) => `${variantId}/level-${level}/seed-${seed}`)
  ))).sort();
  assert.deepEqual(sortedRuns(runs).map(runKey), expectedKeys, `${evidence.directoryName}: run matrix`);

  assert.equal(summary.runs, undefined, `${evidence.directoryName}: summary must omit duplicate embedded runs`);
  assert(summary.curatedEvidence, `${evidence.directoryName}: summary must reference retained runs`);
  assert.deepEqual(summary.curatedEvidence.bulkFieldsOmitted, ["runs"], `${evidence.directoryName}: omitted summary fields`);
  assert.deepEqual([...summary.curatedEvidence.runSummaryPaths].sort(), evidence.runPaths, `${evidence.directoryName}: curated run paths`);

  const variantsById = new Map(manifest.variants.map((variant) => [variant.id, variant]));
  assert.deepEqual([...variantsById.keys()], expectedVariants, `${evidence.directoryName}: manifest variant records`);
  for (const run of runs) {
    verifyRunInternals(run, evidence);
    const variant = variantsById.get(run.variantId);
    assert(variant, `${evidence.directoryName}: missing manifest config for ${run.variantId}`);
    assert.deepEqual(run.resolvedConfig, variant.resolvedConfig, `${evidence.directoryName}: resolved config for ${runKey(run)}`);
  }
  const currentDefaults = variantsById.get("current-defaults");
  assert(currentDefaults, `${evidence.directoryName}: current defaults variant`);
  assert.deepEqual(manifest.protocol.currentProductDefaults, currentDefaults.resolvedConfig, `${evidence.directoryName}: protocol defaults`);
  assert.equal(manifest.protocol.currentProductDefaultsSha256, sha256Json(currentDefaults.resolvedConfig), `${evidence.directoryName}: defaults digest`);

  const sufficiency = recomputeProtocol(evidence);
  assert.equal(sufficiency.sufficient, true, `${evidence.directoryName}: protocol must be sufficient`);
  assert.deepEqual(manifest.protocol.gateProtocolSufficiency, sufficiency, `${evidence.directoryName}: manifest protocol gate`);
  assert.deepEqual(summary.protocolSufficiency, sufficiency, `${evidence.directoryName}: summary protocol gate`);
  assert.deepEqual(summary.aggregates, variantAggregates(runs), `${evidence.directoryName}: aggregates`);

  const checkpointGates = Object.fromEntries(expectedVariants.map((variantId) => [
    variantId,
    checkpointGate(runs, variantId, sufficiency.sufficient, LEVELS),
  ]));
  assert.deepEqual(summary.checkpointGates, checkpointGates, `${evidence.directoryName}: checkpoint gates`);
  const currentDefaultsCheckpoint = checkpointGates["current-defaults"];
  assert(currentDefaultsCheckpoint, `${evidence.directoryName}: current-defaults checkpoint gate`);
  assert.deepEqual(summary.checkpointFeatureVerdict, checkpointFeatureVerdict(currentDefaultsCheckpoint), `${evidence.directoryName}: checkpoint verdict`);

  return { sufficiency, checkpointGates };
}

function verifyFeatureGates(feature: Evidence, sufficient: boolean) {
  const productGates = {
    "lr-floor-only": productGate(feature.runs, "lr-floor-only", sufficient, LEVELS),
    "sigma-floor-only": productGate(feature.runs, "sigma-floor-only", sufficient, LEVELS),
    combined: productGate(feature.runs, "combined", sufficient, LEVELS),
  };
  assert.deepEqual(feature.summary.productGates, productGates, "feature: product gates");
  const attribution = combinedAttributionGate(sufficient, productGates);
  assert.deepEqual(feature.summary.combinedAttributionGate, attribution, "feature: combined attribution gate");
  return { productGates, attribution };
}

function verifyMainProductGates(main: Evidence, sufficient: boolean) {
  const notRunGate = { status: "not-run", eligibleForDefault: null };
  const productGates = {
    "lr-floor-only": notRunGate,
    "sigma-floor-only": notRunGate,
    combined: notRunGate,
  };
  assert.deepEqual(main.summary.productGates, productGates, "main: product gates");
  assert.deepEqual(
    main.summary.combinedAttributionGate,
    combinedAttributionGate(sufficient, productGates),
    "main: combined attribution gate",
  );
}

function currentDefaultRuns(evidence: Evidence) {
  return sortedRuns(evidence.runs.filter(({ variantId }) => variantId === "current-defaults"));
}

function verifyCurrentDefaultsEquivalence(main: Evidence, feature: Evidence, comparison: Comparison) {
  const mainRuns = currentDefaultRuns(main);
  const featureRuns = currentDefaultRuns(feature);
  assert.equal(mainRuns.length, LEVELS.length * SEEDS.length, "main: current-defaults run count");
  assert.equal(featureRuns.length, mainRuns.length, "feature: current-defaults run count");

  const expectedComparisonRuns = mainRuns.map((mainRun, index) => {
    const featureRun = featureRuns[index];
    assert.equal(runKey(featureRun), runKey(mainRun), `current-defaults pair ${index}`);
    const label = `current-defaults/level-${mainRun.level}/seed-${mainRun.seed}`;
    assert.deepEqual(featureRun.metrics, mainRun.metrics, `${label}: metrics equivalence`);
    assert.deepEqual(featureRun.evaluations, mainRun.evaluations, `${label}: evaluations equivalence`);
    assert.deepEqual(featureRun.checkpointComparison, mainRun.checkpointComparison, `${label}: checkpoint equivalence`);
    assert.equal(featureRun.samples, mainRun.samples, `${label}: samples equivalence`);
    assert.equal(featureRun.updates, mainRun.updates, `${label}: updates equivalence`);
    assert.equal(
      featureRun.checkpointComparison.finalPolicyFingerprint,
      mainRun.checkpointComparison.finalPolicyFingerprint,
      `${label}: final fingerprint equivalence`,
    );
    assert.equal(
      featureRun.checkpointComparison.selectedPolicyFingerprint,
      mainRun.checkpointComparison.selectedPolicyFingerprint,
      `${label}: selected fingerprint equivalence`,
    );

    assert.equal(Object.hasOwn(mainRun.resolvedConfig, "learningRateFloorRatio"), false, `${label}: main LR floor absent`);
    assert.equal(Object.hasOwn(mainRun.resolvedConfig, "ppoMinimumExplorationSigma"), false, `${label}: main sigma floor absent`);
    assert.deepEqual(featureRun.resolvedConfig, {
      ...mainRun.resolvedConfig,
      learningRateFloorRatio: 0.1,
      ppoMinimumExplorationSigma: 0,
    }, `${label}: expected configuration additions only`);

    return {
      level: mainRun.level,
      seed: mainRun.seed,
      finalPolicyFingerprint: mainRun.checkpointComparison.finalPolicyFingerprint,
      selectedPolicyFingerprint: mainRun.checkpointComparison.selectedPolicyFingerprint,
    };
  });

  const equivalence = comparison.currentDefaultsEquivalence;
  assert.equal(equivalence.runsCompared, mainRuns.length, "comparison: runs compared");
  assert.equal(
    equivalence.retainedEvaluationSummariesCompared,
    mainRuns.reduce((total, run) => total + run.evaluations.length, 0),
    "comparison: retained evaluation summaries",
  );
  assert.equal(equivalence.retainedEvaluationSummariesCompared, 126, "comparison: expected evaluation summary count");
  assert.deepEqual(equivalence.prePruningRawValidation, {
    behaviorFilesCompared: 132,
    behaviorMismatches: 0,
  }, "comparison: pre-pruning raw validation");
  assert.equal(equivalence.allMetricsEqual, true, "comparison: metrics equivalence decision");
  assert.equal(equivalence.allEvaluationsEqual, true, "comparison: evaluations equivalence decision");
  assert.equal(equivalence.allCheckpointComparisonsEqual, true, "comparison: checkpoint equivalence decision");
  assert.equal(equivalence.allSamplesEqual, true, "comparison: samples equivalence decision");
  assert.equal(equivalence.allUpdatesEqual, true, "comparison: updates equivalence decision");
  assert.equal(equivalence.allFinalPolicyFingerprintsEqual, true, "comparison: final fingerprint decision");
  assert.equal(equivalence.allSelectedPolicyFingerprintsEqual, true, "comparison: selected fingerprint decision");
  assert.deepEqual(equivalence.expectedConfigurationOnlyDifferences, {
    learningRateFloorRatio: { exactMain: null, feature: 0.1 },
    ppoMinimumExplorationSigma: { exactMain: null, feature: 0 },
  }, "comparison: expected configuration differences");
  assert.deepEqual(equivalence.runs, expectedComparisonRuns, "comparison: equivalent run fingerprints");
}

function verifyComparison(
  main: Evidence,
  feature: Evidence,
  featureGates: ReturnType<typeof verifyFeatureGates>,
  comparison: Comparison,
) {
  assert.equal(comparison.schemaVersion, 1, "comparison: schema");
  const inventoryAlgorithm = "SHA-256 of UTF-8 lines sorted by relative POSIX path; each line is lowercase file SHA-256, two spaces, relative path, and LF";
  assert.equal(comparison.retainedEvidenceIntegrity.algorithm, inventoryAlgorithm, "comparison: retained inventory algorithm");
  assert.deepEqual(comparison.retainedEvidenceIntegrity.main, evidenceIntegrity(MAIN_RESULT_DIRECTORY), "comparison: retained main integrity");
  assert.deepEqual(comparison.retainedEvidenceIntegrity.feature, evidenceIntegrity(FEATURE_RESULT_DIRECTORY), "comparison: retained feature integrity");
  assert.equal(comparison.sourceFullRunIntegrity.retained, false, "comparison: full raw evidence retention");
  assert.equal(comparison.sourceFullRunIntegrity.algorithm, inventoryAlgorithm, "comparison: source inventory algorithm");
  assert.deepEqual(comparison.sourceFullRunIntegrity.main, {
    files: 176,
    bytes: 6_545_385,
    inventorySha256: "d82efd9de0700b0f6167606b95184125cb8492acff014d5c0801e66a43ebe0cf",
  }, "comparison: original main integrity");
  assert.deepEqual(comparison.sourceFullRunIntegrity.feature, {
    files: 697,
    bytes: 29_554_766,
    inventorySha256: "ee1dbe46aecc314fa95333684e07822fceb6620b9d187bb45702dd3570501afd",
  }, "comparison: original feature integrity");
  assert.deepEqual(comparison.exactMain, {
    productRevision: main.manifest.provenance.productRevision,
    harnessRevision: main.manifest.provenance.harnessRevision,
    summary: `${MAIN_RESULT_DIRECTORY}/summary.json`,
    protocolSufficient: true,
  }, "comparison: exact-main provenance");
  assert.deepEqual(comparison.feature, {
    productRevision: feature.manifest.provenance.productRevision,
    harnessRevision: feature.manifest.provenance.harnessRevision,
    summary: `${FEATURE_RESULT_DIRECTORY}/summary.json`,
    protocolSufficient: true,
  }, "comparison: feature provenance");
  verifyCurrentDefaultsEquivalence(main, feature, comparison);

  const decisions = comparison.decisions;
  assert.equal(
    decisions.learningRateFloorCandidateEligibleForDefault,
    featureGates.productGates["lr-floor-only"].eligibleForDefault,
    "comparison: LR floor decision",
  );
  assert.equal(
    decisions.ppoSigmaFloorCandidateEligibleForDefault,
    featureGates.productGates["sigma-floor-only"].eligibleForDefault,
    "comparison: sigma floor decision",
  );
  assert.equal(
    decisions.combinedCandidateEligibleForDefault,
    featureGates.attribution.eligibleForDefault,
    "comparison: combined decision",
  );
  assert.equal(decisions.learningRateFloorCandidateEligibleForDefault, false, "comparison: LR floor remains disabled");
  assert.equal(decisions.ppoSigmaFloorCandidateEligibleForDefault, false, "comparison: sigma floor remains disabled");
  assert.equal(decisions.combinedCandidateEligibleForDefault, false, "comparison: combined candidate remains disabled");
  assert.equal(decisions.defaultsChanged, false, "comparison: defaults remain unchanged");

  const checkpointVerdict = feature.summary.checkpointFeatureVerdict as { verdict: string };
  assert.equal(decisions.checkpointFeatureVerdict, checkpointVerdict.verdict, "comparison: checkpoint verdict");
  assert.equal(decisions.checkpointFeatureVerdict, "drop-or-disabled", "comparison: checkpoint feature remains dropped");
  assert.equal(decisions.sessionBestChartIsCheckpointEvidence, false, "comparison: chart evidence label");
}

function main() {
  const exactMain = loadEvidence(MAIN_RESULT_DIRECTORY);
  const feature = loadEvidence(FEATURE_RESULT_DIRECTORY);
  const comparison = readJson<Comparison>(join(RESULTS_DIRECTORY, "comparison.json"));

  assert.equal(exactMain.manifest.provenance.productRevision, EXACT_MAIN_REVISION, "main: exact product revision");
  assert.equal(feature.manifest.provenance.productRevision, FEATURE_REVISION, "feature: exact product revision");

  const mainVerification = verifyEvidence(exactMain, ["current-defaults"]);
  const featureVerification = verifyEvidence(feature, ALL_VARIANTS);
  verifyMainProductGates(exactMain, mainVerification.sufficiency.sufficient);
  const featureGates = verifyFeatureGates(feature, featureVerification.sufficiency.sufficient);
  verifyComparison(exactMain, feature, featureGates, comparison);

  console.log(`PPO_COLLAPSE_EVIDENCE_OK ${JSON.stringify({
    exactMainRuns: exactMain.runs.length,
    featureRuns: feature.runs.length,
    equivalentCurrentDefaultRuns: LEVELS.length * SEEDS.length,
    productGateStatus: Object.fromEntries(Object.entries(featureGates.productGates).map(([id, gate]) => [id, gate.status])),
    checkpointFeatureVerdict: comparison.decisions.checkpointFeatureVerdict,
  })}`);
}

main();
