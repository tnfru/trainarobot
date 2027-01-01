import { useCallback, useEffect, useRef, useState } from "react";
import type { FinishedLessonRun, LessonControlValue, LessonDefinition, LessonRunDefinition } from "../../lib/course/lesson";
import { lessonRunConfig, lessonRunSeed } from "../../lib/course/lesson-runs";
import { policySigma } from "../../lib/course/policy-sigma";
import { RunTracker, type RunProgress } from "../../lib/course/run-tracker";
import { createSpeedWatch, fallbackRun, hasFallback, type RunProjection } from "../../lib/course/speed-guard";
import { replayTrail, withTrail, type Trail } from "../../lib/course/trails";
import { VALUE_MAP_REFRESH_MS, type ValueMapSummary } from "../../lib/course/value-map";
import type { PolicySnapshot, ValueSnapshot } from "../../lib/policy-snapshot";
import type { EpisodeReplay, TrainerCommand, TrainerEvent, TrainerStats } from "../../lib/types";
import TrainerWorker from "../../workers/trainer.worker?worker";

const PROGRESS_UI_INTERVAL_MS = 200;
const REPLAY_BUFFER = 12;

export type LessonRunState = "idle" | "starting" | "running" | "complete";

export type { FinishedLessonRun };

/**
 * Lesson 6's value networks: the fresh one, the latest refresh while the run trains, and
 * the trained one with its actor at the budget. Null outside a lesson with `valueMap`.
 */
export type LessonValueSnapshots = {
  start: ValueSnapshot | null;
  live: ValueSnapshot | null;
  final: { policy: PolicySnapshot; value: ValueSnapshot } | null;
};

const NO_VALUE_SNAPSHOTS: LessonValueSnapshots = { start: null, live: null, final: null };

/** Browser checks force a slow projection here (`window.__trainARobotForceProjectedSeconds = 120`). */
function forcedProjectedSeconds() {
  const forced = (window as { __trainARobotForceProjectedSeconds?: unknown }).__trainARobotForceProjectedSeconds;
  return typeof forced === "number" && Number.isFinite(forced) && forced >= 0 ? forced : undefined;
}

/**
 * The run controller in the browser: one trainer worker per lesson page, one fixed-budget
 * run at a time, each from a fresh policy on the lesson seed with the JS CPU engine. The
 * worker stops a run at its budget; this hook follows every try and every update for the
 * lesson metric and the "change per update" meter. Early in a run (lib/course/speed-guard.ts) it projects
 * the run's time; a slow device gets the speed guard (vision §5).
 */
