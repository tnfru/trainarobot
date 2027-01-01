import type { AlgorithmId } from "../algorithms.ts";
import { defaultExplorationForAlgorithm } from "../config.ts";
import type { RobotId } from "../robots.ts";
import type { CustomLevel, LessonId, ObstacleLayoutMode, RewardPreset, TrainingConfig } from "../types.ts";
import type { BundledPolicy } from "./checkpoints.ts";
import type { RunProgress } from "./run-tracker.ts";
import type { PolicySnapshot } from "../policy-snapshot.ts";
import type { SeedCurve } from "./seed-band.ts";
import type { ValueMapSummary } from "./value-map.ts";

export type LessonChoice = { readonly id: string; readonly label: string };

/** `control` is a benchmark-only run: it backs a claim and is never shown to the learner. */
export type LessonRunId = "a" | "b" | "c" | "d" | "control";

export type LessonRunDefinition = {
  readonly id: LessonRunId;
  readonly label: string;
  /** Fixed settings of this run; null takes the value of the lesson's control. */
  readonly settings: Partial<TrainingConfig> | null;
  /** A fixed run seed in a lesson whose control is the seed; else the lesson seed. */
  readonly seed?: number;
  /** "randomized" trains on a new obstacle layout every try ("Randomize every episode"); fixed by default. */
  readonly floors?: ObstacleLayoutMode;
  /** A fixed floor that replaces the lesson scenario's for this run (Lesson 5's detour floor). */
  readonly level?: CustomLevel;
  readonly sampleBudget: number;
  /** Measured by the course benchmark only, never offered in the lesson. */
  readonly benchmarkOnly?: boolean;
  /**
   * The speed guard's "Use a robot trained for you": this run on the lesson seed, precomputed
   * (`simulateRun`), with the bundled policy the arena shows. Only for runs with fixed
   * settings; vision §5 lists the lessons that ship one.
   */
  readonly fallback?: { readonly policy: BundledPolicy; readonly progress: RunProgress };
};

/**
 * Lesson 10's panel: one value per control the path taught, the seed included. Absent keys
 * keep the product defaults.
 */
export type LessonSettings = Readonly<Partial<Pick<TrainingConfig, "algorithmId" | "learningRate" | "exploration" | "rewardPreset" | "discountFactor">> & { seed?: number }>;

export type LessonControlValue = number | RewardPreset | AlgorithmId | LessonSettings;

/** A finished lesson run; `source` marks a bundled run the learner chose over training. */
export type FinishedLessonRun = {
  run: LessonRunDefinition;
  controlValue: LessonControlValue | null;
  progress: RunProgress;
  seconds: number;
  /** The value map at the start and at the budget, in a lesson with `valueMap`. */
  values?: ValueMapSummary;
  /** The trained policy at the budget, in a lesson with `frozenTest`. */
  policy?: PolicySnapshot;
  source?: { policy: BundledPolicy };
};

/** One choice of a card control; `value` has the type of the control's parameter. */
export type ControlCard = { readonly value: LessonControlValue; readonly label: string; readonly detail?: string };

/**
 * The one control a lesson shows. Slider stops keep the value on readable numbers. Cards
 * gate a run with a fixed value (Lesson 4's reward, Lesson 7's algorithm): the learner picks
 * that run's card to train it; a run without one takes any card but the last run's (Lesson
 * 8's seed).
 */
export type SingleLessonControl =
  | {
    readonly kind: "log-slider" | "slider";
    readonly parameter: "learningRate" | "exploration" | "discountFactor";
    readonly label: string;
    readonly stops: readonly number[];
    readonly suggested: number;
  }
  | {
    readonly kind: "cards";
    readonly parameter: "rewardPreset" | "algorithmId" | "seed";
    readonly label: string;
    readonly cards: readonly ControlCard[];
    readonly suggested: LessonControlValue;
  };

