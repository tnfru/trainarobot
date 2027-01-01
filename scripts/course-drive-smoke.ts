// Lesson 1's drive: a fixed key script on the lesson seed gives the same reward terms every
// time, the terms add up to the product reward, and each ending (goal, wall, time limit)
// lands in its own ticker term.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { createDriveKeys, createDriveSession, DRIVE_STEP_MS, driveAction, isDriveKey, keysToInput, stickToInput, type DriveInput } from "../lib/course/drive.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { trialAndErrorLesson } from "../lib/course/lessons/trial-and-error.ts";
import { createCourseEnvironment } from "../lib/course/course-environment.ts";
import { MAX_EPISODE_STEPS } from "../lib/environment.ts";
import { environmentSeed, trainerSeeds } from "../lib/trainer-seeds.ts";

const lesson = trialAndErrorLesson;
const config = courseRunConfig(lesson.settings, lesson.robot);
const session = () => createDriveSession({ scenario: lesson.scenario, robotId: lesson.robot, config, seed: lesson.seed });
const close = (actual: number, expected: number, message: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} != ${expected}`);

// 12.5 Hz, the policy's control rate.
assert.equal(DRIVE_STEP_MS, 80);

// The drive starts where the first training environment's first try starts: both build it
// with createCourseEnvironment, from the seed simulateRun derives, then reset it once.
{
  const training = createCourseEnvironment(lesson.scenario, lesson.robot, config, environmentSeed(trainerSeeds(lesson.seed, 0).seed, 0));
  training.reset();
  assert.deepEqual(session().frame(), training.frame(), "the drive starts at training environment 0's first spawn");
  for (const file of ["run-simulation.ts", "drive.ts"]) {
    const source = readFileSync(new URL(`../lib/course/${file}`, import.meta.url), "utf8");
    assert.match(source, /createCourseEnvironment\(/, `${file} builds its environment with createCourseEnvironment`);
    assert.doesNotMatch(source, /new RobotEnvironment\(/, `${file} must not build its own environment`);
  }
}

// Arrows and WASD; opposite keys cancel; the stick saturates at its ring.
assert.deepEqual(keysToInput(new Set(["ArrowUp"])), { forward: 1, turn: 0 });
assert.deepEqual(keysToInput(new Set(["KeyW", "KeyD"])), { forward: 1, turn: 1 });
assert.deepEqual(keysToInput(new Set(["ArrowLeft", "KeyS"])), { forward: -1, turn: -1 });
assert.deepEqual(keysToInput(new Set(["ArrowLeft", "ArrowRight"])), { forward: 0, turn: 0 });
assert.deepEqual(keysToInput(new Set(["Space"])), { forward: 0, turn: 0 });
// A key tapped between two 80 ms steps still counts for the next step, once.
{
  const keys = createDriveKeys();
  assert.equal(keys.take(), null, "no key: the stick decides");
  keys.press("ArrowLeft");
  keys.release("ArrowLeft");
  assert.deepEqual(keys.take(), { forward: 0, turn: -1 }, "a tap between steps steers one step");
  assert.equal(keys.take(), null, "a tap counts once");
  keys.press("KeyW");
  assert.deepEqual(keys.take(), { forward: 1, turn: 0 });
  assert.deepEqual(keys.take(), { forward: 1, turn: 0 }, "a held key counts every step");
  keys.release("KeyW");
  assert.equal(keys.take(), null);
  keys.press("KeyD");
  keys.clear();
  assert.equal(keys.take(), null, "clear drops held and tapped keys");
}
assert.equal(isDriveKey("KeyA"), true);
assert.equal(isDriveKey("Tab"), false, "Tab must keep moving focus");
assert.deepEqual(stickToInput(0, -0.5), { forward: 0.5, turn: 0 });
const full = stickToInput(3, -4);
close(full.forward, 0.8, "stick forward");
close(full.turn, 0.6, "stick turn");
for (const value of driveAction({ forward: 1, turn: -1 })) assert.ok(Number.isFinite(value) && Math.abs(Math.tanh(value)) > 0.99, "full input is a finite, near-full command");
assert.deepEqual(driveAction({ forward: Number.NaN, turn: 7 }).map((value) => Math.tanh(value) > 0.99 ? 1 : Math.round(Math.tanh(value))), [0, 1]);

type Script = (state: { step: number; bearing: number }) => DriveInput;

type Driven = { drive: ReturnType<typeof session>; steps: { reward: number; sum: number }[] };

function drive(script: Script, limit = 2_000): Driven {
  const driven = session();
  const steps: Driven["steps"] = [];
  while (!driven.done && steps.length < limit) {
    const { bearing } = driven.goal();
    const result = driven.step(script({ step: steps.length, bearing }));
    const { progress, time, crash, goal } = result.terms;
    steps.push({ reward: result.reward, sum: progress + time + crash + goal });
  }
  return { drive: driven, steps };
}

function checkSums({ drive, steps }: Driven, name: string) {
  steps.forEach((step, index) => close(step.sum, step.reward, `${name} step ${index}: the terms must sum to the reward`));
  const { progress, time, crash, goal, total } = drive.ticker;
  close(progress + time + crash + goal, total, `${name}: the ticker terms must sum to the total`);
  close(total, steps.reduce((sum, step) => sum + step.reward, 0), `${name}: the total is the product reward`);
}

// The fixed key script: up, a left turn, then the goal arrow decides left, right or up.
const keyScript: Script = ({ step, bearing }) => {
  if (step < 6) return keysToInput(new Set(["ArrowUp"]));
  if (step < 10) return keysToInput(new Set(["KeyA"]));
  if (bearing > 0.15) return keysToInput(new Set(["ArrowRight"]));
  if (bearing < -0.15) return keysToInput(new Set(["ArrowLeft"]));
  return keysToInput(new Set(["ArrowUp"]));
};
const toGoal = drive(keyScript);
const again = drive(keyScript);
checkSums(toGoal, "key script");
assert.equal(toGoal.drive.reason, "goal", "following the goal arrow on the open mat reaches the goal");
assert.deepEqual(again.drive.ticker, toGoal.drive.ticker, "the same keys on the same seed give the same reward terms");
assert.equal(toGoal.drive.ticker.goal, DEFAULT_TRAINING_CONFIG.goalReward, "the goal term is the product goal reward (+18)");
assert.equal(toGoal.drive.ticker.crash, 0);
assert.ok(toGoal.drive.ticker.progress > 0, "driving to the goal earns progress points");
assert.ok(toGoal.drive.ticker.time < 0, "every step costs a little");
// Pinned on seed 1337: a change to the environment, the reward or the spawn shows here.
assert.equal(toGoal.steps.length, 183);
assert.equal(toGoal.drive.ticker.total.toFixed(6), "283.032652");
assert.equal(toGoal.drive.ticker.progress.toFixed(6), "267.320860");
assert.equal(toGoal.drive.ticker.time.toFixed(6), "-2.288208");

// Full ahead without steering ends at a wall: one crash term, -12, at the last step.
const wall = drive(() => ({ forward: 1, turn: 0.35 }));
checkSums(wall, "wall");
assert.equal(wall.drive.reason, "collision");
assert.equal(wall.drive.ticker.crash, -DEFAULT_TRAINING_CONFIG.collisionPenalty);
assert.equal(wall.drive.ticker.goal, 0);

// Standing still runs into the time limit: only the step cost and the -2 time-limit penalty.
const idle = drive(() => ({ forward: 0, turn: 0 }));
checkSums(idle, "idle");
assert.equal(idle.drive.reason, "timeout");
assert.ok(idle.steps.length >= MAX_EPISODE_STEPS, "the time limit scales with the arena, never below the base");
close(idle.drive.ticker.time, -0.012 * idle.steps.length - 2, "idle time term");
assert.equal(idle.drive.ticker.progress, 0);

// A finished try does not move any more.
const finished = idle.drive.ticker;
idle.drive.step({ forward: 1, turn: 0 });
assert.deepEqual(idle.drive.ticker, finished, "steps after the end must not change the ticker");

// The drive reuses the environment's reward; no copy of the reward math in course code.
const driveSource = readFileSync(new URL("../lib/course/drive.ts", import.meta.url), "utf8");
assert.doesNotMatch(driveSource, /\* 90|0\.012|collisionPenalty|goalReward/, "reward terms come from RobotEnvironment.step");

console.log(`course drive smoke passed (goal in ${toGoal.steps.length} steps, total ${toGoal.drive.ticker.total.toFixed(2)})`);
