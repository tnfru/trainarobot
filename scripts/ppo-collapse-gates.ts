export type CollapseVariantId = "current-defaults" | "lr-floor-only" | "sigma-floor-only" | "combined";

export type CollapseGateRun = {
  variantId: CollapseVariantId;
  level: number;
  seed: number;
  metrics: {
    finalSuccessRate: number;
    finalMeanReward: number;
    tailSuccessRate: number;
    tailMeanReward: number;
    successAuc: number;
    meanRewardAuc: number;
    peakToFinalDrawdown: number;
  };
  checkpointComparison: {
    successRateDelta: number;
    meanRewardDelta: number;
  };
};

export type ProtocolSufficiencyInput = {
  mode: "smoke" | "full";
  variantCount: number;
  levels: readonly number[];
  requiredLevels: readonly number[];
  seeds: readonly number[];
  requiredSeeds: readonly number[];
  steps: number;
  evaluateEvery: number;
  evaluationEpisodes: number;
  checkpointHoldoutEpisodes: number;
  candidateLearningRateFloorRatio: number;
  expectedLearningRateFloorRatio: number;
  candidateMinimumExplorationSigma: number;
  expectedMinimumExplorationSigma: number;
  sourceRevision: string | null;
  sourceDirty: boolean;
  harnessOnlyProductDelta: boolean;
  productRevision: string;
  exactMainBaselineRevision: string;
};

export const PRODUCT_GATE_THRESHOLDS = Object.freeze({
  medianFinalSuccessDelta: 0.02,
  medianTailSuccessDelta: 0.02,
  medianSuccessAucDelta: 0,
  medianDrawdownReduction: 0.02,
  worstLevelMedianFinalSuccessDelta: -0.02,
  worstRunFinalSuccessDelta: -0.1,
});

export const CHECKPOINT_GATE_THRESHOLDS = Object.freeze({
  medianHoldoutSuccessDelta: 0.02,
  medianHoldoutMeanRewardDelta: 0,
  holdoutWinRate: 2 / 3,
  worstLevelMedianHoldoutSuccessDelta: 0,
  worstRunHoldoutSuccessDelta: -0.05,
});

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

function levelMedian(values: readonly { level: number; value: number }[], levels: readonly number[]) {
  return levels.map((level) => ({
    level,
    value: median(values.filter((candidate) => candidate.level === level).map(({ value }) => value)),
  }));
}

function gateCheck(actual: number, threshold: number) {
  return { actual: round(actual), threshold, comparison: ">=" as const, pass: actual >= threshold };
}

export function protocolSufficiency(input: ProtocolSufficiencyInput) {
  const checks = {
    fullMode: input.mode === "full",
    cleanCommittedSource: input.sourceRevision !== null && !input.sourceDirty,
    harnessOnlyProductDelta: input.harnessOnlyProductDelta,
    exactMainBaselineRevision: input.variantCount > 1 || input.productRevision === input.exactMainBaselineRevision,
    bothCurrentLevels: input.requiredLevels.every((level) => input.levels.includes(level)),
    requiredSeeds: input.requiredSeeds.every((seed) => input.seeds.includes(seed)),
    lateTrainingBudget: input.steps >= 500_000,
    fixedBoundarySpacing: input.evaluateEvery <= 25_000,
    selectionEpisodes: input.evaluationEpisodes >= 48,
    disjointHoldoutEpisodes: input.checkpointHoldoutEpisodes >= 96,
    preregisteredCandidateLearningRateFloor: input.candidateLearningRateFloorRatio === input.expectedLearningRateFloorRatio,
    preregisteredCandidateSigmaFloor: input.candidateMinimumExplorationSigma === input.expectedMinimumExplorationSigma,
  };
  return { sufficient: Object.values(checks).every(Boolean), checks };
}

function pairedRuns(runs: readonly CollapseGateRun[], variantId: CollapseVariantId) {
  const baseline = runs.filter(({ variantId: id }) => id === "current-defaults");
  return runs.filter(({ variantId: id }) => id === variantId).map((candidate) => {
    const control = baseline.find(({ level, seed }) => level === candidate.level && seed === candidate.seed);
    if (!control) throw new Error(`Missing current-defaults pair for ${variantId}/level-${candidate.level}/seed-${candidate.seed}`);
    return { candidate, control };
  });
}

