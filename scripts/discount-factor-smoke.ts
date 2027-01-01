// Lesson 5 (`discount-factor`): the horizon ring's radius and the lesson definition.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createCourseEnvironment } from "../lib/course/course-environment.ts";
import { DETOUR_FLOOR } from "../lib/course/detour-floor.ts";
import { horizonRadiusMeters, horizonSeconds, horizonSteps } from "../lib/course/horizon.ts";
import { lessonRunConfig, lessonRunScenario } from "../lib/course/lesson-runs.ts";
import type { LessonRunResult, LessonStep } from "../lib/course/lesson.ts";
import { detourSeparates, discountFactorLesson, FAR_SIGHTED, discountOutcome, SHORT_SIGHTED } from "../lib/course/lessons/discount-factor.ts";
import { COURSE_LESSONS } from "../lib/course/registry.ts";
import { getRobotProfile } from "../lib/robots.ts";

const near = (actual: number, expected: number, tolerance: number, what: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not within ${tolerance} of ${expected}`);

// 1/(1 − γ) steps at 12.5 Hz and the TurtleBot 3's 0.22 m/s (vision §3).
near(horizonSteps(0.8), 5, 1e-9, "γ 0.8 horizon steps");
near(horizonSteps(0.99), 100, 1e-9, "γ 0.99 horizon steps");
near(horizonSeconds(0.99), 8, 1e-9, "γ 0.99 looks about 8 seconds ahead");
assert.ok(horizonSeconds(0.8) < 0.5, "γ 0.8 looks less than half a second ahead");
near(horizonRadiusMeters(0.8, "turtlebot3"), 0.088, 1e-9, "γ 0.8 ring, about 9 cm");
near(horizonRadiusMeters(0.99, "turtlebot3"), 1.76, 1e-9, "γ 0.99 ring, about 1.8 m");
// The change screen says the γ 0.8 ring sits inside the robot's body.
const footprint = getRobotProfile("turtlebot3").simulationSpec.collisionFootprint;
assert.ok(footprint.shape === "circle" && horizonRadiusMeters(0.8, "turtlebot3") * 2 < footprint.diameter);
// The ring scales with the robot's own top speed.
assert.ok(horizonRadiusMeters(0.99, "wave-rover") > horizonRadiusMeters(0.99, "turtlebot3"));

// The lesson: after Lesson 4 on the path, Open mat, γ 0.99 against the learner's γ.
assert.equal(COURSE_LESSONS.at(COURSE_LESSONS.indexOf(discountFactorLesson) - 1)?.slug, "reward-hacking");
assert.equal(discountFactorLesson.number, 5);
assert.equal(discountFactorLesson.scenario, 1);
assert.equal(discountFactorLesson.seed, 1337);
const [runA, runB] = discountFactorLesson.runs;
assert.equal(lessonRunConfig(discountFactorLesson, runA, SHORT_SIGHTED).discountFactor, FAR_SIGHTED, "run A ignores the slider");
assert.equal(runA.sampleBudget, 40_000);
const control = discountFactorLesson.control;
assert.ok(control?.kind === "slider" && control.parameter === "discountFactor");
for (const stop of control.stops) {
  assert.equal(lessonRunConfig(discountFactorLesson, runB, stop).discountFactor, stop, `slider stop ${stop} must reach the engine`);
}
assert.ok(control.stops.includes(FAR_SIGHTED) && control.stops.includes(SHORT_SIGHTED));
assert.equal(control.suggested, SHORT_SIGHTED);

// The prediction is graded on the learner's own numbers with the 10-point threshold.
assert.equal(discountOutcome(0.43, 0.98), "short");
assert.equal(discountOutcome(0.6, 0.65), "same");
assert.equal(discountOutcome(0.7, 0.2), "far");
const result = (controlValue: number, successRate: number): LessonRunResult => ({ controlValue, successRate, meanApproximateKl: null, meanReward: 0, firstReward: 0, timeoutShare: 0, sigmaStart: null, sigmaEnd: null, firstGoalTry: null });
const verdicts = discountFactorLesson.steps.filter((step): step is Extract<LessonStep, { kind: "verdict" }> => step.kind === "verdict");
const first = verdicts[0].verdict({ name: "Robo", predictions: { "open-mat": "short" }, results: { a: result(0.99, 0.43), b: result(0.8, 0.98) } });
assert.equal(first.correct, true);
assert.match(first.text, /^Short-sighted wins here, 98 % vs 43 %\./);
// Another γ than 0.8 is shown, but does not grade the prediction about γ 0.8.
const other = verdicts[0].verdict({ name: "Robo", predictions: { "open-mat": "short" }, results: { a: result(0.99, 0.43), b: result(0.95, 0.6) } });
assert.equal(other.correct, null);
assert.match(other.text, /^Short-sighted wins here, 60 % at γ 0\.95 vs 43 % at γ 0\.99\./, "each number names its own γ");
// The winner's number comes first.
const far = verdicts[0].verdict({ name: "Robo", predictions: { "open-mat": "far" }, results: { a: result(0.99, 0.6), b: result(0.8, 0.3) } });
assert.equal(far.correct, true);
assert.equal(far.text, "Far-sighted wins this time, 60 % vs 30 %.");
const tie = verdicts[0].verdict({ name: "Robo", predictions: { "open-mat": "same" }, results: { a: result(0.99, 0.6), b: result(0.8, 0.65) } });
assert.equal(tie.text, "No clear difference this time, 65 % vs 60 %.");
// The check quotes the learner's numbers only when they back it.
const check = discountFactorLesson.steps.find((step): step is Extract<LessonStep, { kind: "check" }> => step.kind === "check")!;
assert.equal(check.answer, "short");
assert.equal(check.feedback({ name: "Robo", predictions: {}, results: { a: result(0.99, 0.43), b: result(0.8, 0.98) } }), "When every step closer is already the plan, a short horizon learns faster. You measured it: 98 % vs 43 %.");
assert.equal(check.feedback({ name: "Robo", predictions: {}, results: { a: result(0.99, 0.6), b: result(0.8, 0.62) } }), "When every step closer is already the plan, a short horizon learns faster.");
assert.equal(discountFactorLesson.shareText({ name: "Robo", predictions: {}, results: { a: result(0.99, 0.43), b: result(0.8, 0.98) } }), "Robo learned how far ahead a robot should look in Lesson 5: 43 % → 98 %.");

// Part 2 (#45): runs C and D train with part 1's budget and reward on the detour floor; only
// the floor and γ differ from run A.
const [, , runC, runD] = discountFactorLesson.runs;
assert.deepEqual([runC.id, runD.id], ["c", "d"]);
for (const [run, gamma] of [[runC, FAR_SIGHTED], [runD, SHORT_SIGHTED]] as const) {
  assert.equal(run.level, DETOUR_FLOOR, `run ${run.id} trains on the detour floor`);
  assert.equal(run.sampleBudget, runA.sampleBudget, `run ${run.id} keeps part 1's budget`);
  const config = lessonRunConfig(discountFactorLesson, run, 0.9);
  assert.equal(config.discountFactor, gamma, `run ${run.id} ignores the slider`);
  assert.deepEqual({ ...config, discountFactor: FAR_SIGHTED }, lessonRunConfig(discountFactorLesson, runA, 0.9), `run ${run.id} differs from run A in γ only`);
}
assert.equal(runA.level, undefined, "part 1 stays on the open mat");
// "The straight line ends in it": the wall crosses the line from start to goal.
const environment = createCourseEnvironment(discountFactorLesson.scenario, discountFactorLesson.robot, lessonRunConfig(discountFactorLesson, runC, null), 1337, { level: DETOUR_FLOOR });
environment.reset();
assert.deepEqual([environment.x, environment.y, environment.goalX, environment.goalY], [1, 1.5, 3.2, 1.5], "the detour floor's start and goal");
const [wall] = DETOUR_FLOOR.obstacles;
assert.equal(DETOUR_FLOOR.obstacles.length, 1);
assert.ok(wall.x > environment.x && wall.x + wall.width < environment.goalX && wall.y < environment.y && wall.y + wall.height > environment.y, "the wall blocks the straight line");
const detourVerdict = (c: number, d: number, prediction = "far") => verdicts[1].verdict({ name: "Robo", predictions: { detour: prediction }, results: { a: result(0.99, 0.43), b: result(0.8, 0.98), c: result(0.99, c), d: result(0.8, d) } });
assert.deepEqual(detourVerdict(0.51, 0), { correct: true, text: "Far-sighted gets round the wall, 51 % vs 0 %." });
// "Only" needs the gate: below 50 %, or with the short-sighted robot above 10 %, the copy drops it.
assert.equal(detourVerdict(0.45, 0).text, "Far-sighted does better here, 45 % vs 0 %.");
assert.equal(detourVerdict(0.7, 0.15).text, "Far-sighted does better here, 70 % vs 15 %.");
assert.deepEqual(detourVerdict(0.2, 0.4, "far"), { correct: false, text: "Short-sighted does better this time, 40 % vs 20 %." });
assert.deepEqual(detourVerdict(0.05, 0.02, "same"), { correct: true, text: "No clear difference this time, 5 % vs 2 %." });
// "same" is right when neither robot gets round, so its label must not say both do.
const detourPredict = discountFactorLesson.steps.find((step): step is Extract<LessonStep, { kind: "predict" }> => step.kind === "predict" && step.id === "detour")!;
assert.equal(detourPredict.choices.find((choice) => choice.id === "same")?.label, "No difference");
// Run D reaches the goal early in some runs (first goal on try 10 to 115), so the copy says
// it does not keep doing so, which the last 100 tries measure.
assert.ok(!/ takes it\./.test(detourVerdict(0.51, 0).text));
// The arena draws each run's own floor, and a replay only on the floor it was recorded on.
assert.equal(lessonRunScenario(discountFactorLesson, runA), 1);
assert.equal(lessonRunScenario(discountFactorLesson, runC), "custom");
assert.equal(detourSeparates(0.5, 0.1), true, "the gate's edges count as passing");
assert.equal(detourSeparates(0.494, 0), false, "49 % is below 50 %");

// The arena draws the ring from the lesson's γ; the lab never passes one.
const player = readFileSync(new URL("../components/course/lesson-player.tsx", import.meta.url), "utf8");
assert.match(player, /horizonRadiusMeters=\{/);
assert.match(player, /trainer\.replay\?\.lesson === floorScenario/);
const canvas = readFileSync(new URL("../components/arena-canvas.tsx", import.meta.url), "utf8");
assert.match(canvas, /drawHorizonRing\(/);

console.log("discount factor smoke passed");
