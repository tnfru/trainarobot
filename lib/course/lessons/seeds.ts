import { LESSON_DATA } from "../lesson-data/seeds.ts";
import { clearlyAbove, percent, type LessonCopyContext, type LessonDefinition, type MeasuredRuns } from "../lesson.ts";
import { seedBand, type SeedCurve } from "../seed-band.ts";

// Every claim below is measured: scripts/course-benchmark.ts seeds, see
// experiments/course/seeds/README.md. Re-measure before changing a number.
const LESSON_SEED = 1337;
const RUN_SAMPLES = 40_000;
const PREDICTION = "within-ten";
/** The seeds the learner can pick; with the lesson seed they are the course's five. */
export const OTHER_SEEDS = [17, 29, 47, 101] as const;
/** Five runs that land at least this many points apart are a spread worth showing. */
export const MIN_SPREAD_POINTS = 20;

export type SeedOutcome = "yes" | "no";

/** Grades "will the new run land within 10 points of yours?" on the learner's two runs. */
export function seedOutcome(lessonSeedRate: number, otherRate: number): SeedOutcome {
  return clearlyAbove(lessonSeedRate, otherRate) || clearlyAbove(otherRate, lessonSeedRate) ? "no" : "yes";
}

/** Run B on every course seed, as the benchmark measured it: the band under the learner's runs. */
function seedCurves(): SeedCurve[] {
  return Object.entries(LESSON_DATA.runs.b ?? {}).map(([seed, { progress }]) => ({ seed: Number(seed), successRate: progress.successRate, points: progress.points }));
}

const CURVES = seedCurves();

function pair(context: LessonCopyContext) {
  const a = context.results.a;
  const b = context.results.b;
  return a && b ? { a, b } : null;
}

const spreadPoints = (rates: readonly number[]) => Math.round(Math.max(...rates) * 100) - Math.round(Math.min(...rates) * 100);

export const seedsLesson: LessonDefinition = {
  slug: "seeds",
  number: 8,
  title: "One run lies",
  concept: "Seeds and fair comparison",
  minutes: 4,
  scenario: 1,
  robot: "turtlebot3",
  seed: LESSON_SEED,
  settings: { algorithmId: "ppo" },
  control: {
    kind: "cards",
    parameter: "seed",
    label: "Seed",
    cards: OTHER_SEEDS.map((seed) => ({ value: seed, label: `Seed ${seed}` })),
    suggested: OTHER_SEEDS[0],
  },
  meter: null,
  chart: "success",
  seedBand: CURVES,
  trailFan: false,
  precomputed: "every-seed",
  runs: [
    { id: "a", label: "Run A", settings: {}, seed: LESSON_SEED, sampleBudget: RUN_SAMPLES },
    { id: "b", label: "Run B", settings: null, sampleBudget: RUN_SAMPLES },
  ],
  summaryRuns: ["a", "b"],
  steps: [
    { kind: "goal", text: ({ name }) => `Training rolls dice: where ${name} starts and which moves it tries. A seed fixes the dice.` },
    {
      kind: "predict",
      id: PREDICTION,
      text: () => "Run A repeats Lesson 1 on seed 1337. Same settings, new seed: will Run B's success land within 10 percentage points of it?",
      choices: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
    },
    { kind: "run", run: "a", text: "Same settings and seed as Lesson 1, so the same dice: it trains exactly as it did there." },
    { kind: "change", text: () => "Pick a new seed. Nothing else changes." },
    { kind: "run", run: "b", text: null },
    {
      kind: "explain",
      text: ({ name }) => [
        `A new seed gives ${name} other starts and other random moves, so it collects other experience and its updates take another path.`,
        "Early luck carries on: a few lucky goals make the moves that led there more likely, and those moves find more goals.",
        "So two runs with the same settings can end far apart.",
        "One run cannot tell you whether a setting is good or the dice were.",
      ].join(" "),
    },
    {
      kind: "verdict",
      prediction: PREDICTION,
      verdict: (context) => {
        const runs = pair(context);
        if (!runs) return { correct: null, text: "" };
        return {
          correct: context.predictions[PREDICTION] === seedOutcome(runs.a.successRate, runs.b.successRate),
          text: `Seed ${runs.b.controlValue}: ${percent(runs.b.successRate)} against ${percent(runs.a.successRate)} on seed ${LESSON_SEED}. Nothing changed but the dice.`,
        };
      },
    },
    {
      kind: "band",
      text: () => {
        const band = seedBand(CURVES, RUN_SAMPLES);
        return `All five seeds, trained ahead of time with the same settings: from ${percent(band.minimum)} to ${percent(band.maximum)}. The median of five, ${percent(band.medianFinal)}, is a fairer summary than any single run.`;
      },
    },
    {
      kind: "check",
      question: () => "A friend tried learning rate 0.001 once and it beat 0.0005. Your advice?",
      choices: [
        { id: "switch", label: "Switch now" },
        { id: "seeds", label: "Run both on several seeds first" },
        { id: "lower", label: "Lower is always safer" },
      ],
      answer: "seeds",
      feedback: () => {
        const band = seedBand(CURVES, RUN_SAMPLES);
        return `Same settings landed anywhere from ${percent(band.minimum)} to ${percent(band.maximum)} on five seeds. One run cannot tell a better setting from better dice.`;
      },
    },
  ],
  done: "Compare at the same number of steps and on many seeds. One run is an anecdote.",
  shareText: (context) => {
    const runs = pair(context);
    const numbers = runs ? `: seed ${LESSON_SEED} ${percent(runs.a.successRate)}, seed ${runs.b.controlValue} ${percent(runs.b.successRate)}` : "";
    return `${context.name} learned why one training run lies in Lesson 8${numbers}.`;
  },
  claims: [
    {
      text: `Predict, verdict: every other course seed lands at least 10 points away from seed ${LESSON_SEED}, so "No" holds whichever seed the learner picks`,
      holdsAcrossSeeds: (bySeed: Readonly<Record<number, MeasuredRuns>>) => OTHER_SEEDS.every((seed) => bySeed[seed] && seedOutcome(bySeed[LESSON_SEED].b.successRate, bySeed[seed].b.successRate) === "no"),
    },
    {
      text: `Band: the five seeds land at least ${MIN_SPREAD_POINTS} points apart`,
      holdsAcrossSeeds: (bySeed: Readonly<Record<number, MeasuredRuns>>) => spreadPoints(Object.values(bySeed).map((runs) => runs.b.successRate)) >= MIN_SPREAD_POINTS,
    },
  ],
};
