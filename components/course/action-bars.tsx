import styles from "./course.module.css";

type Props = { labels: readonly string[]; qValues: readonly number[]; actionIndex: number; explored: boolean; epsilon: number };

/**
 * DQN's view of one step: a score (Q-value) per command, longest bar = highest score. The
 * command it took is marked in words; a random ε pick is grey and says so.
 */
export function ActionBars({ labels, qValues, actionIndex, explored, epsilon }: Props) {
  const low = Math.min(...qValues);
  const high = Math.max(...qValues);
  // Bars show the order of the scores, not their size: a 10 % floor keeps the lowest visible.
  const share = (value: number) => (high > low ? 0.1 + 0.9 * (value - low) / (high - low) : 1);
  const chosen = labels[actionIndex];
  return (
    <div className={styles.actionBars} data-testid="action-bars" role="img" aria-label={`DQN scores per command; it took ${chosen}${explored ? ", a random pick" : ", its highest score"}`}>
      {labels.map((label, index) => {
        const taken = index === actionIndex;
        const className = taken ? `${styles.actionBar} ${explored ? styles.actionRandom : styles.actionChosen}` : styles.actionBar;
        return (
          <div key={label} className={className} data-chosen={taken || undefined} data-random={taken && explored ? true : undefined}>
            <span>{label}</span>
            <span className={styles.actionTrack}><span style={{ width: `${share(qValues[index]) * 100}%` }} /></span>
            <small>{qValues[index].toFixed(1)}</small>
          </div>
        );
      })}
      <p className={styles.actionNote}>{explored ? `Random pick: ε is ${epsilon.toFixed(2)} at this step` : `Took the highest score · ε ${epsilon.toFixed(2)}`}</p>
    </div>
  );
}
