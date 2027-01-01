// The lab's soft lock (vision §10, decided 18.10.2026): the lab is open from the start. Settings
// the learner met in a finished lesson come first; the rest sit under "All settings", the ones a
// lesson teaches with "Learn this in Lesson {n}". Every setting stays usable.
import type { TrainingConfig } from "../types.ts";
import type { CourseProgress } from "./progress.ts";

export type SettingLesson = { readonly slug: string; readonly number: number };

/**
 * The lesson that teaches each setting. Numbers are copied here so the lab does not load every
 * lesson definition; `scripts/lab-unlocks-smoke.ts` checks them against the registry.
 */
export const SETTING_LESSONS: Readonly<Partial<Record<keyof TrainingConfig, SettingLesson>>> = {
  learningRate: { slug: "learning-rate", number: 2 },
  exploration: { slug: "exploration", number: 3 },
  rewardPreset: { slug: "reward-hacking", number: 4 },
  discountFactor: { slug: "discount-factor", number: 5 },
  algorithmId: { slug: "dqn-vs-ppo", number: 7 },
};

export function settingLesson(id: keyof TrainingConfig): SettingLesson | null {
  return SETTING_LESSONS[id] ?? null;
}

/** A setting counts as learned once the learner finished the lesson that teaches it. */
export function learnedSetting(id: keyof TrainingConfig, progress: CourseProgress | null) {
  const lesson = settingLesson(id);
  return lesson !== null && progress?.lessons[lesson.slug]?.status === "done";
}

export type SettingGroups<T> = {
  /** Learned settings in lesson order, from any group (γ sits under advanced until learned). */
  readonly learned: readonly T[];
  /** Every other setting of `candidates` in its own order, with the lesson that teaches it. */
  readonly rest: readonly { readonly definition: T; readonly lesson: SettingLesson | null }[];
};

/**
 * Splits the lab's settings: `all` are every setting shown, `candidates` the ones that sit under
 * "All settings" when not learned. Null progress (before hydration, or nothing stored) learns nothing.
 */
export function settingGroups<T extends { readonly id: keyof TrainingConfig }>(all: readonly T[], candidates: readonly T[], progress: CourseProgress | null): SettingGroups<T> {
  const learned = all
    .filter(({ id }) => learnedSetting(id, progress))
    .toSorted((left, right) => settingLesson(left.id)!.number - settingLesson(right.id)!.number);
  const rest = candidates
    .filter(({ id }) => !learnedSetting(id, progress))
    .map((definition) => ({ definition, lesson: settingLesson(definition.id) }));
  return { learned, rest };
}

/**
 * A reset of a settings group (e.g. "Restore advanced defaults") keeps the learned settings,
 * which the lab shows outside that group: γ leaves the advanced section after Lesson 5.
 */
export function keepLearnedSettings(next: TrainingConfig, current: TrainingConfig, progress: CourseProgress | null): TrainingConfig {
  const kept = (Object.keys(SETTING_LESSONS) as (keyof TrainingConfig)[]).filter((id) => learnedSetting(id, progress));
  return { ...next, ...Object.fromEntries(kept.map((id) => [id, current[id]])) };
}
