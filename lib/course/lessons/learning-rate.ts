import { clearChange, percent, type LessonCopyContext, type LessonDefinition } from "../lesson.ts";
import { updateSizeZone } from "../update-meter.ts";

// Every claim below is measured: scripts/course-benchmark.ts learning-rate, see
// experiments/course/learning-rate/README.md. Re-measure before changing a number.
export const LEARNING_RATE_START = 0.00005;
export const LEARNING_RATE_SUGGESTED = 0.001;
export const LEARNING_RATE_TOO_BIG = 0.02;
const RUN_SAMPLES = 40_000;

export type LearningRateOutcome = "faster" | "same" | "stop";

/** Grades the prediction on the learner's own runs A and B with a fixed threshold. */
export function learningRateOutcome(before: number, after: number): LearningRateOutcome {
  return ({ up: "faster", same: "same", down: "stop" } as const)[clearChange(before, after)];
}

const PREDICTION = "step-size";

function runs(context: LessonCopyContext) {
  const a = context.results.a;
  const b = context.results.b;
  return a && b ? { a, b } : null;
}

export const learningRateLesson: LessonDefinition = {
  slug: "learning-rate",
  number: 2,
  title: "How big a step",
  concept: "Learning rate",
  minutes: 3,
  scenario: 1,
  robot: "turtlebot3",
  seed: 1337,
  settings: { algorithmId: "ppo" },
  control: {
    kind: "log-slider",
    parameter: "learningRate",
    label: "Learning rate",
    stops: [0.00005, 0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02],
    suggested: LEARNING_RATE_SUGGESTED,
  },
  meter: "update-size",
  chart: "success",
  trailFan: false,
  runs: [
    { id: "a", label: "Run A", settings: { learningRate: LEARNING_RATE_START }, sampleBudget: RUN_SAMPLES },
    { id: "b", label: "Run B", settings: null, sampleBudget: RUN_SAMPLES },
    { id: "c", label: "Run C", settings: { learningRate: LEARNING_RATE_TOO_BIG }, sampleBudget: RUN_SAMPLES },
  ],
  summaryRuns: ["a", "b"],
  steps: [
    { kind: "goal", text: ({ name }) => `After each batch of tries, ${name} changes its driving a little: that is one update. The learning rate sets how big that change is. The first training, Run A, uses a tiny one: ${LEARNING_RATE_START}.` },
    {
      kind: "predict",
      id: PREDICTION,
      text: () => `Make the learning rate 20 times bigger, ${LEARNING_RATE_SUGGESTED}. With the same 40,000 steps, it will…`,
      choices: [
        { id: "faster", label: "learn faster" },
        { id: "same", label: "learn the same" },
        { id: "stop", label: "stop learning" },
      ],
    },
    { kind: "run", run: "a", text: "Every try ends at the goal, at a wall, or when time runs out." },
    { kind: "change", text: () => `Slide the learning rate up to ${LEARNING_RATE_SUGGESTED}, then train again from scratch.` },
    { kind: "run", run: "b", text: null },
    {
      kind: "explain",
      text: () => [
        "An update nudges the network's weights (the numbers that turn sensor readings into a move) toward more reward.",
        "The learning rate scales that nudge.",
        `At ${LEARNING_RATE_START} the 40,000 steps added up to almost no change: the meter shows how much one update changed the driving.`,
        "Bigger steps learn faster, up to a point: one update can also change the driving more than its few tries can back up.",
        "Then the meter shows big changes per update while success stays low: the steps are too big.",
      ].join(" "),
    },
    {
      kind: "verdict",
      prediction: PREDICTION,
      verdict: (context) => {
        const pair = runs(context);
        if (!pair) return { correct: null, text: "" };
        const outcome = learningRateOutcome(pair.a.successRate, pair.b.successRate);
        const predicted = pair.b.controlValue === LEARNING_RATE_SUGGESTED;
        const numbers = predicted
          ? `Same robot, same practice: ${percent(pair.a.successRate)} → ${percent(pair.b.successRate)}.`
          : `Same robot, same practice: ${percent(pair.a.successRate)} → ${percent(pair.b.successRate)} at ${pair.b.controlValue}.`;
        const why = outcome === "faster"
          ? "Bigger steps let each try change its driving more."
          : outcome === "same"
            ? "At this step size, 40,000 steps changed its driving about as much as before."
            : "Steps this big changed its driving more than its tries could support.";
        return { correct: predicted ? context.predictions[PREDICTION] === outcome : null, text: `${numbers} ${why}` };
      },
    },
    {
      kind: "optional",
      run: "c",
      invitation: `Bigger is not always better. Try ${LEARNING_RATE_TOO_BIG}.`,
      available: (context) => context.results.b?.controlValue !== LEARNING_RATE_TOO_BIG,
      after: (context) => {
        const b = context.results.b;
        const c = context.results.c;
        if (!b || !c) return "";
        const ratio = b.meanApproximateKl && c.meanApproximateKl ? c.meanApproximateKl / b.meanApproximateKl : null;
        const result = c.successRate < b.successRate
          ? `${LEARNING_RATE_TOO_BIG} reached ${percent(c.successRate)}, less than ${percent(b.successRate)} at ${b.controlValue}.`
          : `${LEARNING_RATE_TOO_BIG} reached ${percent(c.successRate)}.`;
        const meter = ratio !== null && ratio >= 2
          ? `The meter shows why: one update changed the driving about ${Math.round(ratio)} times as much, more than its tries could support.`
          : "The meter shows how much one update changed the driving.";
        return `${result} ${meter}`;
      },
    },
    {
      kind: "check",
      question: () => "Each update changes the driving a lot, yet success stays low. What do you try first?",
      choices: [
        { id: "lower", label: "Lower the learning rate" },
        { id: "raise", label: "Raise it" },
        { id: "longer", label: "Train longer" },
      ],
      answer: "lower",
      feedback: () => "Big changes per update that do not raise success are the classic sign of steps that are too big.",
    },
  ],
  done: "The learning rate sets how far one experience moves the robot. Too small is slow, too big is unstable.",
  shareText: (context) => {
    const pair = runs(context);
    const numbers = pair ? `: ${percent(pair.a.successRate)} → ${percent(pair.b.successRate)}` : "";
    return `${context.name} learned how big a learning step should be in Lesson 2${numbers}.`;
  },
  claims: [
    { text: "Predict: 20 times bigger steps learn faster (B at least 10 points above A)", holds: ({ a, b }) => learningRateOutcome(a.successRate, b.successRate) === "faster" },
    { text: "Goal: each update nudges the driving only a little (A on the meter: almost nothing)", holds: ({ a }) => a.meanApproximateKl !== null && updateSizeZone(a.meanApproximateKl) === "small" },
    { text: "Meter: 0.001 changes the driving steadily (B on the meter: steady)", holds: ({ b }) => b.meanApproximateKl !== null && updateSizeZone(b.meanApproximateKl) === "steady" },
    { text: "Run C: bigger is not always better (C below B)", holds: ({ b, c }) => c.successRate < b.successRate },
    { text: "Run C: one update changes the driving far too much (C on the meter: far too much, at least twice B)", holds: ({ b, c }) => (
      c.meanApproximateKl !== null && b.meanApproximateKl !== null
      && updateSizeZone(c.meanApproximateKl) === "large" && c.meanApproximateKl >= 2 * b.meanApproximateKl
    ) },
  ],
};
