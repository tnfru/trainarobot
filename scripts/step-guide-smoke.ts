// The course rail's steps (issue #53): every lesson lists each screen but its opening goal,
// a goal screen shows in the line of the step after it, and the four steps that need a
// reason (drive, predict, train, verdict) carry their one line of why.
import assert from "node:assert/strict";
import { COURSE_LESSONS } from "../lib/course/registry.ts";
import type { LessonStep } from "../lib/course/lesson.ts";
import { lessonProgressSummary } from "../lib/course/lesson-summary.ts";
import { predictionFrame, railLineAt, railLineState, railSteps, verdictPick } from "../lib/course/step-guide.ts";

const lesson1 = COURSE_LESSONS[0];
assert.deepEqual(railSteps(lesson1).map(({ label }) => label), ["Drive it yourself", "Name it", "Guess", "Train", "What it means", "What happened", "Check"], "#61: the answer to a guess is no verdict");
// A fresh visit opens on the goal screen, which belongs to the drive.
assert.equal(railSteps(lesson1)[railLineAt(railSteps(lesson1), 0)].label, "Drive it yourself");
assert.equal(railLineAt(railSteps(lesson1), lesson1.steps.length), -1, "a done lesson marks no line");
assert.equal(railSteps(lesson1)[0].why, "Drive to the goal yourself: this is what the robot will have to learn.");
// Nothing grades a guess on screen: the rail promises no more than the screen keeps.
assert.equal(railSteps(lesson1).find(({ label }) => label === "Guess")?.why, "Guess first: you will set your guess next to what really happens.");

// A screen behind the one on show is done unless the learner skipped it (Lesson 1's drive, an
// optional run) or was never offered it; one at or after it is ahead.
const steps1 = railSteps(lesson1);
const drive = steps1[0];
assert.equal(railLineState(drive, 0, 1, new Set()), "done");
assert.equal(railLineState(drive, 0, 1, new Set([drive.index])), "skipped");
assert.equal(railLineState(drive, 0, -1, new Set([drive.index])), "skipped", "a done lesson keeps the skip");
assert.equal(railLineState(steps1[1], 1, 1, new Set()), "ahead", "the line on show is not behind itself");
assert.equal(railLineState(steps1[2], 2, 1, new Set([steps1[2].index])), "ahead");

const WHY_KINDS = new Set(["drive", "predict", "run", "verdict"]);
for (const lesson of COURSE_LESSONS) {
  const steps = railSteps(lesson);
  assert.equal(steps.length, lesson.steps.filter((step) => step.kind !== "goal").length, `${lesson.slug}: one line per screen but the goal`);
  for (let index = 0; index < lesson.steps.length; index += 1) {
    const line = railLineAt(steps, index);
    assert.ok(line >= 0, `${lesson.slug}: screen ${index} has a line`);
    const kind = lesson.steps[index].kind;
    if (kind !== "goal") assert.equal(steps[line].index, index, `${lesson.slug}: screen ${index} marks its own line`);
  }
  for (const step of steps) {
    assert.ok(step.label.length > 0 && step.label.length <= 24, `${lesson.slug}: "${step.label}" fits one rail line`);
    const kind = lesson.steps[step.index].kind;
    assert.equal(step.why !== null, WHY_KINDS.has(kind), `${lesson.slug}: ${kind} ${WHY_KINDS.has(kind) ? "says" : "needs no line on"} why`);
  }
}
// #60, #61: every predict screen says it is an ungraded guess and what answers it, and a later
// verdict names it: Lesson 9 predicts its test, Lesson 7 is answered after a training and a
// test, and Lesson 10 asks for a plan, which has no right answer.
const HEADINGS: Record<string, string> = {
  generalization: "Your guess: what do you think happens when the robot takes the test?",
  "dqn-vs-ppo": "Your guess: what do you think happens when the robot trains and takes the test?",
  "first-challenge": "Plan: pick what you will try first.",
};
for (const lesson of COURSE_LESSONS) {
  const answered = new Set<string>();
  lesson.steps.forEach((step, index) => {
    if (step.kind === "predict") {
      const frame = predictionFrame(lesson, index);
      assert.equal(frame.heading, HEADINGS[lesson.slug] ?? "Your guess: what do you think happens when the robot trains?", `${lesson.slug}: the predict frame names what answers it`);
      assert.match(frame.line, step.plan ? /^There is no right answer here\./ : /^There is no wrong answer\./, `${lesson.slug}: a guess is never graded (#61)`);
    }
    if (step.kind !== "verdict" || step.prediction === undefined) return;
    const predict = lesson.steps.findIndex((entry) => entry.kind === "predict" && entry.id === step.prediction);
    assert.ok(predict >= 0 && predict < index, `${lesson.slug}: verdict ${index} answers prediction "${step.prediction}", shown before it`);
    answered.add(step.prediction);
  });
  for (const step of lesson.steps) {
    if (step.kind === "predict") assert.ok(answered.has(step.id), `${lesson.slug}: a verdict answers the prediction "${step.id}"`);
  }
}
const rewardHacking = COURSE_LESSONS.find(({ slug }) => slug === "reward-hacking")!;
const [first, second, third] = rewardHacking.steps.filter((step): step is Extract<LessonStep, { kind: "verdict" }> => step.kind === "verdict");
const picks = { sparse: "never", "near-pay": "crash" };
assert.deepEqual([first.prediction, second.prediction, third.prediction], ["sparse", "near-pay", undefined], "Lesson 4: two of three verdicts answer a prediction, each its own");
const predicted = (label: string) => ({ lead: "You guessed", label });
assert.deepEqual(verdictPick(rewardHacking, first, { correct: true, text: "40 %" }, picks), predicted("Almost never reach it"));
assert.deepEqual(verdictPick(rewardHacking, second, { correct: false, text: "Success stayed at 0 %." }, picks), predicted("Crash on purpose"));
assert.deepEqual(verdictPick(rewardHacking, first, { correct: null, text: "40 %" }, picks), predicted("Almost never reach it"), "an ungraded verdict still repeats the pick it answers");
assert.equal(verdictPick(rewardHacking, third, { correct: null, text: "62 %" }, picks), null, "a verdict that answers no prediction repeats no pick");
assert.equal(verdictPick(rewardHacking, first, { correct: null, text: "" }, picks), null, "nor one with nothing to say yet");
assert.equal(verdictPick(rewardHacking, first, { correct: false, text: "40 %" }, {}), null, "nor one without a pick");

