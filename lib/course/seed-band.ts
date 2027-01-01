import type { RunPoint } from "./run-tracker.ts";

/** The median curve's sample spacing: 80 points over a 40,000-step run. */
const MEDIAN_STEP = 500;

export type SeedCurve = { readonly seed: number; readonly successRate: number; readonly points: readonly RunPoint[] };

function median(values: readonly number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** A curve's success at `samples`: the latest finished try's, 0 before the first. */
function successAt(points: readonly RunPoint[], samples: number) {
  let value = 0;
  for (const point of points) {
    if (point.samples > samples) break;
    value = point.successRate;
  }
  return value;
}

/**
 * Lesson 8's band: the median over the seeds at every `MEDIAN_STEP` samples, and the spread
 * of their final success. A curve's last point is its final success, so the median line ends
 * on the median of the final numbers when the budget is a multiple of `MEDIAN_STEP`.
 */
export function seedBand(curves: readonly SeedCurve[], sampleBudget: number) {
  const finals = curves.map(({ successRate }) => successRate);
  const points: RunPoint[] = [];
  for (let samples = MEDIAN_STEP; samples <= sampleBudget; samples += MEDIAN_STEP) {
    points.push({ samples, successRate: median(curves.map((curve) => successAt(curve.points, samples))), meanReward: 0 });
  }
  return { median: points, minimum: Math.min(...finals), maximum: Math.max(...finals), medianFinal: median(finals) };
}
