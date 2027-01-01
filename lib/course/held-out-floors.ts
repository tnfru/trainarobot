// Lesson 9's held-out test (vision §3): 50 randomised Stone garden floors no lesson run trains
// on, driven by the frozen test (lib/course/frozen-test.ts), one try per floor.
//
// The floors follow the office-generalization contract (lib/office-seeds.ts): the test seeds
// sit in the high half of the 32-bit seed space, a fixed list derived from its own tag. A
// randomised Stone garden floor is not a seed but a draw from the environment's random
// stream, so `scripts/generalization-smoke.ts` proves the floors themselves disjoint: it
// enumerates every floor a lesson run on the course seeds can reach within its budget and
// finds none of these among them.
// Imports stay clear of the training modules: the frozen test goes through `onHeldOutFloors`
// (scripts/frozen-test-smoke.ts checks that no update can happen there).
import type { LeaderboardPolicyArtifact } from "../leaderboard.ts";
import { DEFAULT_CUSTOM_LEVEL } from "../config.ts";
import { environmentLayoutFingerprint } from "../environment-identity.ts";
import { validatedObstacleLayoutModeForLesson } from "../obstacle-layout.ts";
import { heldOutSeedList } from "../office-seeds.ts";

export const HELD_OUT_FLOOR_COUNT = 50;

/** The frozen test's seeds, "L9HH" its list's tag: each one is one held-out floor (one try in randomized mode). */
export const HELD_OUT_FLOOR_SEEDS = heldOutSeedList(0x4c394848, HELD_OUT_FLOOR_COUNT);

/**
 * The same policy on randomised floors: a robot trained on the fixed layout takes the same
 * test as one trained with "Randomize every episode". The floor (level, arena) stays.
 */
export function onHeldOutFloors(checkpoint: LeaderboardPolicyArtifact): LeaderboardPolicyArtifact {
  if (checkpoint.environment.obstacleLayoutMode === "randomized") return checkpoint;
  const { environment } = checkpoint;
  if (environment.obstacleLayoutMode !== "fixed" || validatedObstacleLayoutModeForLesson(environment.level, "randomized") !== "randomized") {
    throw new Error(`The held-out test needs a Stone garden policy, not ${environment.obstacleLayoutMode} on level ${environment.level}`);
  }
  return {
    ...checkpoint,
    environment: { ...environment, obstacleLayoutMode: "randomized", layoutFingerprint: environmentLayoutFingerprint(environment.level, DEFAULT_CUSTOM_LEVEL, "randomized") },
  };
}
