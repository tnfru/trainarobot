# Current-regime results

The decision-grade runs completed on 2026-08-31. Both used the preregistered full protocol: levels 2 and 4, seeds 17/29/47, 500,000 samples per run, selection every 25,000 samples with 48 episodes, and a separate 96-episode checkpoint holdout.

The exact-main baseline used product revision `7072529d47563745e52e934b00a3c25189dde837` with harness-only commit `b80ef41ced2e806c9a147fb8f5645e451fab7fa1`. The feature run used clean product and harness revision `83e36f10e1674efefd1d7970668b06de03558a2e`. Every protocol-sufficiency check passed in both runs.

## Current-default equivalence

All six `current-defaults` feature runs exactly reproduce the main baseline. Samples, update counts, all 126 retained fixed-boundary evaluation summaries, the six disjoint checkpoint comparisons, final policy fingerprints, and selected policy fingerprints are identical. Before review-focused pruning, a direct comparison of 132 raw evaluation and holdout files also found no behavioral mismatch.

The normalized configuration differs only because the feature schema explicitly adds the inert defaults `learningRateFloorRatio: 0.1` and `ppoMinimumExplorationSigma: 0`. The default schedule remains constant, so the learning-rate floor is inactive, and the PPO sigma floor remains off.

| Variant | Median final success | Worst final success | Median tail success | Median success AUC | Median drawdown | Median final reward | Default gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Current defaults | 0.666667 | 0.354167 | 0.654167 | 0.605990 | 0.093750 | 304.973808 | Control |
| LR floor only | 0.531250 | 0.395833 | 0.485417 | 0.543490 | 0.020833 | 300.512744 | Fail |
| Sigma floor only | 0.666667 | 0.354167 | 0.654167 | 0.605990 | 0.093750 | 304.973808 | Fail |
| Combined | 0.531250 | 0.395833 | 0.485417 | 0.543490 | 0.020833 | 300.512744 | Fail |

The LR-only and combined candidates improve median drawdown by 0.041667, but fail four preregistered checks: median final improvement is only 0.010417, median tail delta is -0.052083, median success-AUC delta is -0.060677, and the worst paired run regresses by 0.187500. The sigma-floor candidate is behaviorally identical to the control in this regime, so it does not meet the required improvement gates. None is eligible as a new default. The controls remain configurable, with the LR schedule constant and PPO sigma floor off by default.

## Checkpoint decision

The immutable export-only checkpoint gate fails. Median holdout success improves by 0.026042, median reward by 3.596294, and the selected snapshot wins four of six runs. However, the worst-level median success delta is -0.010417 and the worst run loses 0.135417, both outside the preregistered limits. The product therefore does not retain checkpoint selection or live checkpoint restore. Session-best reward remains a clearly labeled local chart reference only.

## Durable artifacts

- `results/main-7072529/` retains the exact-main manifest, summary, and six compact run summaries.
- `results/feature-83e36f1/` retains the feature manifest, summary, and 24 compact run summaries.
- `results/comparison.json` records the six-run equivalence check, decision mapping, execution environment, and reproducible integrity inventories in machine-readable form.

The original full outputs were validated as 176 files / 6,545,385 bytes for main and 697 files / 29,554,766 bytes for the feature. Their inventory roots were `d82efd9d…be0cf` and `ee1dbe46…1afd`. They are not retained in Git because per-episode traces and model snapshots make the product diff unreviewable. The compact retained roots are `e6b99b70…fe56` for main and `411b59c2…12b3` for the feature. The committed protocol regenerates the full raw outputs.

The result-directory ignore rules prevent regenerated raw traces, progress snapshots, and model checkpoints from being staged accidentally. Benchmark checkpoints are experiment evidence only. They are never restored into a live trainer.
