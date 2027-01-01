import { epsilonAtStep } from "../../dqn.ts";
import type { AlgorithmId } from "../../algorithms.ts";
import type { TrainingConfig } from "../../types.ts";
import { LESSON_DATA } from "../lesson-data/dqn-vs-ppo.ts";
import { precomputedFallback } from "../lesson-data.ts";
import { clearChange, clearlyAbove, percent, type LessonCopyContext, type LessonDefinition, type LessonRunId } from "../lesson.ts";
import { courseRunConfig } from "../run-config.ts";

// Every claim below is measured or follows from the config: scripts/course-benchmark.ts
// dqn-vs-ppo, see experiments/course/dqn-vs-ppo/README.md. Re-measure before changing a number.
const SLUG = "dqn-vs-ppo";
const SEED = 1337;
const RUN_SAMPLES = 40_000;
const PREDICTION = "reuse";
const ROBOT = "turtlebot3";
/** Held-out floors for the frozen test: 5 × 10 = 50 tries, none of them a training floor. */
export const DQN_VS_PPO_TEST = { seeds: [9001, 9002, 9003, 9004, 9005], tries: 10 } as const;

/** Run A is Lesson 1's run; run B is the lab's DQN defaults, whose ε starts at 1. */
const PPO_SETTINGS: Partial<TrainingConfig> = { algorithmId: "ppo" };
const DQN_SETTINGS: Partial<TrainingConfig> = { algorithmId: "dqn", exploration: 1 };
const ppo = courseRunConfig(PPO_SETTINGS, ROBOT);
const dqn = courseRunConfig(DQN_SETTINGS, ROBOT);

/** How often each step is learned from: PPO's epochs over its rollout; DQN samples a batch every few steps. */
export const PPO_REUSE = ppo.ppoEpochs;
/** PPO updates after every rollout of this many steps (Lesson 1's run is run A). */
export const PPO_ROLLOUT_STEPS = ppo.ppoRolloutSteps;
export const DQN_REUSE = dqn.dqnBatchSize / dqn.dqnLearnEverySteps;
/** DQN's random-pick chance at the budget. */
export const DQN_EPSILON_AT_BUDGET = epsilonAtStep(RUN_SAMPLES, dqn.exploration, dqn.explorationDecaySteps);
/** The check's try: older than PPO's rollout, younger than DQN's memory. */
const CHECK_STEPS_AGO = 5_000;

export type TestOutcome = "ppo" | "dqn" | "close";

/** Who wins the frozen test: a lead of `CLEAR_CHANGE_POINTS` or more, else no clear winner. */
export function testOutcome(ppoRate: number, dqnRate: number): TestOutcome {
  return ({ up: "dqn", same: "close", down: "ppo" } as const)[clearChange(ppoRate, dqnRate)];
}

/** DQN tests clearly better than it trained: its training success counts its random picks. */
export function randomPicksHid(dqnTraining: number, dqnTest: number) {
  return clearlyAbove(dqnTest, dqnTraining);
}

function fallback(run: LessonRunId, algorithmId: AlgorithmId) {
  return precomputedFallback(LESSON_DATA, { slug: SLUG, scenario: 1, seed: SEED }, run, algorithmId, DQN_VS_PPO_TEST.seeds[0]);
}

function tested(context: LessonCopyContext) {
  const a = context.results.a?.frozenTest;
  const b = context.results.b?.frozenTest;
  const dqnTraining = context.results.b?.successRate;
  return a !== undefined && b !== undefined && dqnTraining !== undefined ? { ppo: a, dqn: b, dqnTraining } : null;
}

/** The verdict after the reuse sentence: who won, and why, as far as the measurement backs it. */
function testText(test: { ppo: number; dqn: number; dqnTraining: number }) {
  const hidden = randomPicksHid(test.dqnTraining, test.dqn) ? ` DQN scored only ${percent(test.dqnTraining)} in training: that number counts its random picks.` : "";
  const outcome = testOutcome(test.ppo, test.dqn);
  if (outcome === "ppo") return `In the test PPO reached ${percent(test.ppo)}, DQN ${percent(test.dqn)}. Reusing memories helps only once they are good: at ${RUN_SAMPLES.toLocaleString("en-US")} steps DQN still picks a random command ${EPSILON_WORDS} of the time.`;
  if (outcome === "dqn") return `In the test DQN reached ${percent(test.dqn)}, PPO ${percent(test.ppo)}. Learning from every step about ${DQN_REUSE} times made the difference.${hidden}`;
  return `In the test DQN reached ${percent(test.dqn)}, PPO ${percent(test.ppo)}: no clear winner.${hidden}`;
}

/** "about a third": ε at 40,000 steps is 0.37. */
const EPSILON_WORDS = "about a third";

