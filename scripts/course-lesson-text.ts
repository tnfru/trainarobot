// Prints every lesson as the learner meets it, as plain text in play order: each screen's copy,
// the rail's line of why, and one line on what each run and test shows, with the numbers the
// course benchmark measured on the lesson seed (experiments/course/<slug>/results.json). This is
// the input of the outside reader of #61, who checks that every question is taught before it is asked:
// it marks no answer, and the feedback after each question follows the lesson's last screen.
//
//   node --experimental-strip-types scripts/course-lesson-text.ts [slug]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { controlValueLabel, lessonRun, percent, type LessonCopyContext, type LessonDefinition, type LessonRunResult, type LessonStep } from "../lib/course/lesson.ts";
import { COURSE_LESSONS } from "../lib/course/registry.ts";
import { predictionFrame, railSteps, trainLabel, verdictPick } from "../lib/course/step-guide.ts";

const NAME = "Robo";

function measured(lesson: LessonDefinition): Partial<Record<string, LessonRunResult>> {
  const file = resolve(import.meta.dirname, "..", "experiments", "course", lesson.slug, "results.json");
  const results = JSON.parse(readFileSync(file, "utf8")) as { runs: Record<string, Record<string, LessonRunResult>> };
  const onLessonSeed = results.runs[String(lesson.seed)] ?? Object.values(results.runs)[0];
  // Lesson 8's learner picks another seed for run B: show the first other seed's run B.
  if (lesson.control?.parameter !== "seed") return onLessonSeed;
  const other = Object.keys(results.runs).find((seed) => seed !== String(lesson.seed));
  return other ? { ...onLessonSeed, b: results.runs[other].b } : onLessonSeed;
}

function choices(step: { readonly choices: readonly { readonly label: string }[] }) {
  return step.choices.map((choice) => `   ( ) ${choice.label}`).join("\n");
}

function screen(lesson: LessonDefinition, step: LessonStep, index: number, context: LessonCopyContext, measuredRuns: Partial<Record<string, LessonRunResult>>): string {
  switch (step.kind) {
    case "goal": return step.text(context);
    case "drive": return `[The learner drives one try with the arrow keys, seeing only laser distances and an arrow to the goal; a points counter runs.]\n${step.after}`;
    case "name": return step.prompt;
    case "predict": {
      const frame = predictionFrame(lesson, index);
      return `${frame.heading}\n${frame.line}\n${step.text(context)}\n${choices(step)}`;
    }
    case "change": {
      const control = lesson.control;
      return `${step.text(context)}\n[Control on screen: ${control?.label ?? "-"}]`;
    }
    case "run": {
      const run = lessonRun(lesson, step.run);
      const result = measuredRuns[step.run];
      const points = result && lesson.chart === "success-reward" ? `, ${Math.round(result.firstReward)} → ${Math.round(result.meanReward)} points per try` : "";
      const shown = result ? ` It ends at ${percent(result.successRate)} success over its last 100 tries${points}.` : "";
      const chart = lesson.chart === "success-reward" ? "success and the points per try over the last 100 tries" : "success over the last 100 tries";
      return `[Button "${trainLabel(lesson, run)}". ${run.label} trains ${run.sampleBudget.toLocaleString("en-US")} steps from scratch; the arena replays its tries and a chart draws ${chart}.${shown}]${step.text ? `\n${step.text}` : ""}`;
    }
    case "test": {
      // The test step tests every run so far.
      const tested = lesson.runs.filter((run) => lesson.steps.slice(0, index).some((earlier) => earlier.kind === "run" && earlier.run === run.id));
      const shares = tested.map((run) => `${run.label} ${measuredRuns[run.id]?.frozenTest === undefined ? "-" : percent(measuredRuns[run.id]!.frozenTest!)}`).join(", ");
      return `${step.text(context)}\n[A table fills in each robot's share of goals in the test: ${shares}.]`;
    }
    case "band": return step.text(context);
    case "explain": return step.text(context);
    case "map": return step.text(context);
    case "verdict": {
      const verdict = step.verdict(context);
      const pick = verdictPick(lesson, step, verdict, context.predictions);
      return `${pick ? `${pick.lead}: ${pick.label}\nWhat happened: ` : ""}${verdict.text}`;
    }
    case "optional": return `${step.invitation}\n[Optional: Skip, or train ${lessonRun(lesson, step.run).label}.]\n${step.after(context)}`;
    case "recall":
    case "check":
      return `QUESTION: ${step.question(context)}\n${choices(step)}`;
  }
}

/** One lesson as linear text: the copy of every screen in order. */
export function lessonText(lesson: LessonDefinition) {
  const measuredRuns = measured(lesson);
  const results = Object.fromEntries(Object.entries(measuredRuns).filter(([id]) => lesson.runs.some((run) => run.id === id && !run.benchmarkOnly)));
  // The first choice of each prediction stands in for the learner's pick.
  const predictions = Object.fromEntries(lesson.steps.flatMap((step) => step.kind === "predict" ? [[step.id, step.choices[0].id]] : []));
  const context: LessonCopyContext = { name: NAME, predictions, results };
  const why = new Map(railSteps(lesson).map((line) => [line.index, line.why]));
  const lines = [`# Lesson ${lesson.number}: ${lesson.title} (${lesson.concept})`];
  lesson.steps.forEach((step, index) => {
    const line = why.get(index);
    lines.push("", `## Screen ${index + 1}: ${step.kind}${line ? ` (rail: "${line}")` : ""}`, screen(lesson, step, index, context, measuredRuns));
  });
  if (lesson.control) lines.push("", `[The lesson's control: ${lesson.control.label}, suggested ${controlValueLabel(lesson.control.suggested)}]`);
  lines.push("", `## Lesson complete`, lesson.done);
  const feedback = lesson.steps.flatMap((step, index) => step.kind === "check" || step.kind === "recall" ? [`Screen ${index + 1}: ${step.feedback(context)}`] : []);
  if (feedback.length > 0) lines.push("", "## Feedback the learner saw after answering", ...feedback);
  return lines.join("\n");
}

const slug = process.argv[2];
const lessons = slug ? COURSE_LESSONS.filter((lesson) => lesson.slug === slug) : COURSE_LESSONS;
if (lessons.length === 0) throw new Error(`No lesson ${slug}`);
console.log(lessons.map(lessonText).join("\n\n---\n\n"));
