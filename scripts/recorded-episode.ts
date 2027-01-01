import { DEFAULT_CUSTOM_LEVEL } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import type { EpisodeReplay, ReplayFrame, ScenarioId } from "../lib/types.ts";

/** Normalized lidar reading under which `seek` swerves; it solves levels 1-4 with it. */
const NEAR_WALL = 0.02;

export type RecordedRun = Pick<EpisodeReplay, "lesson" | "robotId" | "sensorRigId" | "arena" | "steps" | "success" | "reason" | "frames">;

export type Driver = "seek" | "wander";

/**
 * A real episode, recorded the way the trainer worker records one (every second step plus the
 * last). `seek` drives to the goal and swerves from what its lidar sees ahead; `wander` crawls
 * in curves and mostly lasts to the step limit, the longest episode a level has.
 */
export function recordEpisode(lesson: ScenarioId, seed: number, driver: Driver = "seek"): RecordedRun {
  const random = seededRandom(seed);
  const environment = new RobotEnvironment(lesson, random, { seed, level: lesson === "custom" ? DEFAULT_CUSTOM_LEVEL : undefined });
  const frames: ReplayFrame[] = [environment.frame()];
  for (;;) {
    const frame = environment.frame();
    const bearing = Math.atan2(frame.goalY - environment.y, frame.goalX - environment.x) - environment.heading;
    const turnToGoal = Math.atan2(Math.sin(bearing), Math.cos(bearing));
    const scan = frame.lidar;
    const third = Math.floor(scan.length / 3);
    const ahead = Math.min(...scan.slice(third, scan.length - third));
    const left = scan.slice(scan.length - third).reduce((sum, value) => sum + value, 0);
    const right = scan.slice(0, third).reduce((sum, value) => sum + value, 0);
    const swerve = ahead < NEAR_WALL ? (left > right ? 3 : -3) : 0;
    const result = driver === "wander"
      ? environment.step([0.3, Math.sin(environment.steps / 9) * 2])
      : environment.step([ahead < NEAR_WALL / 2 ? 0.2 : 3, swerve || turnToGoal * 3 + (random() - 0.5) * 0.4]);
    if (result.done || environment.steps % 2 === 0) frames.push(environment.frame());
    if (result.done) {
      return {
        lesson,
        robotId: environment.robotProfile.id,
        sensorRigId: environment.sensorRig.id,
        arena: environment.arena,
        steps: environment.steps,
        success: result.success,
        reason: result.reason ?? "timeout",
        frames,
      };
    }
  }
}
