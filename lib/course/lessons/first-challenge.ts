import { DEFAULT_TRAINING_CONFIG } from "../../config.ts";
import { COURSE_TEST_SEEDS } from "../checkpoints.ts";
import { LESSON_DATA } from "../lesson-data/first-challenge.ts";
import { precomputedFallback } from "../lesson-data.ts";
import { CLEAR_CHANGE_POINTS, clearChange, percent, type LessonCopyContext, type LessonDefinition, type LessonRunResult, type LessonSettings } from "../lesson.ts";
import { gradeMedal, MEDAL_CHALLENGES, MEDAL_TEST_SEEDS, MEDAL_TEST_TRIES, medalChallengeById } from "../medals.ts";
import type { Medal } from "../progress.ts";

// Every claim below is measured: scripts/course-benchmark.ts first-challenge, see
// experiments/course/first-challenge/README.md. The thresholds are the Stone garden medal's,
// calibrated in experiments/course/medals/README.md. Re-measure before changing a number.
const SLUG = "first-challenge";
const SEED = 1337;
const PREDICTION = "first-setting";
export const STONE_GARDEN = medalChallengeById("stone-garden")!;
const TEST_TRIES = MEDAL_TEST_SEEDS.length * MEDAL_TEST_TRIES;

/** The lab's defaults for the controls the path taught, and the lesson seed. */
const DEFAULTS: LessonSettings = {
  algorithmId: DEFAULT_TRAINING_CONFIG.algorithmId,
  learningRate: DEFAULT_TRAINING_CONFIG.learningRate,
  exploration: DEFAULT_TRAINING_CONFIG.exploration,
  rewardPreset: DEFAULT_TRAINING_CONFIG.rewardPreset,
  discountFactor: DEFAULT_TRAINING_CONFIG.discountFactor,
  seed: SEED,
};

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six"];
const MEDAL_NAMES: Record<Medal, string> = { bronze: "bronze", silver: "silver", gold: "gold" };

/** The medal a run's test earned, once its robot took the test. */
export function runMedal(result: LessonRunResult | undefined) {
  if (result?.frozenTest === undefined) return null;
  return { test: result.frozenTest, medal: gradeMedal(STONE_GARDEN, result.frozenTest) };
}

function medalText(medal: Medal | null) {
  return medal ? `a ${MEDAL_NAMES[medal]} medal` : "no medal yet";
}

/** The benchmark runs the test for every run of a lesson with one; a missing one is a broken benchmark. */
function measuredMedal(result: LessonRunResult) {
  if (result.frozenTest === undefined) throw new Error("The first-challenge claims need the medal test of every run");
  return gradeMedal(STONE_GARDEN, result.frozenTest);
}

function thresholds() {
  const { bronze, silver, gold } = STONE_GARDEN.thresholds;
  return `Bronze from ${bronze} %, silver from ${silver} %, gold from ${gold} %.`;
}

function bestMedal(context: LessonCopyContext) {
  const a = runMedal(context.results.a);
  const b = runMedal(context.results.b);
  if (!b) return a;
  if (!a) return b;
  return b.test >= a.test ? b : a;
}

