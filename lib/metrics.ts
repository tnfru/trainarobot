/** One challenge-local completed-episode window for all rolling training metrics. */
export const COMPLETED_EPISODE_WINDOW = 250;
export const REWARD_MEAN_WINDOW = COMPLETED_EPISODE_WINDOW;
export const REWARD_HISTORY_POINT_LIMIT = 2_048;

export function rollingMean(values: number[], windowSize: number) {
  const size = Math.max(1, Math.floor(windowSize));
  let sum = 0;
  return values.map((value, index) => {
    sum += value;
    if (index >= size) sum -= values[index - size];
    return sum / Math.min(index + 1, size);
  });
}

export function sampleSeries<Value>(values: readonly Value[], maximumPoints: number): Value[] {
  const pointCount = Math.max(2, Math.floor(maximumPoints));
  if (values.length <= pointCount) return [...values];
  return Array.from({ length: pointCount }, (_, index) => {
    const sourceIndex = Math.round((index * (values.length - 1)) / (pointCount - 1));
    return values[sourceIndex];
  });
}

/**
 * Keep the full run visible without retaining one object for every completed episode.
 * Compaction is infrequent and preserves the first, latest, and progressively denser
 * recent samples, so appending stays amortized O(1).
 */
export function appendBoundedSeries<Value>(values: Value[], value: Value, maximumPoints: number) {
  const pointCount = Math.max(2, Math.floor(maximumPoints));
  values.push(value);
  if (values.length <= pointCount) return;

  const latest = values.at(-1) as Value;
  let writeIndex = 1;
  for (let readIndex = 2; readIndex < values.length - 1; readIndex += 2) {
    values[writeIndex] = values[readIndex];
    writeIndex += 1;
  }
  if (values[writeIndex - 1] !== latest) {
    values[writeIndex] = latest;
    writeIndex += 1;
  }
  values.length = writeIndex;
}

export function seriesSamplePosition(sample: number, minimumSample: number, maximumSample: number, width: number) {
  const span = Math.max(1, maximumSample - minimumSample);
  return ((sample - minimumSample) / span) * width;
}
