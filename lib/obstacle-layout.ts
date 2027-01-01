import type { LessonId, ObstacleLayoutMode, ScenarioId } from "./types.ts";

export type BuiltInObstacleLayoutMode = ObstacleLayoutMode | "office" | "switchbacks";
export type ScenarioObstacleLayoutMode = BuiltInObstacleLayoutMode | "custom";

/** Resolve the only meaningful pool for simple/office levels and preserve the user's preference for levels 2-4. */
export function obstacleLayoutModeForLesson(level: LessonId, preferredMode: ObstacleLayoutMode): BuiltInObstacleLayoutMode {
  if (level === 1) return "fixed";
  if (level === 5 || level === 6) return "office";
  if (level === 7) return "switchbacks";
  return preferredMode;
}

/** Canonical environment identity for metadata, replay, fingerprints, and leaderboard pools. */
export function obstacleLayoutModeForScenario(scenario: ScenarioId, preferredMode: ObstacleLayoutMode): ScenarioObstacleLayoutMode {
  return scenario === "custom" ? "custom" : obstacleLayoutModeForLesson(scenario, preferredMode);
}

/** Resolve an omitted mode, while rejecting pools that the level cannot produce. */
export function validatedObstacleLayoutModeForLesson(level: LessonId, value: unknown): BuiltInObstacleLayoutMode | null {
  const mode = value === undefined ? obstacleLayoutModeForLesson(level, "fixed") : value;
  if (level === 1) return mode === "fixed" ? mode : null;
  if (level === 5 || level === 6) return mode === "office" ? mode : null;
  if (level === 7) return mode === "switchbacks" ? mode : null;
  return mode === "fixed" || mode === "randomized" ? mode : null;
}
