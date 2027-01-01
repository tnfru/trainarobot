import { isSingleRunLesson, lessonRun, predictionPick, type LessonDefinition, type LessonRunDefinition, type LessonStep, type LessonVerdict } from "./lesson.ts";

/** One line of the course rail: a lesson step, with the one line that says why it comes. */
export type RailStep = { readonly index: number; readonly label: string; readonly why: string | null };

/** Why the learner does a step, said once before it (issue #53); the other steps speak for themselves. */
const GUESS_WHY: Partial<Record<LessonStep["kind"], string>> = {
  drive: "Drive to the goal yourself: this is what the robot will have to learn.",
  // Lesson 9 predicts between its run and its test, so the line names no step.
  predict: "Guess first: you will set your guess next to what really happens.",
  run: "Now the robot practises on its own. Its only teacher is the reward.",
  verdict: "Your guess next to what the robot really did.",
};

const ANSWERED_AFTER = {
  training: { when: "the robot trains", after: "the training" },
  test: { when: "the robot takes the test", after: "the test" },
  both: { when: "the robot trains and takes the test", after: "the training and the test" },
};

/**
 * The rail's lines by what a step is about: a guess, Lesson 10's plan (no right answer to prove:
 * its lines speak of a plan), or a verdict that answers no guess (Lesson 4's third, Lesson 10's
 * robot A) and only reports what happened.
 */
const WHY = {
  guess: GUESS_WHY,
  plan: { ...GUESS_WHY, predict: "Decide first, so the result shows whether your plan worked.", verdict: "Your plan against what the robot really did." },
  report: { ...GUESS_WHY, verdict: "What the robot really did." },
} satisfies Record<string, Partial<Record<LessonStep["kind"], string>>>;

/** The predict step a verdict answers, or null for a verdict that answers none. */
function answeredPrediction(lesson: LessonDefinition, step: Extract<LessonStep, { kind: "verdict" }>) {
  if (step.prediction === undefined) return null;
  const predict = lesson.steps.find((entry) => entry.kind === "predict" && entry.id === step.prediction);
  return predict?.kind === "predict" ? predict : null;
}

/** Whether a step belongs to a guess, a plan (a plan's predict step or the verdict that answers it), or reports a verdict that answers neither. */
function whyFrame(lesson: LessonDefinition, step: LessonStep): keyof typeof WHY {
  if (step.kind === "predict") return step.plan ? "plan" : "guess";
  if (step.kind !== "verdict") return "guess";
  const predict = answeredPrediction(lesson, step);
  return predict === null ? "report" : predict.plan ? "plan" : "guess";
}

/**
 * What every predict screen says above the lesson's own question (#60): this is a guess (or in
 * Lesson 10 a plan), and the verdict that names it answers it, after the runs and tests between
 * the two. Lesson 9 predicts between its run and its test; Lessons 7 and 10 answer after both.
 */
export function predictionFrame(lesson: LessonDefinition, index: number) {
  const step = lesson.steps[index];
  const id = step.kind === "predict" ? step.id : null;
  const verdict = lesson.steps.findIndex((entry, at) => at > index && entry.kind === "verdict" && entry.prediction === id);
  const between = lesson.steps.slice(index + 1, verdict < 0 ? undefined : verdict);
  const trains = between.some((entry) => entry.kind === "run");
  const tests = between.some((entry) => entry.kind === "test");
  const { when, after } = ANSWERED_AFTER[trains && tests ? "both" : tests ? "test" : "training"];
  return step.kind === "predict" && step.plan
    ? { heading: "Plan: pick what you will try first.", line: `There is no right answer here. You'll see how it worked after ${after}.` }
    : { heading: `Your guess: what do you think happens when ${when}?`, line: `There is no wrong answer. You'll see what really happened after ${after}.` };
}

/**
 * The pick a verdict repeats (#60): what the learner chose on the prediction the verdict
 * answers, as a prediction or a plan. None when the verdict answers no prediction or has
 * nothing to say yet. A verdict on a run with another value than the prediction asked about
 * (`correct` null) still repeats the pick; its text names that value.
 */
export function verdictPick(lesson: LessonDefinition, step: Extract<LessonStep, { kind: "verdict" }>, verdict: LessonVerdict, predictions: Readonly<Record<string, string>>) {
  const predict = answeredPrediction(lesson, step);
  if (predict === null || verdict.text === "") return null;
  return predictionPick(predict, predictions[predict.id]);
}

/** The train button and the rail's line for a run say the same. */
export const trainLabel = (lesson: LessonDefinition, run: LessonRunDefinition) => isSingleRunLesson(lesson) ? "Train" : `Train ${run.label}`;

function stepWhy(lesson: LessonDefinition, step: LessonStep) {
  return WHY[whyFrame(lesson, step)][step.kind] ?? null;
}

function stepLabel(lesson: LessonDefinition, step: LessonStep) {
  switch (step.kind) {
    case "recall": return "Remember";
    case "goal": return "Start";
    case "drive": return "Drive it yourself";
    case "name": return "Name it";
    case "predict": return step.plan ? "Plan" : "Guess";
    case "change": return "Change the setting";
    case "run": return trainLabel(lesson, lessonRun(lesson, step.run));
    case "test": return "Test";
    case "band": return "All seeds";
    case "verdict": return "What happened";
    case "explain": return "What it means";
    case "map": return "Explore the map";
    case "optional": return `Extra: ${lessonRun(lesson, step.run).label}`;
    case "check": return "Check";
  }
}

/**
 * The steps the rail lists. A goal screen only sets up the step after it, so it gets no line
 * of its own: it shows in the line of that step (Lesson 1 opens on "Drive it yourself").
 */
export function railSteps(lesson: LessonDefinition): RailStep[] {
  return lesson.steps.flatMap((step, index) => step.kind === "goal" && index + 1 < lesson.steps.length
    ? []
    : [{ index, label: stepLabel(lesson, step), why: stepWhy(lesson, step) }]);
}

/** The rail line the screen at `index` belongs to; -1 once the lesson is done. */
export function railLineAt(steps: readonly RailStep[], index: number) {
  return steps.findIndex((step) => step.index >= index);
}

export type RailLineState = "done" | "skipped" | "ahead";

/**
 * A line other than the one on show (`line`, -1 once the lesson is done): behind it, done,
 * unless its screen is one the learner skipped or was never offered; else still ahead.
 */
export function railLineState(step: RailStep, at: number, line: number, skipped: ReadonlySet<number>): RailLineState {
  if (line >= 0 && at >= line) return "ahead";
  return skipped.has(step.index) ? "skipped" : "done";
}
