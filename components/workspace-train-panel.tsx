import { getAlgorithmProfile } from "../lib/algorithms";
import { ROBOT_PROFILE_LIST, getRobotProfile, getRobotSensorRig } from "../lib/robots";
import { levels } from "./challenge-levels";
import { ChallengeCardStatus } from "./challenge-card-status";
import { useState } from "react";
import { medalChallenge } from "../lib/course/medals";
import { useCourseProgress } from "./course/use-course-progress";
import { MedalTestPanel } from "./medal-test-panel";
import type { LessonId } from "../lib/types";
import type { TrainerSession } from "./use-trainer-session";

type WorkspaceTrainPanelProps = {
  hidden: boolean;
  runtimeLabel: string;
  session: TrainerSession;
  untrained: boolean;
  /** Best tested success rate per level, from the stored runs. */
  bestSuccess: Partial<Record<LessonId, number>>;
  onOpenLeaderboard: () => void;
  /** Opens the custom level with its tools. */
  onBuildOwn: () => void;
};

export function WorkspaceTrainPanel({ hidden, runtimeLabel, session, untrained, bestSuccess, onOpenLeaderboard, onBuildOwn }: WorkspaceTrainPanelProps) {
  const {
    changeObstacleLayoutMode,
    changeRobot,
    changeScenario,
    changeSensorRig,
    environmentControlsDisabled,
    obstacleLayoutMode,
    ready,
    robotId,
    scenario,
    sensorRigId,
    stats,
  } = session;
  const robotProfile = getRobotProfile(robotId);
  const sensorRig = getRobotSensorRig(robotId, sensorRigId);
  const appliedAlgorithmProfile = getAlgorithmProfile(stats.algorithmId);
  const [progress, setProgress] = useCourseProgress();
  // A medal test grades the challenge it started on: the floor stays put until it is done.
  const [medalTesting, setMedalTesting] = useState(false);
  const locked = environmentControlsDisabled || medalTesting;

  return (
    <div id="workspace-panel-train" role="tabpanel" aria-labelledby="workspace-tab-train" className="workspace-panel" hidden={hidden}>
      <div className="control-section">
      <label className="control-label">CHOOSE A CHALLENGE</label>
      <div className="level-list">
        {levels.map((item) => (
          <button className={scenario === item.id ? "level-card active" : "level-card"} key={item.id} onClick={() => changeScenario(item.id)} type="button" disabled={locked}>
            <span className="level-number">0{item.id}</span>
            <span className="level-copy"><strong>{item.name}</strong><small>{item.detail}</small><ChallengeCardStatus medal={progress?.medals[medalChallenge(item.id)?.id ?? ""]} best={bestSuccess[item.id]} /></span>
            <span className="level-check">{scenario === item.id ? "●" : "○"}</span>
          </button>
        ))}
        <button className={scenario === "custom" ? "level-card custom active" : "level-card custom"} onClick={onBuildOwn} type="button" disabled={locked}>
          <span className="level-number">＋</span>
          <span className="level-copy"><strong>Build your own</strong><small>Place walls and movers</small></span>
          <span className="level-check">{scenario === "custom" ? "●" : "○"}</span>
        </button>
      </div>
      <MedalTestPanel session={session} progress={progress} onProgress={setProgress} onOpenLeaderboard={onOpenLeaderboard} onTestingChange={setMedalTesting} />
      </div>

      <details className="advanced-training setup-options">
        <summary>
          <span><strong>ROBOT &amp; FLOOR OPTIONS</strong><small>{robotProfile.name} · {sensorRig?.name ?? "choose a rig"}{typeof scenario === "number" && scenario >= 2 && scenario <= 4 ? ` · ${obstacleLayoutMode === "fixed" ? "Fixed layout" : "Randomized layout"}` : ""}</small></span>
          <i aria-hidden="true">＋</i>
        </summary>
        <div className="advanced-training-body">
      {typeof scenario === "number" && scenario >= 2 && scenario <= 4 && (
        <fieldset className="obstacle-layout-control" disabled={locked}>
          <legend className="control-label">OBSTACLE LAYOUT</legend>
          <div className="segmented-control" aria-label="Obstacle layout mode">
            <button type="button" className={obstacleLayoutMode === "fixed" ? "active" : ""} aria-pressed={obstacleLayoutMode === "fixed"} onClick={() => changeObstacleLayoutMode("fixed")}>
              <strong>FIXED OBSTACLE LAYOUT</strong><small>Recommended · learn one stable floor</small>
            </button>
            <button type="button" className={obstacleLayoutMode === "randomized" ? "active" : ""} aria-pressed={obstacleLayoutMode === "randomized"} onClick={() => changeObstacleLayoutMode("randomized")}>
              <strong>RANDOMIZE EVERY EPISODE</strong><small>Hard · train generalization</small>
            </button>
          </div>
          <p className="control-hint">Starts, goals and headings are randomized in both modes. Hard mode also changes the obstacle topology.</p>
        </fieldset>
      )}
      <div>
      <label className="control-label">ROBOT PRESETS</label>
      <div className="robot-profile-grid">
        {ROBOT_PROFILE_LIST.map((profile) => (
          <button
            className={robotId === profile.id ? "robot-profile-card active" : "robot-profile-card"}
            key={profile.id}
            type="button"
            disabled={!ready || locked}
            aria-pressed={robotId === profile.id}
            onClick={() => changeRobot(profile.id)}
          >
            <span className={`robot-profile-icon ${profile.simulationSpec.render.style}`} style={{ backgroundColor: profile.simulationSpec.render.bodyColor }} aria-hidden="true">
              <i style={{ backgroundColor: profile.simulationSpec.render.panelColor, borderColor: profile.simulationSpec.render.accentColor }} />
            </span>
            <span><strong>{profile.name}</strong><small>{profile.subtitle}</small></span>
          </button>
        ))}
      </div>
      <label className="robot-sensor-picker">
        <span>SENSOR RIG</span>
        <select value={sensorRigId} onChange={(event) => changeSensorRig(event.target.value)} disabled={!ready || locked}>
          {robotProfile.sensorRigs.map((rig) => (
            <option key={rig.id} value={rig.id} disabled={rig.policyCompatibility !== "compatible"}>
              {rig.name}{rig.installation === "stock" ? " · stock" : rig.installation === "optional-hardware" ? " · add-on" : " · simulation only"}{rig.policyCompatibility === "incompatible" ? " · unsupported policy" : ""}
            </option>
          ))}
        </select>
      </label>
      </div>
        </div>
      </details>

      {!untrained && <div className="control-section compact training-summary">
        <div className="setting-row"><span>ROBOT</span><strong>{robotProfile.name}</strong></div>
        <div className="setting-row"><span>SENSOR</span><strong>{sensorRig?.name ?? "choose a rig"}</strong></div>
        <div className="setting-row"><span>POLICY</span><strong>{appliedAlgorithmProfile.policyLabel}</strong></div>
        <div className="setting-row"><span>RUNTIME</span><strong>{runtimeLabel}</strong></div>
        <div className="setting-row"><span>SIMULATION</span><strong>{stats.samplesPerSecond.toLocaleString()} steps/s</strong></div>
      </div>}
    </div>
  );
}
