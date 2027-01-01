import type { LessonDefinition } from "./lesson.ts";
import { discountFactorLesson } from "./lessons/discount-factor.ts";
import { dqnVsPpoLesson } from "./lessons/dqn-vs-ppo.ts";
import { explorationLesson } from "./lessons/exploration.ts";
import { firstChallengeLesson } from "./lessons/first-challenge.ts";
import { generalizationLesson } from "./lessons/generalization.ts";
import { learningRateLesson } from "./lessons/learning-rate.ts";
import { rewardHackingLesson } from "./lessons/reward-hacking.ts";
import { seedsLesson } from "./lessons/seeds.ts";
import { trialAndErrorLesson } from "./lessons/trial-and-error.ts";
import { valueMapLesson } from "./lessons/value-map.ts";

/** The path in order. One line per lesson; each lesson lives in its own file. */
export const COURSE_LESSONS: readonly LessonDefinition[] = [
  trialAndErrorLesson,
  learningRateLesson,
  explorationLesson,
  rewardHackingLesson,
  discountFactorLesson,
  valueMapLesson,
  dqnVsPpoLesson,
  seedsLesson,
  generalizationLesson,
  firstChallengeLesson,
];

export function lessonBySlug(slug: string) {
  return COURSE_LESSONS.find((lesson) => lesson.slug === slug) ?? null;
}
