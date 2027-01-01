// Lesson 9's held-out test: the 50 floors are disjoint from every floor the lesson's runs can
// train on, the frozen test on them gives the same result twice, the bundled robots
// reproduce the committed benchmark on the lesson seed, and the copy grades and words the
// learner's own numbers by the fixed 10-point threshold.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { validateBundledPolicy } from "../lib/course/checkpoints.ts";
import { createCourseEnvironment } from "../lib/course/course-environment.ts";
import { frozenTestArtifact, runFrozenTest } from "../lib/course/frozen-test.ts";
import { HELD_OUT_FLOOR_COUNT, HELD_OUT_FLOOR_SEEDS, onHeldOutFloors } from "../lib/course/held-out-floors.ts";
import { lessonRun, lessonSummaryNumbers, type LessonCopyContext, type LessonRunResult, type LessonStep } from "../lib/course/lesson.ts";
import { LESSON_DATA } from "../lib/course/lesson-data/generalization.ts";
import { lessonRunConfig } from "../lib/course/lesson-runs.ts";
import { generalizationLesson as lesson, practiceTestOutcome } from "../lib/course/lessons/generalization.ts";
import { lessonBySlug } from "../lib/course/registry.ts";
import { fallbackRun } from "../lib/course/speed-guard.ts";
import { OFFICE_HELD_OUT_EVALUATION_SEEDS } from "../lib/office-seeds.ts";
import { floorKey, floorSequenceIgnoresDriving, heldOutFloorKeys, trainingFloorKeys } from "./held-out-floors-proof.ts";

const plan = lesson.frozenTest!;
const load = (id: "a" | "b") => {
  const policy = lessonRun(lesson, id).fallback?.policy;
  assert.ok(policy, `run ${id} ships the robot trained for you`);
  const checkpoint = validateBundledPolicy(JSON.parse(readFileSync(new URL(`../public${policy.path}`, import.meta.url), "utf8")), policy);
  assert.ok(checkpoint, `run ${id}: the bundled policy must load`);
  return { policy, checkpoint };
};
const { policy: policyA, checkpoint: robotA } = load("a");
const { policy: policyB, checkpoint: robotB } = load("b");
const test = (checkpoint: typeof robotA) => runFrozenTest({ checkpoint: frozenTestArtifact(plan, checkpoint), seeds: plan.seeds, tries: plan.tries });

// 1. The list: 50 distinct seeds in the evaluation half of the seed space, none shared with the office's.
assert.equal(HELD_OUT_FLOOR_SEEDS.length, HELD_OUT_FLOOR_COUNT);
assert.equal(new Set(HELD_OUT_FLOOR_SEEDS).size, HELD_OUT_FLOOR_COUNT, "held-out seeds are distinct");
assert.ok(HELD_OUT_FLOOR_SEEDS.every((seed) => Number.isSafeInteger(seed) && seed >= 0x80000000 && seed <= 0xffffffff), "held-out seeds sit in the high half");
assert.ok(HELD_OUT_FLOOR_SEEDS.every((seed) => !OFFICE_HELD_OUT_EVALUATION_SEEDS.includes(seed)), "no seed shared with the office evaluation");
assert.deepEqual(plan, { seeds: HELD_OUT_FLOOR_SEEDS, tries: 1, floors: "randomized" }, "the lesson tests one try on each held-out random floor");

