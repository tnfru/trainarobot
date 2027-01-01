import type { RunHistoryEntry } from "../../lib/course/run-history";
import type { RunPoint } from "../../lib/course/run-tracker";
import { RunChart } from "./run-chart";
import styles from "./course.module.css";

type Props = {
  history: readonly RunHistoryEntry[];
  current: { label: string; points: readonly RunPoint[]; sampleBudget: number } | null;
};

/**
 * Lesson 4's chart: success and points per try over the same steps, as two panels side by
 * side rather than one chart with two axes, so a rising reward line next to a flat success
 * line reads at a glance and both stay in view.
 */
export function SuccessRewardChart({ history, current }: Props) {
  return (
    <div className={styles.dualChart}>
      <RunChart history={history} current={current} />
      <RunChart history={history} current={current} metric="meanReward" />
    </div>
  );
}