export function productGate(
  runs: readonly CollapseGateRun[],
  variantId: Exclude<CollapseVariantId, "current-defaults">,
  sufficient: boolean,
  levels: readonly number[],
) {
  const pairs = pairedRuns(runs, variantId);
  const finalDeltas = pairs.map(({ candidate, control }) => ({
    level: candidate.level,
    value: candidate.metrics.finalSuccessRate - control.metrics.finalSuccessRate,
  }));
  const tailDeltas = pairs.map(({ candidate, control }) => candidate.metrics.tailSuccessRate - control.metrics.tailSuccessRate);
  const aucDeltas = pairs.map(({ candidate, control }) => candidate.metrics.successAuc - control.metrics.successAuc);
  const drawdownReductions = pairs.map(({ candidate, control }) => (
    control.metrics.peakToFinalDrawdown - candidate.metrics.peakToFinalDrawdown
  ));
  const checks = {
    medianFinalSuccessDelta: gateCheck(median(finalDeltas.map(({ value }) => value)), PRODUCT_GATE_THRESHOLDS.medianFinalSuccessDelta),
    medianTailSuccessDelta: gateCheck(median(tailDeltas), PRODUCT_GATE_THRESHOLDS.medianTailSuccessDelta),
    medianSuccessAucDelta: gateCheck(median(aucDeltas), PRODUCT_GATE_THRESHOLDS.medianSuccessAucDelta),
    medianDrawdownReduction: gateCheck(median(drawdownReductions), PRODUCT_GATE_THRESHOLDS.medianDrawdownReduction),
    worstLevelMedianFinalSuccessDelta: gateCheck(
      Math.min(...levelMedian(finalDeltas, levels).map(({ value }) => value)),
      PRODUCT_GATE_THRESHOLDS.worstLevelMedianFinalSuccessDelta,
    ),
    worstRunFinalSuccessDelta: gateCheck(
      Math.min(...finalDeltas.map(({ value }) => value)),
      PRODUCT_GATE_THRESHOLDS.worstRunFinalSuccessDelta,
    ),
  };
  const passed = Object.values(checks).every(({ pass }) => pass);
  return {
    status: sufficient ? (passed ? "pass" : "fail") : "insufficient-protocol",
    eligibleForDefault: sufficient ? passed : null,
    pairedRuns: pairs.length,
    checks,
    secondaryMeanReward: {
      medianFinalDelta: round(median(pairs.map(({ candidate, control }) => candidate.metrics.finalMeanReward - control.metrics.finalMeanReward))),
      medianTailDelta: round(median(pairs.map(({ candidate, control }) => candidate.metrics.tailMeanReward - control.metrics.tailMeanReward))),
      medianAucDelta: round(median(pairs.map(({ candidate, control }) => candidate.metrics.meanRewardAuc - control.metrics.meanRewardAuc))),
    },
  };
}

export function checkpointGate(
  runs: readonly CollapseGateRun[],
  variantId: CollapseVariantId,
  sufficient: boolean,
  levels: readonly number[],
) {
  const candidates = runs.filter(({ variantId: id }) => id === variantId);
  const successDeltas = candidates.map(({ level, checkpointComparison }) => ({
    level,
    value: checkpointComparison.successRateDelta,
  }));
  const rewardDeltas = candidates.map(({ checkpointComparison }) => checkpointComparison.meanRewardDelta);
  const checks = {
    medianHoldoutSuccessDelta: gateCheck(
      median(successDeltas.map(({ value }) => value)),
      CHECKPOINT_GATE_THRESHOLDS.medianHoldoutSuccessDelta,
    ),
    medianHoldoutMeanRewardDelta: gateCheck(
      median(rewardDeltas),
      CHECKPOINT_GATE_THRESHOLDS.medianHoldoutMeanRewardDelta,
    ),
    holdoutWinRate: gateCheck(
      successDeltas.filter(({ value }) => value > 0).length / Math.max(1, successDeltas.length),
      CHECKPOINT_GATE_THRESHOLDS.holdoutWinRate,
    ),
    worstLevelMedianHoldoutSuccessDelta: gateCheck(
      Math.min(...levelMedian(successDeltas, levels).map(({ value }) => value)),
      CHECKPOINT_GATE_THRESHOLDS.worstLevelMedianHoldoutSuccessDelta,
    ),
    worstRunHoldoutSuccessDelta: gateCheck(
      Math.min(...successDeltas.map(({ value }) => value)),
      CHECKPOINT_GATE_THRESHOLDS.worstRunHoldoutSuccessDelta,
    ),
  };
  const passed = Object.values(checks).every(({ pass }) => pass);
  return {
    status: sufficient ? (passed ? "pass" : "fail") : "insufficient-protocol",
    supportsImmutableExportOnlyCheckpoint: sufficient ? passed : null,
    explicitlyDoesNotValidate: [
      "restoring a live training engine",
      "pause/resume rewind",
      "optimizer, replay, rollout, RNG, or environment restoration",
    ],
    runs: candidates.length,
    checks,
  };
}

type EligibilityGate = { eligibleForDefault: boolean | null };

export function combinedAttributionGate(
  sufficient: boolean,
  productGates: {
    combined: EligibilityGate;
    "lr-floor-only": EligibilityGate;
    "sigma-floor-only": EligibilityGate;
  },
) {
  return {
    eligibleForDefault: sufficient
      ? productGates.combined.eligibleForDefault === true
        && productGates["lr-floor-only"].eligibleForDefault === true
        && productGates["sigma-floor-only"].eligibleForDefault === true
      : null,
    rule: "The combined candidate is eligible only when the combined and both single-factor gates pass.",
  };
}

export function checkpointFeatureVerdict(currentDefaults: ReturnType<typeof checkpointGate>) {
  return {
    verdict: currentDefaults.status === "pass"
      ? "retain-immutable-export-only"
      : "drop-or-disabled",
    evidenceSufficient: currentDefaults.status !== "insufficient-protocol",
    currentDefaults,
    rule: "Only a passing current-defaults gate supports an immutable export-only checkpoint. This benchmark never supports live restore-on-pause.",
  };
}
