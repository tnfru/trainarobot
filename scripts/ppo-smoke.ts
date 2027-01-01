// PPO's advantages: no value leaks between parallel robots, a timeout is not a crash.
import {
  gaussianPolicyEntropy,
  generalizedAdvantagesByEnvironment,
  minimumPpoLogSigma,
  ppoValueLoss,
} from "../lib/ppo.ts";
import { scheduledLearningRate } from "../lib/training-engine.ts";

if (scheduledLearningRate(0.001, "constant", 100_000) !== 0.001
  || Math.abs(scheduledLearningRate(0.001, "linear-100k", 50_000) - 0.00055) > 1e-12
  || Math.abs(scheduledLearningRate(0.001, "linear-100k", 200_000) - 0.0001) > 1e-12
  || Math.abs(scheduledLearningRate(0.001, "linear-100k", 200_000, 0.25) - 0.00025) > 1e-12) {
  throw new Error("Learning-rate decay does not reach 10% over 100,000 global samples");
}
if (minimumPpoLogSigma(0) !== -12
  || Math.abs(minimumPpoLogSigma(0.2) - Math.log(0.2)) > 1e-12
  || Math.abs(gaussianPolicyEntropy(new Float64Array([Math.log(0.2), Math.log(0.3)]))
    - (Math.log(0.2) + Math.log(0.3) + Math.log(2 * Math.PI * Math.E))) > 1e-12
  || ppoValueLoss([1, 3], [2, 1]) !== 1.25) {
  throw new Error("PPO sigma, entropy, or value-loss diagnostics are mathematically inconsistent");
}

const interleavedAdvantages = generalizedAdvantagesByEnvironment([
  { environmentId: 0, value: 0, reward: 1, terminated: false, truncated: false, nextValue: 0 },
  { environmentId: 1, value: 0, reward: 10, terminated: false, truncated: false, nextValue: 0 },
  { environmentId: 0, value: 0, reward: 2, terminated: true, truncated: false, nextValue: 0 },
  { environmentId: 1, value: 0, reward: 20, terminated: true, truncated: false, nextValue: 0 },
], 1, 1).advantages;
if (interleavedAdvantages.join(",") !== "3,30,2,20") {
  throw new Error(`PPO GAE leaked across interleaved environments: ${interleavedAdvantages.join(",")}`);
}
const truncatedAdvantages = generalizedAdvantagesByEnvironment([
  { environmentId: 0, value: 3, reward: 2, terminated: false, truncated: true, nextValue: 5 },
  { environmentId: 0, value: 0, reward: 100, terminated: true, truncated: false, nextValue: 0 },
], 0.9, 0.95).advantages;
if (Math.abs(truncatedAdvantages[0] - 3.5) > 1e-12 || truncatedAdvantages[1] !== 100) {
  throw new Error(`PPO truncation bootstrap or reset-boundary recursion was incorrect: ${truncatedAdvantages.join(",")}`);
}
const terminatedAdvantage = generalizedAdvantagesByEnvironment([
  { environmentId: 0, value: 3, reward: 2, terminated: true, truncated: false, nextValue: 5 },
], 0.9, 0.95).advantages[0];
if (terminatedAdvantage !== -1) throw new Error(`PPO termination bootstrapped a terminal observation: ${terminatedAdvantage}`);

console.log("PPO advantages passed");
