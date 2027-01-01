import { DEFAULT_ARENA } from "../lib/arena.ts";
import { lessonOfficeLayout } from "../lib/built-in-layouts.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { LEADERBOARD_LEVELS } from "../lib/leaderboard.ts";
import { obstacleLayoutModeForLesson } from "../lib/obstacle-layout.ts";
import { officeLayout } from "../lib/office-layout.ts";
import { officeTrainingLayoutSeed } from "../lib/office-seeds.ts";
import { getRobotProfile } from "../lib/robots.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const profile = getRobotProfile("turtlebot3");
const seeds = Array.from({ length: 24 }, (_, episode) => officeTrainingLayoutSeed(1_337, episode));
const officeFloors = seeds.map((seed) => officeLayout(5, DEFAULT_ARENA, profile, seed));
const switchbackFloors = seeds.map((seed) => officeLayout(7, DEFAULT_ARENA, profile, seed));

assert(
  officeFloors.every((layout) => layout.family === "rooms-and-hall"),
  `Office Floor leaked a non-office topology: ${officeFloors.map(({ family }) => family).join(", ")}`,
);
assert(
  switchbackFloors.every((layout) => layout.family === "switchbacks"),
  `Switchbacks leaked another topology: ${switchbackFloors.map(({ family }) => family).join(", ")}`,
);
assert(switchbackFloors.every((layout) => layout.obstacles.every((obstacle) => !obstacle.moving)), "Switchbacks gained moving traffic");
assert(new Set(officeFloors.map((layout) => JSON.stringify(layout.obstacles))).size >= 12, "Office Floor lost seeded geometry variation");
assert(new Set(switchbackFloors.map((layout) => JSON.stringify(layout.obstacles))).size >= 12, "Switchbacks lost seeded geometry variation");
assert(new Set(officeFloors.map((layout) => `${layout.robot.x},${layout.robot.y}>${layout.goal.x},${layout.goal.y}`)).size >= 12, "Office Floor lost seeded start and goal variation");
assert(new Set(switchbackFloors.map((layout) => `${layout.robot.x},${layout.robot.y}>${layout.goal.x},${layout.goal.y}`)).size >= 12, "Switchbacks lost seeded start and goal variation");

const switchbackPreview = lessonOfficeLayout(7, DEFAULT_ARENA, { seed: 0, robotProfile: profile });
assert(switchbackPreview?.family === "switchbacks", "Level 7 preview is not the Switchbacks topology");
const switchbackEnvironment = new RobotEnvironment(7, () => 0.5, { arena: DEFAULT_ARENA, seed: 91 });
assert(typeof switchbackEnvironment.currentOfficeLayoutSeed === "number", "Switchbacks did not use the replayable office seed stream");
assert(switchbackEnvironment.frame().obstacles.every((obstacle) => !obstacle.moving), "Switchbacks runtime gained moving obstacles");

assert(LEADERBOARD_LEVELS.includes(7), "Switchbacks is missing from the leaderboard level catalog");
assert(obstacleLayoutModeForLesson(7, "randomized") === "switchbacks", "Switchbacks has no named canonical layout pool");
assert(obstacleLayoutModeForLesson(2, "randomized") === "randomized", "The explicit hard obstacle mode no longer survives on capable levels");
assert(environmentLayoutFingerprint(5, {} as never) === "builtin:v8:lesson-5", "Office Floor did not receive a new compatibility identity");
assert(environmentLayoutFingerprint(6, {} as never) === "builtin:v7:lesson-6", "Unchanged Office Rush compatibility was invalidated");
assert(environmentLayoutFingerprint(7, {} as never) === "builtin:v8:lesson-7", "Switchbacks lacks its own stable environment identity");

console.log("office topology split smoke passed");
