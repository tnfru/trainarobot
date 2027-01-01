// The reward chart: running mean, limited history and a scale that does not jump.
import {
  appendBoundedSeries,
  REWARD_HISTORY_POINT_LIMIT,
  REWARD_MEAN_WINDOW,
  rollingMean,
  sampleSeries,
  seriesSamplePosition,
} from "../lib/metrics.ts";
import {
  initialRewardChartScale,
  REWARD_CHART_MINIMUM_SPAN,
  rewardChartScaleAfterPolicyTransition,
  rewardChartScaleFor,
} from "../lib/reward-chart.ts";

const smoothedRewards = rollingMean([0, 10, 20, 30], 2);
if (smoothedRewards.join(",") !== "0,5,15,25") throw new Error(`Running mean was incorrect: ${smoothedRewards.join(",")}`);
if (REWARD_MEAN_WINDOW !== 250) throw new Error(`Unexpected reward window: ${REWARD_MEAN_WINDOW}`);
const completedEpisodeWindow = Array.from({ length: REWARD_MEAN_WINDOW + 1 }, (_, episode) => episode)
  .slice(-REWARD_MEAN_WINDOW);
if (completedEpisodeWindow.length !== REWARD_MEAN_WINDOW
  || completedEpisodeWindow[0] !== 1
  || completedEpisodeWindow.at(-1) !== REWARD_MEAN_WINDOW) {
  throw new Error("Completed-episode rolling metrics did not retain exactly the newest 250 episodes");
}
const sampledRewards = sampleSeries([0, 10, 20, 30, 40], 3);
if (sampledRewards.join(",") !== "0,20,40") throw new Error(`Reward history sampling was incorrect: ${sampledRewards.join(",")}`);
const boundedRewardHistory: number[] = [];
for (let sample = 0; sample < REWARD_HISTORY_POINT_LIMIT * 20; sample += 1) {
  appendBoundedSeries(boundedRewardHistory, sample, REWARD_HISTORY_POINT_LIMIT);
}
if (boundedRewardHistory.length > REWARD_HISTORY_POINT_LIMIT
  || boundedRewardHistory[0] !== 0
  || boundedRewardHistory.at(-1) !== REWARD_HISTORY_POINT_LIMIT * 20 - 1
  || boundedRewardHistory.some((value, index) => index > 0 && value <= boundedRewardHistory[index - 1])) {
  throw new Error("Reward history compaction lost its bounds, endpoints, or sample order");
}
if (seriesSamplePosition(10, 0, 100, 180) !== 18 || seriesSamplePosition(100, 0, 100, 180) !== 180) {
  throw new Error("Reward points and configuration markers do not share the sample axis");
}
const initialChartScale = initialRewardChartScale();
if (initialChartScale.maximum - initialChartScale.minimum < REWARD_CHART_MINIMUM_SPAN) {
  throw new Error("Reward chart did not reserve a readable early-data span");
}
const flatChartScale = rewardChartScaleFor([0, 0], initialChartScale);
if (flatChartScale.minimum !== -12 || flatChartScale.maximum !== 12) {
  throw new Error("Reward chart did not retain a readable flat-data range around zero");
}
const positiveOnlyChartScale = rewardChartScaleFor([20, 260]);
if (positiveOnlyChartScale.minimum !== -30 || positiveOnlyChartScale.maximum !== 300) {
  throw new Error("Reward chart did not use a compact asymmetric positive range");
}
const negativeOnlyChartScale = rewardChartScaleFor([-260, -20]);
if (negativeOnlyChartScale.minimum !== -300 || negativeOnlyChartScale.maximum !== 30) {
  throw new Error("Reward chart did not use a compact asymmetric negative range");
}
const outlierChartScale = rewardChartScaleFor([900], positiveOnlyChartScale);
if (outlierChartScale.minimum !== -100 || outlierChartScale.maximum !== 1_000) {
  throw new Error("Reward chart did not expand outward around an asymmetric outlier");
}
const compactedHistoryChartScale = rewardChartScaleFor([60], outlierChartScale);
if (compactedHistoryChartScale.minimum !== outlierChartScale.minimum
  || compactedHistoryChartScale.maximum !== outlierChartScale.maximum
  || compactedHistoryChartScale.observedMinimum !== 20
  || compactedHistoryChartScale.observedMaximum !== 900) {
  throw new Error("Reward chart lost its policy extrema after history compaction");
}
const fullRewardMeans = Array.from({ length: 1_000 }, () => 60);
fullRewardMeans[501] = 900;
fullRewardMeans[777] = -350;
const sampledRewardMeans = sampleSeries(fullRewardMeans, 80);
if (sampledRewardMeans.includes(900) || sampledRewardMeans.includes(-350)) {
  throw new Error("Reward chart spike reproduction unexpectedly survived downsampling");
}
const exactExtentChartScale = rewardChartScaleFor(sampledRewardMeans, initialChartScale, {
  minimum: Math.min(...fullRewardMeans),
  maximum: Math.max(...fullRewardMeans),
});
if (exactExtentChartScale.observedMinimum !== -350
  || exactExtentChartScale.observedMaximum !== 900
  || exactExtentChartScale.minimum !== -500
  || exactExtentChartScale.maximum !== 1_200) {
  throw new Error("Reward chart did not preserve unsampled worker extrema");
}
if (rewardChartScaleAfterPolicyTransition(false, compactedHistoryChartScale) !== compactedHistoryChartScale) {
  throw new Error("Normal policy resume should retain the reward chart envelope");
}
const freshPolicyChartScale = rewardChartScaleAfterPolicyTransition(true, compactedHistoryChartScale);
if (freshPolicyChartScale.observedMinimum !== null
  || freshPolicyChartScale.observedMaximum !== null
  || freshPolicyChartScale.minimum !== -10
  || freshPolicyChartScale.maximum !== 10) {
  throw new Error("A fresh policy did not reset the reward chart envelope");
}

console.log("Reward chart passed");