const firstChallenge = COURSE_LESSONS.find(({ slug }) => slug === "first-challenge")!;
const plan = firstChallenge.steps.findIndex((step) => step.kind === "predict");
const planVerdict = firstChallenge.steps.findLast((step): step is Extract<LessonStep, { kind: "verdict" }> => step.kind === "verdict")!;
assert.equal(predictionFrame(firstChallenge, plan).line, "There is no right answer here. You'll see how it worked after the training and the test.");
assert.deepEqual(verdictPick(firstChallenge, planVerdict, { correct: null, text: "Robot B: 80 %" }, { [planVerdict.prediction!]: "discount" }), { lead: "Your plan", label: "Discount factor γ" }, "Lesson 10 repeats the plan, not a prediction");
const planVerdictIndex = firstChallenge.steps.lastIndexOf(planVerdict);
assert.deepEqual(railSteps(firstChallenge).filter(({ index }) => index === plan || index === planVerdictIndex).map(({ label, why }) => [label, why]), [
  ["Plan", "Decide first, so the result shows whether your plan worked."],
  ["What happened", "Your plan against what the robot really did."],
], "the rail names the plan and its verdict as a plan");
assert.equal(lessonProgressSummary(firstChallenge, { status: "done", prediction: "discount", before: null, after: null }), "Your plan: Discount factor γ", "the path repeats the plan as the verdict does");
assert.equal(railSteps(firstChallenge).find(({ index }) => firstChallenge.steps[index].kind === "verdict")?.why, "What the robot really did.", "robot A's verdict answers no guess and no plan");
// #61: a verdict speaks of a guess only where the learner made one.
for (const lesson of COURSE_LESSONS) {
  for (const line of railSteps(lesson)) {
    const step = lesson.steps[line.index];
    if (step.kind === "verdict" && step.prediction === undefined) assert.equal(line.why, "What the robot really did.", `${lesson.slug}: verdict ${line.index} answers no guess`);
  }
}
// The rail and the echo ask one function which guess a verdict answers: one that names a
// missing guess repeats no pick and says no guess on the rail.
const orphan = { ...rewardHacking, steps: rewardHacking.steps.map((step) => step.kind === "verdict" && step.prediction === "sparse" ? { ...step, prediction: "gone" } : step) };
const orphanVerdict = orphan.steps.findIndex((step) => step.kind === "verdict" && step.prediction === "gone");
assert.equal(railSteps(orphan).find(({ index }) => index === orphanVerdict)?.why, "What the robot really did.");

console.log(`step guide smoke passed (${COURSE_LESSONS.length} lessons)`);
