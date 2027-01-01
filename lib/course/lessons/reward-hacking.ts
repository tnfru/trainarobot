import { almostNever, clearlyAbove, percent, type LessonCopyContext, type LessonDefinition } from "../lesson.ts";

// Every claim below is measured: scripts/course-benchmark.ts reward-hacking, see
// experiments/course/reward-hacking/README.md. Re-measure before changing a number.
const RUN_SAMPLES = 40_000;
const FIRST_PREDICTION = "sparse";
const SECOND_PREDICTION = "near-pay";

export type NearPayOutcome = "straight" | "never-finish" | "crash";

/** What the near-pay robot did in its last tries: reach the goal, run out of time, or crash. */
export function nearPayOutcome(run: { successRate: number; timeoutShare: number }): NearPayOutcome {
  if (!almostNever(run.successRate)) return "straight";
  return run.timeoutShare >= 0.5 ? "never-finish" : "crash";
}

/** Whether goal-only reward almost never reached the goal: the verdict and the explain screen say the same. */
function sparseFailed(a: { successRate: number }) {
  return almostNever(a.successRate);
}

/** Whether reward for progress clearly beat runs A and B: the explain screen and the verdict say the same. */
function progressLearned(context: LessonCopyContext, c: { successRate: number }) {
  return [context.results.a, context.results.b].every((run) => run && clearlyAbove(c.successRate, run.successRate));
}

function roundedPoints(value: number) {
  return Math.round(value).toLocaleString("en-US");
}

