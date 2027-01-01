import { REWARD_MEAN_WINDOW, seriesSamplePosition } from "../lib/metrics";
import { formatRewardChartValue, type RewardChartScale } from "../lib/reward-chart";
import type { RewardMeanPoint, TrainingConfigEvent } from "../lib/types";

export function RunningMeanCurve({
  points = [],
  configEvents = [],
  scale,
  bestValue = null,
  expanded = false,
}: {
  points?: RewardMeanPoint[];
  configEvents?: TrainingConfigEvent[];
  scale: RewardChartScale;
  bestValue?: number | null;
  expanded?: boolean;
}) {
  if (points.length < 2) return <div className="spark-placeholder">START TO PLOT</div>;
  const { minimum, maximum } = scale;
  const span = maximum - minimum;
  const minimumSample = points[0].sample;
  const maximumSample = points.at(-1)?.sample ?? minimumSample;
  const polylinePoints = points.map(({ sample, value }) => {
    const x = seriesSamplePosition(sample, minimumSample, maximumSample, 180);
    const clamped = Math.max(minimum, Math.min(maximum, value));
    const y = 34 - ((clamped - minimum) / span) * 27;
    return `${x},${y}`;
  }).join(" ");
  const zeroY = 34 - ((0 - minimum) / span) * 27;
  const bestY = bestValue === null
    ? null
    : 34 - ((Math.max(minimum, Math.min(maximum, bestValue)) - minimum) / span) * 27;
  const visibleEvents = configEvents.filter(({ sample }) => sample >= minimumSample && sample <= maximumSample);

  return (
    <div className={expanded ? "reward-curve-wrap expanded" : "reward-curve-wrap"}>
      <svg
        className="learning-curve"
        viewBox="0 0 180 40"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${REWARD_MEAN_WINDOW}-episode running mean reward for the current challenge, scale ${formatRewardChartValue(minimum)} to ${formatRewardChartValue(maximum)}${expanded && bestValue !== null ? `, session-best mean reference ${formatRewardChartValue(bestValue)}` : ""}`}
      >
        <line className="zero-line" x1="0" y1={zeroY} x2="180" y2={zeroY} />
        {expanded && bestY !== null && <line className="best-mean-line" x1="0" y1={bestY} x2="180" y2={bestY} />}
        {visibleEvents.map((event) => {
          const x = seriesSamplePosition(event.sample, minimumSample, maximumSample, 180);
          return <line key={`${event.configVersion}-${event.sample}`} className="config-change-line" x1={x} y1="4" x2={x} y2="36" />;
        })}
        <polyline points={polylinePoints} />
      </svg>
      <span className="curve-maximum">{formatRewardChartValue(maximum)}</span>
      <span className="curve-minimum">{formatRewardChartValue(minimum)}</span>
    </div>
  );
}
