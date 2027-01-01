import type { EpisodeReplay } from "../types.ts";

/** The trail fan shows the paths of the last 20 tries (vision §3, Lesson 3). */
export const TRAIL_FAN_SIZE = 20;

export type TrailPoint = { x: number; y: number };
export type Trail = { points: readonly TrailPoint[]; success: boolean };

/** A try's path from the replay frames the trainer already sends. */
export function replayTrail(replay: Pick<EpisodeReplay, "frames" | "success">): Trail {
  return { points: replay.frames.map(({ x, y }) => ({ x, y })), success: replay.success };
}

/** Keeps the newest `TRAIL_FAN_SIZE` trails. */
export function withTrail(trails: readonly Trail[], trail: Trail): Trail[] {
  return [...trails, trail].slice(-TRAIL_FAN_SIZE);
}
