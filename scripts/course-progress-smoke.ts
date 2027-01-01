import assert from "node:assert/strict";
import type { LessonDefinition } from "../lib/course/lesson.ts";
import { nextPathAction } from "../lib/course/next-lesson.ts";
import {
  COURSE_PROGRESS_VERSION,
  COURSE_STORAGE_KEY,
  createCourseProgressStore,
  readCourseProgress,
  DEFAULT_ROBOT_NAME,
  ROBOT_NAME_MAX_LENGTH,
  type CourseProgress,
  TUTORIAL_STORAGE_KEY,
} from "../lib/course/progress.ts";

class RecordingStorage {
  readonly values = new Map<string, string>();
  writes = 0;
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.writes += 1;
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.writes += 1;
    this.values.delete(key);
  }
}

const throwing = {
  getItem(): string | null {
    throw new Error("SecurityError: storage is blocked");
  },
  setItem() {
    throw new Error("QuotaExceededError");
  },
  removeItem() {
    throw new Error("SecurityError: storage is blocked");
  },
};

// Loading never writes, not even the migration.
{
  const storage = new RecordingStorage();
  storage.setItem(TUTORIAL_STORAGE_KEY, "done");
  storage.writes = 0;
  const store = createCourseProgressStore(() => storage);
  const progress = store.read();
  assert.equal(storage.writes, 0, "reading progress must not write");
  assert.equal(storage.values.has(COURSE_STORAGE_KEY), false, "the course key appears only when a lesson starts");
  assert.equal(progress.lessons["learning-rate"]?.status, "done", "tutorial=done marks Lesson 2 as done");
  assert.equal(readCourseProgress(storage).lessons["learning-rate"]?.status, "done");
}

// "skipped" marks nothing; nothing stored is an empty path.
{
  const storage = new RecordingStorage();
  storage.setItem(TUTORIAL_STORAGE_KEY, "skipped");
  assert.deepEqual(readCourseProgress(storage).lessons, {});
  assert.deepEqual(readCourseProgress(new RecordingStorage()).lessons, {});
  assert.equal(readCourseProgress(new RecordingStorage()).robotName, null);
}

// The first write is a lesson start; it carries the version and the migrated lesson.
{
  const storage = new RecordingStorage();
  storage.setItem(TUTORIAL_STORAGE_KEY, "done");
  const store = createCourseProgressStore(() => storage);
  store.startLesson("trial-and-error");
  const stored = JSON.parse(storage.values.get(COURSE_STORAGE_KEY) ?? "null");
  assert.equal(stored.version, COURSE_PROGRESS_VERSION);
  assert.equal(stored.lessons["trial-and-error"].status, "started");
  assert.equal(stored.lessons["learning-rate"].status, "done", "the migration persists with the first write");
  assert.equal(storage.values.has(TUTORIAL_STORAGE_KEY), false, "once migrated, the old tutorial key goes");
}

// Start, predict, finish; replaying a finished lesson keeps its checkmark.
{
  const storage = new RecordingStorage();
  const store = createCourseProgressStore(() => storage);
  store.startLesson("learning-rate");
  store.recordPrediction("learning-rate", "faster");
  store.finishLesson("learning-rate", { before: 0, after: 0.62 });
  let lesson = readCourseProgress(storage).lessons["learning-rate"];
  assert.deepEqual(lesson, { status: "done", prediction: "faster", before: 0, after: 0.62 });
  store.startLesson("learning-rate");
  lesson = readCourseProgress(storage).lessons["learning-rate"];
  assert.equal(lesson?.status, "done", "replaying must not remove the checkmark");
  assert.deepEqual(Object.keys(JSON.parse(storage.values.get(COURSE_STORAGE_KEY) ?? "{}")).sort(), ["lessons", "medals", "robotName", "version"], "no IDs or timestamps");
}

// A new prediction starts a new attempt: the old attempt's numbers do not stay next to it.
{
  const storage = new RecordingStorage();
  const store = createCourseProgressStore(() => storage);
  store.finishLesson("learning-rate", { before: 0, after: 0.62 });
  store.startLesson("learning-rate");
  store.recordPrediction("learning-rate", "stop");
  assert.deepEqual(readCourseProgress(storage).lessons["learning-rate"], { status: "done", prediction: "stop", before: null, after: null });
}