export const dqnVsPpoLesson: LessonDefinition = {
  slug: SLUG,
  number: 7,
  title: "Learning from old experience",
  concept: "On-policy vs off-policy",
  minutes: 4,
  scenario: 1,
  robot: ROBOT,
  seed: SEED,
  settings: {},
  control: {
    kind: "cards",
    parameter: "algorithmId",
    label: "Algorithm",
    cards: [
      { value: "ppo", label: "PPO", detail: `Learns from its newest ${PPO_ROLLOUT_STEPS} steps, then throws them away.` },
      { value: "dqn", label: "DQN", detail: `Keeps its last ${dqn.dqnReplayCapacity.toLocaleString("en-US")} steps in a memory.` },
    ],
    suggested: "dqn",
  },
  meter: null,
  chart: "success",
  trailFan: false,
  actionDisplay: true,
  frozenTest: DQN_VS_PPO_TEST,
  precomputed: "lesson-seed",
  runs: [
    { id: "a", label: "Run A", settings: PPO_SETTINGS, sampleBudget: RUN_SAMPLES, ...fallback("a", "ppo") },
    { id: "b", label: "Run B", settings: DQN_SETTINGS, sampleBudget: RUN_SAMPLES, ...fallback("b", "dqn") },
  ],
  summaryRuns: ["a", "b"],
  steps: [
    {
      kind: "goal",
      text: () => `Two learning methods. PPO is on-policy: it learns from its newest ${PPO_ROLLOUT_STEPS} steps, the ones its current policy drove, then throws them away. DQN is off-policy: it keeps its last ${dqn.dqnReplayCapacity.toLocaleString("en-US")} steps in a memory and learns from them again and again, also from steps an older version of itself drove.`,
    },
    {
      kind: "predict",
      id: PREDICTION,
      text: () => `With the same ${RUN_SAMPLES.toLocaleString("en-US")} steps, which one learns from each step more often?`,
      choices: [
        { id: "ppo", label: "PPO" },
        { id: "dqn", label: "DQN" },
        { id: "same", label: "Both the same" },
      ],
    },
    { kind: "run", run: "a", text: "Run A is Lesson 1's robot again: PPO with the same settings. The cone is the spread its moves are drawn from; the rollout bar fills with its newest steps (a rollout, the batch it learns from next) and empties at every update." },
    { kind: "change", text: () => "Switch to DQN. Instead of noise it explores with ε (epsilon), the chance of picking a random command: 1 at the start, smaller as it trains. It keeps every step in its memory." },
    { kind: "run", run: "b", text: "The bars are DQN's scores for each command; it takes the highest. A grey bar marks a random pick (ε)." },
    { kind: "test", text: () => `Now a fair test: both robots drive ${DQN_VS_PPO_TEST.seeds.length * DQN_VS_PPO_TEST.tries} tries with no randomness.` },
    {
      kind: "explain",
      text: () => [
        `PPO may only learn from steps its current policy drove: it goes over them ${PPO_REUSE} times, then throws them away and needs new ones.`,
        `DQN's memory lets it replay each step about ${DQN_REUSE} times.`,
        "Training success counts every try, DQN's random ε picks included. The test turns randomness off for both, so it compares what each robot learned.",
      ].join(" "),
    },
    {
      kind: "verdict",
      prediction: PREDICTION,
      verdict: (context) => {
        const test = tested(context);
        if (!test) return { correct: null, text: "" };
        const reuse = `DQN learned from each step about ${DQN_REUSE} times, PPO ${PPO_REUSE} times.`;
        return { correct: context.predictions[PREDICTION] === "dqn", text: `${reuse} ${testText(test)}` };
      },
    },
    {
      kind: "check",
      question: () => `Which one can learn again from a try it made ${CHECK_STEPS_AGO.toLocaleString("en-US")} steps ago?`,
      choices: [
        { id: "dqn", label: "DQN, from its memory" },
        { id: "ppo", label: "PPO" },
        { id: "neither", label: "Neither" },
      ],
      answer: "dqn",
      feedback: () => `DQN's memory holds its last ${dqn.dqnReplayCapacity.toLocaleString("en-US")} steps. PPO threw that try away at its next update, at most ${PPO_ROLLOUT_STEPS} steps later.`,
    },
  ],
  done: "On-policy learns only from what it just did. Off-policy can also learn from older experience.",
  shareText: (context) => {
    const test = tested(context);
    const numbers = test ? `: PPO ${percent(test.ppo)}, DQN ${percent(test.dqn)} in a fair test` : "";
    return `${context.name} compared on-policy and off-policy learning in Lesson 7${numbers}.`;
  },
  claims: [
    { text: `Goal, predict, verdict: DQN learns from each step about ${DQN_REUSE} times (a batch of ${dqn.dqnBatchSize} every ${dqn.dqnLearnEverySteps} steps), PPO ${PPO_REUSE} times (epochs)`, holds: () => DQN_REUSE === 8 && PPO_REUSE === 2 },
    { text: `Verdict: at 40,000 steps DQN picks at random ${EPSILON_WORDS} of the time (ε ${DQN_EPSILON_AT_BUDGET.toFixed(2)})`, holds: () => Math.abs(DQN_EPSILON_AT_BUDGET - 1 / 3) < 0.05 },
    { text: "Verdict on the lesson seed: no clear winner in the frozen test (within 10 points)", holds: ({ a, b }) => a.frozenTest !== undefined && b.frozenTest !== undefined && testOutcome(a.frozenTest, b.frozenTest) === "close" },
    { text: "Verdict: DQN tests at least 10 points above its training success, which counts its random picks", holds: ({ b }) => b.frozenTest !== undefined && randomPicksHid(b.successRate, b.frozenTest) },
    { text: `Check: a try ${CHECK_STEPS_AGO.toLocaleString("en-US")} steps ago is still in DQN's memory and long gone from PPO's rollout`, holds: () => CHECK_STEPS_AGO < dqn.dqnReplayCapacity && CHECK_STEPS_AGO > PPO_ROLLOUT_STEPS },
  ],
};
