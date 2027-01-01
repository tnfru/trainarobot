import assert from "node:assert/strict";
import { DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_OBSTACLE_LAYOUT_MODE, fixedLessonObstacles } from "../lib/built-in-layouts.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { validateLeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { obstacleLayoutModeForLesson, obstacleLayoutModeForScenario, validatedObstacleLayoutModeForLesson } from "../lib/obstacle-layout.ts";
import { leaderboardArtifactFixture } from "./leaderboard-test-fixture.ts";

const sequence = (seed: number) => {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
};
const topology = (environment: RobotEnvironment) => JSON.stringify(environment.frame().obstacles);

const fixed = new RobotEnvironment(2, sequence(17), { arena: DEFAULT_ARENA, obstacleLayoutMode: "fixed" });
const fixedFirst = topology(fixed); const fixedFirstFrame = fixed.frame(); fixed.reset(); const fixedSecond = topology(fixed); const fixedSecondFrame = fixed.frame();
assert.equal(fixedFirst, fixedSecond, "fixed mode changed obstacle topology between resets");
assert.notDeepEqual([fixedFirstFrame.x, fixedFirstFrame.y, fixedFirstFrame.goalX, fixedFirstFrame.goalY, fixedFirstFrame.heading], [fixedSecondFrame.x, fixedSecondFrame.y, fixedSecondFrame.goalX, fixedSecondFrame.goalY, fixedSecondFrame.heading], "fixed mode stopped randomizing episode spawn state");
assert.deepEqual(fixedFirst, JSON.stringify(fixedLessonObstacles(2, DEFAULT_ARENA)), "fixed mode did not use the stable Stone Garden topology");

const randomized = new RobotEnvironment(2, sequence(29), { arena: DEFAULT_ARENA, obstacleLayoutMode: "randomized" });
const randomFirst = topology(randomized); randomized.reset(); assert.notEqual(randomFirst, topology(randomized), "hard mode did not randomize obstacle topology");
assert.notEqual(environmentLayoutFingerprint(2, { schemaVersion: 2, coordinateSpace: "meters", arena: DEFAULT_ARENA, robot: { x: 0, y: 0 }, goal: { x: 1, y: 1 }, obstacles: [] }, "fixed"), environmentLayoutFingerprint(2, { schemaVersion: 2, coordinateSpace: "meters", arena: DEFAULT_ARENA, robot: { x: 0, y: 0 }, goal: { x: 1, y: 1 }, obstacles: [] }, "randomized"), "layout identity merged fair-score pools");
assert.equal(DEFAULT_OBSTACLE_LAYOUT_MODE, "fixed");
assert.ok(validateLeaderboardPolicyArtifact(leaderboardArtifactFixture()));
assert.equal(obstacleLayoutModeForLesson(1, "randomized"), "fixed", "open mat must use its only meaningful pool");
assert.equal(obstacleLayoutModeForScenario("custom", "randomized"), "custom", "custom levels must own their geometry identity");
assert.equal(environmentLayoutFingerprint(1, { schemaVersion: 2, coordinateSpace: "meters", arena: DEFAULT_ARENA, robot: { x: 0, y: 0 }, goal: { x: 1, y: 1 }, obstacles: [] }, "randomized"), "builtin:v7:lesson-1:fixed", "open mat fingerprint must canonicalize a persisted hard preference");
assert.equal(obstacleLayoutModeForLesson(3, "randomized"), "randomized", "hard preference must survive between capable levels");
assert.equal(obstacleLayoutModeForLesson(6, "randomized"), "office", "office levels must use their canonical pool");
assert.equal(obstacleLayoutModeForLesson(7, "randomized"), "switchbacks", "Switchbacks must use its named canonical pool");
assert.equal(validatedObstacleLayoutModeForLesson(5, undefined), "office", "legacy office submissions need the canonical office pool");
assert.equal(validatedObstacleLayoutModeForLesson(5, "fixed"), null, "an impossible office/fixed pool must be rejected");
assert.equal(validatedObstacleLayoutModeForLesson(7, "fixed"), null, "Switchbacks must not join the fixed obstacle pool");
assert.equal(validatedObstacleLayoutModeForLesson(7, "office"), null, "Switchbacks must not be mislabeled as an office pool");
assert.equal(validatedObstacleLayoutModeForLesson(7, "switchbacks"), "switchbacks", "Switchbacks must accept its own canonical pool");
assert.equal(validatedObstacleLayoutModeForLesson(1, "randomized"), null, "open mat cannot produce a randomized obstacle pool");
console.log("obstacle layout mode smoke passed");
