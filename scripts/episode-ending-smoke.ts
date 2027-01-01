// A try ends in exactly one way. A robot that touches a block while its centre enters the goal
// crashed: no goal reward and no success.
import assert from "node:assert/strict";
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { GOAL_PHYSICAL_RADIUS_METERS } from "../lib/goal.ts";
import { DEFAULT_ROBOT_ID, getRobotProfile, robotCollisionRadius } from "../lib/robots.ts";
import type { CustomLevel, Obstacle } from "../lib/types.ts";

const GOAL = { x: 3, y: 1.5 };
const FULL_SPEED_AHEAD = [10, 0];

/** One step from just outside the goal, heading for its centre. */
function stepIntoGoal(obstacles: Obstacle[]) {
  const level: CustomLevel = {
    schemaVersion: 2,
    coordinateSpace: "meters",
    arena: { widthMeters: 6, heightMeters: 3 },
    robot: { x: 1, y: GOAL.y },
    goal: GOAL,
    obstacles,
  };
  const environment = new RobotEnvironment("custom", () => 0.5, { level });
  const start = { x: GOAL.x - GOAL_PHYSICAL_RADIUS_METERS - 0.001, y: GOAL.y, heading: 0 };
  assert.ok(environment.placeRobot(start, GOAL), "the robot must start clear of the block");
  return { result: environment.step(FULL_SPEED_AHEAD), distance: Math.hypot(environment.goalX - environment.x, environment.goalY - environment.y) };
}

const clear = stepIntoGoal([]);
assert.equal(clear.result.reason, "goal");
assert.equal(clear.result.success, true);
assert.equal(clear.result.rewardTerms.goal, DEFAULT_TRAINING_CONFIG.goalReward);

// The block starts 5 mm ahead of the robot's front, behind the goal. The robot gets 1 mm into
// the goal before it touches the block.
const front = GOAL.x - GOAL_PHYSICAL_RADIUS_METERS - 0.001 + robotCollisionRadius(getRobotProfile(DEFAULT_ROBOT_ID));
const blocked = stepIntoGoal([{ x: front + 0.005, y: GOAL.y - 0.1, width: 0.2, height: 0.2 }]);
assert.ok(blocked.distance <= GOAL_PHYSICAL_RADIUS_METERS, "the robot must touch the block inside the goal, else this test shows nothing");
assert.equal(blocked.result.reason, "collision");
assert.equal(blocked.result.terminated, true);
assert.equal(blocked.result.rewardTerms.goal, 0);
assert.equal(blocked.result.rewardTerms.crash, -DEFAULT_TRAINING_CONFIG.collisionPenalty);
assert.equal(blocked.result.success, false, "a crash inside the goal is not a success");

console.log("Episode endings passed: a crash inside the goal counts as a crash only");
