import assert from "node:assert/strict";

import {
  checkpointFeatureVerdict,
  checkpointGate,
  combinedAttributionGate,
  productGate,
  protocolSufficiency,
  type CollapseGateRun,
  type CollapseVariantId,
} from "./ppo-collapse-gates.ts";

const levels = [2, 4] as const;
const seeds = [17, 29, 47] as const;

function run(
  variantId: CollapseVariantId,
  level: number,
  seed: number,
  overrides: {
    finalSuccessDelta?: number;
    tailSuccessDelta?: number;
    successAucDelta?: number;
    drawdownReduction?: number;
    checkpointSuccessDelta?: number;
    checkpointMeanRewardDelta?: number;
  } = {},
): CollapseGateRun {
  const candidate = variantId !== "current-defaults";
  return {
    variantId,
    level,
    seed,
    metrics: {
      finalSuccessRate: 0.5 + (candidate ? (overrides.finalSuccessDelta ?? 0.02) : 0),
      finalMeanReward: 100,
      tailSuccessRate: 0.5 + (candidate ? (overrides.tailSuccessDelta ?? 0.02) : 0),
      tailMeanReward: 90,
      successAuc: 0.5 + (candidate ? (overrides.successAucDelta ?? 0) : 0),
      meanRewardAuc: 80,
      peakToFinalDrawdown: candidate
        ? overrides.drawdownReduction === undefined ? 0.18 : 0.2 - overrides.drawdownReduction
        : 0.2,
    },
    checkpointComparison: {
      successRateDelta: overrides.checkpointSuccessDelta ?? 0,
      meanRewardDelta: overrides.checkpointMeanRewardDelta ?? 0,
    },
  };
}

function pairedProductRuns(
  variantId: Exclude<CollapseVariantId, "current-defaults">,
  override?: (level: number, seed: number) => Parameters<typeof run>[3],
) {
  return levels.flatMap((level) => seeds.flatMap((seed) => [
    run("current-defaults", level, seed),
    run(variantId, level, seed, override?.(level, seed)),
  ]));
}

const sufficient = protocolSufficiency({
  mode: "full",
  variantCount: 4,
  levels,
  requiredLevels: levels,
  seeds,
  requiredSeeds: seeds,
  steps: 500_000,
  evaluateEvery: 25_000,
  evaluationEpisodes: 48,
  checkpointHoldoutEpisodes: 96,
  candidateLearningRateFloorRatio: 0.15,
  expectedLearningRateFloorRatio: 0.15,
  candidateMinimumExplorationSigma: 0.1,
  expectedMinimumExplorationSigma: 0.1,
  sourceRevision: "feature-revision",
  sourceDirty: false,
  harnessOnlyProductDelta: true,
  productRevision: "feature-revision",
  exactMainBaselineRevision: "main-revision",
});
assert.equal(sufficient.sufficient, true, "the exact preregistered protocol boundary must be sufficient");
assert.ok(Object.values(sufficient.checks).every(Boolean));
assert.equal(protocolSufficiency({
  mode: "smoke",
  variantCount: 1,
  levels,
  requiredLevels: levels,
  seeds,
  requiredSeeds: seeds,
  steps: 500_000,
  evaluateEvery: 25_000,
  evaluationEpisodes: 48,
  checkpointHoldoutEpisodes: 96,
  candidateLearningRateFloorRatio: 0.15,
  expectedLearningRateFloorRatio: 0.15,
  candidateMinimumExplorationSigma: 0.1,
  expectedMinimumExplorationSigma: 0.1,
  sourceRevision: "main-revision",
  sourceDirty: false,
  harnessOnlyProductDelta: true,
  productRevision: "main-revision",
  exactMainBaselineRevision: "main-revision",
}).sufficient, false, "smoke mode must never produce decision-grade evidence");

const exactThresholdRuns = pairedProductRuns("combined").map((candidate): CollapseGateRun => {
  const finalDelta = candidate.level === 2
    ? candidate.seed === 17 ? -0.1 : candidate.seed === 29 ? -0.02 : 0.02
    : 0.02;
  const control = candidate.variantId === "current-defaults";
  return {
    ...candidate,
    metrics: {
      ...candidate.metrics,
      finalSuccessRate: control ? Math.max(0, -finalDelta) : Math.max(0, finalDelta),
      tailSuccessRate: control ? 0 : 0.02,
      successAuc: 0,
      peakToFinalDrawdown: control ? 0.02 : 0,
    },
  };
});
const exactProductBoundary = productGate(exactThresholdRuns, "combined", true, levels);
assert.equal(exactProductBoundary.status, "pass", "all product thresholds are inclusive");
assert.equal(exactProductBoundary.eligibleForDefault, true);
for (const [name, check] of Object.entries(exactProductBoundary.checks)) {
  assert.equal(check.actual, check.threshold, `${name} must exercise its exact threshold`);
}

