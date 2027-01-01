import type { RefObject } from "react";
import { formatRewardChartValue, type RewardChartScale } from "../lib/reward-chart";
import type { TrainerStats } from "../lib/types";
import { ModalDialog } from "./modal-dialog";
import { RunningMeanCurve } from "./running-mean-curve";

type RewardChartDialogProps = {
  onClose: () => void;
  rewardChartScale: RewardChartScale;
  stats: TrainerStats;
  triggerRef: RefObject<HTMLButtonElement | null>;
};

export function RewardChartDialog({ onClose: closeRewardCurve, rewardChartScale, stats, triggerRef: rewardCurveTriggerRef }: RewardChartDialogProps) {
  return (
    <ModalDialog
      ariaDescribedBy="reward-chart-description"
      ariaLabelledBy="reward-chart-title"
      onClose={closeRewardCurve}
      triggerRef={rewardCurveTriggerRef}
    >
      <header>
        <div>
          <span>LEARNING PROGRESS</span>
          <h2 id="reward-chart-title">Running mean reward</h2>
        </div>
        <button type="button" onClick={closeRewardCurve} aria-label="Close reward chart" data-modal-close>×</button>
      </header>
      <p id="reward-chart-description" className="reward-chart-description">Session best is a local chart reference. It does not select or verify a policy checkpoint.</p>
      <RunningMeanCurve points={stats.rewardMeanPoints} configEvents={stats.configEvents} scale={rewardChartScale} bestValue={stats.rewardMeanMaximum} expanded />
      <div className="reward-chart-legend" aria-label="Reward chart legend">
        <span><i className="mean-curve-key" aria-hidden="true" />RUNNING MEAN</span>
        <span><i className="best-mean-key" aria-hidden="true" />SESSION BEST MEAN · REFERENCE</span>
        <span><i className="config-change-key" aria-hidden="true" />CONFIG CHANGE</span>
      </div>
      <footer>
        <span>CURRENT CHALLENGE CURVE · SESSION SCALE {formatRewardChartValue(rewardChartScale.minimum)} TO {formatRewardChartValue(rewardChartScale.maximum)}</span>
        <div className="reward-chart-values">
          <strong>CURRENT MEAN {stats.meanReward.toFixed(1)}</strong>
          <strong>SESSION BEST MEAN {stats.rewardMeanMaximum === null ? "–" : stats.rewardMeanMaximum.toFixed(1)}</strong>
        </div>
      </footer>
    </ModalDialog>
  );
}
