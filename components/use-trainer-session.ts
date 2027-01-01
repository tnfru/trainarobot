import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_ARENA, arenaDimensionsEqual, normalizeArenaDimensions } from "../lib/arena";
import {
  DEFAULT_CUSTOM_LEVEL,
  DEFAULT_TRAINING_CONFIG,
  cloneCustomLevel,
  customLevelProblems,
  normalizeCustomLevel,
  normalizeTrainingConfig,
} from "../lib/config";
import {
  beginComputeBackendInitialization,
  completeComputeBackendInitialization,
  createComputeBackendSelection,
  dismissComputeBackendError,
  failComputeBackendInitialization,
  observeActiveComputeBackend,
  selectComputeBackendPreference,
} from "../lib/compute-backend-selection";
import { DEFAULT_OBSTACLE_LAYOUT_MODE } from "../lib/built-in-layouts";
import { emptyStats } from "../lib/empty-trainer-stats";
import { trainingConfigFromLeaderboard, type LeaderboardPolicyArtifact } from "../lib/leaderboard";
import { createPendingRequests, POLICY_SNAPSHOT_TIMEOUT } from "../lib/pending-requests";
import { obstacleLayoutModeForScenario } from "../lib/obstacle-layout";
import { createLatestValueCommitter } from "../lib/latest-value-committer";
import { initialRewardChartScale, rewardChartScaleAfterPolicyTransition, rewardChartScaleFor } from "../lib/reward-chart";
import { nextCompletedReplay } from "../lib/replay-timing";
import { selectBestReplay } from "../lib/replay-selection";
import {
  DEFAULT_ROBOT_ID,
  ROBOT_PROFILE_LIST,
  defaultRobotSensorRigId,
  robotSelectionProblems,
  type RobotId,
} from "../lib/robots";
import { classifyTrainingConfigTransition } from "../lib/training-parameters";
import type {
  CustomLevel,
  ArenaDimensions,
  EpisodeReplay,
  LessonId,
  LeaderboardSettingsSnapshot,
  Obstacle,
  ObstacleLayoutMode,
  ScenarioId,
  TrainerCommand,
  TrainerEvent,
  TrainerStats,
  TrainingConfig,
} from "../lib/types";
import TrainerWorker from "../workers/trainer.worker?worker";

type EnvironmentCommandInput =
  | { type: "reset" }
  | { type: "lesson"; lesson: LessonId }
  | { type: "custom-level"; level: CustomLevel }
  | { type: "arena"; arena: ArenaDimensions }
  | { type: "obstacle-layout"; mode: ObstacleLayoutMode }
  | { type: "robot"; robotId: RobotId; sensorRigId: string };

const TRAINER_STATS_UI_INTERVAL_MS = 200;

export type TrainerSession = ReturnType<typeof useTrainerSession>;

/**
 * One trainer worker and everything that drives it: environment, staged and applied
 * training config, the stats and replay streams, the best run and policy snapshots.
 * State plus commands; the workspace UI renders it, a route owns it.
 */
