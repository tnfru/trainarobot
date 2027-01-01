import { useCallback, useEffect, useRef, useState } from "react";
import { nextClipRecordingState, replayClipFilename, replayShareText, webmRecorderMimeType, type ClipRecordingState } from "../lib/replay-clip";
import { replayLink, type LinkableReplay } from "../lib/replay-link";
import { shareTextAndUrl } from "./share-link";

/** Playback, WebM clip export and sharing of one run: the lab's best run or a replay link's. */
export function useBestRunShare(bestReplay: LinkableReplay | null, setIsBestRunOpen: (open: boolean) => void) {
  const [bestPlaybackKey, setBestPlaybackKey] = useState(0);
  const [mediaRecorderSupported, setMediaRecorderSupported] = useState(false);
  const [clipRecordingState, setClipRecordingState] = useState<ClipRecordingState>("idle");
  const [clipError, setClipError] = useState<string | null>(null);
  const clipRecorderRef = useRef<MediaRecorder | null>(null);
  const clipRecordingStateRef = useRef<ClipRecordingState>("idle");
  const clipReplayRef = useRef<LinkableReplay | null>(null);
  const discardClipRef = useRef(false);

  useEffect(() => {
    const updateSupport = window.setTimeout(() => {
      const mimeType = typeof MediaRecorder === "undefined"
        ? null
        : webmRecorderMimeType(
          MediaRecorder.isTypeSupported("video/webm"),
          MediaRecorder.isTypeSupported("video/webm;codecs=vp8"),
        );
      setMediaRecorderSupported(typeof HTMLCanvasElement.prototype.captureStream === "function" && mimeType !== null);
    }, 0);
    return () => window.clearTimeout(updateSupport);
  }, []);

  useEffect(() => {
    clipRecordingStateRef.current = clipRecordingState;
  }, [clipRecordingState]);

  useEffect(() => () => {
    discardClipRef.current = true;
    if (clipRecorderRef.current?.state === "recording") clipRecorderRef.current.stop();
  }, []);

  const replayBestRun = useCallback(() => {
    setBestPlaybackKey((current) => current + 1);
  }, []);

  const stopClipRecording = useCallback(() => {
    const recorder = clipRecorderRef.current;
    if (recorder?.state === "recording") recorder.stop();
  }, []);

  const transitionClipRecording = useCallback((event: "request" | "playback-started" | "playback-ended" | "failed") => {
    const next = nextClipRecordingState(clipRecordingStateRef.current, event);
    clipRecordingStateRef.current = next;
    setClipRecordingState(next);
    return next;
  }, []);

  const startClipRecording = useCallback((canvas: HTMLCanvasElement) => {
    if (clipRecordingStateRef.current !== "requested") return;
    const replay = clipReplayRef.current;
    if (!replay) return;
    try {
      const stream = canvas.captureStream(30);
      const mimeType = webmRecorderMimeType(
        MediaRecorder.isTypeSupported("video/webm"),
        MediaRecorder.isTypeSupported("video/webm;codecs=vp8"),
      );
      if (!mimeType) throw new Error("WebM recording is unsupported");
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const clip = new Blob(chunks, { type: recorder.mimeType || "video/webm" });
        if (!discardClipRef.current) {
          if (clip.size > 0) {
            const url = URL.createObjectURL(clip);
            const link = document.createElement("a");
            link.href = url;
            link.download = replayClipFilename(replay);
            link.click();
            URL.revokeObjectURL(url);
          } else {
            setClipError("The clip could not be recorded.");
          }
        }
        clipRecorderRef.current = null;
        transitionClipRecording("playback-ended");
      };
      recorder.start();
      clipRecorderRef.current = recorder;
      transitionClipRecording("playback-started");
    } catch {
      setClipError("The clip could not be recorded.");
      transitionClipRecording("failed");
    }
  }, [transitionClipRecording]);

  const exportBestRunClip = useCallback(() => {
    if (!bestReplay || !mediaRecorderSupported || clipRecordingStateRef.current !== "idle") return;
    clipReplayRef.current = bestReplay;
    discardClipRef.current = false;
    setClipError(null);
    transitionClipRecording("request");
    replayBestRun();
  }, [bestReplay, mediaRecorderSupported, replayBestRun, transitionClipRecording]);

  // The link is made ahead of the click: Safari lets a click open the share sheet only if no
  // await comes between them.
  const [preparedLink, setPreparedLink] = useState<{ replay: LinkableReplay; url: string } | null>(null);
  useEffect(() => {
    if (!bestReplay) return;
    let current = true;
    replayLink(window.location.origin, bestReplay)
      .then((url) => {
        if (current) setPreparedLink({ replay: bestReplay, url });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [bestReplay]);

  const shareBestRun = useCallback(async () => {
    if (!bestReplay) return;
    // The link plays this run. Until it is ready, or without CompressionStream (older
    // browsers), it points to the lab, where the run happened; "/" is the course landing since #29.
    const shareUrl = preparedLink?.replay === bestReplay ? preparedLink.url : new URL("/lab/", window.location.origin).toString();
    await shareTextAndUrl(replayShareText(bestReplay), shareUrl);
  }, [bestReplay, preparedLink]);

  const closeBestRun = useCallback(() => {
    discardClipRef.current = true;
    stopClipRecording();
    setIsBestRunOpen(false);
  }, [setIsBestRunOpen, stopClipRecording]);

  return {
    bestPlaybackKey,
    mediaRecorderSupported,
    clipRecordingState,
    clipError,
    replayBestRun,
    stopClipRecording,
    startClipRecording,
    exportBestRunClip,
    shareBestRun,
    closeBestRun,
  };
}
