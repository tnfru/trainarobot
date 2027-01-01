// Bundled checkpoints: policies trained ahead of time with the course's own run (JS CPU, PPO,
// product defaults), for the landing's demo robot and the speed guard's "Use a robot trained
// for you". `scripts/generate-course-checkpoints.ts` writes them with a provenance manifest;
// `scripts/course-checkpoint-smoke.ts` fails when the frozen test no longer reproduces the
// manifest, i.e. when the simulator changed under them.
import { arenaDimensionsEqual, DEFAULT_ARENA } from "../arena.ts";
import { DEFAULT_CUSTOM_LEVEL } from "../config.ts";
import { leaderboardPolicyArtifact, leaderboardSettings, validateLeaderboardPolicyArtifact, type LeaderboardPolicyArtifact } from "../leaderboard.ts";
import { obstacleLayoutModeForLesson } from "../obstacle-layout.ts";
import type { PolicySnapshot } from "../policy-snapshot.ts";
import type { AlgorithmId } from "../algorithms.ts";
import type { LessonId, ObstacleLayoutMode, TrainingConfig } from "../types.ts";

/** The lesson seeds the course measures every claim on (vision §2, principle 13). */
export const COURSE_TEST_SEEDS = [1337, 17, 29, 47, 101] as const;

/** The robot and sensor rig every bundled checkpoint drives; previews draw it before the replay loads. */
export const CHECKPOINT_ROBOT = "turtlebot3";
export const CHECKPOINT_SENSOR_RIG = "tb3-lds-02";

export type CourseCheckpointId = "open-mat" | "stone-garden";

/** A policy file the site serves: a course checkpoint, or a lesson run trained ahead of time (Lesson 7). */
export type BundledPolicy = {
  readonly level: LessonId;
  readonly algorithmId: AlgorithmId;
  /** The floors it trained on; "randomized" is "Randomize every episode" (Lesson 9's robot B). */
  readonly floors: ObstacleLayoutMode;
  readonly path: string;
  /** The floor the arena plays it on. A checkpoint's first tries there reach the goal (written by the generator). */
  readonly demoSeed: number;
};

export const COURSE_CHECKPOINTS: Readonly<Record<CourseCheckpointId, BundledPolicy>> = {
  "open-mat": { level: 1, algorithmId: "ppo", floors: "fixed", path: "/checkpoints/open-mat.policy.json", demoSeed: 1 },
  "stone-garden": { level: 2, algorithmId: "ppo", floors: "fixed", path: "/checkpoints/stone-garden.policy.json", demoSeed: 2 },
};

/** The artifact the trainer worker exports for a lab policy on a built-in level. */
export function checkpointArtifact(level: LessonId, training: TrainingConfig, policy: PolicySnapshot, floors: ObstacleLayoutMode = "fixed"): LeaderboardPolicyArtifact {
  const settings = leaderboardSettings({ configVersion: 1, training, metadata: policy.metadata, robotId: CHECKPOINT_ROBOT, sensorRigId: CHECKPOINT_SENSOR_RIG });
  if (!settings) throw new Error(`A checkpoint trains with a leaderboard reward preset, not ${training.rewardPreset}`);
  return leaderboardPolicyArtifact({
    settings,
    level,
    robotId: CHECKPOINT_ROBOT,
    sensorRigId: CHECKPOINT_SENSOR_RIG,
    obstacleLayoutMode: obstacleLayoutModeForLesson(level, floors),
    customLevel: DEFAULT_CUSTOM_LEVEL,
    arena: DEFAULT_ARENA,
    policy,
  });
}

/**
 * Bundled policies accept no migration: an older settings schema, another floor, robot,
 * arena, algorithm or network shape is stale and must be regenerated, never padded or migrated.
 */
export function validateBundledPolicy(value: unknown, { level, algorithmId, floors }: BundledPolicy): LeaderboardPolicyArtifact | null {
  const artifact = validateLeaderboardPolicyArtifact(value);
  if (!artifact
    || artifact.environment.level !== level
    || artifact.environment.robotId !== CHECKPOINT_ROBOT
    || artifact.environment.sensorRigId !== CHECKPOINT_SENSOR_RIG
    || !arenaDimensionsEqual(artifact.environment.arena, DEFAULT_ARENA)
    || artifact.environment.obstacleLayoutMode !== obstacleLayoutModeForLesson(level, floors)
    || artifact.policy.metadata.algorithmId !== algorithmId) return null;
  return artifact;
}

export function validateCourseCheckpoint(value: unknown, id: CourseCheckpointId) {
  return validateBundledPolicy(value, COURSE_CHECKPOINTS[id]);
}

export async function loadBundledPolicy(policy: BundledPolicy, signal?: AbortSignal): Promise<LeaderboardPolicyArtifact> {
  const response = await fetch(policy.path, { signal });
  if (!response.ok) throw new Error(`The trained robot ${policy.path} could not be loaded (${response.status})`);
  const artifact = validateBundledPolicy(await response.json(), policy);
  if (!artifact) throw new Error(`The trained robot ${policy.path} does not fit this simulator version`);
  return artifact;
}
