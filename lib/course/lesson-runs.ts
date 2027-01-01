import { courseRunConfig } from "./run-config.ts";
import { runControlValue, type LessonControlValue, type LessonDefinition, type LessonRunDefinition, type LessonSettings } from "./lesson.ts";

/** The training settings a control's value sets: none for the seed, every panel value but the seed. */
function controlSettings(lesson: LessonDefinition, value: LessonControlValue | null) {
  if (!lesson.control || lesson.control.parameter === "seed") return {};
  if (lesson.control.kind === "panel") {
    return Object.fromEntries(Object.entries(value as LessonSettings).filter(([key]) => key !== "seed"));
  }
  return { [lesson.control.parameter]: value };
}

/** Settings of one lesson run; a run without fixed settings takes the control's value. The seed is no setting, see `lessonRunSeed`. */
export function lessonRunConfig(lesson: LessonDefinition, run: LessonRunDefinition, controlValue: LessonControlValue | null) {
  return courseRunConfig({ ...lesson.settings, ...controlSettings(lesson, runControlValue(lesson, run, controlValue)), ...run.settings }, lesson.robot);
}

/** The seed a lesson run trains on: the seed control's value (Lesson 8, Lesson 10's panel), else the lesson seed. */
export function lessonRunSeed(lesson: LessonDefinition, run: LessonRunDefinition, controlValue: LessonControlValue | null) {
  if (lesson.control?.kind === "panel") return (runControlValue(lesson, run, controlValue) as LessonSettings).seed ?? lesson.seed;
  return lesson.control?.parameter === "seed" ? Number(runControlValue(lesson, run, controlValue)) : lesson.seed;
}

/** The scenario a lesson run trains on: "custom" on its own level (Lesson 5's detour floor), else the lesson's. */
export function lessonRunScenario(lesson: LessonDefinition, run: LessonRunDefinition) {
  return run.level ? "custom" as const : lesson.scenario;
}
