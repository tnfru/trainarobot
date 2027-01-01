export const REWARD_CHART_MINIMUM_SPAN = 20;

export type RewardChartScale = {
  observedMinimum: number | null;
  observedMaximum: number | null;
  minimum: number;
  maximum: number;
};

export type RewardChartExtent = {
  minimum: number | null;
  maximum: number | null;
};

export function initialRewardChartScale(): RewardChartScale {
  return {
    observedMinimum: null,
    observedMaximum: null,
    minimum: -REWARD_CHART_MINIMUM_SPAN / 2,
    maximum: REWARD_CHART_MINIMUM_SPAN / 2,
  };
}

function outwardRoundingStep(value: number) {
  const roughStep = Math.max(Math.abs(value) / 6, 1);
  const power = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / power;
  const multiplier = [1, 2, 2.5, 5, 10].find((candidate) => candidate >= normalized) ?? 10;
  return multiplier * power;
}

function roundOutward(value: number) {
  const step = outwardRoundingStep(value);
  return value < 0 ? Math.floor(value / step) * step : Math.ceil(value / step) * step;
}

function paddedBounds(observedMinimum: number, observedMaximum: number) {
  const anchoredMinimum = Math.min(0, observedMinimum);
  const anchoredMaximum = Math.max(0, observedMaximum);
  const anchoredSpan = anchoredMaximum - anchoredMinimum;
  const span = Math.max(REWARD_CHART_MINIMUM_SPAN, anchoredSpan);
  const midpoint = (anchoredMinimum + anchoredMaximum) / 2;
  const minimum = midpoint - span / 2;
  const maximum = midpoint + span / 2;
  const padding = span * 0.1;
  return {
    minimum: roundOutward(minimum - padding),
    maximum: roundOutward(maximum + padding),
  };
}

/**
 * Preserve the actual values observed by this policy. The drawn series can be
 * compacted over time, so the envelope retains earlier extrema and only grows.
 */
export function rewardChartScaleFor(
  values: readonly number[],
  current = initialRewardChartScale(),
  exactExtent?: RewardChartExtent,
): RewardChartScale {
  const finiteValues = [
    ...values,
    exactExtent?.minimum ?? Number.NaN,
    exactExtent?.maximum ?? Number.NaN,
  ].filter(Number.isFinite);
  if (finiteValues.length === 0) return current;

  const observedMinimum = Math.min(current.observedMinimum ?? Infinity, ...finiteValues);
  const observedMaximum = Math.max(current.observedMaximum ?? -Infinity, ...finiteValues);
  const padded = paddedBounds(observedMinimum, observedMaximum);
  return {
    observedMinimum,
    observedMaximum,
    minimum: Math.min(current.minimum, padded.minimum),
    maximum: Math.max(current.maximum, padded.maximum),
  };
}

export function rewardChartScaleAfterPolicyTransition(startsFreshPolicy: boolean, current: RewardChartScale) {
  return startsFreshPolicy ? initialRewardChartScale() : current;
}

export function formatRewardChartValue(value: number) {
  return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1);
}
