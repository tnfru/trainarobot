import { HELD_OUT_FLOOR_COUNT, HELD_OUT_FLOOR_SEEDS } from "../held-out-floors.ts";
import { LESSON_DATA } from "../lesson-data/generalization.ts";
import { precomputedFallback } from "../lesson-data.ts";
import { clearChange, percent, type LessonCopyContext, type LessonDefinition, type LessonRunId, type LessonRunResult } from "../lesson.ts";
import type { ObstacleLayoutMode } from "../../types.ts";

// Every claim below is measured: scripts/course-benchmark.ts generalization, see
// experiments/course/generalization/README.md. Re-measure before changing a number.
const SLUG = "generalization";
const SCENARIO = 2;
const SEED = 101;
const SAMPLES = 60_000;
const TEST_PREDICTION = "test-a";

export type PracticeTestOutcome = "same" | "lower" | "higher";

/** Grades the prediction on robot A's own practice and test success with a fixed threshold. */
export function practiceTestOutcome(practice: number, test: number): PracticeTestOutcome {
  return ({ up: "higher", same: "same", down: "lower" } as const)[clearChange(practice, test)];
}

/** A run's practice and test success, once its robot took the test. */
function scores(result: LessonRunResult | undefined) {
  return result?.frozenTest === undefined ? null : { practice: result.successRate, test: result.frozenTest };
}

/** The benchmark runs the frozen test for every run of a lesson with one; a missing one is a broken benchmark. */
function measuredTest(result: LessonRunResult) {
  if (result.frozenTest === undefined) throw new Error("The generalization claims need the frozen test of runs A and B");
  return result.frozenTest;
}

function fallback(run: LessonRunId, floors: ObstacleLayoutMode) {
  return precomputedFallback(LESSON_DATA, { slug: SLUG, scenario: SCENARIO, seed: SEED }, run, "ppo", SEED, floors);
}

/** Robot B practised clearly lower than robot A: the explain screen and the verdict say the same. */
function lowerPractice(a: { practice: number }, b: { practice: number }) {
  return clearChange(a.practice, b.practice) === "down";
}

/** A robot's test came out clearly below its practice. */
function droppedOnTest(robot: { practice: number; test: number }) {
  return clearChange(robot.practice, robot.test) === "down";
}

function robotA(context: LessonCopyContext) {
  return scores(context.results.a);
}