/**
 * A lesson's control: one setting, or Lesson 10's panel of every setting the path taught. A
 * panel run with settings (even `{}`) trains the suggested values; one without takes the panel.
 */
export type LessonControl =
  | SingleLessonControl
  | {
    readonly kind: "panel";
    readonly parameter: "settings";
    readonly label: string;
    readonly controls: readonly SingleLessonControl[];
    readonly suggested: LessonSettings;
  };

export type LessonRunResult = {
  /** The value of the lesson's control in this run; null in a lesson without a control. */
  readonly controlValue: LessonControlValue | null;
  /** The lesson metric, see `LESSON_SUCCESS_WINDOW`. */
  readonly successRate: number;
  readonly meanApproximateKl: number | null;
  /** Mean reward per try over the last `LESSON_SUCCESS_WINDOW` tries. */
  readonly meanReward: number;
  /** Mean reward per try over the first `LESSON_SUCCESS_WINDOW` tries, where the reward line starts. */
  readonly firstReward: number;
  /** Share of the last `LESSON_SUCCESS_WINDOW` tries that ended at the time limit. */
  readonly timeoutShare: number;
  /** PPO's action noise σ after the first and the last update; null without an update. */
  readonly sigmaStart: number | null;
  readonly sigmaEnd: number | null;
  /** The try that first reached the goal, counted from 1; null when none did. */
  readonly firstGoalTry: number | null;
  /** The value map at the start and at the budget for the lesson's goal, in a lesson with `valueMap`. */
  readonly values?: ValueMapSummary;
  /** Goals per try of the trained policy in the lesson's frozen test, in a lesson with `frozenTest`. */
  readonly frozenTest?: number;
};

/** What the course benchmark measures in Node on top of the learner's numbers. */
export type MeasuredRunResult = LessonRunResult & {
  readonly tries: number;
  readonly collisionShare: number;
  /** Means per try over the last `LESSON_SUCCESS_WINDOW` tries, see `lib/course/try-behaviour.ts`. */
  readonly pathLength: number;
  readonly meanTurnRate: number;
  readonly nearPayReturn: number;
  /** Mean wobble of the trails the fan shows. */
  readonly trailWobble: number;
};

export type LessonCopyContext = {
  readonly name: string;
  readonly results: Partial<Record<LessonRunId, LessonRunResult>>;
  /** The learner's choice per prediction step id. */
  readonly predictions: Readonly<Record<string, string>>;
};

/**
 * `correct` is null when the learner ran something else than the prediction asked about: then
 * the screen repeats no pick. The screen never grades a guess (#61); the lesson smokes read the grade.
 */
export type LessonVerdict = { readonly correct: boolean | null; readonly text: string };

export type LessonQuestion = {
  readonly question: (context: LessonCopyContext) => string;
  readonly choices: readonly LessonChoice[];
  readonly answer: string;
  readonly feedback: (context: LessonCopyContext) => string;
};

/**
 * The screens of a lesson in order (vision §3, shared lesson mechanics). A `change` shows
 * the control for the next run; a `run` trains it and moves on when the budget is reached.
 */
