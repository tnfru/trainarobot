import assert from "node:assert/strict";
import { keepLearnedSettings, learnedSetting, SETTING_LESSONS, settingGroups } from "../lib/course/lab-unlocks.ts";
import { DEFAULT_TRAINING_CONFIG } from "../lib/config.ts";
import { COURSE_PROGRESS_VERSION, type CourseProgress } from "../lib/course/progress.ts";
import { lessonBySlug } from "../lib/course/registry.ts";
import { restoreAdvancedDefaults, trainingParameterDefinitions } from "../lib/training-parameters.ts";

// Every setting names the lesson that teaches it, by its real number.
for (const [id, lesson] of Object.entries(SETTING_LESSONS)) {
  assert.equal(lessonBySlug(lesson.slug)?.number, lesson.number, `${id}: Lesson ${lesson.number} is ${lesson.slug}`);
}

const progress = (done: string[]): CourseProgress => ({
  version: COURSE_PROGRESS_VERSION,
  robotName: null,
  medals: {},
  lessons: Object.fromEntries(done.map((slug) => [slug, { status: "done", prediction: null, before: null, after: null }])),
});

const definitions = trainingParameterDefinitions("ppo", "turtlebot3");
const basics = definitions.filter(({ group }) => group === "basic");
const ids = (list: readonly { id: string }[]) => list.map(({ id }) => id);

// A fresh profile learned nothing: every basic setting sits under "All settings", in its own
// order, and the taught ones name their lesson.
{
  const groups = settingGroups(definitions, basics, null);
  assert.deepEqual(groups.learned, []);
  assert.deepEqual(groups.rest.map(({ definition }) => definition.id), ids(basics), "the order stays the lab's");
  assert.deepEqual(
    groups.rest.flatMap(({ definition, lesson }) => lesson ? [`${definition.id}:${lesson.number}`] : []),
    ["algorithmId:7", "learningRate:2", "exploration:3", "rewardPreset:4"],
  );
  assert.deepEqual(settingGroups(definitions, basics, progress([])), groups, "empty progress is a fresh profile");
}

// Finished lessons move their settings to the top, in lesson order, γ out of the advanced group too.
{
  const groups = settingGroups(definitions, basics, progress(["dqn-vs-ppo", "learning-rate", "discount-factor"]));
  assert.deepEqual(ids(groups.learned), ["learningRate", "discountFactor", "algorithmId"]);
  assert.ok(!groups.rest.some(({ definition }) => ["learningRate", "algorithmId"].includes(definition.id)));
  assert.ok(groups.rest.some(({ definition }) => definition.id === "exploration"), "a lesson not done keeps its setting below");
  assert.equal(learnedSetting("discountFactor", progress(["discount-factor"])), true);
}

// A lesson only started teaches nothing yet; a setting no lesson teaches is never "learned".
{
  const started: CourseProgress = { ...progress([]), lessons: { exploration: { status: "started", prediction: null, before: null, after: null } } };
  assert.equal(learnedSetting("exploration", started), false);
  assert.equal(learnedSetting("lidarRays", progress(["trial-and-error", "learning-rate"])), false);
}

// "Restore advanced defaults" leaves γ alone once it sits under "From your lessons", out of
// the advanced section's sight; before Lesson 5 it is an advanced setting and resets.
{
  const tuned = { ...DEFAULT_TRAINING_CONFIG, discountFactor: 0.8, ppoClipRange: 0.3 };
  const learned = keepLearnedSettings(restoreAdvancedDefaults(tuned), tuned, progress(["discount-factor"]));
  assert.equal(learned.discountFactor, 0.8);
  assert.equal(learned.ppoClipRange, 0.2);
  assert.equal(keepLearnedSettings(restoreAdvancedDefaults(tuned), tuned, progress([])).discountFactor, 0.99);
}

console.log("lab unlocks smoke passed");
