import { DETOUR_FLOOR } from "../detour-floor.ts";
import { clearChange, percent, successPoints, type LessonCopyContext, type LessonDefinition } from "../lesson.ts";

// Every claim below is measured: scripts/course-benchmark.ts discount-factor, see
// experiments/course/discount-factor/README.md. Re-measure before changing a number.
export const FAR_SIGHTED = 0.99;
export const SHORT_SIGHTED = 0.8;
const OPEN_MAT_SAMPLES = 40_000;
const OPEN_MAT_PREDICTION = "open-mat";
const DETOUR_PREDICTION = "detour";
// Part 2 keeps part 1's budget, reward and settings; only the floor differs (#45).
const DETOUR_SAMPLES = OPEN_MAT_SAMPLES;
/** The issue's gate for part 2 (#45): the far-sighted run at least this often round the wall… */
const DETOUR_FAR_POINTS = 50;
/** …and the short-sighted one at most this often. */
const DETOUR_SHORT_POINTS = 10;

export type DiscountOutcome = "far" | "short" | "same";

/** Grades a prediction on a far-sighted run (γ 0.99) against the other one with a fixed threshold. */
export function discountOutcome(farSighted: number, other: number): DiscountOutcome {
  return ({ up: "short", same: "same", down: "far" } as const)[clearChange(farSighted, other)];
}

function openMatRuns(context: LessonCopyContext) {
  const a = context.results.a;
  const b = context.results.b;
  return a && b ? { a, b } : null;
}

/** Part 2's gate on measured success rates; the verdict's "only" rests on it. */
export function detourSeparates(farSighted: number, shortSighted: number) {
  return successPoints(farSighted) >= DETOUR_FAR_POINTS && successPoints(shortSighted) <= DETOUR_SHORT_POINTS;
}

