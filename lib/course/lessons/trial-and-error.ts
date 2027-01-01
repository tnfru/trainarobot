import { DRIVE_STEP_MS } from "../drive.ts";
import { almostNever, percent, successPoints, type LessonCopyContext, type LessonDefinition } from "../lesson.ts";
import { PPO_ROLLOUT_STEPS } from "./dqn-vs-ppo.ts";

// Every claim below is measured: scripts/course-benchmark.ts trial-and-error, see
// experiments/course/trial-and-error/README.md. Re-measure before changing a number.
const RUN_SAMPLES = 40_000;
/** From this many points of success on, the robot reaches the goal almost every time. */
export const TRIAL_ALMOST_ALWAYS_POINTS = 80;

export type TrialOutcome = "never" | "sometimes" | "always";

/** Grades the prediction on the learner's own run: below 10 points almost never, from 80 almost every time. */
export function trialOutcome(successRate: number): TrialOutcome {
  if (almostNever(successRate)) return "never";
  return successPoints(successRate) < TRIAL_ALMOST_ALWAYS_POINTS ? "sometimes" : "always";
}

const PREDICTION = "practice";

const run = (context: LessonCopyContext) => context.results.a ?? null;

export const trialAndErrorLesson: LessonDefinition = {
  slug: "trial-and-error",
  number: 1,
  title: "Trial and error",
  concept: "Reward and the learning loop",
  minutes: 3,
  scenario: 1,
  robot: "turtlebot3",
  seed: 1337,
  // Product defaults: the reward the learner drives with is the reward the robot trains with.
  settings: { algorithmId: "ppo" },
  control: null,
  meter: null,
  chart: "success",
  trailFan: false,
  runs: [{ id: "a", label: "Run", settings: {}, sampleBudget: RUN_SAMPLES }],
  summaryRuns: ["a"],
  steps: [
    { kind: "goal", text: () => "Drive the robot to the goal. You only see what it sees: laser distances and an arrow to the goal." },
    { kind: "drive", after: "That number is your reward: points for getting closer, a penalty for crashing. The robot gets the same points and nothing else." },
    { kind: "name", prompt: "Give your robot a name." },
    {
      kind: "predict",
      id: PREDICTION,
      text: ({ name }) => `${name} has never driven. It practises for 40,000 steps, one move every ${DRIVE_STEP_MS / 1000} s. After that, it reaches the goal…`,
      choices: [
        { id: "never", label: "almost never" },
        { id: "sometimes", label: "sometimes" },
        { id: "always", label: "almost every time" },
      ],
    },
    {
      kind: "run",
      run: "a",
      text: "Every try ends at the goal, at a wall, or when time runs out.",
      firstGoal: (tryNumber) => `First goal! Try ${tryNumber}.`,
    },
    {
      kind: "explain",
      text: ({ name }) => [
        `What you just watched is reinforcement learning. ${name} is the agent, the one that acts and learns from what happens; it started out driving at random.`,
        "Each try, called an episode, ended at the goal, at a wall or when time ran out, and every step earned points: its reward.",
        "Its policy is a small neural network that turns what it senses into a move.",
        `Every ${PPO_ROLLOUT_STEPS} steps it made an update: it nudged the policy toward the moves that had earned more reward.`,
      ].join(" "),
    },
    {
      kind: "verdict",
      prediction: PREDICTION,
      verdict: (context) => {
        const a = run(context);
        if (!a) return { correct: null, text: "" };
        const outcome = trialOutcome(a.successRate);
        const numbers = `It reached the goal in ${percent(a.successRate)} of its last 100 tries.`;
        const why = outcome === "never"
          ? "Nobody showed it the way, and 40,000 steps were not enough to find the goal."
          : "Nobody showed it the way: it kept what earned points.";
        return { correct: context.predictions[PREDICTION] === outcome, text: `${numbers} ${why}` };
      },
    },
    {
      kind: "check",
      question: ({ name }) => `Where did ${name}'s driving come from?`,
      choices: [
        { id: "programmed", label: "We programmed the route" },
        { id: "kept", label: "It tried actions and kept what earned points" },
        { id: "copied", label: "It copied your drive" },
      ],
      answer: "kept",
      feedback: () => "It never saw your drive. It learned from its own reward, try after try.",
    },
  ],
  done: "Observe, act, get reward, and shift the driving toward more reward. That loop is reinforcement learning.",
  shareText: (context) => {
    const a = run(context);
    const numbers = a ? `: it reached the goal in ${percent(a.successRate)} of its last 100 tries` : "";
    return `${context.name} learned to drive by trial and error in Lesson 1${numbers}.`;
  },
  claims: [
    { text: "Predict: after 40,000 steps it reaches the goal sometimes (10 to 79 % of the last 100 tries)", holds: ({ a }) => trialOutcome(a.successRate) === "sometimes" },
    { text: "Verdict: it kept what earned points (at least 10 % of the last 100 tries)", holds: ({ a }) => trialOutcome(a.successRate) !== "never" },
    { text: "Run: the event \"First goal! Try {n}.\" shows during the run", holds: ({ a }) => a.firstGoalTry !== null },
  ],
};
