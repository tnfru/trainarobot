import { almostNever, clearlyAbove, percent, type LessonCopyContext, type LessonDefinition, type LessonRunResult } from "../lesson.ts";

// Every claim below is measured: scripts/course-benchmark.ts exploration, see
// experiments/course/exploration/README.md. Re-measure before changing a number.
export const EXPLORATION_START = 0.05;
export const EXPLORATION_SUGGESTED = 0.7;
const RUN_SAMPLES = 60_000;
/** PPO's clip moves the mean action by about clip·σ per update: the widest clip, no target-KL stop. */
const WIDEST_CLIP = 0.4;
const PREDICTION = "tiny-wobble";

export type ExplorationOutcome = "slower" | "no" | "faster";

/** Grades the prediction about σ 0.05 on the learner's runs with fixed thresholds. */
export function explorationOutcome(before: number, after: number): ExplorationOutcome {
  if (almostNever(before)) return "no";
  return before >= after ? "faster" : "slower";
}

function sigma(value: number) {
  return value.toFixed(2);
}

/** Whether run B's wider tries found clearly more that works than run A: the verdict and the explain screen say the same. */
function foundMore(pair: { a: LessonRunResult; b: LessonRunResult }) {
  return clearlyAbove(pair.b.successRate, pair.a.successRate);
}

function runs(context: LessonCopyContext) {
  const a = context.results.a;
  const b = context.results.b;
  return a && b ? { a, b } : null;
}

export const explorationLesson: LessonDefinition = {
  slug: "exploration",
  number: 3,
  title: "Try something new",
  concept: "Exploration",
  minutes: 4,
  scenario: 2,
  robot: "turtlebot3",
  seed: 1337,
  settings: { algorithmId: "ppo" },
  control: {
    kind: "slider",
    parameter: "exploration",
    label: "Exploration σ",
    stops: [0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 1],
    suggested: EXPLORATION_SUGGESTED,
  },
  meter: null,
  chart: "success",
  trailFan: true,
  runs: [
    { id: "a", label: "Run A", settings: { exploration: EXPLORATION_START }, sampleBudget: RUN_SAMPLES },
    { id: "b", label: "Run B", settings: null, sampleBudget: RUN_SAMPLES },
    // Separates "no exploration" from "tiny clipped policy steps" (vision §3, mechanism).
    { id: "control", label: "Control", settings: { exploration: EXPLORATION_START, ppoClipRange: WIDEST_CLIP, ppoTargetKl: 0 }, sampleBudget: RUN_SAMPLES, benchmarkOnly: true },
  ],
  summaryRuns: ["a", "b"],
  steps: [
    {
      kind: "goal",
      text: ({ name }) => `Exploration means trying moves other than the best one known so far. PPO, the learning method ${name} has used since Lesson 1 (Lesson 7 shows how it learns), adds random noise to every move, and σ (sigma) is the spread of that noise. At σ ${EXPLORATION_START}, ${name} almost never tries anything new: it repeats its best guess with a tiny wobble.`,
    },
    {
      kind: "predict",
      id: PREDICTION,
      text: () => "With almost no wobble, will it learn to reach the goal?",
      choices: [
        { id: "slower", label: "Yes, just slower" },
        { id: "no", label: "No, it keeps repeating the same mistakes" },
        { id: "faster", label: "It learns faster" },
      ],
    },
    { kind: "run", run: "a", text: "Watch the trails: every try drives smooth, steady curves, with almost no wobble." },
    { kind: "change", text: () => `Turn exploration up to ${EXPLORATION_SUGGESTED}. It will try wider moves around its best guess.` },
    { kind: "run", run: "b", text: "Watch the trails wobble: each try tests slightly different moves." },
    {
      kind: "explain",
      text: (context) => {
        const pair = runs(context);
        // Run B takes the learner's σ: the screen talks about the run they saw.
        const wider = pair ? Number(pair.b.controlValue) : EXPLORATION_SUGGESTED;
        const found = pair === null || foundMore(pair);
        return [
          "A robot only learns that a move earns more once it has tried that move.",
          `At σ ${EXPLORATION_START} the tries all drive nearly the same path, so the same mistakes come back and better moves are rarely found.`,
          found
            ? `At σ ${wider} the trails spread out: some tries stumbled on moves that earn more, and the updates made those moves more likely.`
            : `At σ ${wider} the tries varied more, but in 60,000 steps they did not find enough that works.`,
          "Once it drives well, the noise mostly costs points: then it should exploit, which means use the moves it knows. PPO adjusts σ itself while it trains, so the noise can shrink as it gets better.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      prediction: PREDICTION,
      verdict: (context) => {
        const pair = runs(context);
        if (!pair) return { correct: null, text: "" };
        const numbers = `${percent(pair.a.successRate)} → ${percent(pair.b.successRate)}${pair.b.controlValue === EXPLORATION_SUGGESTED ? "" : ` at σ ${pair.b.controlValue}`}.`;
        const why = foundMore(pair)
          ? "A robot that never tries anything new never finds out what works."
          : "This much wobble did not find more that works in 60,000 steps.";
        return { correct: context.predictions[PREDICTION] === explorationOutcome(pair.a.successRate, pair.b.successRate), text: `${numbers} ${why}` };
      },
    },
    {
      kind: "check",
      question: ({ name }) => `${name} already drives well. Should it keep exploring as much as at the start?`,
      choices: [
        { id: "less", label: "Less, so it uses what it knows" },
        { id: "more", label: "More" },
        { id: "maximum", label: "Always the maximum" },
      ],
      answer: "less",
      feedback: (context) => {
        const b = context.results.b;
        const own = b && b.sigmaEnd !== null ? ` PPO adjusts its own wobble during training: yours went from ${sigma(Number(b.controlValue))} to ${sigma(b.sigmaEnd)}.` : "";
        return `Explore early, exploit later.${own}`;
      },
    },
  ],
  done: "No exploration, no discovery.",
  shareText: (context) => {
    const pair = runs(context);
    const numbers = pair ? `: ${percent(pair.a.successRate)} → ${percent(pair.b.successRate)}` : "";
    return `${context.name} learned why a robot has to try new moves in Lesson 3${numbers}.`;
  },
  claims: [
    { text: "Goal: σ 0.05 stays a tiny wobble (A ends below σ 0.06)", holds: ({ a }) => a.sigmaEnd !== null && a.sigmaEnd < 0.06 },
    { text: "Predict: with σ 0.05 it keeps repeating the same mistakes (A below 10 %)", holds: ({ a }) => explorationOutcome(a.successRate, 1) === "no" },
    { text: "Run A: smooth trails (A wobbles less than a third of B)", holds: ({ a, b }) => a.trailWobble < b.trailWobble / 3 },
    { text: "Verdict: σ 0.7 finds what works (B at least 10 points above A)", holds: ({ a, b }) => clearlyAbove(b.successRate, a.successRate) },
    { text: "Verdict, mechanism: σ 0.05 with clip 0.4 and target-KL off still stays below 10 % (it is the exploration, not the tiny steps)", holds: ({ control }) => explorationOutcome(control.successRate, 1) === "no" },
    { text: "Check: PPO narrows its wobble during run B (σ ends below 0.7)", holds: ({ b }) => b.sigmaEnd !== null && b.sigmaEnd < EXPLORATION_SUGGESTED },
  ],
};
