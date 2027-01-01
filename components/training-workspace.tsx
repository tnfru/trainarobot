"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArenaCanvas } from "./arena-canvas";
import { PageLink } from "./course/page-link";
import { BestRunDialog } from "./best-run-dialog";
import { levels } from "./challenge-levels";
import { FirstVisitGuide } from "./first-visit-guide";
import { CodeLink, LegalLinks, SIMULATION_NOTICE } from "./legal-links";
import { LevelEditorOverlay } from "./level-editor-overlay";
import { LocalLeaderboard } from "./local-leaderboard";
import { PrimaryTrainingAction } from "./primary-training-action";
import { RewardChartDialog } from "./reward-chart-dialog";
import { RunningMeanCurve } from "./running-mean-curve";
import { ArenaStage, StageLayout } from "./stage-layout";
import { ThemeControl } from "./theme-control";
import { useBestRunShare } from "./use-best-run-share";
import { useHudInsets } from "./use-hud-insets";
import { useLeaderboardTest } from "./use-leaderboard-test";
import { useStackedWorkspace } from "./use-stacked-workspace";
import type { TrainerSession } from "./use-trainer-session";
import { WorkspaceBuildPanel } from "./workspace-build-panel";
import { WorkspaceTrainPanel } from "./workspace-train-panel";
import { WorkspaceTunePanel } from "./workspace-tune-panel";
import { getAlgorithmProfile } from "../lib/algorithms";
import { arenaLabel, replayArena, scaleBarMeters } from "../lib/arena";
import { computeBackendErrorDetail } from "../lib/compute-backend-selection";
import { bestSuccessByLevel } from "../lib/local-leaderboard";
import { REWARD_MEAN_WINDOW } from "../lib/metrics";
import { replayTrainingStatusVisible } from "../lib/replay-timing";
import { replayStatusCopy } from "../lib/replay-status";
import { POLICY_CONTROL_HZ } from "../lib/robots";

const WORKSPACE_MODES = ["train", "tune", "build"] as const;
type WorkspaceMode = (typeof WORKSPACE_MODES)[number];

/** The whole training workspace (header, arena, Train/Tune/Build panels, dialogs) for one trainer session. */
type TrainingWorkspaceProps = {
  session: TrainerSession;
};

