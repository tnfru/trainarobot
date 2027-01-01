import type { LessonDefinition, LessonStep } from "./lesson.ts";

/** Screens that ask the learner for an answer or judge one; a prediction is a guess and counted on its own. */
const ASKING: ReadonlySet<LessonStep["kind"]> = new Set(["recall", "check", "verdict"]);

/**
 * Every lesson shows, then explains, then asks (#61): at most one guess and no other question
 * before the first run, and after every run an explain screen on what it showed before the next
 * verdict or check (#68). Returns what breaks the rule, empty for a lesson that keeps it.
 */
export function stepOrderProblems(lesson: LessonDefinition): string[] {
  const runs = lesson.steps.flatMap((step, index) => (step.kind === "run" ? [index] : []));
  if (runs.length === 0) return ["no run"];
  const before = lesson.steps.slice(0, runs[0]);
  const problems: string[] = [];
  const guesses = before.filter((step) => step.kind === "predict").length;
  if (guesses > 1) problems.push(`${guesses} predictions before the first run`);
  for (const step of before) if (ASKING.has(step.kind)) problems.push(`a ${step.kind} before the first run`);
  runs.forEach((run, position) => {
    const nextAsk = lesson.steps.findIndex((step, index) => index > run && ASKING.has(step.kind));
    // A later run that nothing asks about needs no explain screen; the first one always does.
    if (position > 0 && nextAsk < 0) return;
    const explained = lesson.steps.slice(run + 1, nextAsk < 0 ? undefined : nextAsk).some((step) => step.kind === "explain");
    if (explained) return;
    problems.push(position === 0 ? "no explain screen between the first run and the first verdict or check" : `no explain screen between run ${position + 1} and the next verdict or check`);
  });
  return problems;
}
