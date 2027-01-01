import styles from "./course.module.css";

type Props = { kind: "memory" | "rollout"; filled: number; capacity: number };

/** DQN's replay memory filling up and staying full, or PPO's rollout that empties at every update. */
export function ExperienceMeter({ kind, filled, capacity }: Props) {
  const label = kind === "memory" ? "Replay memory" : "Rollout";
  const after = kind === "memory" ? "oldest steps drop out when full" : "each update learns from it, then throws it away";
  return (
    <div className={styles.meter} role="group" aria-label={label} data-testid="experience-meter">
      <div className={styles.meterHead}>
        <span>{label}</span>
        <strong>{filled.toLocaleString("en-US")} / {capacity.toLocaleString("en-US")} steps</strong>
      </div>
      <div className={styles.experienceTrack} role="meter" aria-valuemin={0} aria-valuemax={capacity} aria-valuenow={filled} aria-label={`${label}: ${filled} of ${capacity} steps`}>
        <span style={{ width: `${(filled / capacity) * 100}%` }} />
      </div>
      <div className={styles.meterScale}><span>{after}</span></div>
    </div>
  );
}
