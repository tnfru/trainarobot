// Lesson runs trained ahead of time by the course benchmark (`scripts/course-benchmark.ts`
// writes `lib/course/lesson-data/<slug>.ts` for a lesson with `precomputed`): every run on
// every course seed with a compact curve, the frozen test of its policy, and on the lesson
// seed the policy itself under `public/course/<slug>/`. Lesson 7's speed-guard fallback and
// Lesson 8's seed band read them. `scripts/course-run-smoke.ts` fails when the engine moved
// under them, like the committed benchmark numbers.
import type { BundledPolicy } from "./checkpoints.ts";
import type { LessonDefinition, LessonRunDefinition, LessonRunId } from "./lesson.ts";
import { chartPoints } from "./run-history.ts";
import type { RunProgress } from "./run-tracker.ts";

/** One run on one seed as measured; `frozenTest` is its goals per try in the lesson's frozen test. */
export type PrecomputedRun = { readonly progress: RunProgress; readonly frozenTest: number | null };

export type LessonData = {
  readonly slug: string;
  readonly engineFingerprint: string;
  readonly runs: Readonly<Partial<Record<LessonRunId, Readonly<Record<number, PrecomputedRun>>>>>;
};

/** Points a precomputed curve keeps: enough for the chart, small enough to bundle. */
export const PRECOMPUTED_POINTS = 80;

/** A run's progress as the data module stores it: every number as measured, the curve thinned and rounded. */
export function compactProgress(progress: RunProgress): RunProgress {
  // Only the progress fields: a simulated run also carries its networks.
  const { samples, sampleBudget, tries, firstGoalTry, successRate, meanReward, firstReward, timeoutShare, updates, latestApproximateKl, meanApproximateKl, sigmaStart, sigmaEnd } = progress;
  return {
    samples, sampleBudget, tries, firstGoalTry, successRate, meanReward, firstReward, timeoutShare, updates, latestApproximateKl, meanApproximateKl, sigmaStart, sigmaEnd,
    points: chartPoints(progress.points, PRECOMPUTED_POINTS).map(({ samples, successRate, meanReward }) => ({ samples, successRate: Math.round(successRate * 100) / 100, meanReward: Math.round(meanReward * 10) / 10 })),
  };
}

/**
 * The speed guard's robot trained for you: the run on the lesson seed as the benchmark measured
 * it, with its bundled policy, which the arena plays on `demoSeed`. Empty until the benchmark ran.
 */
export function precomputedFallback(
  data: LessonData,
  lesson: Pick<LessonDefinition, "slug" | "scenario" | "seed">,
  run: LessonRunId,
  algorithmId: BundledPolicy["algorithmId"],
  demoSeed: number,
  floors: BundledPolicy["floors"] = "fixed",
): Pick<LessonRunDefinition, "fallback"> {
  const measured = data.runs[run]?.[lesson.seed];
  if (!measured) return {};
  return { fallback: { policy: { level: lesson.scenario, algorithmId, floors, path: `/course/${lesson.slug}/${run}.policy.json`, demoSeed }, progress: measured.progress } };
}
