# PPO Round 2 product parity, Experiment 3: update cost

Status: candidate B, 512 rollout samples with two epochs, passes the
predeclared product-regime gate and is selected. Candidate C also passes, but
B wins the predeclared quality-first tie-break. Candidate A is rejected.

## Protocol

- Level 4, fixed standard 6 x 3 metre arena, one lidar frame
- 524,288 samples; seeds 17, 29, and 47
- 48 sequential deterministic evaluation episodes every 32,768 samples
- four environments, max gradient norm 0.7, target KL 0.01
- constant learning rate, raw rewards, 64 x 64 actor and critic
- CPU with two Torch threads
- all timing runs were serial; training wall excludes evaluation time

The original candidate-B seed-17 run overlapped a three-second reviewer test.
Its JSON, log, and status were quarantined under
`exp3/quarantine/reviewer-overlap-2026-08-30T165130/` and are excluded from all
aggregates. Candidate B seed 17 was then rerun alone from the same deterministic
seed and configuration. Its policy metrics reproduced exactly; only its clean
timing is used below.

## Result and gate

| Configuration | Seed finals | Median | Worst | Median AUC | Drawdown median / max | Train / final saturation | Final logStd | Wall / 100k | Samples/s | Gate |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |
| baseline: 512 / 4 | 50.0 / 39.6 / 25.0% | 39.6% | 25.0% | 38.0% | 6.3 / 12.5 pp | 41.7 / 50.7% | -0.218, -0.300 | 34.67 s | 2,884 | reference |
| A: 1024 / 4 | 43.8 / 41.7 / 45.8% | 43.8% | 41.7% | 39.6% | 12.5 / 14.6 pp | 42.1 / 50.3% | -0.278, -0.209 | 36.68 s | 2,726 | reject |
| **B: 512 / 2** | **47.9 / 45.8 / 31.3%** | **45.8%** | **31.3%** | **36.2%** | **6.3 / 20.8 pp** | **44.5 / 50.2%** | **-0.309, -0.307** | **34.27 s** | **2,918** | **pass / selected** |
| C: 1024 / 2 | 43.8 / 39.6 / 39.6% | 39.6% | 39.6% | 38.0% | 6.3 / 10.4 pp | 38.3 / 49.8% | -0.325, -0.253 | 32.90 s | 3,039 | pass |

Against the baseline:

- A gains 4.17 percentage points final median success but loses 5.48% median
  throughput and takes 5.79% longer per 100k samples. It fails.
- B gains 6.25 points final median success, gains 1.17% median throughput, and
  reduces wall time per 100k by 1.16%. Two of three paired timings are faster.
  It passes the better-success-without-lower-throughput path.
- C exactly matches baseline median success, gains 5.37% median throughput, and
  reduces wall time per 100k by 5.10%. Two of three paired timings are faster.
  It passes the equal-quality-with-better-throughput path.

B and C both pass. B's 45.8% median is three fixed-suite successes above C's
39.6%, outside the predeclared one-result tie tolerance, so the first tie-break
selects B. No later speed or changed-field tie-break is needed.

## Final evaluation end reasons

Counts are goal / collision / timeout; the final parenthesis splits collision
into moving / static.

| Configuration | Seed 17 | Seed 29 | Seed 47 | Three-seed total |
| --- | --- | --- | --- | --- |
| baseline | 24 / 24 / 0 (0 / 24) | 19 / 29 / 0 (2 / 27) | 12 / 36 / 0 (1 / 35) | 55 / 89 / 0 (3 / 86) |
| A | 21 / 27 / 0 (2 / 25) | 20 / 28 / 0 (1 / 27) | 22 / 26 / 0 (4 / 22) | 63 / 81 / 0 (7 / 74) |
| B | 23 / 25 / 0 (1 / 24) | 22 / 26 / 0 (2 / 24) | 15 / 33 / 0 (1 / 32) | 60 / 84 / 0 (4 / 80) |
| C | 21 / 27 / 0 (0 / 27) | 19 / 29 / 0 (2 / 27) | 19 / 29 / 0 (1 / 28) | 59 / 85 / 0 (3 / 82) |

No candidate gains success by substituting timeouts: every final evaluation has
zero timeouts.

## Learning and exploration trajectory

Each cell is median success followed by the two actor-head log standard
deviations. The full 17-checkpoint curves and action saturation are retained in
`exp3-summary.json`.

| Samples | Baseline | A | B | C |
| ---: | --- | --- | --- | --- |
| 0 | 0.0% / -0.357, -0.357 | 0.0% / -0.357, -0.357 | 0.0% / -0.357, -0.357 | 0.0% / -0.357, -0.357 |
| 65,536 | 33.3% / -0.370, -0.369 | 31.3% / -0.374, -0.316 | 33.3% / -0.344, -0.350 | 35.4% / -0.390, -0.376 |
| 131,072 | 43.8% / -0.358, -0.345 | 41.7% / -0.393, -0.307 | 45.8% / -0.332, -0.333 | 43.8% / -0.384, -0.335 |
| 262,144 | 37.5% / -0.310, -0.274 | 41.7% / -0.346, -0.277 | 41.7% / -0.321, -0.311 | 43.8% / -0.363, -0.339 |
| 393,216 | 41.7% / -0.239, -0.290 | 35.4% / -0.284, -0.217 | 41.7% / -0.300, -0.318 | 41.7% / -0.336, -0.276 |
| 524,288 | 39.6% / -0.218, -0.300 | 43.8% / -0.278, -0.209 | 45.8% / -0.309, -0.307 | 39.6% / -0.325, -0.253 |

None of the configurations collapses exploration. Candidate B's final standard
deviations are about 0.73 on both action heads.

## Timing decomposition

| Configuration | Median rollout | Median update | Update share |
| --- | ---: | ---: | ---: |
| baseline | 138.22 s | 43.55 s | 24.2% |
| A | 142.40 s | 49.90 s | 25.8% |
| B | 150.25 s | 29.42 s | 16.7% |
| C | 143.30 s | 29.21 s | 16.8% |

Two epochs cut median update time by 32.5%. C turns that into the clearest
end-to-end speedup, but B is the quality-first winner under the predeclared
selection rule.

## Product decision

New PPO runs default to two update epochs. Rollout size remains 512, the
observation remains schema v2 with one lidar frame, and DQN defaults are
unchanged. CPU and WebGPU consume the same shared PPO-epoch default. This is a
hyperparameter default change, not a policy tensor-shape change, so no policy
schema bump or Golden Trace regeneration is required.

## Reproduction

Run from `experiments/pytorch`, serially for seeds 17, 29, and 47. Substitute
`<rollout>` and `<epochs>` with 512/4, 1024/4, 512/2, and 1024/2:

```bash
uv run --locked tar-pytorch train --level 4 --arena standard --device cpu \
  --seed 17 --samples 524288 --environments 4 --rollout-samples <rollout> \
  --minibatch-size 64 --epochs <epochs> --hidden-size 64 --hidden-depth 2 \
  --learning-rate 0.0003 --max-gradient-norm 0.7 --target-kl 0.01 \
  --lidar-frame-count 1 --threads 2 --eval-interval 32768 \
  --eval-episodes 48 --eval-seed 60000 --output <fresh-result>.json
```

`run-exp3.zsh` records the exact matrix. `exp3-summary.json` is regenerated by
`tools/summarize_round2_product_exp3.py` and contains every raw checkpoint,
per-seed metric, paired timing delta, gate flag, and selection trace.
