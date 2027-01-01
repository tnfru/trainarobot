import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../lib/config.ts";
import { claimPasses } from "../lib/course/claims.ts";
import { fingerprintRuns, lessonEngineFingerprint } from "../lib/course/engine-fingerprint.ts";
import { lessonRunConfig, lessonRunSeed } from "../lib/course/lesson-runs.ts";
import { changedPanelValue, isSingleRunLesson, type LessonControlValue, type LessonDefinition, type LessonRunResult, type LessonStep } from "../lib/course/lesson.ts";
import { DQN_EPSILON_AT_BUDGET, DQN_REUSE, DQN_VS_PPO_TEST, dqnVsPpoLesson, PPO_REUSE, PPO_ROLLOUT_STEPS, testOutcome } from "../lib/course/lessons/dqn-vs-ppo.ts";
import { discountFactorLesson } from "../lib/course/lessons/discount-factor.ts";
import { firstChallengeLesson } from "../lib/course/lessons/first-challenge.ts";
import { explorationLesson, explorationOutcome } from "../lib/course/lessons/exploration.ts";
import { generalizationLesson } from "../lib/course/lessons/generalization.ts";
import { OTHER_SEEDS, seedOutcome, seedsLesson } from "../lib/course/lessons/seeds.ts";
import { validateBundledPolicy } from "../lib/course/checkpoints.ts";
import { LESSON_DATA as DQN_VS_PPO_DATA } from "../lib/course/lesson-data/dqn-vs-ppo.ts";
import type { PrecomputedRun } from "../lib/course/lesson-data.ts";
import { runFrozenTest } from "../lib/course/frozen-test.ts";
import { seedBand } from "../lib/course/seed-band.ts";
import { learningRateLesson, learningRateOutcome } from "../lib/course/lessons/learning-rate.ts";
import { nearPayOutcome, rewardHackingLesson } from "../lib/course/lessons/reward-hacking.ts";
import { trialAndErrorLesson, trialOutcome } from "../lib/course/lessons/trial-and-error.ts";
import { stepReward } from "../lib/reward-preset.ts";
import { COURSE_LESSONS, lessonBySlug } from "../lib/course/registry.ts";
import { lessonProgressSummary } from "../lib/course/lesson-summary.ts";
import { COURSE_LEARNING_RATE_RANGE, courseRunConfig } from "../lib/course/run-config.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";
import { LESSON_SUCCESS_WINDOW, RunTracker } from "../lib/course/run-tracker.ts";
import { LAB_SEED, environmentSeed, trainerSeeds } from "../lib/trainer-seeds.ts";

// The lab keeps its derivation: engine stream 1337 XOR the session id, environments by id.
for (let sessionId = 0; sessionId < 6; sessionId += 1) {
  assert.equal(trainerSeeds(null, sessionId).engine, 1337 ^ Math.imul(sessionId + 1, 0x9e3779b9), `lab session ${sessionId} engine seed changed`);
  assert.equal(trainerSeeds(null, sessionId).seed, 1337);
}
assert.equal(LAB_SEED, 1337);
for (let environmentId = 0; environmentId < 4; environmentId += 1) {
  assert.equal(environmentSeed(1337, environmentId), 1337 ^ Math.imul(environmentId + 1, 0x85ebca6b));
}
// An explicit run seed ignores the session id, with the benchmarks' derivation.
assert.equal(trainerSeeds(17, 5).engine, 17 ^ Math.imul(1, 0x9e3779b9));
assert.deepEqual(trainerSeeds(17, 5), trainerSeeds(17, 0));

