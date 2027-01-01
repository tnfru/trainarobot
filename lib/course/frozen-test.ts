// The course's frozen test (vision §3): a policy snapshot drives tries with no learning and
// no action noise, by the leaderboard's evaluation rule (PPO actor mean, DQN argmax). The
// landing's demo robot, the speed guard's checkpoints, Lessons 7, 9 and 10 and the medals
// all run it.
//
// API:
//   runFrozenTest({ checkpoint, seeds, tries }) → { tries, goals, successRate, seeds }
//     checkpoint  a LeaderboardPolicyArtifact: the trainer worker's `policy-snapshot` answer,
//                 or a bundled policy from `loadBundledPolicy` (lib/course/checkpoints.ts)
//     seeds       the test seeds; each seed is one floor with its own environment
//     tries       tries per seed, one after another on that floor
//     successRate goals / (seeds × tries), 0 to 1
//   frozenTries(checkpoint, seed).next() → the same tries one at a time, with the frames the
//     arena plays (`ArenaCanvas` replay).
//   frozenTestArtifact(plan, checkpoint) → the policy as a lesson's test drives it: on random
//     floors for a plan with `floors: "randomized"` (Lesson 9), else as it trained. The
//     benchmark and the page both go through it.
// Deterministic: the same checkpoint and seeds give the same result. Nothing here builds a
// trainer, so no update can happen.
import type { LeaderboardPolicyArtifact } from "../leaderboard.ts";
import { trainingConfigFromLeaderboard } from "../leaderboard-training-settings.ts";
import { policyEvaluationEnvironment, runPolicyEvaluationEpisode } from "../policy-evaluation.ts";
import type { ReplayFrame } from "../types.ts";
import { onHeldOutFloors } from "./held-out-floors.ts";

export type FrozenTryOutcome = {
  success: boolean;
  reason: "goal" | "collision" | "timeout";
  steps: number;
};

export type FrozenTry = FrozenTryOutcome & { frames: ReplayFrame[] };

export type FrozenTestOptions = {
  checkpoint: LeaderboardPolicyArtifact;
  seeds: readonly number[];
  tries: number;
};

export type FrozenTestResult = {
  tries: number;
  goals: number;
  successRate: number;
  seeds: { seed: number; goals: number; tries: FrozenTryOutcome[] }[];
};

/** Tries on one seed's floor, one after another, each recorded every second step like a training replay. */
export function frozenTries(checkpoint: LeaderboardPolicyArtifact, seed: number) {
  const environment = policyEvaluationEnvironment(checkpoint, seed, trainingConfigFromLeaderboard(checkpoint.settings.training));
  return {
    next(): FrozenTry {
      const observation = environment.reset();
      const frames = [environment.frame()];
      const outcome = runPolicyEvaluationEpisode(checkpoint, environment, observation, ({ done }, step) => {
        if (step % 2 === 0 || done) frames.push(environment.frame());
      });
      return { ...outcome, frames };
    },
  };
}

export function runFrozenTest({ checkpoint, seeds, tries }: FrozenTestOptions): FrozenTestResult {
  if (seeds.length < 1 || seeds.some((seed) => !Number.isSafeInteger(seed))) throw new Error("A frozen test needs integer seeds");
  if (!Number.isSafeInteger(tries) || tries < 1) throw new Error("A frozen test needs at least one try per seed");
  const perSeed = seeds.map((seed) => {
    const player = frozenTries(checkpoint, seed);
    const outcomes = Array.from({ length: tries }, (): FrozenTryOutcome => {
      const { success, reason, steps } = player.next();
      return { success, reason, steps };
    });
    return { seed, goals: outcomes.filter(({ success }) => success).length, tries: outcomes };
  });
  const goals = perSeed.reduce((sum, { goals: seedGoals }) => sum + seedGoals, 0);
  const total = seeds.length * tries;
  return { tries: total, goals, successRate: goals / total, seeds: perSeed };
}

export function frozenTestArtifact(plan: { readonly floors?: "randomized" }, checkpoint: LeaderboardPolicyArtifact): LeaderboardPolicyArtifact {
  return plan.floors === "randomized" ? onHeldOutFloors(checkpoint) : checkpoint;
}