export function TrainingWorkspace({ session }: TrainingWorkspaceProps) {
  const {
    activeReplay,
    applyLeaderboardSettings,
    arena,
    bestReplay,
    changeCustomLevel,
    commandError,
    computeSelection,
    customLevel,
    dismissCommandError,
    engineError,
    environmentControlsDisabled,
    environmentUpdatePending,
    isBestRunOpen,
    isEditing,
    levelProblems,
    obstacleLayoutMode,
    pendingControl,
    playAnotherEpisode,
    ready,
    requestPolicySnapshot,
    reset,
    resetArmed,
    rewardChartScale,
    robotId,
    scenario,
    selectedObstacle,
    selectionProblems,
    sensorRigId,
    setIsBestRunOpen,
    setSelectedObstacle,
    skipReplay,
    stagedChangeCount,
    stagedTransition,
    stats,
    toggleTraining,
    trainingConfig,
    waitingForReplay,
  } = session;
  const trainingButtonRef = useRef<HTMLButtonElement>(null);
  const bestRunTriggerRef = useRef<HTMLButtonElement>(null);
  const rewardCurveTriggerRef = useRef<HTMLButtonElement>(null);
  const stageColumnRef = useRef<HTMLDivElement>(null);
  useHudInsets(stageColumnRef);
  const { restoreFocus: restoreTrainingButtonFocus, stacked: isStackedWorkspace } = useStackedWorkspace(trainingButtonRef);
  const [isRewardCurveOpen, setIsRewardCurveOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("train");
  const leaderboardTest = useLeaderboardTest(requestPolicySnapshot);
  const { policyMetadata } = stats;
  const leaderboardProfileBase = {
    robotId,
    sensorRigId,
    algorithmId: stats.algorithmId,
    policySchemaVersion: policyMetadata.schemaVersion,
    observationSchemaVersion: policyMetadata.observationSchemaVersion,
    lidarFrameStack: policyMetadata.lidarFrameStack,
    actionSchemaVersion: policyMetadata.actionSchemaVersion,
    observationSize: policyMetadata.observationSize,
    actionSize: policyMetadata.actionSize,
    rewardContractVersion: policyMetadata.environment.rewardContractVersion,
    arena: stats.arena,
    obstacleLayoutMode,
  };
  // The medal test's "Test for my best runs" opens the dialog; each request counts up once.
  const [leaderboardRequest, setLeaderboardRequest] = useState(0);
  const share = useBestRunShare(bestReplay, setIsBestRunOpen);
  const { replayBestRun } = share;

  const closeRewardCurve = useCallback(() => {
    setIsRewardCurveOpen(false);
  }, []);

  const statusLabel = engineError
    ? "ENGINE ERROR"
    : environmentUpdatePending
      ? "UPDATING ENVIRONMENT"
      : isEditing
        ? "BUILDING LEVEL"
        : pendingControl === "pause"
          ? "PAUSING TRAINING"
          : pendingControl === "resume"
            ? "APPLYING SETTINGS"
            : stats.phase === "running"
              ? "TRAINING LOCALLY"
              : stats.phase === "paused"
                ? "POLICY PAUSED"
                : ready ? "SIMULATION READY" : "LOADING ENGINE";
  const bestSeconds = stats.bestSteps === null ? "--" : `${(stats.bestSteps / POLICY_CONTROL_HZ).toFixed(1)}s`;
  const trainingButtonDisabled = !ready || levelProblems.length > 0 || selectionProblems.length > 0 || pendingControl !== null || environmentUpdatePending;
  useEffect(() => {
    if (!trainingButtonDisabled) restoreTrainingButtonFocus();
  }, [restoreTrainingButtonFocus, trainingButtonDisabled]);
  // Before the first episode the page is a landing screen: only the arena, the
  // challenge choice and the start action carry weight. Everything that
  // describes a run (metrics, replay status, runtime facts) appears with the run.
  const untrained = stats.episode === 0 && stats.phase === "idle";
  // Levels are called challenges in the copy; types, replays and the best runs keep "lesson" and "level".
  const scenarioLabel = scenario === "custom" ? "CUSTOM LEVEL" : `CHALLENGE ${scenario} · ${levels.find((item) => item.id === scenario)?.name.toUpperCase() ?? ""}`;
  // One owner for the status slot above the arena.
  const statusSlot = isEditing ? null : untrained ? "first-visit" : "replay";
  const displayedArena = activeReplay && !isEditing ? replayArena(activeReplay) : arena;
  const replayStatus = replayStatusCopy(activeReplay, waitingForReplay, stats.running);
  const scaleMeters = scaleBarMeters(displayedArena);
  const trainButtonLabel = engineError
    ? "ENGINE UNAVAILABLE"
    : !ready
      ? "LOADING ENGINE…"
      : environmentUpdatePending
        ? "UPDATING FLOOR…"
        : pendingControl === "pause"
          ? "PAUSING…"
          : pendingControl === "resume"
            ? "APPLYING SETTINGS…"
            : stats.phase === "running"
              ? "PAUSE TRAINING"
              : isEditing
                ? "TRAIN THIS LEVEL"
                : stats.phase === "paused" && stagedChangeCount > 0
                  ? `RESUME WITH ${stagedChangeCount} CHANGE${stagedChangeCount === 1 ? "" : "S"}`
                  : stats.phase === "paused" ? "RESUME TRAINING" : "START TRAINING";
  const trainButtonDetail = engineError
    ? "Reload the page to retry initialization"
    : !ready
      ? "Preparing the local simulation"
      : computeSelection.phase === "initializing"
        ? computeSelection.preference === "webgpu" ? "Initializing hardware WebGPU · runtime label follows" : computeSelection.preference === "auto" ? "Benchmarking network backends · runtime label follows" : "Activating JS CPU · runtime label follows"
      : environmentUpdatePending
        ? "Waiting for the new environment"
        : stats.phase === "running"
          ? "Pausing keeps everything it has learned"
          : stats.phase === "paused"
            ? stagedTransition.startsFreshPolicy ? "A new policy will start" : "Continue from the current policy"
          : selectionProblems.length > 0
            ? selectionProblems[0]
            : "Runs locally in your browser · nothing is uploaded";
  const rolloutRuntimeLabel = stats.rolloutWorkerCount > 0
    ? `${stats.rolloutWorkerCount} CPU ${stats.rolloutWorkerCount === 1 ? "WORKER" : "WORKERS"}`
    : "INLINE CPU PHYSICS";
  const runtimeLabel = `${stats.runtimeBackend === "webgpu" ? "HARDWARE GPU NETWORK" : "JS CPU NETWORK"} · ${rolloutRuntimeLabel}`;
  const trainingAction = (
    <PrimaryTrainingAction
      buttonClassName={stats.running ? "train-button running" : stats.phase === "paused" ? "train-button paused" : "train-button"}
      buttonDetail={trainButtonDetail}
      buttonLabel={trainButtonLabel}
      buttonRef={trainingButtonRef}
      disabled={trainingButtonDisabled}
      icon={engineError ? "!" : !ready || pendingControl || environmentUpdatePending ? "…" : stats.running ? "Ⅱ" : "▶"}
      onClick={toggleTraining}
    >
      {stats.phase === "paused" && !pendingControl && !environmentUpdatePending && <div className="paused-policy-note"><strong>PAUSED · POLICY PRESERVED</strong><small>Episode {stats.episode} · config v{stats.configVersion}</small></div>}
      {stats.challengeStatsStartEpisode > 0 && <div className="paused-policy-note challenge-policy-note" role="status"><strong>POLICY RETAINED · CHALLENGE STATS RESET</strong><small>Global episode {stats.episode} · no pause or reset was required</small></div>}
      {(computeSelection.error || commandError) && (
        <div className="training-command-error" role="alert">
          <span>
            {computeSelection.error && <strong>GPU INITIALIZATION FAILED · {stats.runtimeBackend === "webgpu" ? "WEBGPU ACTIVE" : "JS CPU ACTIVE"}</strong>}
            <small>{computeSelection.error ? computeBackendErrorDetail(computeSelection.error) : commandError}</small>
          </span>
          <button type="button" onClick={dismissCommandError}>DISMISS</button>
        </div>
      )}
    </PrimaryTrainingAction>
  );

  const moveWorkspaceTab = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const nextIndex = event.key === "ArrowRight" || event.key === "ArrowDown"
      ? (index + 1) % WORKSPACE_MODES.length
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? (index - 1 + WORKSPACE_MODES.length) % WORKSPACE_MODES.length
        : event.key === "Home" ? 0 : event.key === "End" ? WORKSPACE_MODES.length - 1 : null;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextMode = WORKSPACE_MODES[nextIndex];
    setWorkspaceMode(nextMode);
    document.getElementById(`workspace-tab-${nextMode}`)?.focus();
  };

  // The wall and mover buttons sit in Build: choosing the custom level goes there.
  const buildOwnLevel = () => {
    session.changeScenario("custom");
    setWorkspaceMode("build");
    const tab = document.getElementById("workspace-tab-build");
    tab?.focus({ preventScroll: true });
    if (isStackedWorkspace) tab?.scrollIntoView({ block: "center" });
  };

  return (
    <main className="dojo-shell">
      <header className="topbar">
        <PageLink className="brand" href="/" aria-label="Train a Robot home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" focusable="false">
              <path className="brand-scan" d="M16 4.5 24 14H8Z" />
              <path className="brand-wheels" d="M7.5 15v7.5M24.5 15v7.5" />
              <circle className="brand-robot" cx="16" cy="18" r="7" />
              <circle className="brand-ring" cx="16" cy="18" r="3.5" />
              <circle className="brand-sensor" cx="16" cy="18" r="1.25" />
            </svg>
          </span>
          <span><strong>TRAIN A ROBOT</strong><small>Reinforcement learning playground</small></span>
        </PageLink>
        <div className="topbar-actions">
          <PageLink className="topbar-learn-link" href="/learn/">Learn</PageLink>
          <nav className="site-legal-links topbar-legal-links" aria-label="Legal information">
            <LegalLinks />
          </nav>
          <ThemeControl />
          <div className="reset-slot">{!untrained && <button
            className={resetArmed ? "reset-button armed" : "reset-button"}
            type="button"
            onClick={reset}
            disabled={!ready || environmentControlsDisabled}
            aria-label={resetArmed ? "Confirm reset policy" : "Reset policy"}
            aria-pressed={resetArmed}
          >
            {resetArmed ? "CONFIRM" : "RESET"}<span className="reset-object">{resetArmed ? " RESET" : " POLICY"}</span>
          </button>}</div>
          <div className={engineError ? "topbar-status error" : "topbar-status"}><span className="status-dot" />{statusLabel}</div>
        </div>
      </header>

      <StageLayout rail className="workspace" id="top">
        <div className="stage-column" ref={stageColumnRef}>
          <div className="stage-heading">
            <div><p className="eyebrow">{scenarioLabel}</p><h1>{isEditing ? "Build a challenge." : "Train a robot. Watch it learn."}</h1></div>
          </div>
          {isStackedWorkspace && <div className="mobile-training-action-slot">{trainingAction}</div>}

          <div className={untrained ? "simulator-status-row is-idle" : "simulator-status-row"}>
            {statusSlot === "first-visit" && <FirstVisitGuide />}
            {statusSlot === "replay" && (
              <div className="replay-status" role="status" aria-live="polite">
                <span className={activeReplay?.success ? "replay-light success" : "replay-light"} />
                <div className="replay-copy">
                  <small>{replayStatus.label}</small>
                  <strong>{replayStatus.detail}</strong>
                </div>
                <button
                  type="button"
                  className={replayStatus.canSkip ? "skip-replay-button" : "skip-replay-button is-unavailable"}
                  onClick={skipReplay}
                  disabled={!replayStatus.canSkip}
                  tabIndex={replayStatus.canSkip ? 0 : -1}
                  aria-hidden={!replayStatus.canSkip}
                  aria-label="Skip this replay and show the next completed episode"
                >
                  SKIP EPISODE
                </button>
              </div>
            )}
            <div className="simulator-training-summary">
              <div className="training-status-slot">
                {replayTrainingStatusVisible(stats.running, activeReplay, isEditing) && <div className="background-training" role="status" aria-live="polite"><span /> {getAlgorithmProfile(stats.algorithmId).label} LEARNS IN THE BACKGROUND</div>}
              </div>
              {!untrained && <div className="episode-pill"><span>EPISODE</span><strong>{String(stats.episode).padStart(4, "0")}</strong></div>}
              <LocalLeaderboard
                level={typeof scenario === "number" ? scenario : null}
                profileBase={leaderboardProfileBase}
                trainingConfig={trainingConfig}
                canTest={ready && !engineError && typeof scenario === "number" && stats.samples > 0}
                test={leaderboardTest}
                onApplySettings={applyLeaderboardSettings}
                openRequest={leaderboardRequest}
              />
            </div>
          </div>

          <ArenaStage
            arena={displayedArena}
            className="arena"
            role="region"
            aria-label={isEditing ? "Custom level editor" : "Robot training arena"}
            aria-describedby={statusSlot === "first-visit" ? "first-visit-explanation" : undefined}
            floor={(
              <>
                <ArenaCanvas scenario={scenario} customLevel={customLevel} arena={displayedArena} robotId={robotId} sensorRigId={sensorRigId} lidarRays={trainingConfig.lidarRays} obstacleLayoutMode={obstacleLayoutMode} replay={isEditing ? null : activeReplay} onReplayEnd={playAnotherEpisode} />
                {scenario === "custom" && isEditing && (
                  <LevelEditorOverlay level={customLevel} robotId={robotId} selectedObstacle={selectedObstacle} disabled={environmentUpdatePending} onChange={changeCustomLevel} onSelectObstacle={setSelectedObstacle} />
                )}
              </>
            )}
          />
          <div className="arena-footer">
            <div className="arena-legend">
              <span><i className="legend-robot" /> ROBOT</span>
              <span><i className="legend-scan" /> LIDAR FIELD</span>
              <span><i className="legend-goal" /> GOAL</span>
              <span><i className="legend-wall" /> OBSTACLE</span>
            </div>
            <div className="arena-footer-actions">
              <div className="arena-scale"><span>NORTH UP</span><strong>{arenaLabel(displayedArena)} · {scaleMeters} m SCALE</strong></div>
            </div>
          </div>

          {!untrained && <div className="metric-strip">
            <div><span>SUCCESS RATE</span><strong>{Math.round(stats.successRate * 100)}%</strong><small>last {REWARD_MEAN_WINDOW} challenge episodes</small></div>
            <div><span>MEAN REWARD</span><strong>{stats.meanReward.toFixed(2)}</strong><small>last {REWARD_MEAN_WINDOW} challenge episodes</small></div>
            <div className="best-time-cell">
              <button ref={bestRunTriggerRef} className="metric-action" type="button" disabled={!bestReplay} onClick={() => { setIsRewardCurveOpen(false); setIsBestRunOpen(true); replayBestRun(); }} aria-haspopup="dialog" aria-expanded={isBestRunOpen} aria-label="Play the best run">
                <span>BEST TIME</span><strong>{bestSeconds}</strong><small>{bestReplay ? "click to watch best run" : "successful run"}</small>
              </button>
            </div>
            <div className="spark-cell">
              <span>RUNNING MEAN REWARD</span>
              <button ref={rewardCurveTriggerRef} className="reward-curve-trigger" type="button" onClick={() => { setIsBestRunOpen(false); setIsRewardCurveOpen(true); }} disabled={stats.rewardMeans.length < 2} aria-haspopup="dialog" aria-expanded={isRewardCurveOpen} aria-label="Expand reward chart">
                <RunningMeanCurve points={stats.rewardMeanPoints} configEvents={stats.configEvents} scale={rewardChartScale} />
              </button>
              <small>{REWARD_MEAN_WINDOW} episode window · click to expand</small>
            </div>
          </div>}
        </div>

        <aside className="control-panel" data-workspace-mode={workspaceMode}>
          {!isStackedWorkspace && trainingAction}
          <div className="workspace-tabs" role="tablist" aria-label="Workspace mode">
            {WORKSPACE_MODES.map((mode, index) => (
              <button id={`workspace-tab-${mode}`} key={mode} type="button" role="tab" aria-selected={workspaceMode === mode} aria-controls={`workspace-panel-${mode}`} tabIndex={workspaceMode === mode ? 0 : -1} onKeyDown={(event) => moveWorkspaceTab(event, index)} onClick={() => setWorkspaceMode(mode)}>{mode.toUpperCase()}</button>
            ))}
          </div>

          <WorkspaceTrainPanel hidden={workspaceMode !== "train"} runtimeLabel={runtimeLabel} session={session} untrained={untrained} bestSuccess={bestSuccessByLevel(leaderboardTest.runs, leaderboardProfileBase)} onOpenLeaderboard={() => setLeaderboardRequest((count) => count + 1)} onBuildOwn={buildOwnLevel} />

          <WorkspaceBuildPanel hidden={workspaceMode !== "build"} session={session} />

          <WorkspaceTunePanel hidden={workspaceMode !== "tune"} runtimeLabel={runtimeLabel} session={session} />
        </aside>
      </StageLayout>
      <footer className="training-disclosures">
        <p className="privacy-note">Runs stay in your browser unless you share them. GitHub hosts this site and logs IP addresses. {SIMULATION_NOTICE} <CodeLink>Code</CodeLink></p>
      </footer>
      {isBestRunOpen && bestReplay && (
        <BestRunDialog bestReplay={bestReplay} bestRunTriggerRef={bestRunTriggerRef} customLevel={customLevel} lidarRays={trainingConfig.lidarRays} share={share} />
      )}
      {isRewardCurveOpen && (
        <RewardChartDialog onClose={closeRewardCurve} rewardChartScale={rewardChartScale} stats={stats} triggerRef={rewardCurveTriggerRef} />
      )}
    </main>
  );
}
