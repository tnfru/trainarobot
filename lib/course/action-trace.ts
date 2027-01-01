import type { SelectedTrainingAction } from "../training-engine.ts";
import type { FrameAction, ReplayFrame } from "../types.ts";

const numbers = (value: unknown): value is number[] => Array.isArray(value) && value.every((entry) => typeof entry === "number");

/**
 * The action display's record of one step, read from the context the JS CPU engine's action
 * selection returned. Null for a context without it (the WebGPU engine records none; course
 * runs pin the CPU engine).
 */
export function frameAction({ context }: SelectedTrainingAction, samples: number): FrameAction | null {
  if (typeof context !== "object" || context === null) return null;
  const record = context as Record<string, unknown>;
  if (record.algorithmId === "dqn" && typeof record.actionIndex === "number" && numbers(record.qValues) && typeof record.epsilon === "number" && typeof record.explored === "boolean") {
    return { algorithmId: "dqn", actionIndex: record.actionIndex, qValues: record.qValues, epsilon: record.epsilon, explored: record.explored, samples };
  }
  if (record.algorithmId === "ppo" && numbers(record.mean) && numbers(record.sigma)) {
    return { algorithmId: "ppo", mean: record.mean, sigma: record.sigma, samples };
  }
  return null;
}

/** The frame a course run records: the pose plus the action of the step into it. */
export function withFrameAction(frame: ReplayFrame, selected: SelectedTrainingAction, samples: number): ReplayFrame {
  const action = frameAction(selected, samples);
  return action ? { ...frame, action } : frame;
}