export type LessonStep =
  | ({ readonly kind: "recall" } & LessonQuestion)
  | { readonly kind: "goal"; readonly text: (context: LessonCopyContext) => string }
  | {
    readonly kind: "predict";
    readonly id: string;
    readonly text: (context: LessonCopyContext) => string;
    readonly choices: readonly LessonChoice[];
    /** The learner picks what to try, not an outcome (Lesson 10): framed and repeated as a plan, never graded. */
    readonly plan?: true;
  }
  | { readonly kind: "change"; readonly text: (context: LessonCopyContext) => string }
  | {
    readonly kind: "run";
    readonly run: LessonRunId;
    readonly text: string | null;
    /** The event when the run first reaches the goal, with the try number. */
    readonly firstGoal?: (tryNumber: number) => string;
  }
  /** The frozen test of every run so far (`LessonDefinition.frozenTest`); Next unlocks when it is done. */
  | { readonly kind: "test"; readonly text: (context: LessonCopyContext) => string }
  /** The precomputed runs on every course seed under the learner's own (Lesson 8). */
  | { readonly kind: "band"; readonly text: (context: LessonCopyContext) => string }
  /** One try the learner drives in robot view, with the reward ticker; `after` follows its end. */
  | { readonly kind: "drive"; readonly after: string }
  /** Asks for the robot's name, which the copy uses from then on. */
  | { readonly kind: "name"; readonly prompt: string }
  /**
   * `prediction` names the predict step the verdict answers; the verdict then repeats that pick
   * (#60). Never inferred from the step order: Lesson 4 has three verdicts for two predictions,
   * Lesson 9's second verdict answers none, and Lesson 10's first comes before its prediction.
   */
  | { readonly kind: "verdict"; readonly prediction?: string; readonly verdict: (context: LessonCopyContext) => LessonVerdict }
  /**
   * A screen of explanation with nothing to answer: after every run and before the next verdict
   * or check, it explains what the learner just saw (#61, #68, `lib/course/step-order.ts`).
   */
  | { readonly kind: "explain"; readonly text: (context: LessonCopyContext) => string }
  /**
   * A screen on the trained value map (Lesson 6): drag the goal, or switch to the routes.
   * Next unlocks once the learner did it.
   */
  | { readonly kind: "map"; readonly interaction: "drag-goal" | "routes"; readonly text: (context: LessonCopyContext) => string }
  | {
    readonly kind: "optional";
    readonly run: LessonRunId;
    readonly invitation: string;
    /** False when the optional run would only repeat a run the learner already made. */
    readonly available: (context: LessonCopyContext) => boolean;
    readonly after: (context: LessonCopyContext) => string;
  }
  | ({ readonly kind: "check" } & LessonQuestion);

/**
 * One lesson: what it teaches, the fixed run setup, the one visible control and the copy
 * of every screen. Copy that quotes the learner's numbers is a function of their results.
 */
export type LessonDefinition = {
  readonly slug: string;
  /** Position on the path, also for lessons that are not built yet. */
  readonly number: number;
  readonly title: string;
  readonly concept: string;
  readonly minutes: number;
  readonly scenario: LessonId;
  readonly robot: RobotId;
  readonly seed: number;
  /** Settings every run shares, on top of the product defaults. */
  readonly settings: Partial<TrainingConfig>;
  /** Null in a single-run lesson, which has nothing to change. */
  readonly control: LessonControl | null;
  /** "update-size" shows PPO's approximate KL as "change per update". */
  readonly meter: "update-size" | null;
  /** "success-reward" adds the mean reward per try to the success chart. */
  readonly chart: "success" | "success-reward";
  /** Lesson 8: precomputed runs on every course seed, drawn with their median under the learner's runs from the `band` step on. */
  readonly seedBand?: readonly SeedCurve[];
  /** Draws the last tries' paths on the arena. */
  readonly trailFan: boolean;
  /** Draws the robot's effective horizon (`lib/course/horizon.ts`) for the shown run's γ. */
  readonly horizonRing?: boolean;
  /**
   * Draws the run's value map on the arena (`lib/course/value-map.ts`): refreshed while it
   * trains, the trained map afterwards, with tap-to-read, the draggable goal and the routes.
   */
  readonly valueMap?: boolean;
  /**
   * During replays, what the policy did on each step (`lib/course/action-trace.ts`): DQN's
   * Q-value bars, PPO's cone, and the replay memory or rollout meter.
   */
  readonly actionDisplay?: boolean;
  /**
   * The `test` step's frozen test (`lib/course/frozen-test.ts`): tries per seed on fixed test
   * floors, or with `floors: "randomized"` one new floor per try (Lesson 9's held-out floors,
   * `lib/course/held-out-floors.ts`), whatever floors the robot trained on.
   */
  readonly frozenTest?: { readonly seeds: readonly number[]; readonly tries: number; readonly floors?: "randomized" };
  /**
   * The course benchmark writes this lesson's runs as data the site ships
   * (`lib/course/lesson-data.ts`): on the lesson seed only (Lesson 7's fallback), or on every
   * course seed (Lesson 8's band). A run with its own seed is kept on that seed only.
   */
  readonly precomputed?: "lesson-seed" | "every-seed";
  /**
   * The challenge (`lib/course/medals.ts`) whose medal test the frozen test is (Lesson 10): a
   * run the learner trained earns that challenge's medal; a bundled robot earns none.
   */
  readonly medal?: string;
  readonly runs: readonly LessonRunDefinition[];
  /**
   * The two numbers the stored progress compares, before and after: a run's training success,
   * or its frozen test (Lesson 9: robot A's practice, then its test). A single-run lesson
   * names its one run (see `isSingleRunLesson`).
   */
  readonly summaryRuns: readonly [LessonSummaryPick, LessonSummaryPick] | readonly [LessonRunId];
  readonly steps: readonly LessonStep[];
  readonly done: string;
  readonly shareText: (context: LessonCopyContext) => string;
  /**
   * Every on-screen claim with the measurement that backs it. The course benchmark checks
   * each on the lesson seed and on at least 4 of 5 seeds (vision §2, principle 13).
   */
  readonly claims: readonly LessonClaim[];
  /**
   * Claims the issue asked for that the copy does not make, because they failed when the
   * lesson was measured (Lesson 9's "beats robot A on new floors"). The benchmark reports
   * them next to the claims; copy that wants one must move it to `claims` first.
   */
  readonly gates?: readonly LessonClaim[];
};

