import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clipExportVisible,
  nextClipRecordingState,
  replayClipFilename,
  replayShareText,
  webmRecorderMimeType,
} from "../lib/replay-clip.ts";
import type { EpisodeReplay } from "../lib/types.ts";
import { labPageSource } from "./lab-page-source.ts";

const replay: Pick<EpisodeReplay, "lesson" | "steps" | "frames"> = {
  lesson: 3,
  steps: 42,
  frames: [{ x: 0, y: 0, heading: 0, goalX: 1, goalY: 1, lidar: [], obstacles: [] }],
};

assert.equal(replayClipFilename(replay), "train-a-robot-level3.webm");
assert.equal(replayShareText(replay), "My robot solved level 3 in 42 steps on trainarobot.run");
assert.equal(clipExportVisible(null, true), false, "clip export needs a completed replay");
assert.equal(clipExportVisible(replay, false), false, "clip export must disappear without MediaRecorder support");
assert.equal(clipExportVisible(replay, true), true, "clip export must appear for supported completed replays");
assert.equal(webmRecorderMimeType(true, true), "video/webm");
assert.equal(webmRecorderMimeType(false, true), "video/webm;codecs=vp8");
assert.equal(webmRecorderMimeType(false, false), null, "unsupported WebM recording must keep export hidden");
assert.equal(nextClipRecordingState("idle", "request"), "requested");
assert.equal(nextClipRecordingState("requested", "playback-started"), "recording");
assert.equal(nextClipRecordingState("recording", "playback-ended"), "idle");
assert.equal(nextClipRecordingState("recording", "failed"), "idle");

const page = labPageSource;
const arenaCanvas = readFileSync(new URL("../components/arena-canvas.tsx", import.meta.url), "utf8");
assert.ok(page.includes('typeof MediaRecorder === "undefined"'), "MediaRecorder feature detection must gate export visibility");
assert.ok(page.includes('MediaRecorder.isTypeSupported("video/webm;codecs=vp8")'), "WebM recording must fall back to VP8 when needed");
assert.ok(page.includes('canvas.captureStream(30)'), "recording must use the visible arena canvas at 30 fps");
assert.ok(page.includes('navigator.share({ title: "Train a Robot", text, url })'), "supported browsers must use the native share sheet");
assert.ok(page.includes('https://x.com/intent/post'), "desktop sharing must fall back to the X intent");
assert.ok(page.includes("Attach the clip when you share"), "the manual attachment note must remain visible");
assert.ok(page.includes("replayLink(window.location.origin, bestReplay)"), "a shared run links to its own replay page (#3)");
// Safari needs the click's user activation at navigator.share: no await may come before it.
assert.ok(page.includes("await shareTextAndUrl(replayShareText(bestReplay), shareUrl"), "the share link must be ready before the click");
assert.ok(page.includes('new URL("/lab/", window.location.origin)'), "without CompressionStream a shared run falls back to the lab, where it happened");
assert.ok(page.includes("clipExportVisible(bestReplay, mediaRecorderSupported)"), "export must render only for supported completed replays");
assert.equal(page.includes("OffscreenCanvas"), false, "Phase 1 must reuse the visible canvas instead of creating an offscreen renderer");
assert.ok(arenaCanvas.includes("onReplayCursorEnd?.()"), "recording must stop when replayCursor reaches the final frame");
console.log("replay share smoke passed");
