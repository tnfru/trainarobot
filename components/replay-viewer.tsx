"use client";

import { useEffect, useState } from "react";
import { DEFAULT_CUSTOM_LEVEL } from "../lib/config";
import { clipExportVisible } from "../lib/replay-clip";
import { decodeReplayPayload, replayLinksSupported, type LinkedReplay } from "../lib/replay-link";
import { getRobotProfile, POLICY_CONTROL_HZ } from "../lib/robots";
import { ArenaCanvas } from "./arena-canvas";
import { ArenaViewport } from "./arena-viewport";
import { LegalPage } from "./legal-page";
import { replayHeadline } from "./replay-headline";
import styles from "./replay-viewer.module.css";
import { useBestRunShare } from "./use-best-run-share";

type ViewerState = { status: "loading" } | { status: "broken" } | { status: "unsupported" } | { status: "ready"; replay: LinkedReplay };

const keepOpen = () => undefined;

const TITLES: Record<Exclude<ViewerState["status"], "ready">, string> = {
  loading: "Loading the replay…",
  broken: "This replay link is broken",
  unsupported: "This browser cannot play replay links",
};

/** Plays the run in the link's fragment; browsers never send the fragment. */
export function ReplayViewer() {
  const [state, setState] = useState<ViewerState>({ status: "loading" });
  const share = useBestRunShare(state.status === "ready" ? state.replay : null, keepOpen);

  useEffect(() => {
    // Only the newest fragment may set the state: back then forward starts two decodes.
    let newest = 0;
    let disposed = false;
    const play = () => {
      const attempt = ++newest;
      if (!replayLinksSupported()) {
        setState({ status: "unsupported" });
        return;
      }
      void decodeReplayPayload(window.location.hash.slice(1)).then((result) => {
        if (disposed || attempt !== newest) return;
        // The headline says "solved", and the lab shares only runs that reached the goal.
        setState(result?.success ? { status: "ready", replay: result } : { status: "broken" });
      });
    };
    // A new fragment on the same path (a link pasted whole into the tab of a cut one, back and
    // forward) is no new page load.
    window.addEventListener("hashchange", play);
    queueMicrotask(play);
    return () => {
      disposed = true;
      window.removeEventListener("hashchange", play);
    };
  }, []);

  if (state.status !== "ready") {
    const title = TITLES[state.status];
    return (
      <LegalPage eyebrow="SHARED REPLAY" title={title}>
        {state.status !== "loading" && (
          <p className={styles.broken} role="alert">
            {state.status === "broken"
              ? "The link is incomplete or was changed, so the run cannot be played."
              : "Open the link in a current browser to watch the run."}
            {" "}<a href="/lab/">Train your own robot in the lab</a>.
          </p>
        )}
      </LegalPage>
    );
  }

  const { replay } = state;
  const profile = getRobotProfile(replay.robotId);
  const seconds = (replay.steps / POLICY_CONTROL_HZ).toFixed(1);
  return (
    <LegalPage eyebrow="SHARED REPLAY" title={replayHeadline(replay)}>
      <div className={styles.stage} style={{ aspectRatio: `${replay.arena.widthMeters} / ${replay.arena.heightMeters}` }}>
        <ArenaViewport arena={replay.arena}>
          <ArenaCanvas
            scenario={replay.lesson}
            customLevel={DEFAULT_CUSTOM_LEVEL}
            arena={replay.arena}
            robotId={replay.robotId}
            sensorRigId={replay.sensorRigId}
            lidarRays={replay.frames[0].lidar.length}
            replay={replay}
            replayDescription={`Animated replay: ${replayHeadline(replay)}`}
            playbackKey={share.bestPlaybackKey}
            onReplayPlaybackStart={share.startClipRecording}
            onReplayCursorEnd={share.stopClipRecording}
            onReplayEnd={share.replayBestRun}
          />
        </ArenaViewport>
      </div>
      <p className={styles.summary}>{profile.name} · {replay.steps} steps · {seconds} s · trained in the browser on Train a Robot</p>
      <div className={styles.actions}>
        <a className={styles.primary} href="/lab/">TRAIN YOUR OWN ROBOT</a>
        <button type="button" onClick={share.replayBestRun}>↻ REPLAY RUN</button>
        {clipExportVisible(replay, share.mediaRecorderSupported) && (
          <div className={styles.clip}>
            <button type="button" onClick={share.exportBestRunClip} disabled={share.clipRecordingState !== "idle"}>
              {share.clipRecordingState === "idle" ? "EXPORT CLIP" : "RECORDING…"}
            </button>
            <small>Attach the clip when you share</small>
          </div>
        )}
      </div>
      {share.clipError && <p className={styles.broken} role="alert">{share.clipError}</p>}
    </LegalPage>
  );
}