export type MeasuredRuns = Readonly<Record<LessonRunId, MeasuredRunResult>>;

/**
 * Most claims are about one lesson seed and must hold on 4 of 5 (`claimPasses`). A claim
 * about the seeds themselves (Lesson 8: how far apart five runs land) reads all of them at once.
 */
export type LessonClaim =
  | { readonly text: string; readonly holds: (results: MeasuredRuns) => boolean }
  | { readonly text: string; readonly holdsAcrossSeeds: (bySeed: Readonly<Record<number, MeasuredRuns>>) => boolean };

/** Equal values: a panel's settings compare by content, the others by value. */
export function sameControlValue(left: LessonControlValue | null, right: LessonControlValue | null) {
  return typeof left === "object" && typeof right === "object" && left !== null && right !== null
    ? controlValueLabel(left) === controlValueLabel(right)
    : left === right;
}

/**
 * Lesson 10's panel after one control moved. A new algorithm starts at its own exploration, as
 * the lab's switch does (`trainingConfigForAlgorithm`): DQN's ε from 1, PPO's noise from 0.7.
 */
export function changedPanelValue(settings: LessonSettings, parameter: keyof LessonSettings, value: LessonControlValue): LessonSettings {
  const next = { ...settings, [parameter]: value };
  return parameter === "algorithmId" ? { ...next, exploration: defaultExplorationForAlgorithm(value as AlgorithmId) } : next;
}

/** A control's value as the copy and the benchmark print it: Lesson 10's panel as "key value" pairs. */
export function controlValueLabel(value: LessonControlValue | null) {
  if (value === null) return "-";
  return typeof value === "object" ? Object.entries(value).map(([key, entry]) => `${key} ${entry}`).join(", ") : String(value);
}

export function percent(rate: number) {
  return `${successPoints(rate)} %`;
}

/** Success in whole points, as the learner reads it: 0.3 − 0.2 is just below 0.1 in floats. */
export function successPoints(rate: number) {
  return Math.round(rate * 100);
}

/** A change of at least this many points of success counts as clearly better or worse. */
export const CLEAR_CHANGE_POINTS = 10;

