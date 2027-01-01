import { obstacleLayoutModeForScenario, type ScenarioObstacleLayoutMode } from "./obstacle-layout.ts";
import type { CustomLevel, ScenarioId } from "./types.ts";

// Existing policies for lessons 1-4 keep their compatibility identity.
export const BUILT_IN_LAYOUT_VERSION = 7;
// v8 splits static Office Floor and Switchbacks into distinct topology pools.
// Office Rush stays on its unchanged v7 distribution and compatibility pool.
export const OFFICE_LAYOUT_VERSION = 8;
export const OFFICE_RUSH_LAYOUT_VERSION = 7;

function fnv1a32(value: string, seed: number) {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function canonicalLevel(level: CustomLevel) {
  return JSON.stringify([
    level.schemaVersion,
    level.coordinateSpace,
    level.arena.widthMeters,
    level.arena.heightMeters,
    level.robot.x,
    level.robot.y,
    level.goal.x,
    level.goal.y,
    level.obstacles.map((obstacle) => [
      obstacle.x,
      obstacle.y,
      obstacle.width,
      obstacle.height,
      obstacle.moving ?? false,
      obstacle.motion ?? null,
      obstacle.originX ?? null,
      obstacle.originY ?? null,
      obstacle.amplitude ?? null,
      obstacle.speed ?? null,
      obstacle.phase ?? null,
    ]),
  ]);
}

/** Stable compatibility identity; it is not intended as a security hash. */
export function environmentLayoutFingerprint(scenario: ScenarioId, customLevel: CustomLevel, obstacleLayoutMode: ScenarioObstacleLayoutMode = "fixed") {
  if (scenario !== "custom") {
    const canonicalMode = obstacleLayoutModeForScenario(scenario, obstacleLayoutMode === "randomized" ? "randomized" : "fixed");
    const version = scenario === 6
      ? OFFICE_RUSH_LAYOUT_VERSION
      : scenario >= 5 ? OFFICE_LAYOUT_VERSION : BUILT_IN_LAYOUT_VERSION;
    if (scenario >= 5) return `builtin:v${version}:lesson-${scenario}`;
    return `builtin:v${version}:lesson-${scenario}:${canonicalMode}`;
  }
  const canonical = canonicalLevel(customLevel);
  const first = fnv1a32(canonical, 0x811c9dc5).toString(16).padStart(8, "0");
  const second = fnv1a32(canonical, 0x9e3779b9).toString(16).padStart(8, "0");
  return `custom:v2:fnv1a64-${first}${second}:${canonical.length}`;
}
