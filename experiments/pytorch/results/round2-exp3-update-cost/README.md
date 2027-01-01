# PPO Round 2, Experiment 3: update cost

Status: all three candidates pass the predeclared Level-4 gate. The combined
1,024-sample rollout with two epochs is the product winner because it retains
the best median and worst-seed success, has the best AUC, and matches the
two-epoch throughput gain.

## Protocol

- best prior configuration: K=2 lidar frames, time remaining, no sigma floor
- Level 4, standard 6 x 3 metre arena, 524,288 samples
- seeds 17, 29, and 47
- 48 deterministic episodes every 32,768 samples
- CPU with two Torch threads
- all 12 timing runs executed serially on the same host
- training wall time excludes deterministic evaluation time

One baseline timing run overlapped an unrelated smoke test. It and the first
20 seconds of the following candidate were quarantined, not reused. The script
then repeated that baseline seed from zero before any candidate timing used in
this report.

## Result

| Configuration | Seed finals | Median final | Worst seed | Median AUC | Drawdown median / max | Train / eval saturation | Wall / 100k | Samples/s | Gate |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| baseline: rollout 512, epochs 4 | 45.8 / 37.5 / 37.5% | 37.5% | 37.5% | 35.4% | 8.3 / 16.7 pp | 44.6 / 50.3% | 22.92 s | 4,362 | reference |
| A: rollout 1024, epochs 4 | 45.8 / 45.8 / 39.6% | 45.8% | 39.6% | 36.0% | 4.2 / 12.5 pp | 40.3 / 49.1% | 22.84 s | 4,379 | pass |
| B: rollout 512, epochs 2 | 37.5 / 45.8 / 50.0% | 45.8% | 37.5% | 38.3% | 2.1 / 12.5 pp | 45.0 / 50.3% | 18.42 s | 5,428 | pass |
| **C: rollout 1024, epochs 2** | **45.8 / 39.6 / 54.2%** | **45.8%** | **39.6%** | **38.5%** | **2.1 / 14.6 pp** | **36.3 / 46.4%** | **18.42 s** | **5,430** | **pass / selected** |

Against the baseline, C gains 8.3 percentage points final median success and
24.5% throughput while reducing training wall time per 100k samples by 19.7%.
All three paired seed timings are faster. B has the same median, but C improves
its worst seed by one fixed-suite success and has slightly higher AUC. A proves
that the longer rollout itself improves the final policy, but its 0.4%
throughput difference is not operationally meaningful beside B and C.

The gate's term `measurably better throughput` had no predeclared effect-size
threshold. The report therefore requires higher median samples/s, lower median
wall/100k, and faster paired timing in at least two of three serial runs. For
the alternative `better success at equal throughput`, median throughput may not
regress. Every component and per-seed timing is retained in `summary.json`.

## Final evaluation end reasons

Counts are goal / collision / timeout for the fixed 48-episode suite.

| Configuration | Seed 17 | Seed 29 | Seed 47 |
| --- | --- | --- | --- |
| baseline | 22 / 26 / 0 | 18 / 30 / 0 | 18 / 30 / 0 |
| A | 22 / 26 / 0 | 22 / 26 / 0 | 19 / 29 / 0 |
| B | 18 / 30 / 0 | 22 / 26 / 0 | 24 / 24 / 0 |
| C | 22 / 25 / 1 | 19 / 29 / 0 | 26 / 22 / 0 |

C's median final gain is not timeout gaming: two seeds have no timeout and its
best seed converts eight baseline collisions into goals. The single seed-17
timeout replaces neither the median gain nor the worst-seed improvement.

## Learning and exploration trajectory

The full 32k checkpoint grid is in `summary.json`. Selected median checkpoints
below show success and the two raw actor-head log standard deviations.

| Samples | Baseline success / logStd | A success / logStd | B success / logStd | C success / logStd |
| ---: | --- | --- | --- | --- |
| 0 | 0.0% / -0.357, -0.357 | 0.0% / -0.357, -0.357 | 0.0% / -0.357, -0.357 | 0.0% / -0.357, -0.357 |
| 65,536 | 43.8% / -0.400, -0.346 | 33.3% / -0.402, -0.303 | 31.3% / -0.366, -0.318 | 27.1% / -0.428, -0.356 |
| 131,072 | 41.7% / -0.351, -0.318 | 37.5% / -0.443, -0.267 | 39.6% / -0.355, -0.316 | 39.6% / -0.406, -0.333 |
| 262,144 | 31.3% / -0.334, -0.239 | 39.6% / -0.408, -0.182 | 41.7% / -0.314, -0.307 | 39.6% / -0.372, -0.273 |
| 393,216 | 33.3% / -0.367, -0.211 | 39.6% / -0.371, -0.171 | 39.6% / -0.304, -0.273 | 50.0% / -0.347, -0.234 |
| 524,288 | 37.5% / -0.245, -0.162 | 45.8% / -0.335, -0.110 | 45.8% / -0.292, -0.269 | 45.8% / -0.326, -0.232 |

No candidate collapses exploration: final standard deviations remain roughly
0.72 to 0.90. C also lowers median deterministic action saturation from 50.3%
to 46.4%.

## Timing decomposition

| Configuration | Median rollout | Median update | Update share of training wall |
| --- | ---: | ---: | ---: |
| baseline | 70.10 s | 50.17 s | 41.7% |
| A | 69.60 s | 50.14 s | 41.9% |
| B | 70.15 s | 26.38 s | 27.3% |
| C | 70.40 s | 26.20 s | 27.1% |

Two epochs remove almost half the update time without reducing learning. The
longer rollout alone only amortizes a small fixed cost, but in C it keeps the
better final policy and worst seed while retaining B's speed.

## Reproduction

Run from `experiments/pytorch`, serially for seeds 17, 29, and 47. Substitute
`<rollout>` and `<epochs>` with 512/4, 1024/4, 512/2, and 1024/2:

```bash
uv run tar-pytorch train --level 4 --arena standard --device cpu \
  --seed 17 --samples 524288 --environments 8 --rollout-samples <rollout> \
  --minibatch-size 64 --epochs <epochs> --hidden-size 64 --hidden-depth 2 \
  --learning-rate 0.0003 --training-exploration-sigma-floor 0 \
  --lidar-frame-count 2 --threads 2 --eval-interval 32768 \
  --eval-episodes 48 --eval-seed 60000 --output <fresh-result>.json
```