// Garbage, other versions and out-of-range values never reach the page.
{
  const storage = new RecordingStorage();
  storage.setItem(COURSE_STORAGE_KEY, "{not json");
  assert.deepEqual(readCourseProgress(storage).lessons, {});
  storage.setItem(COURSE_STORAGE_KEY, JSON.stringify({ version: 999, robotName: "X", lessons: { "learning-rate": { status: "done" } }, medals: {} }));
  assert.deepEqual(readCourseProgress(storage).lessons, {}, "an unknown version is not read");
  storage.setItem(COURSE_STORAGE_KEY, JSON.stringify({
    version: COURSE_PROGRESS_VERSION,
    robotName: "x".repeat(500),
    lessons: { "learning-rate": { status: "done", prediction: 7, before: 5, after: -1 }, broken: { status: "won" } },
    medals: { "open-mat": "gold", other: "platinum" },
  }));
  const progress = readCourseProgress(storage);
  assert.ok((progress.robotName ?? "").length <= 24, "the robot name is capped");
  assert.deepEqual(progress.lessons, { "learning-rate": { status: "done", prediction: null, before: null, after: null } });
  assert.deepEqual(progress.medals, { "open-mat": "gold" });
}

// Storage errors fall back to memory: the page keeps working and remembers within the visit.
{
  const store = createCourseProgressStore(() => throwing);
  assert.deepEqual(store.read().lessons, {});
  store.startLesson("learning-rate");
  store.finishLesson("learning-rate", { before: 0.1, after: 0.5 });
  assert.equal(store.read().lessons["learning-rate"]?.status, "done");
  const unavailable = createCourseProgressStore(() => {
    throw new Error("localStorage is not available");
  });
  unavailable.startLesson("learning-rate");
  assert.equal(unavailable.read().lessons["learning-rate"]?.status, "started");
}

// Another tab's progress survives: with working storage every read and write starts from storage.
{
  const storage = new RecordingStorage();
  const tabOne = createCourseProgressStore(() => storage);
  const tabTwo = createCourseProgressStore(() => storage);
  tabOne.startLesson("learning-rate");
  tabTwo.finishLesson("learning-rate", { before: 0, after: 0.62 });
  tabOne.startLesson("trial-and-error");
  const lessons = readCourseProgress(storage).lessons;
  assert.equal(lessons["learning-rate"]?.status, "done", "a write in one tab must not undo another tab's progress");
  assert.equal(lessons["trial-and-error"]?.status, "started");
}

// The robot's name: "Robo" until Lesson 1 asks, then stored next to the lessons and kept.
{
  assert.equal(DEFAULT_ROBOT_NAME, "Robo");
  const storage = new RecordingStorage();
  const store = createCourseProgressStore(() => storage);
  assert.equal(store.read().robotName, null, "no name until the learner gives one; the copy shows the default");
  store.startLesson("trial-and-error");
  store.setRobotName("  Pebble  ");
  assert.equal(readCourseProgress(storage).robotName, "Pebble", "the name is stored trimmed");
  store.recordPrediction("trial-and-error", "sometimes");
  store.finishLesson("trial-and-error", { before: null, after: 0.43 });
  assert.equal(readCourseProgress(storage).robotName, "Pebble", "lesson writes keep the name");
  assert.deepEqual(readCourseProgress(storage).lessons["trial-and-error"], { status: "done", prediction: "sometimes", before: null, after: 0.43 }, "a single-run lesson stores only its one number");
  assert.equal(createCourseProgressStore(() => storage).read().robotName, "Pebble", "a reload reads the name back");
  store.setRobotName("   ");
  assert.equal(readCourseProgress(storage).robotName, null, "a blank name falls back to the default");
  store.setRobotName("R".repeat(100));
  assert.equal(readCourseProgress(storage).robotName, "R".repeat(ROBOT_NAME_MAX_LENGTH), "the name is capped");
  store.setRobotName(`${"x".repeat(ROBOT_NAME_MAX_LENGTH - 1)} tail`);
  assert.equal(readCourseProgress(storage).robotName, "x".repeat(ROBOT_NAME_MAX_LENGTH - 1), "capping never leaves a trailing space");
  store.setRobotName(`${"x".repeat(ROBOT_NAME_MAX_LENGTH - 1)}🤖🤖`);
  assert.equal(readCourseProgress(storage).robotName, `${"x".repeat(ROBOT_NAME_MAX_LENGTH - 1)}🤖`, "capping never leaves half a surrogate pair");
}

// Migration: progress stored before Lesson 1 existed (no name) and the old tutorial both read as no name.
{
  const storage = new RecordingStorage();
  storage.setItem(COURSE_STORAGE_KEY, JSON.stringify({ version: COURSE_PROGRESS_VERSION, lessons: { "learning-rate": { status: "done", prediction: "faster", before: 0, after: 0.62 } }, medals: {} }));
  assert.equal(readCourseProgress(storage).robotName, null);
  const store = createCourseProgressStore(() => storage);
  store.setRobotName("Robbie");
  assert.equal(readCourseProgress(storage).lessons["learning-rate"]?.status, "done", "naming keeps earlier progress");
  storage.setItem(COURSE_STORAGE_KEY, JSON.stringify({ version: COURSE_PROGRESS_VERSION, robotName: 42, lessons: {}, medals: {} }));
  assert.equal(readCourseProgress(storage).robotName, null, "a stored name that is not text is dropped");
  const tutorialOnly = new RecordingStorage();
  tutorialOnly.setItem(TUTORIAL_STORAGE_KEY, "done");
  createCourseProgressStore(() => tutorialOnly).setRobotName("Robbie");
  const migrated = readCourseProgress(tutorialOnly);
  assert.equal(migrated.robotName, "Robbie");
  assert.equal(migrated.lessons["learning-rate"]?.status, "done", "the tutorial migration persists with the name");
}

