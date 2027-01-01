// #61: every lesson shows, explains, then asks. A newcomer met questions on things the course
// had not shown yet and read them as a test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { LessonCopyContext, LessonDefinition } from "../lib/course/lesson.ts";
import { COURSE_LESSONS } from "../lib/course/registry.ts";
import { stepOrderProblems } from "../lib/course/step-order.ts";

for (const lesson of COURSE_LESSONS) assert.deepEqual(stepOrderProblems(lesson), [], `${lesson.slug}: show, explain, then ask`);

// An explain screen is 2 to 5 short sentences on what the learner saw, not a one-line instruction,
// before any run and on the numbers the benchmark measured on the lesson seed.
const MAX_WORDS = 25;
const measured = (lesson: LessonDefinition) => (JSON.parse(readFileSync(new URL(`../experiments/course/${lesson.slug}/results.json`, import.meta.url), "utf8")) as { runs: Record<string, LessonCopyContext["results"]> }).runs[String(lesson.seed)];
for (const lesson of COURSE_LESSONS) {
  for (const results of [{}, measured(lesson)]) {
    for (const step of lesson.steps) {
      if (step.kind !== "explain") continue;
      const sentences = step.text({ name: "Robo", predictions: {}, results }).split(/[.!?](?:\s|$)/).map((part) => part.trim()).filter((part) => part.length > 0);
      assert.ok(sentences.length >= 2 && sentences.length <= 5, `${lesson.slug}: an explain screen has ${sentences.length} sentences, needs 2 to 5`);
      // #62: "pay" read as money to a playtester; the course says reward and points.
      assert.doesNotMatch(step.text({ name: "Robo", predictions: {}, results }), /\bpay/i, `${lesson.slug}: an explain screen says "pay"`);
      for (const sentence of sentences) assert.ok(sentence.split(/\s+/).length <= MAX_WORDS, `${lesson.slug}: "${sentence}" is longer than ${MAX_WORDS} words`);
    }
  }
}

// The rule itself catches each way a lesson can ask too early.
const base = COURSE_LESSONS[0];
const withSteps = (steps: LessonDefinition["steps"]): LessonDefinition => ({ ...base, steps });
const goal = { kind: "goal", text: () => "" } as const;
const predict = { kind: "predict", id: "p", text: () => "", choices: [] } as const;
const run = { kind: "run", run: "a", text: null } as const;
const explain = { kind: "explain", text: () => "" } as const;
const check = { kind: "check", question: () => "", choices: [], answer: "", feedback: () => "" } as const;
const recall = { ...check, kind: "recall" } as const;
const verdict = { kind: "verdict", verdict: () => ({ correct: null, text: "" }) } as const;

assert.deepEqual(stepOrderProblems(withSteps([goal, predict, run, explain, verdict, check])), []);
assert.deepEqual(stepOrderProblems(withSteps([recall, goal, run, explain, check])), ["a recall before the first run"]);
assert.deepEqual(stepOrderProblems(withSteps([predict, predict, run, explain, check])), ["2 predictions before the first run"]);
assert.deepEqual(stepOrderProblems(withSteps([check, run, explain, verdict])), ["a check before the first run"]);
assert.deepEqual(stepOrderProblems(withSteps([predict, run, verdict, explain, check])), ["no explain screen between the first run and the first verdict or check"]);
assert.deepEqual(stepOrderProblems(withSteps([goal, predict])), ["no run"]);
assert.deepEqual(stepOrderProblems(withSteps([run, explain, verdict, run, verdict])), ["no explain screen between run 2 and the next verdict or check"]);
assert.deepEqual(stepOrderProblems(withSteps([run, explain, verdict, run, explain, verdict])), []);
assert.deepEqual(stepOrderProblems(withSteps([run, explain, run, verdict])), ["no explain screen between run 2 and the next verdict or check"]);

// The path and every lesson page promise the same order.
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
assert.match(source("components/course/lesson-path.tsx"), /You watch the robot train, see why it learns what it does, then check what you learned\./);
assert.match(source("app/learn/[slug]/page.tsx"), /: watch the robot train, see why, then check what you learned\./);

console.log(`course step order: ${COURSE_LESSONS.length} lessons show, explain, then ask`);
