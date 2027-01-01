import { betterMedal, medalChallengeById } from "./medals.ts";

// Course progress lives in one versioned localStorage key: the robot name, per lesson the
// status, the prediction and the before/after numbers, and the medals. No ID, no
// timestamps, never sent anywhere. The first write is a lesson start, never a page load,
// so the key stays a function the learner asked for (vision §4, privacy page section 4).
export const COURSE_STORAGE_KEY = "train-a-robot:course";
export const COURSE_PROGRESS_VERSION = 1;
export const ROBOT_NAME_MAX_LENGTH = 24;
/** What the copy calls the robot until the learner names it in Lesson 1. */
export const DEFAULT_ROBOT_NAME = "Robo";
const PREDICTION_MAX_LENGTH = 32;
/** The removed first-visit tutorial stored "done" or "skipped" here; the course reads it and deletes it on its next write. */
export const TUTORIAL_STORAGE_KEY = "train-a-robot:tutorial";
/** The old tutorial taught what Lesson 2 teaches. */
const TUTORIAL_LESSON_SLUG = "learning-rate";

export type LessonStatus = "started" | "done";
export type Medal = "bronze" | "silver" | "gold";

export type LessonProgress = {
  status: LessonStatus;
  prediction: string | null;
  /** Lesson metric of the first and the changed run, 0 to 1. */
  before: number | null;
  after: number | null;
};

export type CourseProgress = {
  version: typeof COURSE_PROGRESS_VERSION;
  robotName: string | null;
  lessons: Record<string, LessonProgress>;
  medals: Record<string, Medal>;
};

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function emptyProgress(): CourseProgress {
  return { version: COURSE_PROGRESS_VERSION, robotName: null, lessons: {}, medals: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rate(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function lessonProgress(value: unknown): LessonProgress | null {
  if (!isRecord(value) || (value.status !== "started" && value.status !== "done")) return null;
  return {
    status: value.status,
    prediction: typeof value.prediction === "string" ? value.prediction.slice(0, PREDICTION_MAX_LENGTH) : null,
    before: rate(value.before),
    after: rate(value.after),
  };
}

/** A name the learner typed or storage held: trimmed and capped; blank means none (the copy says "Robo"). */
export function robotName(value: unknown) {
  if (typeof value !== "string") return null;
  // Code points, not UTF-16 units, so the cap never leaves half a surrogate pair behind.
  return Array.from(value.trim()).slice(0, ROBOT_NAME_MAX_LENGTH).join("").trim() || null;
}

/** Stored text is user-controlled: keep only the shape this version knows. */
function parseProgress(raw: string | null): CourseProgress | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.version !== COURSE_PROGRESS_VERSION) return null;
  const progress = emptyProgress();
  progress.robotName = robotName(value.robotName);
  // fromEntries defines plain properties, so a stored "__proto__" key stays data.
  if (isRecord(value.lessons)) {
    progress.lessons = Object.fromEntries(Object.entries(value.lessons).flatMap(([slug, entry]) => {
      const lesson = lessonProgress(entry);
      return lesson ? [[slug, lesson]] : [];
    }));
  }
  if (isRecord(value.medals)) {
    progress.medals = Object.fromEntries(Object.entries(value.medals).filter((entry): entry is [string, Medal] => (
      medalChallengeById(entry[0]) !== null && (entry[1] === "bronze" || entry[1] === "silver" || entry[1] === "gold")
    )));
  }
  return progress;
}

function migratedProgress(storage: ReadableStorage): CourseProgress {
  const progress = emptyProgress();
  if (storage.getItem(TUTORIAL_STORAGE_KEY) === "done") {
    progress.lessons[TUTORIAL_LESSON_SLUG] = { status: "done", prediction: null, before: null, after: null };
  }
  return progress;
}

/** Reads without writing. A first visit after the old tutorial sees Lesson 2 as done. */
export function readCourseProgress(storage: ReadableStorage): CourseProgress {
  try {
    return parseProgress(storage.getItem(COURSE_STORAGE_KEY)) ?? migratedProgress(storage);
  } catch {
    return emptyProgress();
  }
}

function withLesson(progress: CourseProgress, slug: string, change: (lesson: LessonProgress | undefined) => LessonProgress): CourseProgress {
  return { ...progress, lessons: { ...progress.lessons, [slug]: change(progress.lessons[slug]) } };
}

/**
 * Storage can throw (blocked storage, private modes, a full quota). Then progress lives in
 * memory for the page, which beats breaking the lesson. While storage works, every read
 * and write starts from storage, so another tab's progress is never overwritten.
 */
export function createCourseProgressStore(getStorage: () => WritableStorage) {
  /** Set only after a write failed. */
  let memory: CourseProgress | null = null;

  const read = (): CourseProgress => {
    if (memory) return memory;
    try {
      return readCourseProgress(getStorage());
    } catch {
      return emptyProgress();
    }
  };

  const update = (change: (progress: CourseProgress) => CourseProgress) => {
    const next = change(read());
    try {
      getStorage().setItem(COURSE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      memory = next;
      return next;
    }
    // The course key now carries the migrated tutorial outcome; the old key has served its purpose.
    try {
      getStorage().removeItem(TUTORIAL_STORAGE_KEY);
    } catch {}
    return next;
  };

  return {
    read,
    startLesson: (slug: string) => update((progress) => withLesson(progress, slug, (lesson) => (
      lesson ?? { status: "started", prediction: null, before: null, after: null }
    ))),
    /** Lesson 1 asks for the name; a blank name falls back to the default. */
    setRobotName: (name: string) => update((progress) => ({ ...progress, robotName: robotName(name) })),
    /** A prediction starts a new attempt, so the last attempt's numbers go. */
    recordPrediction: (slug: string, prediction: string) => update((progress) => withLesson(progress, slug, (lesson) => ({
      status: lesson?.status ?? "started",
      prediction: prediction.slice(0, PREDICTION_MAX_LENGTH),
      before: null,
      after: null,
    }))),
    /** The medal test's result on a challenge; a stored better medal stays. */
    awardMedal: (challengeId: string, medal: Medal | null) => {
      const current = read();
      const best = medalChallengeById(challengeId) ? betterMedal(current.medals[challengeId], medal) : null;
      if (!best || best === current.medals[challengeId]) return current;
      return update((progress) => ({ ...progress, medals: { ...progress.medals, [challengeId]: best } }));
    },
    /** A single-run lesson has no before number. */
    finishLesson: (slug: string, numbers: { before: number | null; after: number }) => update((progress) => withLesson(progress, slug, (lesson) => ({
      status: "done",
      prediction: lesson?.prediction ?? null,
      before: rate(numbers.before),
      after: rate(numbers.after),
    }))),
  };
}

export type CourseProgressStore = ReturnType<typeof createCourseProgressStore>;