// Keys like __proto__ stay plain data and never swap the prototype.
{
  const storage = new RecordingStorage();
  storage.setItem(COURSE_STORAGE_KEY, `{"version":${COURSE_PROGRESS_VERSION},"robotName":null,"lessons":{"__proto__":{"status":"done"}},"medals":{"__proto__":"gold"}}`);
  const progress = readCourseProgress(storage);
  assert.equal(Object.getPrototypeOf(progress.lessons), Object.prototype);
  assert.equal(Object.getPrototypeOf(progress.medals), Object.prototype);
  assert.equal((progress.lessons as Record<string, unknown>).status, undefined);
}

// Progress stored before medals existed (lessons 1 to 9 done, no medal) reads unchanged; a medal
// joins it and is only ever upgraded; a medal for a challenge without medals is dropped.
{
  const slugs = ["trial-and-error", "learning-rate", "exploration", "reward-hacking", "discount-factor", "value-map", "dqn-vs-ppo", "seeds", "generalization"];
  const lessons = Object.fromEntries(slugs.map((slug, index) => [slug, { status: "done", prediction: "faster", before: index / 10, after: 0.5 }]));
  const storage = new RecordingStorage();
  storage.setItem(COURSE_STORAGE_KEY, JSON.stringify({ version: 1, robotName: "Rover", lessons, medals: {} }));
  const store = createCourseProgressStore(() => storage);
  assert.deepEqual(store.read().lessons, lessons, "lessons 1 to 9 survive");
  assert.deepEqual(store.read().medals, {}, "no medal yet");
  assert.equal(store.awardMedal("stone-garden", "silver").medals["stone-garden"], "silver");
  assert.equal(store.awardMedal("stone-garden", "bronze").medals["stone-garden"], "silver", "a worse test keeps the better medal");
  assert.equal(store.awardMedal("stone-garden", "gold").medals["stone-garden"], "gold");
  assert.equal(store.awardMedal("open-mat", null).medals["open-mat"], undefined, "no medal earned stores nothing");
  const stored = readCourseProgress(storage);
  assert.deepEqual(stored.lessons, lessons, "awarding a medal keeps every lesson");
  assert.equal(stored.robotName, "Rover");
  assert.deepEqual(stored.medals, { "stone-garden": "gold" });
  storage.setItem(COURSE_STORAGE_KEY, JSON.stringify({ version: 1, robotName: null, lessons: {}, medals: { switchbacks: "gold", "open-mat": "bronze" } }));
  assert.deepEqual(readCourseProgress(storage).medals, { "open-mat": "bronze" }, "Switchbacks has no medal");
}

// The landing's primary action follows the path: start, continue at the first lesson not done, or the path.
{
  const lessons = [
    { slug: "one", number: 1, title: "First", minutes: 2 },
    { slug: "two", number: 2, title: "Second", minutes: 3 },
  ] as unknown as LessonDefinition[];
  const progress = (entries: Record<string, "started" | "done">): CourseProgress => ({
    version: COURSE_PROGRESS_VERSION,
    robotName: null,
    medals: {},
    lessons: Object.fromEntries(Object.entries(entries).map(([slug, status]) => [slug, { status, prediction: null, before: null, after: null }])),
  });
  assert.deepEqual(nextPathAction(lessons, null), { href: "/learn/one/", label: "Start Lesson 1 · 2 min" });
  assert.deepEqual(nextPathAction(lessons, progress({})), { href: "/learn/one/", label: "Start Lesson 1 · 2 min" }, "no lesson touched yet is a fresh start");
  assert.deepEqual(nextPathAction(lessons, progress({ "not-built-yet": "done" })), { href: "/learn/one/", label: "Start Lesson 1 · 2 min" }, "progress on a lesson this build does not have is a fresh start");
  assert.deepEqual(nextPathAction(lessons, progress({ one: "started" })), { href: "/learn/one/", label: "Continue: Lesson 1 · First" });
  assert.deepEqual(nextPathAction(lessons, progress({ one: "done" })), { href: "/learn/two/", label: "Continue: Lesson 2 · Second" });
  assert.deepEqual(nextPathAction(lessons, progress({ two: "done" })), { href: "/learn/one/", label: "Continue: Lesson 1 · First" }, "a lesson done out of order leaves the first one open");
  assert.deepEqual(nextPathAction(lessons, progress({ one: "done", two: "done" })), { href: "/learn/", label: "Continue: the learning path" });
}

console.log("course progress smoke passed");
