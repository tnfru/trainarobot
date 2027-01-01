import type { EpisodeReplay } from "./types.ts";

export function replayCursor(now: number, start: number, frameDuration: number, frameCount: number) {
  const position = Math.max(0, (now - start) / frameDuration);
  const index = Math.min(Math.floor(position), frameCount - 1);
  return { index, progress: Math.min(position - index, 1) };
}

/** Playback-only queue selection: worker state and replay records stay untouched. */
export function nextCompletedReplay(current: EpisodeReplay | null, completed: readonly EpisodeReplay[]) {
  if (!current) return null;
  return completed
    .filter((episode) => episode.episode > current.episode)
    .sort((first, second) => first.episode - second.episode)[0] ?? null;
}

/** A training badge is truthful only while a completed run is visibly replaying. */
export function replayTrainingStatusVisible(running: boolean, replay: EpisodeReplay | null, isEditing: boolean) {
  return running && replay !== null && !isEditing;
}
