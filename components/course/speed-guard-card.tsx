import type { RunProjection } from "../../lib/course/speed-guard";
import styles from "./course.module.css";

function duration(seconds: number) {
  if (!Number.isFinite(seconds)) return "a very long time";
  return seconds < 90 ? `about ${Math.round(seconds)} s` : `about ${Math.round(seconds / 60)} min`;
}

type Props = {
  projection: RunProjection;
  /** Only runs that declare a bundled result offer it. */
  canUseTrainedRobot: boolean;
  onKeepTraining: () => void;
  onUseTrainedRobot: () => void;
};

/** The speed guard (vision §5): a slow device learns how long the run takes and may skip the wait. */
export function SpeedGuardCard({ projection, canUseTrainedRobot, onKeepTraining, onUseTrainedRobot }: Props) {
  return (
    <div className={styles.speedGuard} role="status" data-testid="speed-guard">
      <p>Training is slow on this device: this run needs {duration(projection.projectedSeconds)}.</p>
      <div className={styles.actions}>
        {canUseTrainedRobot && <button type="button" className={styles.secondary} onClick={onUseTrainedRobot}>Use a robot trained for you</button>}
        <button type="button" className={styles.primary} onClick={onKeepTraining}>Keep training</button>
      </div>
    </div>
  );
}
