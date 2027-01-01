// Challenge medals (vision §4): bronze, silver and gold per challenge, decided by a frozen test
// (`lib/course/frozen-test.ts`) of the policy trained within the challenge's step budget, so a
// new seed only helps if the robot really drives better. The thresholds are calibrated by
// `scripts/medal-calibration.ts` (experiments/course/medals/README.md): gold is reached with
// tuned settings and missed with the defaults, each on at least 4 of the 5 course seeds.
import type { LessonId, TrainingConfig } from "../types.ts";
import { successPoints } from "./lesson.ts";
import type { Medal } from "./progress.ts";

export const MEDALS = ["bronze", "silver", "gold"] as const satisfies readonly Medal[];

/** One try on each seed: fixed, and none of the leaderboard test's seeds. */
export const MEDAL_TEST_SEEDS: readonly number[] = Array.from({ length: 250 }, (_, index) => 700_001 + index);
export const MEDAL_TEST_TRIES = 1;

/** Lowest frozen-test success in whole points (`successPoints`) for each medal. */
export type MedalThresholds = Readonly<Record<Medal, number>>;

export type MedalChallenge = {
  /** The key in the stored progress. */
  readonly id: string;
  readonly level: LessonId;
  readonly name: string;
  /** Training steps of a fresh policy before the test; the test of a policy past it earns nothing. */
  readonly sampleBudget: number;
  readonly thresholds: MedalThresholds;
  /**
   * What a learner who applied the lessons sets, within the lab's ranges: the calibration's
   * "tuned" column, and Lesson 10's proof that gold is reachable on Stone garden.
   */
  readonly tuned: Partial<TrainingConfig>;
};

/**
 * Only challenges whose calibration holds get a medal (experiments/course/medals/README.md).
 * The others sit in `NO_MEDAL`, as vision §4 does with Switchbacks.
 */
export const MEDAL_CHALLENGES: readonly MedalChallenge[] = [
  { id: "open-mat", level: 1, name: "Open mat", sampleBudget: 15_000, thresholds: { bronze: 30, silver: 60, gold: 90 }, tuned: { discountFactor: 0.8, learningRate: 0.001 } },
  { id: "stone-garden", level: 2, name: "Stone garden", sampleBudget: 100_000, thresholds: { bronze: 50, silver: 70, gold: 78 }, tuned: { learningRate: 0.001 } },
];

const NOT_SEPARATED = "No medal yet: no setting we measured beat the defaults on 4 of 5 seeds.";
const NOT_LEARNED = "No medal yet: no robot learned it within 160,000 steps.";

/** Why a challenge has no medal, from the calibration search (experiments/course/medals/notes.md). */
export const NO_MEDAL: Readonly<Partial<Record<LessonId, string>>> = {
  3: NOT_SEPARATED,
  4: NOT_SEPARATED,
  5: NOT_SEPARATED,
  6: NOT_LEARNED,
  7: NOT_LEARNED,
};

export function medalChallenge(level: LessonId | null): MedalChallenge | null {
  return MEDAL_CHALLENGES.find((challenge) => challenge.level === level) ?? null;
}

export function medalChallengeById(id: string): MedalChallenge | null {
  return MEDAL_CHALLENGES.find((challenge) => challenge.id === id) ?? null;
}

/** The medal a frozen-test success (0 to 1) earns, or null below bronze. */
export function gradeMedal(challenge: MedalChallenge, testSuccess: number): Medal | null {
  const points = successPoints(testSuccess);
  return MEDALS.toReversed().find((medal) => points >= challenge.thresholds[medal]) ?? null;
}

/** A medal is only ever upgraded: a worse test keeps the stored one. */
export function betterMedal(stored: Medal | null | undefined, earned: Medal | null): Medal | null {
  if (!earned) return stored ?? null;
  if (!stored) return earned;
  return MEDALS.indexOf(earned) > MEDALS.indexOf(stored) ? earned : stored;
}

/** Only a policy trained within the budget may take the medal test. */
export function withinMedalBudget(challenge: MedalChallenge, samples: number) {
  return samples > 0 && samples <= challenge.sampleBudget;
}