const tailFailure = productGate(
  pairedProductRuns("combined", () => ({ tailSuccessDelta: 0.019_999_6 })),
  "combined",
  true,
  levels,
);
assert.equal(tailFailure.status, "fail");
assert.equal(tailFailure.checks.medianTailSuccessDelta.pass, false);
assert.ok(Object.entries(tailFailure.checks).every(([name, check]) => name === "medianTailSuccessDelta" || check.pass));

const worstRunFailure = productGate(
  pairedProductRuns("combined", (level, seed) => level === 2 && seed === 17
    ? { finalSuccessDelta: -0.101 }
    : { finalSuccessDelta: 0.05 }),
  "combined",
  true,
  levels,
);
assert.equal(worstRunFailure.status, "fail");
assert.equal(worstRunFailure.checks.worstRunFinalSuccessDelta.pass, false);
assert.ok(Object.entries(worstRunFailure.checks).every(([name, check]) => name === "worstRunFinalSuccessDelta" || check.pass));

const insufficientProduct = productGate(pairedProductRuns("combined"), "combined", false, levels);
assert.equal(insufficientProduct.status, "insufficient-protocol");
assert.equal(insufficientProduct.eligibleForDefault, null);

const checkpointSuccess = [-0.05, 0, 0.02, 0.02, 0.02, 0.02];
const checkpointRewards = [-1, 0, 0, 0, 1, 2];
function checkpointRuns(successDeltas: readonly number[]) {
  let index = 0;
  return levels.flatMap((level) => seeds.map((seed) => {
    const current = index;
    index += 1;
    return run("current-defaults", level, seed, {
      checkpointSuccessDelta: successDeltas[current],
      checkpointMeanRewardDelta: checkpointRewards[current],
    });
  }));
}

const exactCheckpointBoundary = checkpointGate(checkpointRuns(checkpointSuccess), "current-defaults", true, levels);
assert.equal(exactCheckpointBoundary.status, "pass", "all checkpoint thresholds are inclusive");
assert.equal(exactCheckpointBoundary.supportsImmutableExportOnlyCheckpoint, true);
assert.equal(exactCheckpointBoundary.checks.medianHoldoutSuccessDelta.actual, 0.02);
assert.equal(exactCheckpointBoundary.checks.medianHoldoutMeanRewardDelta.actual, 0);
assert.equal(exactCheckpointBoundary.checks.holdoutWinRate.actual, 0.666667);
assert.equal(exactCheckpointBoundary.checks.worstLevelMedianHoldoutSuccessDelta.actual, 0);
assert.equal(exactCheckpointBoundary.checks.worstRunHoldoutSuccessDelta.actual, -0.05);
assert.ok(Object.values(exactCheckpointBoundary.checks).every(({ pass }) => pass));
assert.equal(checkpointFeatureVerdict(exactCheckpointBoundary).verdict, "retain-immutable-export-only");

const checkpointWorstRun = checkpointGate(
  checkpointRuns([-0.051, 0.02, 0.02, 0, 0.02, 0.02]),
  "current-defaults",
  true,
  levels,
);
assert.equal(checkpointWorstRun.status, "fail");
assert.equal(checkpointWorstRun.checks.worstRunHoldoutSuccessDelta.pass, false);
assert.ok(Object.entries(checkpointWorstRun.checks).every(([name, check]) => name === "worstRunHoldoutSuccessDelta" || check.pass));
assert.equal(checkpointFeatureVerdict(checkpointWorstRun).verdict, "drop-or-disabled");

const insufficientCheckpoint = checkpointGate(checkpointRuns(checkpointSuccess), "current-defaults", false, levels);
assert.equal(insufficientCheckpoint.status, "insufficient-protocol");
assert.equal(insufficientCheckpoint.supportsImmutableExportOnlyCheckpoint, null);
assert.equal(checkpointFeatureVerdict(insufficientCheckpoint).evidenceSufficient, false);
assert.equal(checkpointFeatureVerdict(insufficientCheckpoint).verdict, "drop-or-disabled");

const allProductGates = {
  combined: { eligibleForDefault: true },
  "lr-floor-only": { eligibleForDefault: true },
  "sigma-floor-only": { eligibleForDefault: true },
};
assert.equal(combinedAttributionGate(true, allProductGates).eligibleForDefault, true);
assert.equal(combinedAttributionGate(true, {
  ...allProductGates,
  "sigma-floor-only": { eligibleForDefault: false },
}).eligibleForDefault, false);
assert.equal(combinedAttributionGate(false, allProductGates).eligibleForDefault, null);

console.log("PPO collapse evidence gate boundary smoke passed");
