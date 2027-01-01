"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LEADERBOARD_EVALUATION_EPISODES, LEADERBOARD_LEVELS, LEADERBOARD_SETTINGS_FIELDS, leaderboardTrainingSettings, type LeaderboardMetric } from "../lib/leaderboard";
import { leaderboardProfile, leaderboardProfileKey, LOCAL_LEADERBOARD_LIMIT, rankRuns, type LeaderboardProfileBase } from "../lib/local-leaderboard";
import type { LeaderboardSettingsSnapshot, LessonId, TrainingConfig } from "../lib/types";
import type { LeaderboardTest, LeaderboardTestState } from "./use-leaderboard-test";

type Props = {
  level: LessonId | null;
  /** The lab's current robot, network interface and floor: only runs of this profile compare. */
  profileBase: LeaderboardProfileBase;
  trainingConfig: TrainingConfig;
  canTest: boolean;
  test: LeaderboardTest;
  onApplySettings(snapshot: LeaderboardSettingsSnapshot): void;
  /** Counts up when another control asks to open the dialog (the medal test's button). */
  openRequest?: number;
};

const LAYOUT_POOLS = { fixed: "Fixed obstacle layout", randomized: "New obstacle layout every episode", office: "Generated office floors", switchbacks: "Generated Switchbacks floors" } as const;

