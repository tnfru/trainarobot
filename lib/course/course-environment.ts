import { DEFAULT_ARENA } from "../arena.ts";
import { DEFAULT_CUSTOM_LEVEL, cloneCustomLevel } from "../config.ts";
import { RobotEnvironment } from "../environment.ts";
import { defaultRobotSensorRigId, getRobotProfile, type RobotId } from "../robots.ts";
import { seededRandom } from "../seeded-random.ts";
import type { CustomLevel, LessonId, ObstacleLayoutMode, TrainingConfig } from "../types.ts";

/**
 * One course environment as `lib/rollout-simulation.ts` builds one for training: the
 * default level and arena, the robot's default sensor rig, fixed obstacles. Training, the
 * drive and the goal driver all build theirs here, so a drive starts where training starts.
 * A `level` replaces the scenario's floor (a lesson run's `level`, `scripts/dead-end-probe.ts`).
 * `floors` "randomized" draws a new obstacle layout every try (Lesson 9's robot B).
 */
export function createCourseEnvironment(
  scenario: LessonId,
  robotId: RobotId,
  training: TrainingConfig,
  seed: number,
  { level, floors = "fixed" }: { level?: CustomLevel; floors?: ObstacleLayoutMode } = {},
) {
  return new RobotEnvironment(level ? "custom" : scenario, seededRandom(seed), {
    level: cloneCustomLevel(level ?? DEFAULT_CUSTOM_LEVEL),
    arena: { ...(level?.arena ?? DEFAULT_ARENA) },
    training,
    robotProfile: getRobotProfile(robotId),
    sensorRigId: defaultRobotSensorRigId(robotId),
    obstacleLayoutMode: floors,
    seed,
  });
}
