import type { EpisodeReplay } from "./types";

export type ReplayStatusCopy = {
  label: string;
  detail: string;
  canSkip: boolean;
};

/** Every wording of how a try ended: the lab's status label, the course's replay caption and the learner's own drive. */
export const REPLAY_REASON_COPY: Record<EpisodeReplay["reason"], { label: string; replay: string; drive: string }> = {
  goal: { label: "GOAL", replay: "reached the goal", drive: "You reached the goal." },
  collision: { label: "HIT", replay: "hit a wall", drive: "You hit a wall." },
  timeout: { label: "TIME", replay: "time ran out", drive: "Time ran out." },
};

/** Keep the compact status copy within its reserved mobile control grid. */
export function replayStatusCopy(replay: EpisodeReplay | null, waitingForReplay: boolean, trainingRunning: boolean): ReplayStatusCopy {
  if (replay) {
    return {
      label: "REPLAYING RUN",
      detail: `EP ${String(replay.episode).padStart(4, "0")} · ${REPLAY_REASON_COPY[replay.reason].label}`,
      canSkip: true,
    };
  }
  if (waitingForReplay) {
    return trainingRunning
      ? { label: "WAITING FOR RUN", detail: "TRAINING ACTIVE", canSkip: false }
      : { label: "REPLAY PAUSED", detail: "START TRAINING", canSkip: false };
  }
  return trainingRunning
    ? { label: "FIRST RUN", detail: "TRAINING ACTIVE", canSkip: false }
    : { label: "READY TO TRAIN", detail: "FLOOR IS QUIET", canSkip: false };
}
