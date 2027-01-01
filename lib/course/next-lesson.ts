import type { LessonDefinition } from "./lesson.ts";
import type { CourseProgress } from "./progress.ts";

export type PathAction = { href: string; label: string };

/**
 * The landing's primary action. A visitor without progress starts the path; a learner with
 * progress continues at the first lesson of the path not yet done, or opens the path once
 * every built lesson is done. Progress on lessons this build does not have counts as none.
 */
export function nextPathAction(lessons: readonly LessonDefinition[], progress: CourseProgress | null): PathAction {
  const [first] = lessons;
  if (!progress || !lessons.some((lesson) => progress.lessons[lesson.slug])) {
    return { href: `/learn/${first.slug}/`, label: `Start Lesson ${first.number} · ${first.minutes} min` };
  }
  const next = lessons.find((lesson) => progress.lessons[lesson.slug]?.status !== "done");
  return next
    ? { href: `/learn/${next.slug}/`, label: `Continue: Lesson ${next.number} · ${next.title}` }
    : { href: "/learn/", label: "Continue: the learning path" };
}