export function useTrainerSession() {
  const workerRef = useRef<Worker | null>(null);
  const replayBufferRef = useRef<EpisodeReplay[]>([]);
  const lastSentCustomLevelRef = useRef<string | null>(null);
  const acceptedSessionRef = useRef(0);
  const [scenario, setScenario] = useState<ScenarioId>(2);
  const [arena, setArena] = useState<ArenaDimensions>({ ...DEFAULT_ARENA });
  const [obstacleLayoutMode, setObstacleLayoutMode] = useState<ObstacleLayoutMode>(DEFAULT_OBSTACLE_LAYOUT_MODE);
  const [robotId, setRobotId] = useState<RobotId>(DEFAULT_ROBOT_ID);
  const [sensorRigId, setSensorRigId] = useState(() => defaultRobotSensorRigId(DEFAULT_ROBOT_ID));
  const [trainingConfig, setTrainingConfig] = useState<TrainingConfig>({ ...DEFAULT_TRAINING_CONFIG });
  const [appliedTrainingConfig, setAppliedTrainingConfig] = useState<TrainingConfig>({ ...DEFAULT_TRAINING_CONFIG });
  const trainingConfigRef = useRef(trainingConfig);
  const appliedTrainingConfigRef = useRef(appliedTrainingConfig);
  const robotIdRef = useRef(robotId);
  const robotSensorMemoryRef = useRef<Record<RobotId, string>>(Object.fromEntries(
    ROBOT_PROFILE_LIST.map((profile) => [profile.id, profile.trainingCompatibility.defaultSensorRigId]),
  ) as Record<RobotId, string>);
  const requestIdRef = useRef(0);
  const [pendingPolicySnapshots] = useState(() => createPendingRequests<LeaderboardPolicyArtifact>(POLICY_SNAPSHOT_TIMEOUT));
  const pendingEnvironmentRequestRef = useRef<number | null>(null);
  const pendingResumeAfterResetRef = useRef<TrainingConfig | null>(null);
  const [customLevel, setCustomLevel] = useState<CustomLevel>(() => cloneCustomLevel(DEFAULT_CUSTOM_LEVEL));
  const [selectedObstacle, setSelectedObstacle] = useState<number | null>(0);
  const [isEditing, setIsEditing] = useState(false);
  const [stats, setStats] = useState(emptyStats);
  const [rewardChartScale, setRewardChartScale] = useState(initialRewardChartScale);
  const [ready, setReady] = useState(false);
  const [engineError, setEngineError] = useState(false);
  const [activeReplay, setActiveReplay] = useState<EpisodeReplay | null>(null);
  const [waitingForReplay, setWaitingForReplay] = useState(false);

  useEffect(() => {
    if (window.localStorage.getItem("train-a-robot:obstacle-layout") !== "randomized") return;
    // Persisted client preferences load after hydration so server and first client markup stay identical.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setObstacleLayoutMode("randomized");
  }, []);
  const [bestReplay, setBestReplay] = useState<EpisodeReplay | null>(null);
  const [isBestRunOpen, setIsBestRunOpen] = useState(false);
  const [pendingControl, setPendingControl] = useState<"pause" | "resume" | null>(null);
  const [pendingEnvironmentRequest, setPendingEnvironmentRequest] = useState<number | null>(null);
  const [resetArmed, setResetArmed] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [computeSelection, setComputeSelection] = useState(() => createComputeBackendSelection(
    DEFAULT_TRAINING_CONFIG.computeBackend,
    emptyStats.runtimeBackend,
  ));

  const clearRunView = useCallback(() => {
    acceptedSessionRef.current = -1;
    setStats({ ...emptyStats, algorithmId: trainingConfigRef.current.algorithmId, arena: { ...arena } });
    replayBufferRef.current = [];
    setActiveReplay(null);
    setWaitingForReplay(false);
    setBestReplay(null);
    setIsBestRunOpen(false);
  }, [arena]);

  const send = useCallback((command: TrainerCommand) => workerRef.current?.postMessage(command), []);

  const requestPolicySnapshot = useCallback(() => {
    const requestId = ++requestIdRef.current;
    const answer = pendingPolicySnapshots.add(requestId);
    send({ type: "policy-snapshot", requestId });
    return answer;
  }, [pendingPolicySnapshots, send]);

  const sendEnvironment = useCallback((command: EnvironmentCommandInput) => {
    const requestId = ++requestIdRef.current;
    pendingEnvironmentRequestRef.current = requestId;
    setPendingEnvironmentRequest(requestId);
    send({ ...command, requestId } as TrainerCommand);
  }, [send]);

  const resumeWithConfig = useCallback((config: TrainingConfig, snapshot: TrainerStats) => {
    const requestId = ++requestIdRef.current;
    setPendingControl("resume");
    setCommandError(null);
    setComputeSelection((current) => beginComputeBackendInitialization(current, config.computeBackend));
    send({
      type: "resume",
      requestId,
      expectedSessionId: snapshot.sessionId,
      expectedConfigVersion: snapshot.configVersion,
      config,
    });
  }, [send]);

  useEffect(() => {
    const worker = new TrainerWorker();
    const statsCommitter = createLatestValueCommitter((nextStats: TrainerStats) => {
      if (nextStats.sessionId === acceptedSessionRef.current) {
        setStats(nextStats);
        setRewardChartScale((currentScale) => rewardChartScaleFor(
          nextStats.rewardMeanPoints.map(({ value }) => value),
          currentScale,
          { minimum: nextStats.rewardMeanMinimum, maximum: nextStats.rewardMeanMaximum },
        ));
      }
    }, TRAINER_STATS_UI_INTERVAL_MS);
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<TrainerEvent>) => {
      const message = event.data;
      if (message.type === "policy-snapshot" || message.type === "policy-snapshot-rejected") {
        if (message.type === "policy-snapshot") pendingPolicySnapshots.resolve(message.requestId, message.artifact);
        else pendingPolicySnapshots.reject(message.requestId, message.reason);
        return;
      }
      // Only a lesson page asks for value snapshots (Lesson 6); the lab never does.
      if (message.type === "value-snapshot") return;
      if (message.type === "reset" && message.requestId !== pendingEnvironmentRequestRef.current) return;
      const isPendingEnvironmentRejection = message.type === "command-rejected"
        && message.requestId === pendingEnvironmentRequestRef.current;
      const requiresImmediateStats = message.type === "ready"
        || message.type === "reset"
        || message.type === "paused"
        || message.type === "resumed"
        || message.type === "runtime-error"
        || message.type === "command-rejected";
      if (message.type === "ready" || message.type === "reset" || message.type === "resumed" || message.type === "runtime-error" || isPendingEnvironmentRejection) {
        acceptedSessionRef.current = message.stats.sessionId;
      } else if (message.stats.sessionId !== acceptedSessionRef.current) {
        return;
      }
      if (requiresImmediateStats) statsCommitter.commitNow(message.stats);
      else statsCommitter.queue(message.stats);
      if (message.type === "ready") {
        setReady(true);
        setEngineError(false);
        appliedTrainingConfigRef.current = message.config;
        setAppliedTrainingConfig(message.config);
        const stagedConfig = normalizeTrainingConfig(
          { ...message.config, ...trainingConfigRef.current },
          robotIdRef.current,
        );
        trainingConfigRef.current = stagedConfig;
        setTrainingConfig(stagedConfig);
        setComputeSelection((current) => completeComputeBackendInitialization(
          current,
          message.config.computeBackend,
          message.stats.runtimeBackend,
        ));
      }
      if (message.type === "episode") {
        if (message.replay.algorithmId !== message.stats.algorithmId || message.replay.sessionId !== message.stats.sessionId) return;
        const nextBuffer = [...replayBufferRef.current, message.replay].slice(-12);
        replayBufferRef.current = nextBuffer;
        setBestReplay((current) => selectBestReplay(current, message.replay));
        setActiveReplay((current) => current ?? message.replay);
        setWaitingForReplay(false);
      }
      if (message.type === "reset") {
        setResetArmed(false);
        pendingEnvironmentRequestRef.current = null;
        setPendingEnvironmentRequest(null);
        replayBufferRef.current = [];
        setActiveReplay(null);
        setWaitingForReplay(false);
        setBestReplay(null);
        setIsBestRunOpen(false);
        appliedTrainingConfigRef.current = message.config;
        setAppliedTrainingConfig(message.config);
        setTrainingConfig((current) => {
          const preserved = normalizeTrainingConfig({ ...message.config, ...current }, robotIdRef.current);
          trainingConfigRef.current = preserved;
          return preserved;
        });
        setComputeSelection((current) => observeActiveComputeBackend(current, message.stats.runtimeBackend));
        const pendingConfig = pendingResumeAfterResetRef.current;
        if (pendingConfig) {
          pendingResumeAfterResetRef.current = null;
          resumeWithConfig(pendingConfig, message.stats);
        } else {
          setPendingControl(null);
        }
      }
      if (message.type === "paused") {
        setPendingControl(null);
        setCommandError(null);
      }
      if (message.type === "resumed") {
        if (message.transition.startsFreshPolicy) {
          setRewardChartScale((currentScale) => rewardChartScaleAfterPolicyTransition(true, currentScale));
          replayBufferRef.current = [];
          setActiveReplay(null);
          setWaitingForReplay(false);
          setBestReplay(null);
          setIsBestRunOpen(false);
        }
        appliedTrainingConfigRef.current = message.config;
        trainingConfigRef.current = message.config;
        setAppliedTrainingConfig(message.config);
        setTrainingConfig(message.config);
        setComputeSelection((current) => completeComputeBackendInitialization(
          current,
          message.config.computeBackend,
          message.stats.runtimeBackend,
        ));
        setPendingControl(null);
        setCommandError(null);
        setIsEditing(false);
      }
      if (message.type === "command-rejected") {
        acceptedSessionRef.current = message.stats.sessionId;
        appliedTrainingConfigRef.current = message.config;
        setAppliedTrainingConfig(message.config);
        setPendingControl(null);
        if (message.requestId === pendingEnvironmentRequestRef.current) {
          pendingEnvironmentRequestRef.current = null;
          setPendingEnvironmentRequest(null);
        }
        setComputeSelection((current) => failComputeBackendInitialization(
          current,
          trainingConfigRef.current.computeBackend,
          message.stats.runtimeBackend,
          message.reason,
        ));
        setCommandError(message.reason);
      }
      if (message.type === "runtime-error") {
        appliedTrainingConfigRef.current = message.config;
        setAppliedTrainingConfig(message.config);
        const stagedConfig = normalizeTrainingConfig(
          { ...message.config, ...trainingConfigRef.current },
          robotIdRef.current,
        );
        trainingConfigRef.current = stagedConfig;
        setTrainingConfig(stagedConfig);
        setComputeSelection((current) => failComputeBackendInitialization(
          current,
          message.config.computeBackend,
          message.stats.runtimeBackend,
          message.reason,
        ));
        setPendingControl(null);
        setCommandError(message.reason);
      }
    };
    worker.onerror = (event) => {
      pendingPolicySnapshots.rejectAll(event.message || "Training worker failed");
      statsCommitter.dispose();
      setEngineError(true);
      setReady(false);
      setCommandError(event.message || "Training worker failed to start");
      setComputeSelection((current) => failComputeBackendInitialization(
        current,
        current.preference,
        current.activeBackend,
        event.message || "Training worker failed to start",
      ));
      setPendingControl(null);
      pendingEnvironmentRequestRef.current = null;
      setPendingEnvironmentRequest(null);
      setStats((current) => ({ ...current, phase: "idle", running: false }));
    };
    return () => {
      statsCommitter.dispose();
      pendingPolicySnapshots.rejectAll("Training worker stopped");
      worker.terminate();
    };
  }, [pendingPolicySnapshots, resumeWithConfig]);

  useEffect(() => {
    if (!ready || scenario !== "custom" || !isEditing || stats.running) return;
    const level = normalizeCustomLevel(customLevel, robotId);
    const fingerprint = JSON.stringify(level);
    if (lastSentCustomLevelRef.current === fingerprint) return;
    const timer = window.setTimeout(() => {
      lastSentCustomLevelRef.current = fingerprint;
      sendEnvironment({ type: "custom-level", level });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [customLevel, isEditing, ready, robotId, scenario, sendEnvironment, stats.running]);

  useEffect(() => {
    if (!ready || scenario === "custom" || obstacleLayoutMode === DEFAULT_OBSTACLE_LAYOUT_MODE
      || obstacleLayoutModeForScenario(scenario, obstacleLayoutMode) !== obstacleLayoutMode) return;
    sendEnvironment({ type: "obstacle-layout", mode: obstacleLayoutMode });
  // The non-default persisted preference needs one post-worker handshake only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const sendCustomLevel = (level: CustomLevel) => {
    const normalized = normalizeCustomLevel(level, robotId);
    lastSentCustomLevelRef.current = JSON.stringify(normalized);
    sendEnvironment({ type: "custom-level", level: normalized });
  };

  const toggleTraining = () => {
    if (!ready || pendingControl || pendingEnvironmentRequestRef.current !== null) return;
    if (stats.phase === "running") {
      const requestId = ++requestIdRef.current;
      setPendingControl("pause");
      setCommandError(null);
      send({ type: "pause", requestId });
      return;
    }
    if (robotSelectionProblems(robotId, sensorRigId).length > 0) {
      setCommandError(robotSelectionProblems(robotId, sensorRigId)[0]);
      return;
    }
    if (scenario === "custom") {
      if (customLevelProblems(customLevel, robotId).length) return;
      if (isEditing) {
        pendingResumeAfterResetRef.current = trainingConfig;
        setPendingControl("resume");
        setCommandError(null);
        setIsEditing(false);
        sendEnvironment({ type: "custom-level", level: normalizeCustomLevel(customLevel, robotId) });
        return;
      }
      setIsEditing(false);
    }
    resumeWithConfig(trainingConfig, stats);
  };

  const changeScenario = (nextScenario: ScenarioId) => {
    if (nextScenario === scenario) {
      if (nextScenario === "custom") {
        clearRunView();
        setIsEditing(true);
        sendCustomLevel(customLevel);
      }
      return;
    }
    setScenario(nextScenario);
    setIsEditing(nextScenario === "custom");
    setSelectedObstacle(nextScenario === "custom" ? 0 : null);
    clearRunView();
    if (nextScenario === "custom") sendCustomLevel(customLevel);
    else sendEnvironment({ type: "lesson", lesson: nextScenario });
  };

  const changeRobot = (nextRobotId: RobotId) => {
    if (nextRobotId === robotId) return;
    const nextSensorRigId = robotSensorMemoryRef.current[nextRobotId] ?? defaultRobotSensorRigId(nextRobotId);
    setCustomLevel((current) => normalizeCustomLevel(current, nextRobotId));
    setRobotId(nextRobotId);
    setSensorRigId(nextSensorRigId);
    robotIdRef.current = nextRobotId;
    const nextConfig = normalizeTrainingConfig(trainingConfigRef.current, nextRobotId);
    trainingConfigRef.current = nextConfig;
    setTrainingConfig(nextConfig);
    clearRunView();
    sendEnvironment({ type: "robot", robotId: nextRobotId, sensorRigId: nextSensorRigId });
  };

  const changeSensorRig = (nextSensorRigId: string) => {
    if (nextSensorRigId === sensorRigId || robotSelectionProblems(robotId, nextSensorRigId).length > 0) return;
    robotSensorMemoryRef.current[robotId] = nextSensorRigId;
    setSensorRigId(nextSensorRigId);
    clearRunView();
    sendEnvironment({ type: "robot", robotId, sensorRigId: nextSensorRigId });
  };

  const reset = () => {
    if (!resetArmed) {
      setResetArmed(true);
      return;
    }
    setResetArmed(false);
    setRewardChartScale(initialRewardChartScale());
    clearRunView();
    sendEnvironment({ type: "reset" });
  };

  const editCustomLevel = () => {
    clearRunView();
    setIsEditing(true);
    sendCustomLevel(customLevel);
  };

  const changeTrainingConfig = (nextConfig: TrainingConfig) => {
    if (nextConfig.computeBackend !== trainingConfigRef.current.computeBackend) {
      setComputeSelection((current) => selectComputeBackendPreference(current, nextConfig.computeBackend));
      setCommandError(null);
    }
    trainingConfigRef.current = nextConfig;
    setTrainingConfig(nextConfig);
  };

  const applyLeaderboardSettings = (snapshot: LeaderboardSettingsSnapshot) => {
    if (stats.running) { setCommandError("Pause training before applying these settings."); return; }
    const nextConfig = normalizeTrainingConfig(trainingConfigFromLeaderboard(snapshot.training), robotId);
    const transition = classifyTrainingConfigTransition(appliedTrainingConfig, nextConfig);
    changeTrainingConfig(nextConfig);
    setCommandError(transition.startsFreshPolicy
      ? "Settings staged. Starting training will reset the incompatible policy once."
      : "Settings staged. Start training to apply them.");
  };

  const cancelTrainingConfig = () => {
    const applied = appliedTrainingConfigRef.current;
    if (applied.computeBackend !== trainingConfigRef.current.computeBackend) {
      setComputeSelection((current) => observeActiveComputeBackend(
        selectComputeBackendPreference(current, applied.computeBackend),
        stats.runtimeBackend,
      ));
    }
    trainingConfigRef.current = applied;
    setTrainingConfig(applied);
    setCommandError(null);
  };

  const changeCustomLevel = (nextLevel: CustomLevel) => {
    setCustomLevel(normalizeCustomLevel(nextLevel, robotId));
    clearRunView();
  };

  const changeArena = (requestedArena: ArenaDimensions) => {
    const nextArena = normalizeArenaDimensions(requestedArena);
    if (arenaDimensionsEqual(arena, nextArena)) return;
    const nextLevel = normalizeCustomLevel({ ...customLevel, arena: nextArena }, robotId);
    setArena(nextArena);
    setCustomLevel(nextLevel);
    clearRunView();
    if (scenario === "custom") sendCustomLevel(nextLevel);
    else sendEnvironment({ type: "arena", arena: nextArena });
  };

  const changeObstacleLayoutMode = (nextMode: ObstacleLayoutMode) => {
    if (nextMode === obstacleLayoutMode) return;
    setObstacleLayoutMode(nextMode);
    window.localStorage.setItem("train-a-robot:obstacle-layout", nextMode);
    clearRunView();
    if (scenario !== "custom" && obstacleLayoutModeForScenario(scenario, nextMode) === nextMode) {
      sendEnvironment({ type: "obstacle-layout", mode: nextMode });
    }
  };

  const addObstacle = (moving: boolean) => {
    if (customLevel.obstacles.length >= 12) return;
    const slot = customLevel.obstacles.length % 5;
    const obstacle: Obstacle = moving
      ? { x: arena.widthMeters * (0.28 + slot * 0.08), y: arena.heightMeters * (0.34 + (slot % 2) * 0.22), width: 0.08, height: 0.18, moving: true, motion: "vertical", amplitude: 0.12, speed: 1 }
      : { x: arena.widthMeters * (0.3 + slot * 0.08), y: arena.heightMeters * (0.28 + (slot % 2) * 0.28), width: 0.12, height: 0.14 };
    const nextLevel = { ...customLevel, obstacles: [...customLevel.obstacles, obstacle] };
    setSelectedObstacle(nextLevel.obstacles.length - 1);
    changeCustomLevel(nextLevel);
  };

  const updateSelectedObstacle = (patch: Partial<Obstacle>) => {
    if (selectedObstacle === null) return;
    changeCustomLevel({
      ...customLevel,
      obstacles: customLevel.obstacles.map((obstacle, index) => index === selectedObstacle ? { ...obstacle, ...patch } : obstacle),
    });
  };

  const deleteSelectedObstacle = () => {
    if (selectedObstacle === null) return;
    changeCustomLevel({ ...customLevel, obstacles: customLevel.obstacles.filter((_, index) => index !== selectedObstacle) });
    setSelectedObstacle(null);
  };

  const playAnotherEpisode = useCallback(() => {
    setActiveReplay((current) => {
      const buffer = replayBufferRef.current;
      if (!buffer.length) return null;
      const alternatives = buffer.filter((episode) => episode.episode !== current?.episode);
      const candidates = alternatives.length ? alternatives : buffer;
      return candidates[Math.floor(Math.random() * candidates.length)];
    });
  }, []);

  const skipReplay = useCallback(() => {
    if (!activeReplay) return;
    const next = nextCompletedReplay(activeReplay, replayBufferRef.current);
    setActiveReplay(next);
    setWaitingForReplay(next === null);
  }, [activeReplay]);

  const dismissCommandError = () => {
    setComputeSelection(dismissComputeBackendError);
    setCommandError(null);
  };

  const stagedTransition = classifyTrainingConfigTransition(appliedTrainingConfig, trainingConfig);
  const stagedChangeCount = stagedTransition.changes.length;
  const environmentUpdatePending = pendingEnvironmentRequest !== null;
  const environmentControlsDisabled = pendingControl !== null || environmentUpdatePending;
  const controlsDisabled = !ready || stats.phase === "running" || pendingControl !== null || environmentUpdatePending;
  const selectionProblems = robotSelectionProblems(robotId, sensorRigId);
  const levelProblems = scenario === "custom" ? customLevelProblems(customLevel, robotId) : [];
  const selected = selectedObstacle === null ? null : customLevel.obstacles[selectedObstacle] ?? null;

  return {
    scenario,
    arena,
    obstacleLayoutMode,
    robotId,
    sensorRigId,
    customLevel,
    selectedObstacle,
    selected,
    isEditing,
    trainingConfig,
    appliedTrainingConfig,
    stats,
    rewardChartScale,
    ready,
    engineError,
    activeReplay,
    waitingForReplay,
    bestReplay,
    isBestRunOpen,
    pendingControl,
    resetArmed,
    commandError,
    computeSelection,
    stagedTransition,
    stagedChangeCount,
    environmentUpdatePending,
    environmentControlsDisabled,
    controlsDisabled,
    selectionProblems,
    levelProblems,
    requestPolicySnapshot,
    toggleTraining,
    changeScenario,
    changeRobot,
    changeSensorRig,
    reset,
    editCustomLevel,
    changeTrainingConfig,
    applyLeaderboardSettings,
    cancelTrainingConfig,
    changeCustomLevel,
    changeArena,
    changeObstacleLayoutMode,
    addObstacle,
    updateSelectedObstacle,
    deleteSelectedObstacle,
    setSelectedObstacle,
    setIsBestRunOpen,
    playAnotherEpisode,
    skipReplay,
    dismissCommandError,
  };
}
