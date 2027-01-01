import type { RunHistoryEntry } from "../../lib/course/run-history";
import type { RunPoint } from "../../lib/course/run-tracker";
import { seedBand, type SeedCurve } from "../../lib/course/seed-band";
import { RunChart } from "./run-chart";

type Props = {
  history: readonly RunHistoryEntry[];
  current: { label: string; points: readonly RunPoint[]; sampleBudget: number } | null;
  /** The precomputed runs on every course seed; drawn only once the lesson reveals them. */
  curves: readonly SeedCurve[];
  sampleBudget: number;
  showBand: boolean;
};

/** Lesson 8's chart: one thin line per seed and their median, the learner's own runs on top. */
export function SeedBandChart({ history, current, curves, sampleBudget, showBand }: Props) {
  const band = showBand && curves.length ? { lines: curves.map(({ points }) => points), median: seedBand(curves, sampleBudget).median, sampleBudget } : null;
  return <RunChart history={history} current={current} band={band} />;
}