export const discountFactorLesson: LessonDefinition = {
  slug: "discount-factor",
  number: 5,
  title: "How far ahead",
  concept: "Discount factor",
  minutes: 6,
  scenario: 1,
  robot: "turtlebot3",
  seed: 1337,
  settings: { algorithmId: "ppo" },
  control: {
    kind: "slider",
    parameter: "discountFactor",
    label: "Discount factor γ",
    stops: [0.8, 0.9, 0.95, 0.99],
    suggested: SHORT_SIGHTED,
  },
  meter: null,
  chart: "success",
  trailFan: false,
  horizonRing: true,
  runs: [
    { id: "a", label: "Run A", settings: { discountFactor: FAR_SIGHTED }, sampleBudget: OPEN_MAT_SAMPLES },
    { id: "b", label: "Run B", settings: null, sampleBudget: OPEN_MAT_SAMPLES },
    { id: "c", label: "Run C", settings: { discountFactor: FAR_SIGHTED }, level: DETOUR_FLOOR, sampleBudget: DETOUR_SAMPLES },
    { id: "d", label: "Run D", settings: { discountFactor: SHORT_SIGHTED }, level: DETOUR_FLOOR, sampleBudget: DETOUR_SAMPLES },
  ],
  summaryRuns: ["a", "b"],
  steps: [
    { kind: "goal", text: ({ name }) => `The discount factor γ (gamma) sets how far ahead ${name} counts its points: a point one step later counts γ times as much as a point now. At 0.99 it looks about 8 seconds ahead, at 0.8 less than half a second.` },
    {
      kind: "predict",
      id: OPEN_MAT_PREDICTION,
      text: () => "On the open mat, which robot learns faster?",
      choices: [
        { id: "far", label: "Far-sighted, γ 0.99" },
        { id: "short", label: "Short-sighted, γ 0.8" },
        { id: "same", label: "No difference" },
      ],
    },
    { kind: "run", run: "a", text: "The dashed ring shows how far it can drive in the time it looks ahead." },
    // 1/(1 − 0.8) steps at full speed is 9 cm, inside the TurtleBot 3's 21 cm body.
    { kind: "change", text: () => `Turn γ down to ${SHORT_SIGHTED}. The ring shrinks inside the robot: it now looks less than its own size ahead.` },
    { kind: "run", run: "b", text: null },
    {
      kind: "explain",
      text: (context) => {
        // Run B takes the learner's γ: the numbers are the ones of the ring they saw, and the last
        // sentence says what the verdict after it says.
        const pair = openMatRuns(context);
        const short = Number(pair?.b.controlValue ?? SHORT_SIGHTED);
        const outcome = pair ? discountOutcome(pair.a.successRate, pair.b.successRate) : "short";
        return [
          `${context.name} learns to collect the most discounted reward, G = r₁ + γ·r₂ + γ²·r₃ + ⋯.`,
          "Points now count in full, later points count less.",
          `At γ ${short} a point 10 steps away still counts ${(short ** 10).toFixed(2)}, at γ ${FAR_SIGHTED} it counts ${(FAR_SIGHTED ** 10).toFixed(2)}.`,
          "How far ahead points still count is its horizon, which the ring on the floor shows.",
          outcome === "short"
            ? "On the open mat every step closer earns points at once, so the best plan needs no long horizon."
            : outcome === "far"
              ? "On the open mat every step closer earns points at once. This time the long horizon still learned more."
              : "On the open mat every step closer earns points at once, so both horizons can find the way.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      prediction: OPEN_MAT_PREDICTION,
      verdict: (context) => {
        const pair = openMatRuns(context);
        if (!pair) return { correct: null, text: "" };
        const outcome = discountOutcome(pair.a.successRate, pair.b.successRate);
        const predicted = pair.b.controlValue === SHORT_SIGHTED;
        // Each number names its γ once the learner picked another value than the prediction's.
        const far = `${percent(pair.a.successRate)}${predicted ? "" : ` at γ ${FAR_SIGHTED}`}`;
        const other = `${percent(pair.b.successRate)}${predicted ? "" : ` at γ ${pair.b.controlValue}`}`;
        const text = outcome === "short"
          ? `Short-sighted wins here, ${other} vs ${far}. On an open floor, getting closer every step is already the best plan, so looking far ahead gains nothing and costs learning time.`
          : outcome === "far"
            ? `Far-sighted wins this time, ${far} vs ${other}.`
            : `No clear difference this time, ${other} vs ${far}.`;
        return { correct: predicted ? context.predictions[OPEN_MAT_PREDICTION] === outcome : null, text };
      },
    },
    {
      kind: "goal",
      text: ({ name }) => `Now a short wall stands between ${name} and the goal. The straight line ends in it; the way round gets closer more slowly at first.`,
    },
    {
      kind: "predict",
      id: DETOUR_PREDICTION,
      text: () => "Behind the wall, which robot reaches the goal?",
      choices: [
        { id: "far", label: "Far-sighted, γ 0.99" },
        { id: "short", label: "Short-sighted, γ 0.8" },
        // Not "Both": "same" is also right when neither gets round the wall.
        { id: "same", label: "No difference" },
      ],
    },
    { kind: "run", run: "c", text: `γ ${FAR_SIGHTED} again: the ring reaches past the wall.` },
    { kind: "change", text: () => `Now γ ${SHORT_SIGHTED} on the same floor.` },
    { kind: "run", run: "d", text: null },
    {
      kind: "explain",
      text: (context) => {
        // The last sentence says what the verdict after it says.
        const c = context.results.c;
        const d = context.results.d;
        const outcome = c && d ? discountOutcome(c.successRate, d.successRate) : "far";
        const separates = c && d ? detourSeparates(c.successRate, d.successRate) : true;
        return [
          "The straight line earns points at once, then ends at the wall with a crash.",
          "The way round earns less at first, and its points come later, behind the wall.",
          `At γ ${SHORT_SIGHTED} a point 10 steps away counts only ${(SHORT_SIGHTED ** 10).toFixed(2)}, at γ ${FAR_SIGHTED} it still counts ${(FAR_SIGHTED ** 10).toFixed(2)}.`,
          outcome === "far"
            ? separates
              ? "So the points behind the wall weigh far more for the far-sighted robot, and only it reached the goal often."
              : "That favours the far-sighted robot, and this time it did better."
            : outcome === "short"
              ? "That favours the far-sighted robot, yet this time the short-sighted one did better."
              : "That favours the far-sighted robot, but this time both did about the same.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      prediction: DETOUR_PREDICTION,
      verdict: (context) => {
        const c = context.results.c;
        const d = context.results.d;
        if (!c || !d) return { correct: null, text: "" };
        const outcome = discountOutcome(c.successRate, d.successRate);
        const text = outcome === "far"
          ? detourSeparates(c.successRate, d.successRate)
            ? `Far-sighted gets round the wall, ${percent(c.successRate)} vs ${percent(d.successRate)}.`
            : `Far-sighted does better here, ${percent(c.successRate)} vs ${percent(d.successRate)}.`
          : outcome === "short"
            ? `Short-sighted does better this time, ${percent(d.successRate)} vs ${percent(c.successRate)}.`
            : `No clear difference this time, ${percent(c.successRate)} vs ${percent(d.successRate)}.`;
        return { correct: context.predictions[DETOUR_PREDICTION] === outcome, text };
      },
    },
    {
      kind: "check",
      question: () => "On an open floor, which γ would you pick to learn fast?",
      choices: [
        { id: "short", label: "A short horizon, γ 0.8" },
        { id: "longest", label: "The longest, γ 0.999" },
        { id: "same", label: "It makes no difference" },
      ],
      answer: "short",
      feedback: (context) => {
        const pair = openMatRuns(context);
        const measured = pair && pair.b.controlValue === SHORT_SIGHTED && discountOutcome(pair.a.successRate, pair.b.successRate) === "short"
          ? ` You measured it: ${percent(pair.b.successRate)} vs ${percent(pair.a.successRate)}.`
          : "";
        return `When every step closer is already the plan, a short horizon learns faster.${measured}`;
      },
    },
  ],
  done: "γ trades patience against learning speed. Choose it for the path, not by habit.",
  shareText: (context) => {
    const pair = openMatRuns(context);
    const numbers = pair ? `: ${percent(pair.a.successRate)} → ${percent(pair.b.successRate)}` : "";
    return `${context.name} learned how far ahead a robot should look in Lesson 5${numbers}.`;
  },
  claims: [
    { text: "Predict 1, verdict 1, check: short-sighted learns faster on the open mat (γ 0.8 at least 10 points above γ 0.99)", holds: ({ a, b }) => discountOutcome(a.successRate, b.successRate) === "short" },
    { text: "Predict 2, verdict 2: far-sighted gets round the wall (γ 0.99 at least 10 points above γ 0.8)", holds: ({ c, d }) => discountOutcome(c.successRate, d.successRate) === "far" },
    { text: `Verdict 2: only the far-sighted robot takes the way round (γ 0.99 at least ${DETOUR_FAR_POINTS} %, γ 0.8 at most ${DETOUR_SHORT_POINTS} %)`, holds: ({ c, d }) => detourSeparates(c.successRate, d.successRate) },
  ],
};