// The worker takes both streams from trainer-seeds and keeps no seed of its own.
const worker = readFileSync(new URL("../workers/trainer.worker.ts", import.meta.url), "utf8");
assert.match(worker, /trainerSeeds\(runSeed, sessionId\)/, "the worker must derive its engine seed from the run seed or the session");
assert.match(worker, /environmentSeed\(/, "rollout environments must use the shared derivation");
assert.doesNotMatch(worker, /0x9e3779b9|0x85ebca6b/, "seed constants belong to lib/trainer-seeds.ts");
// Every stop goes through haltTraining; a course run resets through resetTrainer, not a copy of it.
assert.equal(worker.match(/stopActiveClock\(\);/g)?.length, 1, "pause, budget stop, errors and resets share haltTraining");
assert.match(worker, /resetTrainer\(prepare\)/);

// A course run follows the lab's command rules: one stale-request guard, the same robot check.
assert.equal(worker.match(/requestId <= highestRequestId/g)?.length, 2, "commands share admitCommand; only the policy snapshot answers differently");
assert.match(worker.slice(worker.indexOf("function handleStartRun")), /^[\s\S]*?admitCommand\(command\.requestId, "Stale run request"\)[\s\S]*?robotSelectionProblems\(/, "start-run must reject an invalid robot like the robot command");

// The lesson-complete card shares through the same helper as the best-run dialog.
const doneCard = readFileSync(new URL("../components/course/done-card.tsx", import.meta.url), "utf8");
assert.match(doneCard, /shareTextAndUrl\(/);
assert.doesNotMatch(doneCard, /x\.com\/intent/, "the share chain lives in components/share-link.ts");

// Same seed and same config give the identical first update, whatever the session id.
const config = lessonRunConfig(learningRateLesson, learningRateLesson.runs[1], 0.001);
const run = (seed: number | null, sessionId: number) => simulateRun({ scenario: 1, robotId: "turtlebot3", config, seed, sessionId, sampleBudget: 1_024 });
const first = run(1337, 1);
assert.ok(first.firstUpdateFingerprint, "1,024 samples must contain a PPO update");
assert.equal(run(1337, 7).firstUpdateFingerprint, first.firstUpdateFingerprint, "a run seed must reproduce the first update");
assert.notEqual(run(17, 1).firstUpdateFingerprint, first.firstUpdateFingerprint, "another seed must start elsewhere");
assert.notEqual(run(null, 1).firstUpdateFingerprint, run(null, 2).firstUpdateFingerprint, "the lab still re-initialises on every reset");
assert.equal(first.samples, 1_024, "a run stops exactly at its budget");

// Lesson runs bypass PPO's lab clamp, pin JS CPU, and leave the lab range alone.
assert.equal(normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, learningRate: 0.02 }).learningRate, 0.001, "the lab range must stay");
assert.equal(courseRunConfig({ learningRate: 0.02 }, "turtlebot3").learningRate, 0.02);
assert.equal(courseRunConfig({ learningRate: 1 }, "turtlebot3").learningRate, COURSE_LEARNING_RATE_RANGE.maximum);
assert.equal(courseRunConfig({ learningRate: 0 }, "turtlebot3").learningRate, COURSE_LEARNING_RATE_RANGE.minimum);
assert.equal(courseRunConfig({ learningRate: Number.NaN }, "turtlebot3").learningRate, DEFAULT_TRAINING_CONFIG.learningRate);
assert.equal(courseRunConfig({ computeBackend: "webgpu" }, "turtlebot3").computeBackend, "cpu");
const learningRateControl = learningRateLesson.control;
assert.ok(learningRateControl?.kind === "log-slider");
for (const stop of learningRateControl.stops) {
  assert.equal(lessonRunConfig(learningRateLesson, learningRateLesson.runs[1], stop).learningRate, stop, `slider stop ${stop} must reach the engine`);
}
assert.equal(lessonRunConfig(learningRateLesson, learningRateLesson.runs[0], 0.001).learningRate, 0.00005, "run A ignores the slider");

// The lesson metric is the last 100 tries.
const tracker = new RunTracker(40_000);
for (let index = 0; index < 150; index += 1) tracker.recordTry(index >= 100, index * 100, index < 100 ? 1 : 3, index >= 100 ? "goal" : index % 2 ? "timeout" : "collision");
assert.equal(tracker.progress().successRate, 0.5);
assert.equal(LESSON_SUCCESS_WINDOW, 100);
assert.equal(tracker.progress().points.length, 150);
// Points per try: the first 100 tries and the last 100, for Lesson 4's reward line.
assert.equal(tracker.progress().firstReward, 1);
assert.equal(tracker.progress().meanReward, 2);
assert.equal(tracker.progress().points.at(-1)!.meanReward, 2);
assert.equal(tracker.progress().timeoutShare, 0.25);
// A diverged update (NaN KL) never reaches the meter.
const diverged = new RunTracker(1_000);
diverged.recordUpdate(0.01, 512);
diverged.recordUpdate(Number.NaN, 1_024);
assert.equal(diverged.progress().meanApproximateKl, 0.01);
assert.equal(diverged.progress().updates, 2);

// The prediction is graded on the learner's own numbers.
assert.equal(learningRateOutcome(0, 0.62), "faster");
assert.equal(learningRateOutcome(0.3, 0.35), "same");
assert.equal(learningRateOutcome(0.4, 0.1), "stop");
// Exactly 10 points is a clear change, whatever binary floats make of k/100.
assert.equal(learningRateOutcome(0.2, 0.3), "faster");
assert.equal(learningRateOutcome(0.02, 0.12), "faster");
assert.equal(learningRateOutcome(0.5, 0.4), "stop");
assert.equal(learningRateOutcome(0.2, 0.29), "same");
const step = <K extends LessonStep["kind"]>(lesson: LessonDefinition, kind: K) => lesson.steps.find((entry): entry is Extract<LessonStep, { kind: K }> => entry.kind === kind)!;
const result = (controlValue: LessonControlValue | null, successRate: number, meanApproximateKl: number | null = null): LessonRunResult => ({ controlValue, successRate, meanApproximateKl, meanReward: 0, firstReward: 0, timeoutShare: 0, sigmaStart: null, sigmaEnd: null, firstGoalTry: null });
const learningRateVerdict = step(learningRateLesson, "verdict").verdict;
const verdict = learningRateVerdict({ name: "Robo", predictions: { "step-size": "faster" }, results: { a: result(0.00005, 0, 0.001), b: result(0.001, 0.62, 0.02) } });
assert.equal(verdict.correct, true);
assert.match(verdict.text, /0 % → 62 %/);
// The prediction is about 20 times bigger steps: another run B is shown, but not graded.
const runA = result(0.00005, 0, 0.001);
const otherB = learningRateVerdict({ name: "Robo", predictions: { "step-size": "faster" }, results: { a: runA, b: result(0.0001, 0, 0.002) } });
assert.equal(otherB.correct, null, "a run B other than the predicted change must not grade the prediction");
assert.match(otherB.text, /0\.0001/);
// Run C only adds something when it differs from the learner's run B.
const optional = step(learningRateLesson, "optional");
assert.equal(optional.available({ name: "Robo", predictions: {}, results: { a: runA, b: result(0.001, 0.62, 0.02) } }), true);
assert.equal(optional.available({ name: "Robo", predictions: {}, results: { a: runA, b: result(0.02, 0, 0.2) } }), false, "run C must not repeat run B");

// Lesson 3: σ 0.05 that stays below 10 % is "no"; the check quotes the learner's own σ.
assert.equal(explorationOutcome(0.04, 0.57), "no");
assert.equal(explorationOutcome(0.2, 0.57), "slower");
assert.equal(explorationOutcome(0.3, 0.2), "faster");
const explorationVerdict = step(explorationLesson, "verdict").verdict({ name: "Robo", predictions: { "tiny-wobble": "no" }, results: { a: result(0.05, 0), b: result(0.7, 0.57) } });
assert.deepEqual(explorationVerdict, { correct: true, text: "0 % → 57 %. A robot that never tries anything new never finds out what works." });
const explorationCheck = step(explorationLesson, "check").feedback({ name: "Robo", predictions: {}, results: { b: { ...result(0.7, 0.57), sigmaStart: 0.701, sigmaEnd: 0.694 } } });
assert.equal(explorationCheck, "Explore early, exploit later. PPO adjusts its own wobble during training: yours went from 0.70 to 0.69.");
// The control run is measured by the benchmark only and never reaches the lesson flow.
assert.ok(explorationLesson.runs.find(({ id }) => id === "control")?.benchmarkOnly);
assert.ok(!explorationLesson.steps.some((entry) => (entry.kind === "run" || entry.kind === "optional") && entry.run === "control"));
assert.equal(lessonRunConfig(explorationLesson, explorationLesson.runs[0], 0.7).exploration, 0.05, "run A ignores the slider");
assert.equal(lessonRunConfig(explorationLesson, explorationLesson.runs[1], 0.3).exploration, 0.3);
assert.equal(lessonRunConfig(explorationLesson, explorationLesson.runs[2], 0.7).ppoClipRange, 0.4);
assert.equal(lessonRunConfig(explorationLesson, explorationLesson.runs[2], 0.7).ppoTargetKl, 0);

// Lesson 4: each run trains its own preset, whatever card is selected.
assert.deepEqual(rewardHackingLesson.runs.map((entry) => lessonRunConfig(rewardHackingLesson, entry, "product").rewardPreset), ["sparse", "near-pay", "product"]);
assert.equal(nearPayOutcome({ successRate: 0, timeoutShare: 0.63 }), "never-finish");
assert.equal(nearPayOutcome({ successRate: 0, timeoutShare: 0.4 }), "crash");
assert.equal(nearPayOutcome({ successRate: 0.3, timeoutShare: 0.6 }), "straight");
const nearPayVerdict = step(rewardHackingLesson, "verdict");
const verdicts = rewardHackingLesson.steps.filter((entry): entry is Extract<LessonStep, { kind: "verdict" }> => entry.kind === "verdict");
assert.equal(verdicts.length, 3);
assert.equal(nearPayVerdict, verdicts[0]);
const second = verdicts[1].verdict({ name: "Robo", predictions: { "near-pay": "never-finish" }, results: { b: { ...result("near-pay", 0), firstReward: 91.9, meanReward: 124.7, timeoutShare: 0.63 } } });
assert.equal(second.correct, true);
assert.equal(second.text, "Points per try went up from 92 to 125, success stayed at 0 %. Robo never needs to finish: it drives around until time runs out.");
// "Driving away takes back the points coming closer earned": a closed loop under the product
// reward pays exactly its step and turn costs, so back and forth never farms points.
const there = stepReward({ ...DEFAULT_TRAINING_CONFIG, rewardPreset: "product" }, { oldDistance: 2, newDistance: 1.7, angular: 0, arenaDiagonal: 6.7, ending: null });
const back = stepReward({ ...DEFAULT_TRAINING_CONFIG, rewardPreset: "product" }, { oldDistance: 1.7, newDistance: 2, angular: 0, arenaDiagonal: 6.7, ending: null });
assert.ok(Math.abs(there + back + 2 * 0.012) < 1e-12, `a loop paid ${there + back}`);

// The path shows what the course key stores: the prediction and the before/after numbers.
assert.equal(lessonProgressSummary(learningRateLesson, { status: "done", prediction: "faster", before: 0, after: 0.62 }), "You guessed: learn faster · 0 % → 62 %");
assert.equal(lessonProgressSummary(learningRateLesson, { status: "started", prediction: "same", before: null, after: null }), "You guessed: learn the same");
assert.equal(lessonProgressSummary(learningRateLesson, { status: "done", prediction: null, before: null, after: null }), null, "the migrated tutorial has nothing to show");
assert.equal(lessonProgressSummary(learningRateLesson, { status: "done", prediction: "unknown-choice", before: 0.1, after: 0.5 }), "10 % → 50 %");

// #61: an explain screen talks about the run the learner saw. Lesson 3's run B takes their σ;
// Lesson 4's goal-only reward still takes points for a crash or a timeout, so a miss is not zero.
const explain = (lesson: LessonDefinition) => step(lesson, "explain").text;
const explorationExplain = (b: number, success: number) => explain(explorationLesson)({ name: "Robo", predictions: {}, results: { a: result(0.05, 0), b: result(b, success) } });
assert.match(explorationExplain(0.7, 0.57), /At σ 0\.7 the trails spread out: some tries stumbled on moves that earn more/);
// Only run B's narrowing is measured (σ 0.7); the screen says σ can shrink, not that it always does.
assert.match(explorationExplain(0.7, 0.57), /PPO adjusts σ itself while it trains, so the noise can shrink as it gets better\./);
assert.match(explorationExplain(0.1, 0.02), /At σ 0\.1 the tries varied more, but in 60,000 steps they did not find enough that works\./, "a σ that found nothing is not told it found more");
assert.match(explain(rewardHackingLesson)({ name: "Robo", predictions: {}, results: {} }), /only loses points for a crash or when time runs out/);
assert.doesNotMatch(explain(rewardHackingLesson)({ name: "Robo", predictions: {}, results: {} }), /zero/, "the sparse reward takes points for a crash and a timeout");
// The explain screen says what the verdict after it says: a run that found the goal is not told it almost never does.
const sparseExplain = (success: number) => explain(rewardHackingLesson)({ name: "Robo", predictions: {}, results: { a: result(null, success) } });
assert.match(sparseExplain(0.02), /Random driving rarely reaches the goal, so the points say almost nothing about which way leads there\./);
assert.match(sparseExplain(0.3), /This time a few tries reached the goal, and the updates favoured the moves that led there\./);
assert.doesNotMatch(sparseExplain(0.3), /rarely reaches/);

// Terms the course uses are said in plain words where they first appear.
const loopCheck = step(rewardHackingLesson, "check");
assert.match(loopCheck.feedback({ name: "Robo", predictions: {}, results: {} }), /Reward built from a score for each spot \(here the distance to the goal\) is called potential-based shaping\./);
assert.doesNotMatch(loopCheck.question({ name: "Robo", predictions: {}, results: {} }), /\bfarm\b/, "slang the course never explains");
assert.match(step(dqnVsPpoLesson, "run").text ?? "", /the rollout bar fills with its newest steps \(a rollout, the batch it learns from next\)/);
assert.match(explain(trialAndErrorLesson)({ name: "Robo", predictions: {}, results: {} }), /Robo is the agent, the one that acts and learns from what happens/);
assert.match(explain(learningRateLesson)({ name: "Robo", predictions: {}, results: {} }), /weights \(the numbers that turn sensor readings into a move\)/);

// Lesson 5's explain screen counts with the γ the learner gave run B.
const discountExplain = (b: number) => explain(discountFactorLesson)({ name: "Robo", predictions: {}, results: { a: result(0.99, 0.43), b: result(b, 0.98) } });
assert.match(discountExplain(0.8), /At γ 0\.8 a point 10 steps away still counts 0\.11, at γ 0\.99 it counts 0\.90\./);
assert.match(discountExplain(0.95), /At γ 0\.95 a point 10 steps away still counts 0\.60, at γ 0\.99 it counts 0\.90\./);
// …and its last sentence agrees with the verdict after it on which γ won.
const discountOn = (a: number, b: number) => explain(discountFactorLesson)({ name: "Robo", predictions: {}, results: { a: result(0.99, a), b: result(0.8, b) } });
assert.match(discountOn(0.43, 0.98), /so the best plan needs no long horizon\.$/);
assert.match(discountOn(0.9, 0.4), /This time the long horizon still learned more\.$/);
assert.match(discountOn(0.6, 0.62), /so both horizons can find the way\.$/);

// #68: every later run gets its own explain screen, and its last sentence agrees with the verdict after it.
const explainAfter = (lesson: LessonDefinition, run: string) => {
  const index = lesson.steps.findIndex((entry) => entry.kind === "run" && entry.run === run);
  const found = lesson.steps.slice(index).find((entry): entry is Extract<LessonStep, { kind: "explain" }> => entry.kind === "explain");
  assert.ok(found, `${lesson.slug}: an explain screen after run ${run}`);
  return found.text;
};
const nearPayExplain = (success: number, timeoutShare: number) => explainAfter(rewardHackingLesson, "b")({ name: "Robo", predictions: {}, results: { b: { ...result("near-pay", success), timeoutShare } } });
assert.match(nearPayExplain(0, 0.63), /At least half of its last tries ended when time ran out, not at the goal\.$/);
assert.match(nearPayExplain(0, 0.4), /Many of its last tries still ended at a wall\.$/);
assert.match(nearPayExplain(0.3, 0.6), /This time some of its last tries reached the goal anyway\.$/);
// A robot driving straight to the goal earns more near-pay than run B (benchmark "goal robot"): no "pays more to stay".
assert.doesNotMatch(explainAfter(rewardHackingLesson, "b")({ name: "Robo", predictions: {}, results: {} }), /more than (finishing|reaching)|only 18|learned to keep driving/);
const progressExplain = (c: number) => explainAfter(rewardHackingLesson, "c")({ name: "Robo", predictions: {}, results: { a: result("sparse", 0), b: result("near-pay", 0), c: result("product", c) } });
assert.match(progressExplain(0.43), /So the points now lead to the goal, and the updates follow them\.$/);
assert.match(progressExplain(0.05), /this time 40,000 steps were not enough to follow them\.$/);
const detourExplain = (c: number, d: number) => explainAfter(discountFactorLesson, "d")({ name: "Robo", predictions: {}, results: { c: result(0.99, c), d: result(0.8, d) } });
assert.match(detourExplain(0.51, 0), /At γ 0\.8 a point 10 steps away counts only 0\.11, at γ 0\.99 it still counts 0\.90\./);
assert.match(detourExplain(0.51, 0), /and only it reached the goal often\.$/);
assert.match(detourExplain(0.45, 0), /and this time it did better\.$/, "\"only\" needs the gate, as in the verdict");
assert.match(detourExplain(0.2, 0.4), /yet this time the short-sighted one did better\.$/);
assert.match(detourExplain(0.05, 0.02), /but this time both did about the same\.$/);
const robotBExplain = (a: [number, number], b: [number, number]) => explainAfter(generalizationLesson, "b")({ name: "Robo", predictions: {}, results: { a: { ...result(null, a[0]), frozenTest: a[1] }, b: { ...result(null, b[0]), frozenTest: b[1] } } });
assert.match(robotBExplain([0.57, 0.18], [0.27, 0.18]), /which is harder: its practice success is lower than robot A's\./);
assert.match(robotBExplain([0.57, 0.18], [0.27, 0.18]), /so its test did not clearly drop below its practice\.$/);
assert.match(robotBExplain([0.3, 0.2], [0.35, 0.3]), /kept up with robot A's\./);
assert.match(robotBExplain([0.57, 0.18], [0.4, 0.2]), /yet the test still came out clearly lower\.$/);
const challengeBExplain = (a: number, b: number) => explainAfter(firstChallengeLesson, "b")({ name: "Robo", predictions: {}, results: { a: { ...result(null, 0.6), frozenTest: a }, b: { ...result(null, 0.6), frozenTest: b } } });
// One run per robot, maybe on different seeds: the screen says which test is higher, never that the settings caused it.
assert.match(challengeBExplain(0.716, 0.796), /The two tests are less than 10 points apart\./, "the tuned gold run is 8 points above the defaults");
assert.match(challengeBExplain(0.5, 0.8), /Its test came out clearly higher than robot A's/);
assert.match(challengeBExplain(0.8, 0.5), /Its test came out clearly lower than robot A's/);
for (const [a, b] of [[0.5, 0.8], [0.8, 0.5], [0.716, 0.796]]) assert.doesNotMatch(challengeBExplain(a, b), /helped|hurt|luck/);

// Lesson 10 sends the learner to no control: the defaults are a fair start (γ 0.8 drops the medal test, #36).
assert.match(explain(firstChallengeLesson)({ name: "Robo", predictions: {}, results: {} }), /a change can hurt as well as help/);

// Lesson 2's explain screen teaches what steps too big look like, without naming the check's answer.
const learningRateExplain = explain(learningRateLesson)({ name: "Robo", predictions: {}, results: {} });
assert.match(learningRateExplain, /the meter shows big changes per update while success stays low: the steps are too big\./);
assert.doesNotMatch(learningRateExplain, /smaller learning rate|lower the learning rate/i, "the check asks what to try first; the screen before it must not say it");

// Lesson 1's copy takes its update size from Lesson 7's run A, which is Lesson 1's run.
assert.equal(PPO_ROLLOUT_STEPS, lessonRunConfig(trialAndErrorLesson, trialAndErrorLesson.runs[0], null).ppoRolloutSteps, "Lesson 1's \"every 512 steps\" is its own run's rollout");
// Lesson 10's explain screen says what the medal grades and comes before the plan, not the panel.
const challengeExplain = explain(firstChallengeLesson)({ name: "Robo", predictions: {}, results: {} });
assert.match(challengeExplain, /the medal grades its test, new starts with no learning and no exploring, not its training success\./);
assert.match(challengeExplain, /After robot A's result you plan your own run/);

// Lesson 1 trains once with the product defaults: no control, nothing the lesson overrides.
assert.equal(trialAndErrorLesson.control, null);
assert.equal(trialAndErrorLesson.runs.length, 1);
assert.equal(trialAndErrorLesson.runs[0].sampleBudget, 40_000);
assert.equal(trialAndErrorLesson.seed, 1337);
assert.equal(trialAndErrorLesson.scenario, 1, "Open mat");
assert.deepEqual(lessonRunConfig(trialAndErrorLesson, trialAndErrorLesson.runs[0], null), courseRunConfig({ algorithmId: "ppo" }, "turtlebot3"), "Lesson 1 runs the product defaults");
assert.equal(lessonRunConfig(trialAndErrorLesson, trialAndErrorLesson.runs[0], null).rewardPreset, "product");
assert.deepEqual(trialAndErrorLesson.steps.map((entry) => entry.kind), ["goal", "drive", "name", "predict", "run", "explain", "verdict", "check"], "vision §3 and #61: drive, name, guess, train, then explain before asking");

// The try that first reaches the goal, counted from 1, for "First goal! Try {n}."
const goals = new RunTracker(40_000);
assert.equal(goals.progress().firstGoalTry, null);
goals.recordTry(false, 100, -12, "collision");
goals.recordTry(false, 200, -3, "timeout");
goals.recordTry(true, 300, 40, "goal");
goals.recordTry(true, 400, 40, "goal");
assert.equal(goals.progress().firstGoalTry, 3);
assert.equal(step(trialAndErrorLesson, "run").firstGoal?.(3), "First goal! Try 3.");

// Lesson 1's prediction: almost never below 10 %, almost every time from 80 %, in whole points.
assert.equal(trialOutcome(0), "never");
assert.equal(trialOutcome(0.094), "never");
assert.equal(trialOutcome(0.095), "sometimes", "9.5 % shows as 10 %");
assert.equal(trialOutcome(0.43), "sometimes");
assert.equal(trialOutcome(0.79), "sometimes");
assert.equal(trialOutcome(0.8), "always");
const trialRun = (successRate: number) => ({ name: "Pebble", predictions: { practice: "sometimes" }, results: { a: { ...result(null, successRate, 0.01), firstGoalTry: 53 } } });
const trialVerdict = step(trialAndErrorLesson, "verdict").verdict(trialRun(0.43));
assert.equal(trialVerdict.correct, true);
assert.equal(trialVerdict.text, "It reached the goal in 43 % of its last 100 tries. Nobody showed it the way: it kept what earned points.");
const stuck = step(trialAndErrorLesson, "verdict").verdict(trialRun(0));
assert.equal(stuck.correct, false);
assert.doesNotMatch(stuck.text, /kept what earned points/, "a run without goals must not claim the robot learned");
// Seed 17 ends at 0 % although its points per try rose (README): the copy may only say the goal was not found.
assert.equal(stuck.text, "It reached the goal in 0 % of its last 100 tries. Nobody showed it the way, and 40,000 steps were not enough to find the goal.");
assert.equal(step(trialAndErrorLesson, "predict").text(trialRun(0.43)), "Pebble has never driven. It practises for 40,000 steps, one move every 0.08 s. After that, it reaches the goal…");
assert.equal(step(trialAndErrorLesson, "check").question(trialRun(0.43)), "Where did Pebble's driving come from?");
assert.match(trialAndErrorLesson.shareText(trialRun(0.43)), /^Pebble learned .*43 %/);
// The path shows the one number of a single-run lesson; a two-run lesson never shows half a result.
assert.equal(lessonProgressSummary(trialAndErrorLesson, { status: "done", prediction: "sometimes", before: null, after: 0.43 }), "You guessed: sometimes · 43 %");
assert.equal(lessonProgressSummary(trialAndErrorLesson, { status: "done", prediction: null, before: 0.1, after: 0.43 }), "43 %");
assert.equal(lessonProgressSummary(learningRateLesson, { status: "done", prediction: "faster", before: null, after: 0.62 }), "You guessed: learn faster");

// How a try ended is worded in lib/replay-status.ts only; course components take it from there.
for (const component of ["drive-card.tsx", "replay-caption.tsx"]) {
  const source = readFileSync(new URL(`../components/course/${component}`, import.meta.url), "utf8");
  assert.match(source, /REPLAY_REASON_COPY\[/, `${component} must use the shared end-reason copy`);
  assert.doesNotMatch(source, /reached the goal|hit a wall|time ran out/i, `${component} must not word end reasons itself`);
}

// A claim holds on the lesson seed and on 4 of 5 seeds; fewer seeds never lower the bar.
assert.equal(claimPasses({ 1337: true, 17: true, 29: true, 47: true, 101: false }, 1337), true);
assert.equal(claimPasses({ 1337: true, 17: true, 29: true, 47: false, 101: false }, 1337), false);
assert.equal(claimPasses({ 1337: false, 17: true, 29: true, 47: true, 101: true }, 1337), false, "the lesson seed is what the browser shows");
assert.equal(claimPasses({ 1337: true, 17: false }, 1337), false, "1 of 2 seeds is not 80 %");
assert.equal(claimPasses({ 1337: true }, 1337), true);

// The registry: unique slugs in path order, each lesson with its runs inside the slider range.
assert.equal(new Set(COURSE_LESSONS.map((lesson) => lesson.slug)).size, COURSE_LESSONS.length);
assert.deepEqual(COURSE_LESSONS.map((lesson) => lesson.number), [...COURSE_LESSONS.map((lesson) => lesson.number)].sort((a, b) => a - b));
assert.equal(lessonBySlug("learning-rate"), learningRateLesson);
assert.equal(COURSE_LESSONS[0], trialAndErrorLesson, "Lesson 1 opens the path");
// One summary run means no control and no change step; two mean a control and its change
// step, unless every run fixes its own settings (Lesson 9 changes the floors by run) and an
// explain step leads to the next run. The player follows isSingleRunLesson, so a lesson
// between the shapes would strand the learner.
for (const lesson of COURSE_LESSONS) {
  const single = isSingleRunLesson(lesson);
  if (single) assert.equal(lesson.control, null, `${lesson.slug}: a single-run lesson has nothing to change`);
  else assert.ok(lesson.control !== null || lesson.runs.every((entry) => entry.settings !== null), `${lesson.slug}: a run that takes the control's value needs a control`);
  assert.equal(lesson.steps.some((entry) => entry.kind === "change"), lesson.control !== null, `${lesson.slug}: a change step exactly when there is a control to change`);
  assert.equal(lesson.steps.filter((entry) => entry.kind === "run").length === 1, single, `${lesson.slug}: a single-run lesson trains once`);
}
assert.equal(lessonBySlug("nope"), null);

// The fingerprint trains every reward preset, algorithm, floor mode and floor a lesson uses,
// so a change to any of them marks the committed numbers stale (Lesson 4 starts with the
// goal-only reward, Lesson 7 trains PPO and DQN, Lesson 9's robot B trains on random floors,
// Lesson 5's part 2 on its detour floor).
for (const lesson of COURSE_LESSONS) {
  // Its own key, not trainedKind: a key that dropped a field would agree with itself.
  const kind = (entry: LessonDefinition["runs"][number]) => {
    const config = lessonRunConfig(lesson, entry, lesson.control?.suggested ?? null);
    return JSON.stringify([config.rewardPreset, config.algorithmId, entry.floors ?? "fixed", entry.level ?? null]);
  };
  const trained = new Set(lesson.runs.filter((entry) => !entry.benchmarkOnly).map(kind));
  assert.deepEqual(new Set(fingerprintRuns(lesson).map(kind)), trained, `${lesson.slug}: the fingerprint must cover every reward preset, algorithm, floor mode and floor`);
}
assert.deepEqual(fingerprintRuns(discountFactorLesson).map((entry) => entry.id), ["a", "c"], "Lesson 5's detour floor is in its fingerprint");
assert.deepEqual(fingerprintRuns(lessonBySlug("generalization")!).map((entry) => entry.id), ["a", "b"], "Lesson 9's random floors are in its fingerprint");
assert.equal(fingerprintRuns(learningRateLesson).length, 1, "a lesson with one preset keeps its single-run fingerprint");
assert.equal(fingerprintRuns(dqnVsPpoLesson).length, 2, "Lesson 7's fingerprint trains PPO and DQN");

// Committed lesson data must come from today's engine. Regenerate with
// `node --experimental-strip-types scripts/course-benchmark.ts <slug>` when this fails.
for (const lesson of COURSE_LESSONS) {
  const results = JSON.parse(readFileSync(new URL(`../experiments/course/${lesson.slug}/results.json`, import.meta.url), "utf8"));
  assert.equal(results.engineFingerprint, lessonEngineFingerprint(lesson), `experiments/course/${lesson.slug} is stale: the engine changed, re-run the course benchmark`);
}

// Shipped lesson data (lib/course/lesson-data) comes from today's engine too.
for (const lesson of COURSE_LESSONS.filter((entry) => entry.precomputed)) {
  const { LESSON_DATA } = await import(`../lib/course/lesson-data/${lesson.slug}.ts`);
  assert.equal(LESSON_DATA.slug, lesson.slug);
  assert.equal(LESSON_DATA.engineFingerprint, lessonEngineFingerprint(lesson), `lib/course/lesson-data/${lesson.slug}.ts is stale: re-run the course benchmark`);
  const committed = JSON.parse(readFileSync(new URL(`../experiments/course/${lesson.slug}/results.json`, import.meta.url), "utf8"));
  for (const run of lesson.runs) {
    const kept = lesson.precomputed === "every-seed" ? (run.seed === undefined ? committed.seeds as number[] : [run.seed]) : [lesson.seed];
    for (const seed of kept) {
      const stored = LESSON_DATA.runs[run.id]?.[seed];
      assert.ok(stored, `${lesson.slug}: run ${run.id} on seed ${seed} is missing from the lesson data`);
      assert.equal(stored.progress.successRate, committed.runs[seed][run.id].successRate, `${lesson.slug}: run ${run.id} on seed ${seed} differs from the benchmark`);
      assert.equal(stored.progress.points.at(-1).successRate, Math.round(stored.progress.successRate * 100) / 100, "a compact curve ends on its run's success");
    }
  }
}

// Lesson 7: run A is Lesson 1's run; run B is the lab's DQN defaults (ε from 1); one card per algorithm.
assert.deepEqual(lessonRunConfig(dqnVsPpoLesson, dqnVsPpoLesson.runs[0], "dqn"), lessonRunConfig(trialAndErrorLesson, trialAndErrorLesson.runs[0], null), "run A must train exactly Lesson 1's run");
assert.equal(dqnVsPpoLesson.seed, trialAndErrorLesson.seed);
assert.equal(dqnVsPpoLesson.runs[0].sampleBudget, trialAndErrorLesson.runs[0].sampleBudget);
const dqnRun = lessonRunConfig(dqnVsPpoLesson, dqnVsPpoLesson.runs[1], "ppo");
assert.equal(dqnRun.algorithmId, "dqn", "run B is DQN whatever card is selected");
assert.equal(dqnRun.exploration, 1, "the lab's DQN starts at ε 1");
assert.equal(DQN_REUSE, 8);
assert.equal(PPO_REUSE, 2);
assert.ok(Math.abs(DQN_EPSILON_AT_BUDGET - 0.3667) < 0.001, `ε at 40,000 steps is ${DQN_EPSILON_AT_BUDGET}`);
assert.equal(DQN_VS_PPO_TEST.seeds.length * DQN_VS_PPO_TEST.tries, 50, "the frozen test has 50 tries");
assert.deepEqual(dqnVsPpoLesson.frozenTest, DQN_VS_PPO_TEST);
assert.equal(testOutcome(0.94, 1), "close");
assert.equal(testOutcome(0.02, 1), "dqn");
assert.equal(testOutcome(0.5, 0.4), "ppo", "exactly 10 points is a clear lead");
const testVerdict = step(dqnVsPpoLesson, "verdict").verdict;
const tested = (ppo: number, dqn: number, prediction = "dqn") => testVerdict({ name: "Robo", predictions: { reuse: prediction }, results: { a: { ...result("ppo", 0.43), frozenTest: ppo }, b: { ...result("dqn", 0.27), frozenTest: dqn } } });
assert.equal(tested(0.94, 1).correct, true);
assert.equal(tested(0.94, 1, "ppo").correct, false);
assert.equal(testVerdict({ name: "Robo", predictions: { reuse: "dqn" }, results: { a: result("ppo", 0.43), b: result("dqn", 0.27) } }).text, "", "no verdict before the test");
assert.match(tested(0.5, 0.3).text, /PPO reached 50 %, DQN 30 %.*a third of the time/);
assert.equal(tested(0.94, 1).text, "DQN learned from each step about 8 times, PPO 2 times. In the test DQN reached 100 %, PPO 94 %: no clear winner. DQN scored only 27 % in training: that number counts its random picks.");
assert.equal(tested(0.02, 1).text, "DQN learned from each step about 8 times, PPO 2 times. In the test DQN reached 100 %, PPO 2 %. Learning from every step about 8 times made the difference. DQN scored only 27 % in training: that number counts its random picks.");
assert.doesNotMatch(tested(0.94, 0.3).text, /counts its random picks/, "a DQN that tests like it trained hides nothing");
// Every bundled policy reproduces its frozen test, so a slow device sees the measured numbers.
{
  for (const run of dqnVsPpoLesson.runs) {
    const fallback = run.fallback;
    assert.ok(fallback, `Lesson 7 run ${run.id} ships its precomputed run for the speed guard`);
    const measured: PrecomputedRun | undefined = DQN_VS_PPO_DATA.runs[run.id]?.[dqnVsPpoLesson.seed];
    assert.ok(measured, `Lesson 7 run ${run.id} is in the lesson data`);
    assert.equal(fallback.progress, measured.progress);
    const artifact = validateBundledPolicy(JSON.parse(readFileSync(new URL(`../public${fallback.policy.path}`, import.meta.url), "utf8")), fallback.policy);
    assert.ok(artifact, `${fallback.policy.path} must be a valid ${fallback.policy.algorithmId} policy`);
    assert.equal(runFrozenTest({ checkpoint: artifact, ...DQN_VS_PPO_TEST }).successRate, measured.frozenTest, `${fallback.policy.path} no longer reproduces its frozen test`);
  }
}

// Lesson 8: run A repeats Lesson 1 on its seed; run B trains the seed the learner picks.
assert.deepEqual(lessonRunConfig(seedsLesson, seedsLesson.runs[0], 17), lessonRunConfig(trialAndErrorLesson, trialAndErrorLesson.runs[0], null), "run A must train exactly Lesson 1's run");
assert.equal(lessonRunSeed(seedsLesson, seedsLesson.runs[0], 17), 1337);
assert.equal(lessonRunSeed(seedsLesson, seedsLesson.runs[1], 29), 29);
assert.equal(lessonRunSeed(learningRateLesson, learningRateLesson.runs[1], 0.001), 1337, "other lessons train on the lesson seed");
assert.deepEqual(lessonRunConfig(seedsLesson, seedsLesson.runs[1], 29), lessonRunConfig(seedsLesson, seedsLesson.runs[0], 17), "the seed is no training setting");
assert.ok(!("seed" in lessonRunConfig(seedsLesson, seedsLesson.runs[1], 29)));
assert.deepEqual([...OTHER_SEEDS, seedsLesson.seed].sort((a, b) => a - b), [17, 29, 47, 101, 1337], "the learner picks among the course seeds");
assert.equal(seedOutcome(0.43, 0), "no");
assert.equal(seedOutcome(0.43, 0.53), "no", "exactly 10 points is not within 10");
assert.equal(seedOutcome(0.43, 0.52), "yes");
const seedVerdict = step(seedsLesson, "verdict").verdict({ name: "Robo", predictions: { "within-ten": "no" }, results: { a: result(1337, 0.43), b: result(17, 0) } });
assert.deepEqual(seedVerdict, { correct: true, text: "Seed 17: 0 % against 43 % on seed 1337. Nothing changed but the dice." });
// The band: the median of five curves, ending on the median final success.
const flat = (seed: number, successRate: number) => ({ seed, successRate, points: [{ samples: 1_000, successRate, meanReward: 0 }] });
const band = seedBand([flat(1, 0.1), flat(2, 0.5), flat(3, 0.2), flat(4, 0.9), flat(5, 0.4)], 2_000);
assert.deepEqual(band.median.map(({ samples, successRate }) => [samples, successRate]), [[500, 0], [1_000, 0.4], [1_500, 0.4], [2_000, 0.4]]);
assert.deepEqual([band.minimum, band.maximum, band.medianFinal], [0.1, 0.9, 0.4]);
assert.equal(seedsLesson.seedBand?.length, 5, "Lesson 8's band covers the five course seeds");

// Lesson 10's panel: switching the algorithm starts at that algorithm's exploration, as the lab
// does (`trainingConfigForAlgorithm`): DQN's ε from 1, not PPO's 0.7 (AGENTS.md).
assert.deepEqual(changedPanelValue({ algorithmId: "ppo", exploration: 0.7, learningRate: 0.001 }, "algorithmId", "dqn"), { algorithmId: "dqn", exploration: 1, learningRate: 0.001 });
assert.deepEqual(changedPanelValue({ algorithmId: "dqn", exploration: 1 }, "algorithmId", "ppo"), { algorithmId: "ppo", exploration: 0.7 });
assert.deepEqual(changedPanelValue({ algorithmId: "ppo", exploration: 0.7 }, "exploration", 0.3), { algorithmId: "ppo", exploration: 0.3 });

console.log("course run smoke passed");
