/** The one lesson metric: the share of goals over the last 100 tries of a training run. */
export const LESSON_SUCCESS_WINDOW = 100;

export type RunPoint = {
  samples: number;
  successRate: number;
  /** Mean reward per try over the last `LESSON_SUCCESS_WINDOW` tries. */
  meanReward: number;
};

export type TryEnding = "goal" | "collision" | "timeout";

export type RunProgress = {
  samples: number;
  sampleBudget: number;
  tries: number;
  /** The try that first reached the goal, counted from 1; null until one does. */
  firstGoalTry: number | null;
  /** Goals over the last `LESSON_SUCCESS_WINDOW` tries; 0 before the first try ends. */
  successRate: number;
  /** Mean reward per try over the last and over the first `LESSON_SUCCESS_WINDOW` tries. */
  meanReward: number;
  firstReward: number;
  /** Time-limit endings over the last `LESSON_SUCCESS_WINDOW` tries. */
  timeoutShare: number;
  /** One point per finished try, for the success-over-steps chart. */
  points: readonly RunPoint[];
  updates: number;
  /** PPO's approximate KL of the latest update: how much one update changed the driving. */
  latestApproximateKl: number | null;
  /** Mean approximate KL over all updates of the run, the number the meter settles on. */
  meanApproximateKl: number | null;
  /** PPO's action noise σ after the first and after the latest update. */
  sigmaStart: number | null;
  sigmaEnd: number | null;
};

type TryRecord = { success: boolean; reward: number; ending: TryEnding };

function mean(values: readonly number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

/** Follows one fixed-budget training run from the trainer's episode and update reports. */
export class RunTracker {
  private readonly window: TryRecord[] = [];
  private readonly firstRewards: number[] = [];
  private readonly points: RunPoint[] = [];
  private tries = 0;
  private firstGoalTry: number | null = null;
  private samples = 0;
  private updates = 0;
  private measuredUpdates = 0;
  private klSum = 0;
  private latestKl: number | null = null;
  private sigmaStart: number | null = null;
  private sigmaEnd: number | null = null;

  readonly sampleBudget: number;

  constructor(sampleBudget: number) {
    this.sampleBudget = sampleBudget;
  }

  recordTry(success: boolean, samples: number, reward: number, ending: TryEnding) {
    this.tries += 1;
    if (success) this.firstGoalTry ??= this.tries;
    this.samples = Math.max(this.samples, samples);
    this.window.push({ success, reward, ending });
    if (this.window.length > LESSON_SUCCESS_WINDOW) this.window.shift();
    if (this.firstRewards.length < LESSON_SUCCESS_WINDOW) this.firstRewards.push(reward);
    this.points.push({ samples, successRate: this.successRate(), meanReward: this.meanReward() });
  }

  /** `sigma` is PPO's action noise after the update, see `policySigma`. */
  recordUpdate(approximateKl: number, samples: number, sigma: number | null = null) {
    this.updates += 1;
    this.samples = Math.max(this.samples, samples);
    if (sigma !== null && Number.isFinite(sigma)) {
      this.sigmaStart ??= sigma;
      this.sigmaEnd = sigma;
    }
    // A diverged update reports NaN; the meter averages the updates it can measure.
    if (!Number.isFinite(approximateKl)) return;
    this.measuredUpdates += 1;
    this.klSum += approximateKl;
    this.latestKl = approximateKl;
  }

  recordSamples(samples: number) {
    this.samples = Math.max(this.samples, samples);
  }

  successRate() {
    return this.window.length ? this.window.filter(({ success }) => success).length / this.window.length : 0;
  }

  private meanReward() {
    return mean(this.window.map(({ reward }) => reward));
  }

  progress(): RunProgress {
    return {
      samples: Math.min(this.samples, this.sampleBudget),
      sampleBudget: this.sampleBudget,
      tries: this.tries,
      firstGoalTry: this.firstGoalTry,
      successRate: this.successRate(),
      meanReward: this.meanReward(),
      firstReward: mean(this.firstRewards),
      timeoutShare: this.window.length ? this.window.filter(({ ending }) => ending === "timeout").length / this.window.length : 0,
      points: [...this.points],
      updates: this.updates,
      latestApproximateKl: this.latestKl,
      meanApproximateKl: this.measuredUpdates ? this.klSum / this.measuredUpdates : null,
      sigmaStart: this.sigmaStart,
      sigmaEnd: this.sigmaEnd,
    };
  }
}
