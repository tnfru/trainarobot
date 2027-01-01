import type { EpisodeReplay } from "./types";

export function selectBestReplay(current: EpisodeReplay | null, candidate: EpisodeReplay) {
  if (current && (current.algorithmId !== candidate.algorithmId || current.sessionId !== candidate.sessionId)) {
    return candidate.success ? candidate : null;
  }
  if (!candidate.success) return current;
  if (!current || candidate.steps < current.steps) return candidate;
  return current;
}
