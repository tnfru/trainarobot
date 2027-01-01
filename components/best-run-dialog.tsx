import type { RefObject } from "react";
import { getAlgorithmProfile } from "../lib/algorithms";
import { replayArena } from "../lib/arena";
import { clipExportVisible } from "../lib/replay-clip";
import { POLICY_CONTROL_HZ } from "../lib/robots";
import type { CustomLevel, EpisodeReplay } from "../lib/types";
import { ArenaCanvas } from "./arena-canvas";
import { ArenaViewport } from "./arena-viewport";
import { ModalDialog } from "./modal-dialog";
import type { useBestRunShare } from "./use-best-run-share";

type BestRunDialogProps = {
  bestReplay: EpisodeReplay;
  bestRunTriggerRef: RefObject<HTMLButtonElement | null>;
  customLevel: CustomLevel;
  lidarRays: number;
  share: ReturnType<typeof useBestRunShare>;
};

export function BestRunDialog({ bestReplay, bestRunTriggerRef, customLevel, lidarRays, share }: BestRunDialogProps) {
  const {
    bestPlaybackKey,
    clipError,
    clipRecordingState,
    closeBestRun,
    exportBestRunClip,
    mediaRecorderSupported,
    replayBestRun,
    shareBestRun,
    startClipRecording,
    stopClipRecording,
  } = share;
  const bestArena = replayArena(bestReplay);

  return (
    <ModalDialog ariaLabelledBy="best-run-title" className="best-run-dialog" onClose={closeBestRun} triggerRef={bestRunTriggerRef}>
      <header>
        <div>
          <span>FASTEST SUCCESSFUL RUN · EP {String(bestReplay.episode).padStart(4, "0")}</span>
          <h2 id="best-run-title">Best time: {(bestReplay.steps / POLICY_CONTROL_HZ).toFixed(1)}s</h2>
        </div>
        <button type="button" onClick={closeBestRun} aria-label="Close best run" data-modal-close>×</button>
      </header>
      <div className="best-run-stage">
        <ArenaViewport arena={bestArena}>
          <ArenaCanvas scenario={bestReplay.lesson} customLevel={customLevel} arena={bestArena} robotId={bestReplay.robotId} sensorRigId={bestReplay.sensorRigId} lidarRays={lidarRays} replay={bestReplay} playbackKey={bestPlaybackKey} onReplayPlaybackStart={startClipRecording} onReplayCursorEnd={stopClipRecording} onReplayEnd={replayBestRun} />
        </ArenaViewport>
        <div className="best-run-badge"><span>{getAlgorithmProfile(bestReplay.algorithmId).label} · BEST RUN</span><strong>{bestReplay.steps} STEPS · REWARD {bestReplay.reward.toFixed(1)}</strong></div>
      </div>
      <footer>
        <span>THE REPLAY LOOPS WHILE TRAINING CONTINUES</span>
        <div className="best-run-actions">
          {clipExportVisible(bestReplay, mediaRecorderSupported) && (
            <div className="clip-export-control">
              <button type="button" onClick={exportBestRunClip} disabled={clipRecordingState !== "idle"}>
                {clipRecordingState === "idle" ? "EXPORT CLIP" : "RECORDING…"}
              </button>
              <small>Attach the clip when you share</small>
            </div>
          )}
          <button type="button" onClick={shareBestRun}>SHARE</button>
          <button type="button" onClick={replayBestRun}>↻ REPLAY RUN</button>
        </div>
      </footer>
      {clipError && <p className="clip-export-error" role="alert">{clipError}</p>}
    </ModalDialog>
  );
}