export const firstChallengeLesson: LessonDefinition = {
  slug: SLUG,
  number: 10,
  title: "Your first challenge",
  concept: "Everything together",
  minutes: 5,
  scenario: STONE_GARDEN.level,
  robot: "turtlebot3",
  seed: SEED,
  settings: {},
  control: {
    kind: "panel",
    parameter: "settings",
    label: "Your settings",
    controls: [
      { kind: "log-slider", parameter: "learningRate", label: "Learning rate (Lesson 2)", stops: [0.00005, 0.0001, 0.0002, 0.0003, 0.0005, 0.001], suggested: DEFAULTS.learningRate! },
      { kind: "slider", parameter: "exploration", label: "Exploration (Lesson 3)", stops: [0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 1], suggested: DEFAULTS.exploration! },
      {
        kind: "cards",
        parameter: "rewardPreset",
        label: "Reward (Lesson 4)",
        // Lesson 4's "pay for being near" is a reward hack; a medal needs the goal.
        cards: [{ value: "product", label: "Reward for progress" }, { value: "sparse", label: "Reward only at the goal" }],
        suggested: DEFAULTS.rewardPreset!,
      },
      { kind: "slider", parameter: "discountFactor", label: "Discount factor γ (Lesson 5)", stops: [0.8, 0.9, 0.95, 0.99], suggested: DEFAULTS.discountFactor! },
      { kind: "cards", parameter: "algorithmId", label: "Algorithm (Lesson 7)", cards: [{ value: "ppo", label: "PPO" }, { value: "dqn", label: "DQN" }], suggested: DEFAULTS.algorithmId! },
      { kind: "cards", parameter: "seed", label: "Seed (Lesson 8)", cards: COURSE_TEST_SEEDS.map((seed) => ({ value: seed, label: `Seed ${seed}` })), suggested: SEED },
    ],
    suggested: DEFAULTS,
  },
  meter: null,
  chart: "success",
  trailFan: false,
  frozenTest: { seeds: MEDAL_TEST_SEEDS, tries: MEDAL_TEST_TRIES },
  precomputed: "lesson-seed",
  medal: STONE_GARDEN.id,
  runs: [
    { id: "a", label: "Robot A", settings: {}, sampleBudget: STONE_GARDEN.sampleBudget, ...precomputedFallback(LESSON_DATA, { slug: SLUG, scenario: STONE_GARDEN.level, seed: SEED }, "a", "ppo", SEED) },
    { id: "b", label: "Robot B", settings: null, sampleBudget: STONE_GARDEN.sampleBudget },
    { id: "control", label: "Tuned", settings: STONE_GARDEN.tuned, sampleBudget: STONE_GARDEN.sampleBudget, benchmarkOnly: true },
  ],
  summaryRuns: [{ run: "a", metric: "frozenTest" }, { run: "b", metric: "frozenTest" }],
  steps: [
    { kind: "goal", text: () => "Everything you learned is unlocked. Win a medal on Stone garden within 100,000 steps." },
    { kind: "run", run: "a", text: "Robot A trains with the defaults, the settings the lab starts with." },
    { kind: "test", text: () => `The medal test: ${TEST_TRIES} tries from new starts, without learning and without exploring. ${thresholds()}` },
    {
      kind: "explain",
      text: () => [
        "Robot A trained with the lab's defaults; the medal grades its test, new starts with no learning and no exploring, not its training success.",
        "After robot A's result you plan your own run, with every control the lessons taught: learning rate, exploration, reward, γ, algorithm and seed.",
        "Each lesson showed what its control does, and a change can hurt as well as help.",
        "One run can also be luck: compare settings over several seeds before you trust a win.",
      ].join(" "),
    },
    {
      kind: "verdict",
      verdict: (context) => {
        const a = runMedal(context.results.a);
        if (!a) return { correct: null, text: "" };
        const gold = a.medal === "gold" ? "" : ` Gold needs ${STONE_GARDEN.thresholds.gold} %.`;
        return { correct: null, text: `${percent(a.test)} with the defaults: ${medalText(a.medal)}.${gold}` };
      },
    },
    {
      kind: "predict",
      id: PREDICTION,
      plan: true,
      text: () => "Which setting will you change first, and why?",
      choices: [
        { id: "learning-rate", label: "Learning rate" },
        { id: "exploration", label: "Exploration" },
        { id: "reward", label: "Reward" },
        { id: "discount", label: "Discount factor γ" },
        { id: "algorithm", label: "Algorithm" },
        { id: "seed", label: "Seed" },
      ],
    },
    { kind: "change", text: () => "Set what you think helps. Every control from the lessons is here." },
    { kind: "run", run: "b", text: "Robot B trains with your settings, same 100,000 steps." },
    { kind: "test", text: () => "Robot B takes the same medal test. Robot A drives it again and scores the same: it does not learn during a test." },
    {
      kind: "explain",
      text: (context) => {
        // One run per robot, maybe on different seeds: say which test is higher, never why.
        const a = runMedal(context.results.a);
        const b = runMedal(context.results.b);
        const change = a && b ? clearChange(a.test, b.test) : "same";
        return [
          "Robot B took the same test as robot A: the same new starts, without learning and without exploring.",
          change === "up"
            ? `Its test came out clearly higher than robot A's, ${CLEAR_CHANGE_POINTS} points or more.`
            : change === "down"
              ? `Its test came out clearly lower than robot A's, ${CLEAR_CHANGE_POINTS} points or more.`
              : `The two tests are less than ${CLEAR_CHANGE_POINTS} points apart.`,
          "One run per robot can mislead: try both settings on other seeds before you trust a difference.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      prediction: PREDICTION,
      verdict: (context) => {
        const a = runMedal(context.results.a);
        const b = runMedal(context.results.b);
        if (!a || !b) return { correct: null, text: "" };
        const next = b.medal === "gold" ? "That is gold." : "Change one setting at a time, and try again here or in the lab.";
        return { correct: null, text: `Robot B: ${percent(b.test)}, ${medalText(b.medal)}. Robot A had ${percent(a.test)}. ${next}` };
      },
    },
  ],
  done: `You graduated. The lab has every setting, ${COUNT_WORDS[MEDAL_CHALLENGES.length]} challenges with medals, and your best runs.`,
  shareText: (context) => {
    const best = bestMedal(context);
    const won = best?.medal ? `won ${medalText(best.medal)} on Stone garden` : "took the Stone garden medal test";
    return `${context.name} ${won} in Lesson 10${best ? `: ${percent(best.test)} in the medal test` : ""}.`;
  },
  claims: [
    { text: "Verdict 1: the defaults miss gold", holds: ({ a }) => measuredMedal(a) !== "gold" },
    { text: "Goal: gold is reachable within 100,000 steps with settings from the lessons (benchmark-only tuned run)", holds: ({ control }) => measuredMedal(control) === "gold" },
  ],
};