// 2. The floors: 50 distinct randomised floors, none of them a floor any lesson run can train on.
const heldOutKeys = heldOutFloorKeys(robotA);
assert.deepEqual(heldOutFloorKeys(robotB), heldOutKeys, "both robots take the test on the same floors");
assert.equal(new Set(heldOutKeys).size, HELD_OUT_FLOOR_COUNT, "50 different floors");
const runB = lessonRun(lesson, "b");
const configB = lessonRunConfig(lesson, runB, null);
assert.equal(runB.floors, "randomized");
assert.ok(floorSequenceIgnoresDriving(lesson.scenario, lesson.robot, configB, lesson.seed, 40), "driving must not change which floors come next, or the bound below is no proof");
const started = performance.now();
const trainingKeys = trainingFloorKeys(lesson.scenario, lesson.robot, configB, lesson.seed, runB.sampleBudget);
assert.ok(trainingKeys.size > runB.sampleBudget / 10, `the enumeration covers the run's floors (${trainingKeys.size})`);
const shared = heldOutKeys.filter((key) => trainingKeys.has(key));
assert.deepEqual(shared, [], "a held-out floor is a training floor of robot B on the lesson seed");
const fixedFloor = createCourseEnvironment(lesson.scenario, lesson.robot, lessonRunConfig(lesson, lessonRun(lesson, "a"), null), lesson.seed);
assert.ok(!heldOutKeys.includes(floorKey(fixedFloor)), "robot A's fixed floor is not a test floor");
console.log(`HELD_OUT disjoint: ${HELD_OUT_FLOOR_COUNT} test floors vs ${trainingKeys.size} reachable training floors on seed ${lesson.seed} (${Math.round(performance.now() - started)} ms)`);

// 3. The frozen test on them: the same robot twice gives the same result; a fixed-floor robot is tested on random floors.
const first = test(robotB);
assert.deepEqual(test(robotB), first, "the same policy gives the same test result");
assert.equal(first.tries, HELD_OUT_FLOOR_COUNT, "one try per held-out floor");
assert.equal(frozenTestArtifact(plan, robotA).environment.obstacleLayoutMode, "randomized", "robot A takes the test on random floors");
assert.equal(frozenTestArtifact({}, robotA), robotA, "a test without floors drives the policy as it trained (Lesson 7)");
assert.equal(onHeldOutFloors(robotB), robotB, "a randomised robot is already on random floors");
assert.equal(robotA.environment.obstacleLayoutMode, "fixed", "onHeldOutFloors leaves the checkpoint as it was");
assert.throws(() => onHeldOutFloors({ ...robotA, environment: { ...robotA.environment, obstacleLayoutMode: "office" } }), /Stone garden/);
assert.throws(() => onHeldOutFloors({ ...robotA, environment: { ...robotA.environment, level: 1 } }), /Stone garden/, "level 1 has no randomised floors");
assert.equal(validateBundledPolicy(robotB, { ...policyB, floors: "fixed" }), null, "robot B's policy is not a fixed-floor policy");
assert.equal(validateBundledPolicy(robotA, { ...policyA, floors: "randomized" }), null, "robot A's policy is not a random-floor policy");

// 4. The bundled robots are the lesson's runs on the lesson seed: the committed benchmark's numbers.
const measured = JSON.parse(readFileSync(new URL("../experiments/course/generalization/results.json", import.meta.url), "utf8")).runs[String(lesson.seed)];
assert.equal(test(robotA).successRate, measured.a.frozenTest, "robot A's bundled policy reproduces the benchmark's test");
assert.equal(first.successRate, measured.b.frozenTest, "robot B's bundled policy reproduces the benchmark's test");
for (const id of ["a", "b"] as const) {
  const run = lessonRun(lesson, id);
  const finished = fallbackRun(run, null);
  assert.ok(finished, `run ${id} offers the robot trained for you`);
  assert.equal(finished.progress, LESSON_DATA.runs[id]?.[lesson.seed]?.progress);
  assert.equal(finished.progress.successRate, measured[id].successRate, `run ${id}'s bundled progress is the benchmark's practice`);
  assert.equal(LESSON_DATA.runs[id]?.[lesson.seed]?.frozenTest, measured[id].frozenTest, `run ${id}'s bundled test is the benchmark's`);
  assert.equal(finished.progress.sampleBudget, run.sampleBudget);
}

