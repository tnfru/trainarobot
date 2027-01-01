import type { ArenaDimensions } from "./types.ts";
import type { RobotId } from "./robots.ts";

export type OfficeSeedStream = "training" | "held-out" | "fixed";

const HELD_OUT_NAMESPACE = 0x80000000;
const PAYLOAD_MASK = 0x7fffffff;

function mix32(value: number) {
  let mixed = value >>> 0;
  mixed ^= mixed >>> 16;
  mixed = Math.imul(mixed, 0x7feb352d);
  mixed ^= mixed >>> 15;
  mixed = Math.imul(mixed, 0x846ca68b);
  mixed ^= mixed >>> 16;
  return mixed >>> 0;
}

function hashString(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Training layouts permanently occupy the low half of the 32-bit seed space.
 * Evaluation layouts occupy the high half, so a held-out floor cannot be
 * sampled during training by accident.
 */
export function officeTrainingLayoutSeed(seedRoot: number, episode: number) {
  const root = Number.isFinite(seedRoot) ? Math.trunc(seedRoot) : 0;
  const ordinal = Number.isFinite(episode) ? Math.max(0, Math.trunc(episode)) : 0;
  return mix32(root ^ Math.imul(ordinal + 1, 0x9e3779b1)) & PAYLOAD_MASK;
}

/** `count` evaluation seeds in the high half, derived from a list's own `tag` so lists stay apart. */
export function heldOutSeedList(tag: number, count: number): readonly number[] {
  return Object.freeze(Array.from({ length: count }, (_, index) => (
    (mix32(tag ^ Math.imul(index + 1, 0x85ebca6b)) & PAYLOAD_MASK) | HELD_OUT_NAMESPACE
  ) >>> 0));
}

export const OFFICE_HELD_OUT_EVALUATION_SEEDS = heldOutSeedList(0x4f464649, 32);

export function officeHeldOutEvaluationSeed(index: number) {
  const normalized = Number.isFinite(index) ? Math.max(0, Math.trunc(index)) : 0;
  return OFFICE_HELD_OUT_EVALUATION_SEEDS[normalized % OFFICE_HELD_OUT_EVALUATION_SEEDS.length];
}

export function officeSeedDomain(seed: number) {
  return ((Math.trunc(seed) >>> 0) & HELD_OUT_NAMESPACE) === 0 ? "training" : "held-out";
}

/** Mix context into generator entropy without changing the public stream seed. */
export function officeGeneratorSeed(
  seed: number,
  lesson: 5 | 6 | 7,
  arena: ArenaDimensions,
  robotId: RobotId,
  attempt: number,
) {
  let value = Math.trunc(seed) >>> 0;
  value ^= Math.imul(lesson, 0x9e3779b1);
  value ^= Math.imul(Math.round(arena.widthMeters * 1_000), 0x85ebca6b);
  value ^= Math.imul(Math.round(arena.heightMeters * 1_000), 0xc2b2ae35);
  value ^= hashString(robotId);
  value ^= Math.imul(attempt + 1, 0x27d4eb2d);
  return mix32(value);
}
