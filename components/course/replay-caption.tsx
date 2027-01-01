import { REPLAY_REASON_COPY } from "../../lib/replay-status";
import type { EpisodeReplay } from "../../lib/types";
import styles from "./course.module.css";

/**
 * Which try is replaying, out of how many the run has made so far, and how it ended. Replays
 * play in real time, so they trail the run; the total shows how far it is.
 */
export function ReplayCaption({ replay, tries }: { replay: EpisodeReplay; tries: number }) {
  return (
    <p className={styles.replayCaption} data-testid="replay-caption">
      Try {replay.episode.toLocaleString("en-US")} of {Math.max(tries, replay.episode).toLocaleString("en-US")} · {REPLAY_REASON_COPY[replay.reason].replay}
    </p>
  );
}