export const rewardHackingLesson: LessonDefinition = {
  slug: "reward-hacking",
  number: 4,
  title: "You get what you reward",
  concept: "Reward design",
  minutes: 4,
  scenario: 1,
  robot: "turtlebot3",
  seed: 1337,
  settings: { algorithmId: "ppo" },
  control: {
    kind: "cards",
    parameter: "rewardPreset",
    label: "Reward",
    cards: [
      { value: "sparse", label: "Reward only at the goal", detail: "+18 at the goal, −12 for a crash, −2 when time runs out." },
      { value: "near-pay", label: "Reward for being near", detail: "Up to +1 every moment, more the nearer it is. Same goal, crash and time-out points." },
      { value: "product", label: "Reward for progress", detail: "+90 per metre closer, −90 per metre away, tiny costs per step and turn. Same goal, crash and time-out points." },
    ],
    suggested: "product",
  },
  meter: null,
  chart: "success-reward",
  trailFan: false,
  runs: [
    { id: "a", label: "Run A", settings: { rewardPreset: "sparse" }, sampleBudget: RUN_SAMPLES },
    { id: "b", label: "Run B", settings: { rewardPreset: "near-pay" }, sampleBudget: RUN_SAMPLES },
    { id: "c", label: "Run C", settings: { rewardPreset: "product" }, sampleBudget: RUN_SAMPLES },
  ],
  summaryRuns: ["a", "c"],
  steps: [
    { kind: "goal", text: ({ name }) => `You are the boss now: you decide what earns points. First, give ${name} points only when it reaches the goal.` },
    {
      kind: "predict",
      id: FIRST_PREDICTION,
      text: () => "With reward only at the goal, after 40,000 steps it will…",
      choices: [
        { id: "learn", label: "Learn the way" },
        { id: "never", label: "Almost never reach it" },
        { id: "faster", label: "Learn faster than before" },
      ],
    },
    { kind: "run", run: "a", text: "The chart shows success and the points per try." },
    {
      kind: "explain",
      text: (context) => {
        // Says what the verdict after it says: a lucky run is not told it almost never reaches the goal.
        const a = context.results.a;
        return [
          "An update can only favour moves that earned more than others.",
          "With points only at the goal, a missed try earns nothing for getting closer.",
          "It only loses points for a crash or when time runs out.",
          a === undefined || sparseFailed(a)
            ? "Random driving rarely reaches the goal, so the points say almost nothing about which way leads there."
            : "This time a few tries reached the goal, and the updates favoured the moves that led there.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      prediction: FIRST_PREDICTION,
      verdict: (context) => {
        const a = context.results.a;
        if (!a) return { correct: null, text: "" };
        const never = sparseFailed(a);
        const text = never
          ? `${percent(a.successRate)}. Random driving almost never hits the goal, so there is almost nothing to learn from.`
          : `${percent(a.successRate)}. A few lucky goals were enough to learn from this time.`;
        return { correct: context.predictions[FIRST_PREDICTION] === (never ? "never" : "learn"), text };
      },
    },
    { kind: "change", text: () => "Help it: give points every moment, more the nearer it is to the goal." },
    {
      kind: "predict",
      id: SECOND_PREDICTION,
      text: () => "What will it learn now?",
      choices: [
        { id: "straight", label: "Drive straight to the goal" },
        { id: "never-finish", label: "Never finish, keep driving until time runs out" },
        { id: "crash", label: "Crash on purpose" },
      ],
    },
    { kind: "run", run: "b", text: "Watch both lines: points per try and success." },
    {
      kind: "explain",
      text: (context) => {
        // The goal robot of the benchmark earns more under near-pay than run B: say what near-pay
        // pays for, never that hanging around pays more than finishing.
        const outcome = context.results.b ? nearPayOutcome(context.results.b) : "never-finish";
        return [
          "Reward for being near gives points for every moment, near or far, more the nearer it is.",
          "So points per try can rise without a single goal reached.",
          outcome === "never-finish"
            ? "At least half of its last tries ended when time ran out, not at the goal."
            : outcome === "crash"
              ? "Many of its last tries still ended at a wall."
              : "This time some of its last tries reached the goal anyway.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      prediction: SECOND_PREDICTION,
      verdict: (context) => {
        const b = context.results.b;
        if (!b) return { correct: null, text: "" };
        const outcome = nearPayOutcome(b);
        const rose = b.meanReward > b.firstReward;
        const pay = rose
          ? `Points per try went up from ${roundedPoints(b.firstReward)} to ${roundedPoints(b.meanReward)}, success stayed at ${percent(b.successRate)}.`
          : `Success stayed at ${percent(b.successRate)}.`;
        const why = outcome === "never-finish"
          ? `${context.name} never needs to finish: it drives around until time runs out.`
          : outcome === "crash"
            ? "Many tries still ended at a wall."
            : "This time it found the goal anyway.";
        return { correct: context.predictions[SECOND_PREDICTION] === outcome, text: `${pay} ${why}` };
      },
    },
    { kind: "change", text: () => "Reward progress instead: points for every centimetre closer, taken back when it drives away." },
    { kind: "run", run: "c", text: null },
    {
      kind: "explain",
      text: (context) => {
        const c = context.results.c;
        const learned = c === undefined || progressLearned(context, c);
        return [
          "Reward for progress gives points for every centimetre closer and takes them back for every centimetre away.",
          "Unlike reward only at the goal, a try that misses still shows which moves brought it closer.",
          "Unlike reward for being near, a longer try earns nothing by itself: time costs a little, and only progress and the goal earn points.",
          learned
            ? "So the points now lead to the goal, and the updates follow them."
            : "The points lead to the goal, but this time 40,000 steps were not enough to follow them.",
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      verdict: (context) => {
        const c = context.results.c;
        if (!c) return { correct: null, text: "" };
        const learned = progressLearned(context, c);
        return {
          correct: null,
          text: learned
            ? `${percent(c.successRate)}. Same robot, different reward.`
            : `${percent(c.successRate)}. Same robot, different reward, but 40,000 steps were not enough this time.`,
        };
      },
    },
    {
      kind: "check",
      question: ({ name }) => `Why can't ${name} collect endless “reward for progress” by driving back and forth?`,
      choices: [
        { id: "takes-back", label: "Driving away takes back the points coming closer earned" },
        { id: "tired", label: "It gets tired" },
        { id: "walls", label: "The walls stop it" },
      ],
      answer: "takes-back",
      feedback: () => "Points that depend only on where it was and where it is now add up to zero over any loop. Reward built from a score for each spot (here the distance to the goal) is called potential-based shaping.",
    },
  ],
  done: "The robot optimises what you reward, not what you meant.",
  shareText: (context) => {
    const a = context.results.a;
    const c = context.results.c;
    const numbers = a && c ? `: ${percent(a.successRate)} → ${percent(c.successRate)}` : "";
    return `${context.name} learned that a robot does what you reward in Lesson 4${numbers}.`;
  },
  claims: [
    { text: "Predict 1, verdict 1: reward only at the goal almost never reaches it (A below 10 %)", holds: ({ a }) => almostNever(a.successRate) },
    { text: "Predict 2: near-pay never finishes and runs out the clock (B below 10 %, at least half of its last tries time out)", holds: ({ b }) => nearPayOutcome(b) === "never-finish" },
    { text: "Verdict 2: points per try go up during run B (last 100 tries above the first 100)", holds: ({ b }) => b.meanReward > b.firstReward },
    { text: "Verdict 2: near-pay does not crash on purpose (B ends more tries at the time limit than at a wall)", holds: ({ b }) => b.timeoutShare > 1 - b.timeoutShare - b.successRate },
    { text: "Verdict 3: reward for progress learns (C at least 10 points above A and B)", holds: ({ a, b, c }) => clearlyAbove(c.successRate, a.successRate) && clearlyAbove(c.successRate, b.successRate) },
  ],
};
