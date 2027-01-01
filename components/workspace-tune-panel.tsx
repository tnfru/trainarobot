import { getAlgorithmProfile } from "../lib/algorithms";
import { getRobotProfile, getRobotSensorRig } from "../lib/robots";
import { TrainingParameters } from "./training-parameters";
import type { TrainerSession } from "./use-trainer-session";

type WorkspaceTunePanelProps = {
  hidden: boolean;
  runtimeLabel: string;
  session: TrainerSession;
};

export function WorkspaceTunePanel({ hidden, runtimeLabel, session }: WorkspaceTunePanelProps) {
  const {
    appliedTrainingConfig,
    cancelTrainingConfig,
    changeTrainingConfig,
    controlsDisabled,
    robotId,
    sensorRigId,
    stats,
    trainingConfig,
  } = session;
  const robotProfile = getRobotProfile(robotId);
  const sensorRig = getRobotSensorRig(robotId, sensorRigId);
  const appliedAlgorithmProfile = getAlgorithmProfile(stats.algorithmId);

  return (
    <div id="workspace-panel-tune" role="tabpanel" aria-labelledby="workspace-tab-tune" className="workspace-panel" hidden={hidden}>
      <div className="control-section">
      <label className="control-label">EXPERIMENT SETTINGS</label>
      <TrainingParameters
        config={trainingConfig}
        appliedConfig={appliedTrainingConfig}
        robotId={robotId}
        phase={stats.phase}
        disabled={controlsDisabled}
        runtime={stats}
        onChange={changeTrainingConfig}
        onCancel={cancelTrainingConfig}
      />
      </div>
      <div className="control-section compact">
      <div className="setting-row"><span>ROBOT</span><strong>{robotProfile.name}</strong></div>
      <div className="setting-row"><span>SENSOR</span><strong>{sensorRig?.name ?? "missing"}</strong></div>
      <div className="setting-row"><span>DRIVE</span><strong>{robotProfile.simulationSpec.drive.model}</strong></div>
      <div className="setting-row"><span>OBSERVATION</span><strong>{appliedTrainingConfig.lidarRays} lidar rays</strong></div>
      <div className="setting-row"><span>POLICY</span><strong>{appliedAlgorithmProfile.policyLabel}</strong></div>
      <div className="setting-row"><span>NETWORK</span><strong>{stats.policyMetadata.hiddenLayers.join("×")} · {stats.policyMetadata.trainableParameterCount.toLocaleString()}</strong></div>
      <div className="setting-row"><span>RUNTIME</span><strong>{runtimeLabel}</strong></div>
      <div className="setting-row"><span>{appliedAlgorithmProfile.updateLabel}</span><strong>{stats.updates}</strong></div>
      <div className="setting-row"><span>SIMULATION</span><strong>{stats.samplesPerSecond.toLocaleString()} steps/s</strong></div>
      </div>
    </div>
  );
}
