import type { RobotId } from "../robots.ts";
import type { CustomLevel, LessonId, ObstacleLayoutMode, TrainingConfig } from "../types.ts";
import { createCourseEnvironment } from "./course-environment.ts";

// Steering gain and the heading error above which the robot turns on the spot. Raw actions
// pass through tanh, so 3 is practically full speed.
const STEERING_GAIN = 3;
const TURN_IN_PLACE_RADIANS = 0.5;
const FULL_SPEED = 3;

export type GoalDriverResult = { tries: number; successRate: number; meanReturn: number; meanSteps: number };

/**
 * A scripted robot that turns toward the goal and drives straight at it. The course
 * benchmark scores it under a run's reward to show what a goal-reaching robot would earn
 * there, next to what the learned robot earns (Lesson 4, near-pay).
 */
export function driveToGoal(scenario: LessonId, robotId: RobotId, training: TrainingConfig, seed: number, tries: number, floors: ObstacleLayoutMode = "fixed", level?: CustomLevel): GoalDriverResult {
  const environment = createCourseEnvironment(scenario, robotId, training, seed, { floors, level });
  let successes = 0;
  let total = 0;
  let steps = 0;
  for (let index = 0; index < tries; index += 1) {
    environment.reset();
    for (;;) {
      const bearing = Math.atan2(environment.goalY - environment.y, environment.goalX - environment.x);
      const error = Math.atan2(Math.sin(bearing - environment.heading), Math.cos(bearing - environment.heading));
      const result = environment.step([Math.abs(error) > TURN_IN_PLACE_RADIANS ? 0 : FULL_SPEED, Math.max(-FULL_SPEED, Math.min(FULL_SPEED, STEERING_GAIN * error))]);
      total += result.reward;
      steps += 1;
      if (result.done) {
        if (result.success) successes += 1;
        break;
      }
    }
  }
  return { tries, successRate: successes / tries, meanReturn: total / tries, meanSteps: steps / tries };
}