function formatTestedAt(value: string) {
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function TestStatus({ state }: { state: LeaderboardTestState }) {
  if (state.phase === "idle") return null;
  if (state.phase === "running") return <p role="status">Testing… {state.episodes} / {LEADERBOARD_EVALUATION_EPISODES} episodes. You can close this dialog, the test goes on.</p>;
  if (state.phase === "failed") return <p role="alert">The test could not run. Try again.</p>;
  const { meanReward, successRate } = state.result;
  return (
    <>
      <p role="status">Your last test, on level {state.level}: {Math.round(successRate * 100)}% success and {meanReward.toFixed(2)} mean reward over {LEADERBOARD_EVALUATION_EPISODES} episodes.</p>
      {!state.saved && <p role="alert">This browser did not store the run. It is gone when you close or reload the page.</p>}
    </>
  );
}

/** The visitor's own best runs and the test that adds one. Nothing here leaves the browser. */
export function LocalLeaderboard({ level, profileBase, trainingConfig, canTest, test, onApplySettings, openRequest = 0 }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedLevel, setSelectedLevel] = useState<LessonId>(level ?? LEADERBOARD_LEVELS[0]);
  const [metric, setMetric] = useState<LeaderboardMetric>("successRate");
  const [expandedRun, setExpandedRun] = useState<string | null>(null);

  const open = () => {
    setSelectedLevel(level ?? LEADERBOARD_LEVELS[0]);
    setIsOpen(true);
  };
  // Adjusted while rendering, not in an effect: a new request opens the dialog once.
  const [seenOpenRequest, setSeenOpenRequest] = useState(openRequest);
  if (openRequest !== seenOpenRequest) {
    setSeenOpenRequest(openRequest);
    open();
  }
  const close = useCallback(() => setIsOpen(false), []);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    const trigger = triggerRef.current;
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => closeRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(); return; }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])');
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", onKeyDown); trigger?.focus(); };
  }, [close, isOpen]);

  const profile = leaderboardProfile(profileBase, selectedLevel);
  const profileKey = leaderboardProfileKey(profile);
  const ranked = isOpen ? rankRuns(test.runs.filter((entry) => leaderboardProfileKey(entry.profile) === profileKey), metric).slice(0, LOCAL_LEADERBOARD_LIMIT) : [];
  const currentSettings = leaderboardTrainingSettings(trainingConfig);
  const isCurrentLevel = selectedLevel === level;
  const testing = test.state.phase === "running";

  return <>
    <button ref={triggerRef} className="leaderboard-trigger" type="button" onClick={open} aria-haspopup="dialog" aria-expanded={isOpen} aria-label="Open my best runs"><span className="leaderboard-trigger-label">MY BEST RUNS</span>{testing && <i aria-hidden="true" />}</button>
    {isOpen && <div className="leaderboard-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section ref={dialogRef} className="leaderboard-dialog" role="dialog" aria-modal="true" aria-labelledby="leaderboard-title" aria-describedby="leaderboard-note">
        <header><div><p className="eyebrow">STORED IN THIS BROWSER</p><h2 id="leaderboard-title">My best runs.</h2><p className="leaderboard-header-copy">Test your robot on {LEADERBOARD_EVALUATION_EPISODES} episodes and keep the result.</p></div><button ref={closeRef} className="leaderboard-close" type="button" onClick={close} aria-label="Close my best runs">×</button></header>
        <div className="leaderboard-body">
          <div className="leaderboard-toolbar"><label htmlFor="leaderboard-level">LEVEL</label><select id="leaderboard-level" value={selectedLevel} onChange={(event) => setSelectedLevel(Number(event.target.value) as LessonId)}>{LEADERBOARD_LEVELS.map((item) => <option key={item} value={item}>Level {item}</option>)}</select><span>TOP {LOCAL_LEADERBOARD_LIMIT}</span></div>
          <p className="leaderboard-profile">Same conditions: Level {selectedLevel} · {profile.robotId}/{profile.sensorRigId} · {profile.arena.widthMeters} × {profile.arena.heightMeters} m · {profile.algorithmId.toUpperCase()} · {profile.lidarFrameStack} LiDAR frame{profile.lidarFrameStack === 1 ? "" : "s"} · {profile.observationSize} inputs</p>
          <p id="leaderboard-note" className="leaderboard-note">{LAYOUT_POOLS[profile.obstacleLayoutMode]}. Every test uses the same {LEADERBOARD_EVALUATION_EPISODES} starts and the same rewards, so your runs compare. Runs with other conditions have their own list.</p>
          <div className="leaderboard-switch" role="tablist" aria-label="Rank by"><button type="button" role="tab" aria-selected={metric === "successRate"} onClick={() => setMetric("successRate")}>SUCCESS RATE</button><button type="button" role="tab" aria-selected={metric === "meanReward"} onClick={() => setMetric("meanReward")}>MEAN REWARD</button></div>
          <ol className="leaderboard-list" aria-label={`My best runs on level ${selectedLevel} by ${metric === "meanReward" ? "mean reward" : "success rate"}`}>{ranked.length ? ranked.map((entry, index) => {
            const expanded = expandedRun === entry.testedAt;
            const settingsId = `leaderboard-settings-${index + 1}`;
            return <li key={entry.testedAt} data-testid="leaderboard-run"><span className="leaderboard-rank">{index + 1}</span><strong>{Math.round(entry.successRate * 100)}% success</strong><span>{entry.meanReward.toFixed(2)} reward</span><small>Tested {formatTestedAt(entry.testedAt)}</small><button type="button" className="leaderboard-settings-button" aria-expanded={expanded} aria-controls={settingsId} onClick={() => setExpandedRun(expanded ? null : entry.testedAt)}>VIEW SETTINGS</button>{expanded && <section id={settingsId} className="leaderboard-settings" aria-label={`Settings of run ${index + 1}`}><strong>SETTINGS OF THIS RUN</strong><p>Stored → current training settings. Applying them never changes the level, robot, arena or layout.</p><dl>{LEADERBOARD_SETTINGS_FIELDS.map((field) => <div key={field}><dt>{field}</dt><dd>{String(entry.settings.training[field])} → {String(currentSettings?.[field] ?? "-")}</dd></div>)}</dl><button type="button" onClick={() => onApplySettings(entry.settings)}>APPLY THESE SETTINGS</button></section>}</li>;
          }) : <li className="leaderboard-empty">No tested run yet. Train a robot, then test it here.</li>}</ol>
        </div>
        <div className="leaderboard-test">
          <strong>Test my current robot</strong>
          <button type="button" disabled={!testing && !(isCurrentLevel && canTest)} onClick={testing ? test.stop : test.start}>{testing ? "STOP THE TEST" : `TEST ON ${LEADERBOARD_EVALUATION_EPISODES} EPISODES`}</button>
          <small>{testing || (isCurrentLevel && canTest) ? "The robot drives without learning. The result stays in this browser." : isCurrentLevel ? "Train the robot first." : "Switch training to this level to test your robot on it."}</small>
          <TestStatus state={test.state} />
        </div>
      </section>
    </div>}
  </>;
}
