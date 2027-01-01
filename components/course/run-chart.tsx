import { useLayoutEffect, useRef, useState } from "react";
import { chartPoints, type RunHistoryEntry } from "../../lib/course/run-history";
import type { RunPoint } from "../../lib/course/run-tracker";
import styles from "./course.module.css";

const DEFAULT_WIDTH = 600;
const HEIGHT = 190;
const PAD = { left: 40, right: 64, top: 12, bottom: 28 };
const POINT_LIMIT = 160;

export type RunChartMetric = "successRate" | "meanReward";

type Props = {
  history: readonly RunHistoryEntry[];
  current: { label: string; points: readonly RunPoint[]; sampleBudget: number } | null;
  /** Success share (0 to 1) by default; "meanReward" plots the points per try. */
  metric?: RunChartMetric;
  /** Lesson 8: thin precomputed runs and their median under the learner's lines. */
  band?: { lines: readonly (readonly RunPoint[])[]; median: readonly RunPoint[]; sampleBudget: number } | null;
};

type Scale = { minimum: number; maximum: number; ticks: readonly number[]; format: (value: number) => string; label: (value: number) => string; spoken: (value: number) => string; caption: string };

const SUCCESS_SCALE: Scale = {
  minimum: 0,
  maximum: 1,
  ticks: [0, 0.5, 1],
  format: (rate) => `${rate * 100}%`,
  label: (rate) => `${Math.round(rate * 100)}%`,
  spoken: (rate) => `${Math.round(rate * 100)} %`,
  caption: "Success over the last 100 tries",
};

/** Points per try span very different ranges per reward; the axis covers every line and zero. */
function rewardScale(values: readonly number[]): Scale {
  const low = Math.min(0, ...values);
  const high = Math.max(1, ...values);
  const step = 10 ** Math.floor(Math.log10(Math.max(1, high - low)));
  const minimum = Math.floor(low / step) * step;
  const maximum = Math.ceil(high / step) * step;
  return {
    minimum,
    maximum,
    ticks: minimum < 0 && maximum > 0 ? [minimum, 0, maximum] : [minimum, maximum],
    format: (value) => String(Math.round(value)),
    label: (value) => String(Math.round(value)),
    spoken: (value) => `${Math.round(value)} points`,
    caption: "Points per try, last 100 tries",
  };
}

function path(points: readonly RunPoint[], budget: number, width: number, metric: RunChartMetric, scale: Scale) {
  const x = (samples: number) => PAD.left + (Math.min(samples, budget) / budget) * (width - PAD.left - PAD.right);
  const y = (value: number) => PAD.top + (1 - (value - scale.minimum) / (scale.maximum - scale.minimum)) * (HEIGHT - PAD.top - PAD.bottom);
  // The success line starts at zero; the reward line starts at its first try.
  const shown = chartPoints(metric === "successRate" ? [{ samples: 0, successRate: 0, meanReward: 0 }, ...points] : points, POINT_LIMIT);
  return {
    d: shown.map((point, index) => `${index ? "L" : "M"}${x(point.samples).toFixed(1)},${y(point[metric]).toFixed(1)}`).join(" "),
    end: { x: x(shown.at(-1)!.samples), y: y(shown.at(-1)![metric]) },
  };
}

const LABEL_GAP = 14;

/** End labels of lines that finish close together are pushed apart, keeping their order. */
function spreadLabels(ends: readonly number[]) {
  const order = ends.map((y, index) => ({ y, index })).sort((left, right) => left.y - right.y);
  const placed = new Array<number>(ends.length);
  let previous = -Infinity;
  for (const { y, index } of order) {
    previous = Math.max(y, previous + LABEL_GAP);
    placed[index] = previous;
  }
  const overflow = previous - (HEIGHT - PAD.bottom);
  return overflow > 0 ? placed.map((y) => y - overflow) : placed;
}

/** One lesson metric over the last 100 tries against steps; the current run over the faded earlier ones. */
export function RunChart({ history, current, metric = "successRate", band = null }: Props) {
  const ref = useRef<HTMLElement>(null);
  // The drawing follows the figure's pixel width, so labels keep their size on a phone.
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const content = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setWidth(Math.max(240, Math.round(content)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const budget = current?.sampleBudget ?? history[0]?.sampleBudget ?? band?.sampleBudget ?? 40_000;
  // The running run, else the latest finished one, is drawn strong over the faded rest.
  const highlighted = current ?? (history.length ? { label: history.at(-1)!.label, points: history.at(-1)!.points, sampleBudget: history.at(-1)!.sampleBudget } : null);
  const visible = [
    ...history.filter((entry) => entry.label !== highlighted?.label).map((entry) => ({ label: entry.label, points: entry.points, strong: false })),
    ...(highlighted && highlighted.points.length ? [{ label: highlighted.label, points: highlighted.points, strong: true }] : []),
  ].filter((entry) => entry.points.length || metric === "successRate");
  const scale = metric === "successRate" ? SUCCESS_SCALE : rewardScale(visible.flatMap((entry) => entry.points.map((point) => point.meanReward)));
  const series = visible.map((entry) => ({ ...entry, line: path(entry.points, budget, width, metric, scale), value: entry.points.at(-1)?.[metric] ?? 0 }));
  const medianLine = band ? path(band.median, budget, width, metric, scale) : null;
  const medianValue = band?.median.at(-1)?.[metric] ?? 0;
  const labelY = spreadLabels([...series.map(({ line }) => line.end.y), ...(medianLine ? [medianLine.end.y] : [])]);
  const plotBottom = HEIGHT - PAD.bottom;
  return (
    <figure ref={ref} className={styles.chart}>
      <figcaption className={styles.chartCaption}>{scale.caption}{series.length === 0 && !band && <span className={styles.chartWaiting}>Starts when the robot trains</span>}</figcaption>
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={[...series.map((entry) => `${entry.label} ${scale.spoken(entry.value)}`), ...(band ? [`${band.lines.length} seeds, median ${scale.spoken(medianValue)}`] : [])].join(", ") || "No training run yet"}>
        {scale.ticks.map((tick) => {
          const y = PAD.top + (1 - (tick - scale.minimum) / (scale.maximum - scale.minimum)) * (plotBottom - PAD.top);
          return (
            <g key={tick}>
              <line className={styles.chartGrid} x1={PAD.left} x2={width - PAD.right} y1={y} y2={y} />
              <text className={styles.chartTick} x={PAD.left - 6} y={y + 4} textAnchor="end">{scale.format(tick)}</text>
            </g>
          );
        })}
        <text className={styles.chartTick} x={PAD.left} y={HEIGHT - 8}>0</text>
        <text className={styles.chartTick} x={width - PAD.right} y={HEIGHT - 8} textAnchor="end">{budget.toLocaleString("en-US")} steps</text>
        {band && (
          <g className={styles.chartBand} data-testid="seed-band">
            {band.lines.map((points, index) => <path key={index} d={path(points, budget, width, metric, scale).d} />)}
          </g>
        )}
        {medianLine && (
          <g className={styles.chartMedian}>
            <path d={medianLine.d} />
            <text x={medianLine.end.x + 6} y={labelY[series.length] + 4}>median {scale.label(medianValue)}</text>
          </g>
        )}
        {series.map((entry, index) => (
          <g key={entry.label} className={entry.strong ? styles.chartCurrent : styles.chartEarlier}>
            <path d={entry.line.d} />
            <text x={entry.line.end.x + 6} y={labelY[index] + 4}>{entry.label.replace("Run ", "")} {scale.label(entry.value)}</text>
          </g>
        ))}
      </svg>
    </figure>
  );
}
