import type { LessonDefinition } from "./lesson.ts";
import { lessonRunConfig } from "./lesson-runs.ts";
import { simulateRun } from "./run-simulation.ts";

/** A short run covers several PPO updates: environment, network and optimizer all show. */
const FINGERPRINT_SAMPLES = 2_048;

/** What a run trains that the fingerprint must cover: its reward preset, its algorithm, its floor mode and its floor. */
function trainedKind(lesson: LessonDefinition, run: LessonDefinition["runs"][number]) {
  const config = lessonRunConfig(lesson, run, lesson.control?.suggested ?? null);
  return `${config.rewardPreset}/${config.algorithmId}/${run.floors ?? "fixed"}/${run.level ? JSON.stringify(run.level) : "scenario"}`;
}

/**
 * The runs the fingerprint simulates: the first run of every reward preset, algorithm, floor
 * mode and floor the lesson trains, so a change to any reward it pays, any learner it runs or
 * any floor it trains on shows up (Lesson 4's first run pays only at the goal, Lesson 7 trains
 * PPO and DQN, Lesson 9's robot B trains on random floors, Lesson 5's part 2 on its detour floor).
 */
export function fingerprintRuns(lesson: LessonDefinition) {
  const runs = lesson.runs.filter((run) => !run.benchmarkOnly);
  return runs.filter((run, index) => runs.findIndex((other) => trainedKind(lesson, other) === trainedKind(lesson, run)) === index);
}

/**
 * The engine state after short runs on the lesson's seed. It changes whenever the
 * environment, the reward, the network or the optimizer change, which is exactly when the
 * committed lesson numbers must be measured again.
 */
export function lessonEngineFingerprint(lesson: LessonDefinition) {
  return fingerprintRuns(lesson).map((run) => {
    const result = simulateRun({
      scenario: lesson.scenario,
      robotId: lesson.robot,
      config: lessonRunConfig(lesson, run, lesson.control?.suggested ?? null),
      floors: run.floors,
      level: run.level,
      seed: lesson.seed,
      sampleBudget: FINGERPRINT_SAMPLES,
    });
    return `${result.policyStateFingerprint}:${result.tries}`;
  }).join("|");
}
