// The disjointness proof behind Lesson 9's held-out floors (lib/course/held-out-floors.ts),
// shared by scripts/generalization-smoke.ts (lesson seed) and the course benchmark (all seeds).
//
// A randomised floor is drawn from the environment's random stream at every reset, and only
// resets draw from it: `step` never does (`floorSequenceIgnoresDriving` checks that). So the
// floors a training environment meets are a fixed sequence whatever the policy does, and a
// run of `budget` steps on `n` rollout environments resets each environment at most
// ⌈budget / n⌉ times after its two starting resets (the worker and `simulateRun` both reset
// once on construction and once before the first step). Enumerating that prefix of every
// environment's sequence covers every floor the run can train on.
import { createCourseEnvironment } from "../lib/course/course-environment.ts";
import { HELD_OUT_FLOOR_SEEDS, onHeldOutFloors } from "../lib/course/held-out-floors.ts";
import type { LeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { trainingConfigFromLeaderboard } from "../lib/leaderboard-training-settings.ts";
import { policyEvaluationEnvironment } from "../lib/policy-evaluation.ts";
import type { RobotId } from "../lib/robots.ts";
import { environmentSeed, trainerSeeds } from "../lib/trainer-seeds.ts";
import type { LessonId, Obstacle, TrainingConfig } from "../lib/types.ts";

type Floor = { frame(): { obstacles: Obstacle[] } };

/** A floor's identity: its obstacles, exactly. Stone garden's obstacles do not move. */
export function floorKey(environment: Floor) {
  return JSON.stringify(environment.frame().obstacles);
}

/** The floors the frozen test drives: each held-out seed's environment after the test's own reset. */
export function heldOutFloorKeys(checkpoint: LeaderboardPolicyArtifact) {
  const randomized = onHeldOutFloors(checkpoint);
  const training = trainingConfigFromLeaderboard(randomized.settings.training);
  return HELD_OUT_FLOOR_SEEDS.map((seed) => {
    // As `frozenTries` does: the constructor resets once, each try resets again.
    const environment = policyEvaluationEnvironment(randomized, seed, training);
    environment.reset();
    return floorKey(environment);
  });
}

/** Every randomised floor a course run on `seed` can meet within `budget` steps. */
export function trainingFloorKeys(scenario: LessonId, robotId: RobotId, config: TrainingConfig, seed: number, budget: number) {
  const keys = new Set<string>();
  const resetsPerEnvironment = Math.ceil(budget / config.rolloutEnvironments);
  for (let environmentId = 0; environmentId < config.rolloutEnvironments; environmentId += 1) {
    const environment = createCourseEnvironment(scenario, robotId, config, environmentSeed(trainerSeeds(seed, 0).seed, environmentId), { floors: "randomized" });
    keys.add(floorKey(environment));
    for (let reset = 0; reset <= resetsPerEnvironment; reset += 1) {
      environment.reset();
      keys.add(floorKey(environment));
    }
  }
  return keys;
}

/** Driving between resets leaves the floor sequence unchanged: the bound above holds for any policy. */
export function floorSequenceIgnoresDriving(scenario: LessonId, robotId: RobotId, config: TrainingConfig, seed: number, tries: number) {
  const make = () => createCourseEnvironment(scenario, robotId, config, seed, { floors: "randomized" });
  const resetOnly = make();
  const driven = make();
  let wheel = 0;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    resetOnly.reset();
    driven.reset();
    if (floorKey(resetOnly) !== floorKey(driven)) return false;
    // A fixed, varied drive until the try ends: turns, straights and crashes all happen.
    for (let done = false; !done;) {
      wheel += 1;
      done = driven.step([Math.sin(wheel * 0.37), Math.cos(wheel * 0.11)]).done;
    }
  }
  return true;
}
