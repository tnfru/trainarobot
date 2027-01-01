import type { FinishedLessonRun, LessonControlValue, LessonRunDefinition } from "./lesson.ts";

// Vision §5: the run controller measures steps per second in the first 3 s; a run projected
// to take longer than 45 s offers a robot trained for you next to "Keep training".
export const SPEED_GUARD_MEASURE_MS = 3_000;
export const SPEED_GUARD_LIMIT_SECONDS = 45;
/** A device that has not finished one PPO collect-and-update by now is decided on what it did. */
export const SPEED_GUARD_DECIDE_BY_MS = 10_000;

export type RunProjection = { stepsPerSecond: number; projectedSeconds: number };

/**
 * The whole run's time at the speed of its first seconds; null until they have passed.
 * `freeSamples` run before any update (DQN's warm-up) and count as taking no time, so the
 * projection errs slow. `forcedSeconds` is the browser checks' hook for a slow device.
 */
export function projectRun({ samples, elapsedMs, sampleBudget, freeSamples = 0, forcedSeconds }: {
  samples: number;
  elapsedMs: number;
  sampleBudget: number;
  freeSamples?: number;
  forcedSeconds?: number;
}): RunProjection | null {
  if (elapsedMs < SPEED_GUARD_MEASURE_MS) return null;
  const stepsPerSecond = Math.max(0, samples - freeSamples) / (elapsedMs / 1_000);
  if (forcedSeconds !== undefined) return { stepsPerSecond, projectedSeconds: forcedSeconds };
  return { stepsPerSecond, projectedSeconds: stepsPerSecond > 0 ? (sampleBudget - freeSamples) / stepsPerSecond : Infinity };
}

export function speedGuardTrips(projection: RunProjection) {
  return projection.projectedSeconds > SPEED_GUARD_LIMIT_SECONDS;
}

/**
 * Watches one run and decides once. The first 3 s can end before the first update (PPO
 * collects 2,048 samples first, then stalls to update), so the watch waits for a report after
 * 3 s that includes an update, or 10 s at the latest. After that it stays silent: a run
 * that slows down near its end (throttling, a background tab) is not worth interrupting.
 */
export function createSpeedWatch(sampleBudget: number, freeSamples = 0) {
  let decided = false;
  return {
    observe({ samples, elapsedMs, updates, forcedSeconds }: { samples: number; elapsedMs: number; updates: number; forcedSeconds?: number }): RunProjection | null {
      if (decided) return null;
      const projection = projectRun({ samples, elapsedMs, sampleBudget, freeSamples, forcedSeconds });
      if (!projection) return null;
      if (updates < 1 && elapsedMs < SPEED_GUARD_DECIDE_BY_MS && forcedSeconds === undefined) return null;
      decided = true;
      return speedGuardTrips(projection) ? projection : null;
    },
  };
}

/** A precomputed result fits only a run whose settings do not follow the learner's control. */
export function hasFallback(run: LessonRunDefinition) {
  return run.fallback !== undefined && run.settings !== null;
}

/** The run finished with its bundled result, or null when the run declares none it can use. */
export function fallbackRun(run: LessonRunDefinition, controlValue: LessonControlValue | null): FinishedLessonRun | null {
  if (!hasFallback(run) || !run.fallback) return null;
  return { run, controlValue, progress: run.fallback.progress, seconds: 0, source: { policy: run.fallback.policy } };
}