export function clearlyAbove(rate: number, other: number) {
  return successPoints(rate) - successPoints(other) >= CLEAR_CHANGE_POINTS;
}

export type ClearChange = "up" | "same" | "down";

/** Whether `after` is clearly above, clearly below or within `CLEAR_CHANGE_POINTS` of `before`. */
export function clearChange(before: number, after: number): ClearChange {
  if (clearlyAbove(after, before)) return "up";
  if (clearlyAbove(before, after)) return "down";
  return "same";
}

/** Below `CLEAR_CHANGE_POINTS` of success a run "almost never" reaches the goal. */
export function almostNever(rate: number) {
  return successPoints(rate) < CLEAR_CHANGE_POINTS;
}

/**
 * What a learner chose on a prediction, as the verdict and the path repeat it (#60): Lesson
 * 10's plan as a plan. Null for no choice or one the step no longer offers.
 */
export function predictionPick(step: Extract<LessonStep, { kind: "predict" }>, choice: string | null | undefined) {
  const label = step.choices.find(({ id }) => id === choice)?.label;
  return label === undefined ? null : { lead: step.plan ? "Your plan" : "You guessed", label };
}

/** The first prediction of a lesson, the one the path summary shows. */
export function firstPrediction(lesson: LessonDefinition) {
  return lesson.steps.find((step): step is Extract<LessonStep, { kind: "predict" }> => step.kind === "predict") ?? null;
}

export function lessonRun(lesson: LessonDefinition, id: LessonRunId) {
  const run = lesson.runs.find((entry) => entry.id === id);
  if (!run) throw new Error(`Lesson ${lesson.slug} has no run ${id}`);
  return run;
}

/** The control's value a run fixes (its setting, or its seed in a seed lesson); null when the learner chooses it. */
export function fixedControlValue(lesson: LessonDefinition, run: LessonRunDefinition): LessonControlValue | null {
  if (!lesson.control) return null;
  if (lesson.control.kind === "panel") {
    if (run.settings === null) return null;
    // The run's own settings over the suggested ones, as the panel would show them.
    const { suggested, controls } = lesson.control;
    return { ...suggested, ...Object.fromEntries(Object.entries(run.settings).filter(([key]) => controls.some((entry) => entry.parameter === key))) };
  }
  if (lesson.control.parameter === "seed") return run.seed ?? null;
  return (run.settings?.[lesson.control.parameter] as LessonControlValue | undefined) ?? null;
}

/** The control's value in a run: its fixed value, else the value the learner chose; null without a control. */
export function runControlValue(lesson: LessonDefinition, run: LessonRunDefinition, chosen: LessonControlValue | null): LessonControlValue | null {
  if (!lesson.control) return null;
  return fixedControlValue(lesson, run) ?? chosen;
}

/**
 * A single-run lesson (Lesson 1) trains once: no control, no change screen, the verdict
 * follows the run. `scripts/course-run-smoke.ts` keeps every lesson in one of the two shapes.
 */
export function isSingleRunLesson(lesson: LessonDefinition) {
  return lesson.summaryRuns.length === 1;
}

export type LessonSummaryPick = LessonRunId | { readonly run: LessonRunId; readonly metric: "frozenTest" };

const summaryValue = (results: LessonCopyContext["results"], pick: LessonSummaryPick) =>
  typeof pick === "string" ? results[pick]?.successRate : results[pick.run]?.[pick.metric];

/** The numbers the path stores for a finished lesson, or null while one is missing. */
export function lessonSummaryNumbers(lesson: LessonDefinition, results: LessonCopyContext["results"]): { before: number | null; after: number } | null {
  const [beforePick, afterPick] = lesson.summaryRuns;
  const before = summaryValue(results, beforePick);
  if (before === undefined) return null;
  // A single-run lesson stores its one number as "after".
  if (afterPick === undefined) return { before: null, after: before };
  const after = summaryValue(results, afterPick);
  return after === undefined ? null : { before, after };
}