// 5. The lesson: registered, the path stores robot A's practice and test.
assert.equal(lessonBySlug("generalization"), lesson);
const result = (successRate: number, frozenTest?: number): LessonRunResult => ({ controlValue: null, successRate, meanApproximateKl: null, meanReward: 0, firstReward: 0, timeoutShare: 0, sigmaStart: null, sigmaEnd: null, firstGoalTry: null, ...(frozenTest === undefined ? {} : { frozenTest }) });
const context = (results: LessonCopyContext["results"], prediction = "lower"): LessonCopyContext => ({ name: "Robo", results, predictions: { "test-a": prediction } });
assert.deepEqual(lessonSummaryNumbers(lesson, { a: result(0.57, 0.2), b: result(0.27, 0.2) }), { before: 0.57, after: 0.2 });
assert.equal(lessonSummaryNumbers(lesson, { a: result(0.57) }), null, "no stored numbers before the test");

// The prediction is graded by the shared 10-point threshold, in whole points.
assert.equal(practiceTestOutcome(0.57, 0.2), "lower");
assert.equal(practiceTestOutcome(0.3, 0.21), "same", "9 points is not much lower");
assert.equal(practiceTestOutcome(0.3, 0.2), "lower", "10 points is");
assert.equal(practiceTestOutcome(0.2, 0.31), "higher");

const verdicts = lesson.steps.filter((step): step is Extract<LessonStep, { kind: "verdict" }> => step.kind === "verdict");
assert.equal(verdicts.length, 2);
const [verdictA, verdictB] = verdicts;
assert.deepEqual(verdictA.verdict(context({ a: result(0.57, 0.2) })), { correct: true, text: "57 % → 20 %. It memorised where the blocks are instead of learning to dodge them." });
assert.deepEqual(verdictA.verdict(context({ a: result(0.57, 0.2) }, "same")), { correct: false, text: "57 % → 20 %. It memorised where the blocks are instead of learning to dodge them." });
assert.deepEqual(verdictA.verdict(context({ a: result(0.3, 0.25) }, "same")), { correct: true, text: "30 % → 25 %: about the same on new floors this time." });
assert.equal(verdictA.verdict(context({ a: result(0.57) })).correct, null, "no grade before the test");
assert.deepEqual(verdictB.verdict(context({ a: result(0.57, 0.2), b: result(0.27, 0.2) })), { correct: null, text: "Lower on practice, but no clear drop on new floors: 27 % and 20 %." });
assert.equal(verdictB.verdict(context({ a: result(0.3, 0.2), b: result(0.27, 0.34) })).text, "No clear drop on new floors: 27 % and 34 %.");
assert.equal(verdictB.verdict(context({ a: result(0.57, 0.2), b: result(0.4, 0.2) })).text, "Robot B also dropped on new floors: 40 % and 20 %.");
assert.equal(verdictB.verdict(context({ a: result(0.3, 0.25), b: result(0.4, 0.2) })).text, "Robot B dropped on new floors: 40 % and 20 %.", "no \"also\" when robot A held up");
// The gate ("beats robot A on new floors") failed in the benchmark, so no verdict says it.
assert.ok(!verdictB.verdict(context({ a: result(0.57, 0.1), b: result(0.27, 0.5) })).text.includes("beats"), "the gated claim stays off the screen");
const predict = lesson.steps.find((step): step is Extract<LessonStep, { kind: "predict" }> => step.kind === "predict")!;
assert.equal(predict.text(context({ a: result(0.57) })), "It scores 57 % on its practice floor. On 50 floors it has never seen, it will score…");
// #61: the check asks only what the runs showed. Robot A's drop is measured; robot B beating it
// on new floors is the failed gate, so the answer cannot be "train on many floors".
const check = lesson.steps.find((step): step is Extract<LessonStep, { kind: "check" }> => step.kind === "check")!;
assert.equal(check.choices.find((choice) => choice.id === check.answer)?.label, "Test it on floors it never trained on");
assert.doesNotMatch(check.feedback(context({})), /variety|many floors/i, "the gated claim stays out of the feedback");

console.log("generalization smoke passed");
