import type { LessonCopyContext, LessonDefinition } from "../lesson.ts";
import { valueText as value, type TrainedValueRange, type ValueMapSummary, type ValueRange } from "../value-map.ts";

// Every claim below is measured: scripts/course-benchmark.ts value-map, see
// experiments/course/value-map/README.md. On PPO defaults the critic saturates and the map
// stays flat (notes.md), so the lesson normalises rewards (#49): the map takes shape and the
// critic counts in scaled units, not points. Blocks still do not darken it, so the copy makes
// no claim about them. Re-measure before changing a number.
const RUN_SAMPLES = 60_000;
const PREDICTION = "most-expected";
/** A map whose darkest cell is within this share of its brightest barely tells spots apart. */
const EVEN_SHARE = 0.2;
/** The darkest cell this close to the goal (m) is "next to the goal": two cells of the map. */
const NEXT_TO_GOAL_METERS = 0.5;

export type ValueOutcome = "far" | "near" | "even";

/** Grades the prediction on the learner's trained map: where is its brightest cell, against its darkest? */
export function valueOutcome(end: TrainedValueRange): ValueOutcome {
  if (barelyApart(end)) return "even";
  return end.brightestGoalDistance > end.darkestGoalDistance ? "far" : "near";
}

/** The darkest spot within `EVEN_SHARE` of the brightest one, on a map that expects anything at all. */
export function barelyApart({ minimum, maximum }: ValueRange) {
  return maximum > 0 && maximum - minimum < EVEN_SHARE * maximum;
}

export function darkestNextToGoal(end: TrainedValueRange) {
  return end.darkestGoalDistance <= NEXT_TO_GOAL_METERS;
}

const values = (context: LessonCopyContext) => context.results.a?.values ?? null;
const meters = (distance: number) => `${distance.toFixed(1)} m`;

function verdictText(name: string, { start, end }: ValueMapSummary) {
  const before = `At the start ${name}'s map ran from ${value(start.minimum)} to ${value(start.maximum)}.`;
  const now = `Now it expects ${value(end.minimum)} at its darkest spot, ${meters(end.darkestGoalDistance)} from the goal, and up to ${value(end.maximum)} at its brightest, ${meters(end.brightestGoalDistance)} away.`;
  const outcome = valueOutcome(end);
  const why = outcome === "far"
    ? "Far from the goal more steps of progress are still to come, so more reward."
    : outcome === "near" ? "It expects the most close to the goal." : "It barely tells spots apart yet.";
  return `${before} ${now} ${why}`;
}

export const valueMapLesson: LessonDefinition = {
  slug: "value-map",
  number: 6,
  title: "What the robot expects",
  concept: "Value function",
  minutes: 4,
  scenario: 2,
  robot: "turtlebot3",
  seed: 42,
  // Raw points saturate the critic (notes.md); scaled rewards let the map take shape.
  settings: { algorithmId: "ppo", normalizeRewardMagnitude: true },
  control: null,
  meter: null,
  chart: "success",
  trailFan: false,
  valueMap: true,
  runs: [{ id: "a", label: "Run", settings: {}, sampleBudget: RUN_SAMPLES }],
  summaryRuns: ["a"],
  steps: [
    { kind: "goal", text: ({ name }) => `Colour shows how much reward ${name} expects to collect from each spot on: its value. Rewards are scaled down here to keep learning steady, so it counts in small units, not points. It draws this map itself while it learns.` },
    {
      kind: "predict",
      id: PREDICTION,
      text: ({ name }) => `Each step closer to the goal is rewarded. Once ${name} has trained, it will expect the most reward…`,
      choices: [
        { id: "far", label: "far from the goal" },
        { id: "near", label: "next to the goal" },
        { id: "even", label: "about the same everywhere" },
      ],
    },
    { kind: "run", run: "a", text: "Watch the map while it trains: brighter means more reward expected from that spot." },
    {
      kind: "explain",
      text: (context) => {
        // Says what the verdict after it says: a map that did not take shape is not promised one.
        const summary = values(context);
        const outcome = summary ? valueOutcome(summary.end) : "far";
        return [
          `The map shows ${context.name}'s value function V(s): for each spot s, the discounted reward it expects from there on, Lesson 5's G.`,
          "Each spot learns from the next: its value should be the reward for one step plus γ (0.99) times the value of where it lands.",
          "Training pulls the map toward values that keep this rule, V(s) = r + γ·V(s′).",
          "Reward for progress keeps coming until the goal, so a spot far away has more of it still to come.",
          ...(outcome === "near" ? ["This map has not learned that yet: it expects the most near the goal."] : outcome === "even" ? ["This map barely tells spots apart yet."] : []),
        ].join(" ");
      },
    },
    {
      kind: "verdict",
      prediction: PREDICTION,
      verdict: (context) => {
        const summary = values(context);
        if (!summary) return { correct: null, text: "" };
        return { correct: context.predictions[PREDICTION] === valueOutcome(summary.end), text: verdictText(context.name, summary) };
      },
    },
    {
      kind: "map",
      interaction: "drag-goal",
      text: ({ name }) => `Drag the goal somewhere new. The map is worked out again for the new goal: every spot as ${name} would sense it there, facing the goal.`,
    },
    {
      kind: "map",
      interaction: "routes",
      text: ({ name }) => `Switch to Routes: each line is where ${name} would drive from that spot in 3 seconds, without any wobble.`,
    },
    {
      kind: "check",
      question: () => "A spot's value is the reward for one step plus γ times the value of where it lands. What does it count?",
      choices: [
        { id: "to-come", label: "The reward still to come from there" },
        { id: "collected", label: "The reward collected so far" },
        { id: "visits", label: "How often it was there" },
      ],
      answer: "to-come",
      feedback: () => "Value is expected future reward under the reward you set: what is still to come, not what is already won.",
    },
  ],
  done: "The value map is the robot's forecast. The policy is the plan that follows from it.",
  shareText: (context) => {
    const summary = values(context);
    const numbers = summary ? `: it expects ${value(summary.end.minimum)} at its darkest spot, ${meters(summary.end.darkestGoalDistance)} from the goal, and up to ${value(summary.end.maximum)} at its brightest, ${meters(summary.end.brightestGoalDistance)} away` : "";
    return `${context.name} drew its own value map in Lesson 6${numbers}.`;
  },
  claims: [
    { text: "Predict, verdict: the trained map is brightest farther from the goal than its darkest cell", holds: ({ a }) => a.values !== undefined && valueOutcome(a.values.end) === "far" },
    { text: "Verdict: the darkest cell is within 0.5 m of the goal", holds: ({ a }) => a.values !== undefined && darkestNextToGoal(a.values.end) },
  ],
};
