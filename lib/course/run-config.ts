import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../config.ts";
import type { RobotId } from "../robots.ts";
import type { TrainingConfig } from "../types.ts";

/**
 * The lesson slider's learning-rate range. PPO's lab range ends at 0.001 and
 * `normalizeTrainingConfig` clamps above it; Lesson 2 needs 0.02 to show steps that are too
 * big, so course runs bypass that one clamp. The lab range stays.
 */
export const COURSE_LEARNING_RATE_RANGE = { minimum: 0.00005, maximum: 0.02 } as const;

/**
 * Settings of one course run: the lab's normalization, the JS CPU backend pinned ("auto"
 * picks WebGPU by a timing test, and WebGPU numerics change the measured result) and the
 * course's own learning-rate range.
 */
export function courseRunConfig(settings: Partial<TrainingConfig>, robotId: RobotId): TrainingConfig {
  return normalizeTrainingConfig(
    { ...DEFAULT_TRAINING_CONFIG, ...settings, computeBackend: "cpu" },
    robotId,
    { learningRateRange: COURSE_LEARNING_RATE_RANGE },
  );
}
