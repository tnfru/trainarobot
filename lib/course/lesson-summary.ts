import { firstPrediction, isSingleRunLesson, percent, predictionPick, type LessonDefinition } from "./lesson.ts";
import type { LessonProgress } from "./progress.ts";

/** The line the path shows under a lesson: the stored prediction and the learner's numbers. */
export function lessonProgressSummary(lesson: LessonDefinition, progress: LessonProgress | undefined) {
  if (!progress) return null;
  const prediction = firstPrediction(lesson);
  const pick = prediction ? predictionPick(prediction, progress.prediction) : null;
  // Whether there is one number or two comes from the lesson, not from what storage kept.
  const numbers = progress.after === null
    ? null
    : isSingleRunLesson(lesson)
      ? percent(progress.after)
      : progress.before === null ? null : `${percent(progress.before)} → ${percent(progress.after)}`;
  const parts = [pick ? `${pick.lead}: ${pick.label}` : null, numbers].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
