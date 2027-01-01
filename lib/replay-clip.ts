import type { EpisodeReplay } from "./types";

/** What clip export and share text read: a lab run or one opened from a replay link. */
type ClipReplay = Pick<EpisodeReplay, "lesson" | "steps" | "frames">;

export type ClipRecordingState = "idle" | "requested" | "recording";
export type ClipRecordingEvent = "request" | "playback-started" | "playback-ended" | "failed";

export function nextClipRecordingState(state: ClipRecordingState, event: ClipRecordingEvent): ClipRecordingState {
  if (event === "failed" || event === "playback-ended") return "idle";
  if (event === "request") return state === "idle" ? "requested" : state;
  return state === "requested" ? "recording" : state;
}

export function clipExportVisible(replay: ClipReplay | null, mediaRecorderSupported: boolean) {
  return replay !== null && replay.frames.length > 0 && mediaRecorderSupported;
}

export function webmRecorderMimeType(supportsWebm: boolean, supportsVp8: boolean) {
  if (supportsWebm) return "video/webm";
  return supportsVp8 ? "video/webm;codecs=vp8" : null;
}

export function replayClipFilename(replay: ClipReplay) {
  return `train-a-robot-level${replay.lesson}.webm`;
}

export function replayShareText(replay: ClipReplay) {
  return `My robot solved level ${replay.lesson} in ${replay.steps} steps on trainarobot.run`;
}