export const generalizationLesson: LessonDefinition = {
  slug: SLUG,
  number: 9,
  title: "A floor it has never seen",
  concept: "Generalisation",
  minutes: 5,
  scenario: SCENARIO,
  robot: "turtlebot3",
  seed: SEED,
  settings: { algorithmId: "ppo" },
  control: null,
  meter: null,
  chart: "success",
  trailFan: false,
  // One try on each held-out random floor, for robot A too: it trained on the fixed one.
  frozenTest: { seeds: HELD_OUT_FLOOR_SEEDS, tries: 1, floors: "randomized" },
  precomputed: "lesson-seed",
  runs: [
    { id: "a", label: "Robot A", settings: {}, sampleBudget: SAMPLES, ...fallback("a", "fixed") },
    { id: "b", label: "Robot B", settings: {}, floors: "randomized", sampleBudget: SAMPLES, ...fallback("b", "randomized") },
  ],
  // The path shows what the prediction was about: robot A's practice, then its test.
  summaryRuns: ["a", { run: "a", metric: "frozenTest" }],
  steps: [
    { kind: "goal", text: ({ name }) => `${name} practises on one floor. A real robot never gets the same floor twice, so what counts is generalisation: how well what it learned carries over to places it has not trained on.` },
    { kind: "run", run: "a", text: "Robot A practises on one fixed floor: the blocks never move." },
    {
      kind: "explain",
      text: () => [
        "Its success so far counts the tries it made while training, all on the floor it trains on.",
        `A test measures generalisation: the robot drives ${HELD_OUT_FLOOR_COUNT} floors it has never seen, one try each, without learning and without exploring.`,
      ].join(" "),
    },
    {
      kind: "predict",
      id: TEST_PREDICTION,
      text: (context) => {
        const practice = context.results.a?.successRate;
        return `It scores ${practice === undefined ? "its best" : percent(practice)} on its practice floor. On ${HELD_OUT_FLOOR_COUNT} floors it has never seen, it will score…`;
      },
      choices: [
        { id: "same", label: "About the same" },
        { id: "lower", label: "Much lower" },
        { id: "higher", label: "Higher" },
      ],
    },
    { kind: "test", text: () => `Robot A drives ${HELD_OUT_FLOOR_COUNT} new floors, one try each, without learning and without exploring.` },
    {
      kind: "verdict",
      prediction: TEST_PREDICTION,
      verdict: (context) => {
        const a = robotA(context);
        if (!a) return { correct: null, text: "" };
        const outcome = practiceTestOutcome(a.practice, a.test);
        const numbers = `${percent(a.practice)} → ${percent(a.test)}`;
        const text = outcome === "lower"
          ? `${numbers}. It memorised where the blocks are instead of learning to dodge them.`
          : outcome === "same"
            ? `${numbers}: about the same on new floors this time.`
            : `${numbers}: higher on new floors this time.`;
        return { correct: context.predictions[TEST_PREDICTION] === outcome, text };
      },
    },
    // The runs fix their own floors, so there is no control to change: the next run is the
    // change, set up by a goal screen as in Lesson 5's part 2.
    { kind: "goal", text: () => "Train a second robot, same steps, on a different random floor every try." },
    { kind: "run", run: "b", text: "Randomize every episode: every try is a new floor." },
    // The test step tests every robot so far; robot A without learning scores what it scored before.
    { kind: "test", text: () => `Robot B takes the same test on the same ${HELD_OUT_FLOOR_COUNT} new floors. Robot A drives them again and scores the same: it does not learn during a test.` },
    {
      kind: "explain",
      text: (context) => {
        // Says what the verdict after it says; without results, what the benchmark measured.
        const a = robotA(context);
        const b = scores(context.results.b);
        const lower = a && b ? lowerPractice(a, b) : true;
        const dropped = b ? droppedOnTest(b) : false;
        return [
          "Robot B never met the same floor twice, so there was no block position to memorise.",
          lower
            ? "It had to learn to dodge blocks wherever they stand, which is harder: its practice success is lower than robot A's."
            : "It had to learn to dodge blocks wherever they stand, and its practice success kept up with robot A's.",
          dropped
            ? "Like the test, it practised on floors it had never seen, yet the test still came out clearly lower."
            : "Like the test, it practised on floors it had never seen, so its test did not clearly drop below its practice.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      verdict: (context) => {
        const a = robotA(context);
        const b = scores(context.results.b);
        if (!a || !b) return { correct: null, text: "" };
        const lead = lowerPractice(a, b) ? "Lower on practice, but " : "";
        const numbers = `${percent(b.practice)} and ${percent(b.test)}`;
        const text = droppedOnTest(b)
          ? `Robot B ${droppedOnTest(a) ? "also " : ""}dropped on new floors: ${numbers}.`
          : `${lead}${lead ? "no" : "No"} clear drop on new floors: ${numbers}.`;
        return { correct: null, text };
      },
    },
    {
      kind: "check",
      question: ({ name }) => `${name} scores high on its practice floor. Before you run it in your kitchen, what should you do?`,
      choices: [
        { id: "test", label: "Test it on floors it never trained on" },
        { id: "trust", label: "Trust the practice score" },
        { id: "longer", label: "Train longer on the same floor" },
      ],
      answer: "test",
      // Vision §3 asked "how should you train it?" with variety as the answer; robot B beating
      // robot A on new floors is the gate that failed (#35), so the check asks what robot A showed.
      feedback: () => "Robot A scored high on its practice floor and dropped on new ones: it had memorised the floor. Only a test on floors it never trained on shows what carries over.",
    },
  ],
  done: "Test on what you did not train on. A high score on the practice floor can hide that the robot only memorised it.",
  shareText: (context) => {
    const a = robotA(context);
    const numbers = a ? `: ${percent(a.practice)} in practice, ${percent(a.test)} on new floors` : "";
    return `${context.name} took a test on floors it had never seen in Lesson 9${numbers}.`;
  },
  claims: [
    { text: "Predict, verdict 1: robot A scores at least 10 points lower on the new floors than in practice", holds: ({ a }) => practiceTestOutcome(a.successRate, measuredTest(a)) === "lower" },
    { text: "Verdict 2: robot B practises at least 10 points lower than robot A", holds: ({ a, b }) => clearChange(a.successRate, b.successRate) === "down" },
    { text: "Verdict 2: robot B shows no clear drop on the new floors (test not 10 points below practice)", holds: ({ b }) => clearChange(b.successRate, measuredTest(b)) !== "down" },
  ],
  gates: [
    { text: "Gate (issue #35): robot B beats robot A on the new floors by at least 10 points", holds: ({ a, b }) => clearChange(measuredTest(a), measuredTest(b)) === "up" },
    { text: "Default claim (issue #35): robot B's practice predicts its test, practice and test less than 10 points apart", holds: ({ b }) => clearChange(b.successRate, measuredTest(b)) === "same" },
  ],
};
