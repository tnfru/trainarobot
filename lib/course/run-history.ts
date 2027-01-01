import type { LessonRunId, LessonRunResult } from "./lesson.ts";
import type { RunPoint } from "./run-tracker.ts";

/** A finished run of the current lesson visit; the chart draws the next run over it. */
export type RunHistoryEntry = LessonRunResult & {
  readonly id: LessonRunId;
  readonly label: string;
  readonly points: readonly RunPoint[];
  readonly sampleBudget: number;
  readonly seconds: number;
};

/** Repeating a run replaces its earlier curve; the order is the order of first runs. */
export function withRun(history: readonly RunHistoryEntry[], entry: RunHistoryEntry): RunHistoryEntry[] {
  const index = history.findIndex(({ id }) => id === entry.id);
  if (index < 0) return [...history, entry];
  return history.map((existing, position) => position === index ? entry : existing);
}

export function lessonResults(history: readonly RunHistoryEntry[]): Partial<Record<LessonRunId, LessonRunResult>> {
  return Object.fromEntries(history.map(({ id, controlValue, successRate, meanApproximateKl, meanReward, firstReward, timeoutShare, sigmaStart, sigmaEnd, firstGoalTry, values, frozenTest }) => (
    [id, { controlValue, successRate, meanApproximateKl, meanReward, firstReward, timeoutShare, sigmaStart, sigmaEnd, firstGoalTry, ...(values ? { values } : {}), ...(frozenTest === undefined ? {} : { frozenTest }) }]
  )));
}

/** Keeps at most `limit` points, always the first and the last. */
export function chartPoints(points: readonly RunPoint[], limit: number): RunPoint[] {
  if (points.length <= limit) return [...points];
  const step = (points.length - 1) / (limit - 1);
  return Array.from({ length: limit }, (_, index) => points[Math.round(index * step)]);
}