export function useLessonTrainer(
  lesson: LessonDefinition,
  onRunComplete: (run: FinishedLessonRun) => void,
  summarizeValues?: (start: ValueSnapshot, end: ValueSnapshot) => ValueMapSummary,
) {
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const pendingRequestRef = useRef<number | null>(null);
  const sessionRef = useRef<number | null>(null);
  const trackerRef = useRef<RunTracker | null>(null);
  const runRef = useRef<{ run: LessonRunDefinition; controlValue: LessonControlValue | null; startedAt: number; startSamples: number; startUpdates: number; speed: ReturnType<typeof createSpeedWatch> } | null>(null);
  const updatesRef = useRef(0);
  const dirtyRef = useRef(false);
  const replaysRef = useRef<EpisodeReplay[]>([]);
  const onRunCompleteRef = useRef(onRunComplete);
  const summarizeValuesRef = useRef(summarizeValues);
  const valueMapRef = useRef(lesson.valueMap === true);
  const valueStartRef = useRef<ValueSnapshot | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<LessonRunState>("idle");
  const [activeRun, setActiveRun] = useState<LessonRunDefinition | null>(null);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [replay, setReplay] = useState<EpisodeReplay | null>(null);
  const [trails, setTrails] = useState<Trail[]>([]);
  const [speedGuard, setSpeedGuard] = useState<RunProjection | null>(null);
  const [valueSnapshots, setValueSnapshots] = useState<LessonValueSnapshots>(NO_VALUE_SNAPSHOTS);

  useEffect(() => {
    onRunCompleteRef.current = onRunComplete;
    summarizeValuesRef.current = summarizeValues;
  });

  useEffect(() => {
    const worker = new TrainerWorker();
    workerRef.current = worker;

    const observe = (stats: TrainerStats) => {
      const tracker = trackerRef.current;
      if (!tracker || stats.sessionId !== sessionRef.current) return false;
      if (stats.updates > updatesRef.current) {
        updatesRef.current = stats.updates;
        const diagnostics = stats.ppoUpdateDiagnostics;
        if (diagnostics) tracker.recordUpdate(diagnostics.approximateKl, stats.samples, policySigma(diagnostics, stats.policyMetadata.actionSize));
      }
      tracker.recordSamples(stats.samples);
      dirtyRef.current = true;
      const current = runRef.current;
      const slow = current?.speed.observe({
        samples: stats.samples - current.startSamples,
        elapsedMs: performance.now() - current.startedAt,
        updates: stats.updates - current.startUpdates,
        forcedSeconds: forcedProjectedSeconds(),
      });
      if (slow) setSpeedGuard(slow);
      return true;
    };

    worker.onmessage = (event: MessageEvent<TrainerEvent>) => {
      const message = event.data;
      if (message.type === "ready") {
        setReady(true);
        return;
      }
      if (message.type === "run-started") {
        if (message.requestId !== pendingRequestRef.current || !runRef.current) return;
        pendingRequestRef.current = null;
        sessionRef.current = message.stats.sessionId;
        trackerRef.current = new RunTracker(runRef.current.run.sampleBudget);
        updatesRef.current = message.stats.updates;
        replaysRef.current = [];
        runRef.current.startedAt = performance.now();
        runRef.current.startSamples = message.stats.samples;
        runRef.current.startUpdates = message.stats.updates;
        setReplay(null);
        setTrails([]);
        valueStartRef.current = message.value ?? null;
        setValueSnapshots({ ...NO_VALUE_SNAPSHOTS, start: message.value ?? null });
        setState("running");
        setProgress(trackerRef.current.progress());
        return;
      }
      if (message.type === "value-snapshot") {
        if (message.sessionId !== sessionRef.current || !trackerRef.current) return;
        setValueSnapshots((current) => ({ ...current, live: message.value }));
        return;
      }
      if (message.type === "runtime-error" || (message.type === "command-rejected" && message.requestId === pendingRequestRef.current)) {
        pendingRequestRef.current = null;
        trackerRef.current = null;
        setSpeedGuard(null);
        setError(message.reason);
        setState("idle");
        return;
      }
      if (message.type === "episode") {
        if (!observe(message.stats)) return;
        trackerRef.current!.recordTry(message.replay.success, message.stats.samples, message.replay.reward, message.replay.reason);
        replaysRef.current = [...replaysRef.current, message.replay].slice(-REPLAY_BUFFER);
        setTrails((current) => withTrail(current, replayTrail(message.replay)));
        setReplay((current) => current ?? message.replay);
        return;
      }
      if (message.type === "stats") {
        observe(message.stats);
        return;
      }
      if (message.type === "run-complete") {
        if (!observe(message.stats) || !runRef.current) return;
        const start = valueStartRef.current;
        const summarize = summarizeValuesRef.current;
        const finished: FinishedLessonRun = {
          run: runRef.current.run,
          controlValue: runRef.current.controlValue,
          progress: trackerRef.current!.progress(),
          seconds: (performance.now() - runRef.current.startedAt) / 1000,
          ...(start && message.snapshot && summarize ? { values: summarize(start, message.snapshot.value) } : {}),
          ...(message.policy ? { policy: message.policy } : {}),
        };
        if (message.snapshot) setValueSnapshots((current) => ({ ...current, live: null, final: message.snapshot! }));
        trackerRef.current = null;
        dirtyRef.current = false;
        setSpeedGuard(null);
        setProgress(finished.progress);
        setState("complete");
        onRunCompleteRef.current(finished);
      }
    };
    worker.onerror = (event) => {
      setError(`${event.message || "The training worker stopped."} Reload the page to train again.`);
      setReady(false);
      setSpeedGuard(null);
      setState("idle");
    };
    const commit = window.setInterval(() => {
      if (!dirtyRef.current || !trackerRef.current) return;
      dirtyRef.current = false;
      setProgress(trackerRef.current.progress());
    }, PROGRESS_UI_INTERVAL_MS);
    // Lesson 6 refreshes its map from the running session; the worker answers between batches.
    const valuePoll = window.setInterval(() => {
      if (!valueMapRef.current || !trackerRef.current || sessionRef.current === null) return;
      worker.postMessage({ type: "value-snapshot", sessionId: sessionRef.current } satisfies TrainerCommand);
    }, VALUE_MAP_REFRESH_MS);
    return () => {
      window.clearInterval(commit);
      window.clearInterval(valuePoll);
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const startRun = useCallback((run: LessonRunDefinition, controlValue: LessonControlValue | null) => {
    const worker = workerRef.current;
    if (!worker || !ready) return;
    const requestId = ++requestIdRef.current;
    pendingRequestRef.current = requestId;
    sessionRef.current = null;
    trackerRef.current = null;
    const config = lessonRunConfig(lesson, run, controlValue);
    const warmup = config.algorithmId === "dqn" ? config.dqnWarmupTransitions : 0;
    runRef.current = { run, controlValue, startedAt: performance.now(), startSamples: 0, startUpdates: 0, speed: createSpeedWatch(run.sampleBudget, warmup) };
    valueStartRef.current = null;
    setValueSnapshots(NO_VALUE_SNAPSHOTS);
    setError(null);
    setSpeedGuard(null);
    setActiveRun(run);
    setProgress(null);
    setState("starting");
    worker.postMessage({
      type: "start-run",
      requestId,
      scenario: lesson.scenario,
      robotId: lesson.robot,
      seed: lessonRunSeed(lesson, run, controlValue),
      sampleBudget: run.sampleBudget,
      config,
      obstacleLayoutMode: run.floors ?? "fixed",
      ...(run.level ? { level: run.level } : {}),
      ...(lesson.valueMap ? { valueSnapshots: true } : {}),
      ...(lesson.frozenTest ? { finalPolicy: true } : {}),
    } satisfies TrainerCommand);
  }, [lesson, ready]);

  /** Plays the newest try that is not on screen, so the arena follows the run. */
  const nextReplay = useCallback(() => {
    setReplay((current) => {
      const buffer = replaysRef.current;
      return [...buffer].reverse().find((entry) => entry !== current) ?? current;
    });
  }, []);

  const keepTraining = useCallback(() => setSpeedGuard(null), []);

  /** Stops the slow run and finishes it with the run's bundled result, if it declares one. */
  const takeTrainedRobot = useCallback(() => {
    const current = runRef.current;
    const finished = current ? fallbackRun(current.run, current.controlValue) : null;
    // Only a run still in progress: after run-complete the real result stands.
    if (!finished || !trackerRef.current) return;
    workerRef.current?.postMessage({ type: "pause", requestId: ++requestIdRef.current } satisfies TrainerCommand);
    // Reports of the stopped session no longer count for this run.
    sessionRef.current = null;
    trackerRef.current = null;
    dirtyRef.current = false;
    replaysRef.current = [];
    setReplay(null);
    setTrails([]);
    setSpeedGuard(null);
    setProgress(finished.progress);
    setState("complete");
    onRunCompleteRef.current(finished);
  }, []);

  const fallbackAvailable = activeRun !== null && hasFallback(activeRun);

  return { ready, error, state, activeRun, progress, replay, trails, startRun, nextReplay, speedGuard, fallbackAvailable, keepTraining, takeTrainedRobot, valueSnapshots };
}
