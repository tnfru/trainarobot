// The trainer's random streams. The lab keeps one fixed seed and gives every policy reset
// a new initialisation (the session id). A course run passes its own seed instead, so two
// runs with the same seed start from the same policy and see the same floors, whatever
// happened in the worker before. The worker, the course benchmark and the smokes all
// derive their streams here.

/** The lab's fixed seed. */
export const LAB_SEED = 1337;
const ENGINE_STREAM = 0x9e3779b9;
const ENVIRONMENT_STREAM = 0x85ebca6b;

export type TrainerSeeds = {
  /** The seed the run reports in stats, replays and policy metadata. */
  readonly seed: number;
  /** Seed of the engine's random stream: policy initialisation and action noise. */
  readonly engine: number;
};

/**
 * `runSeed` null is the lab: the engine stream follows the session id. An explicit run seed
 * ignores the session id, as the benchmarks always did.
 */
export function trainerSeeds(runSeed: number | null, sessionId: number): TrainerSeeds {
  if (runSeed === null) return { seed: LAB_SEED, engine: LAB_SEED ^ Math.imul(sessionId + 1, ENGINE_STREAM) };
  return { seed: runSeed, engine: runSeed ^ Math.imul(1, ENGINE_STREAM) };
}

/** Seed of one rollout environment; it never depended on the session id. */
export function environmentSeed(seed: number, environmentId: number) {
  return seed ^ Math.imul(environmentId + 1, ENVIRONMENT_STREAM);
}
