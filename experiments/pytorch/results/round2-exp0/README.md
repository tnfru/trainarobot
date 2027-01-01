# PPO Round 2, Experiment 0: baseline budget scaling

Status: complete. The mandatory 65,536-sample anchor passed exactly, so the
remaining Round-2 experiments may proceed.

## Protocol

- current Train main at `3ebc04e`, including the accepted time-remaining observation
- observational log-standard-deviation telemetry from `e726f47`
- PyTorch 2.13.0+cpu, two Torch threads per run
- Levels 2 and 4, standard 6 x 3 arena, TurtleBot 3
- seeds 17, 29, and 47
- 8 training environments, 512-sample rollouts, 4 PPO epochs
- 64-sample minibatches, 64 x 64 policy and critic, learning rate 0.0003
- 48 sequential deterministic evaluation episodes with seed 60,000
- evaluation every 16,384 samples for the exact 65,536 anchor and every 32,768
  samples for the longer runs

The six seeds within each tier ran concurrently. Their timing is diagnostic only.
Experiment 3 runs serially on the same host for valid throughput comparisons.

## Anchor gate

| Level | Seed finals | Median | Expected | Delta | Gate |
| --- | --- | ---: | ---: | ---: | --- |
| 2 | 79.2%, 91.7%, 85.4% | **85.4%** | 85.4% | 0.0 pp | pass |
| 4 | 52.1%, 35.4%, 43.8% | **43.8%** | 43.8% | 0.0 pp | pass |

The tolerance was plus or minus 2 percentage points. One result in the fixed
48-episode suite is 2.083 percentage points, so the observed zero-difference
reproduction is stronger than the required gate.

## Budget result

| Budget | Level | Median final | Worst seed | Median AUC | Median drawdown | Train saturation | Final eval saturation |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 65,536 | 2 | **85.4%** | 79.2% | 66.1% | 2.1 pp | 28.9% | 49.7% |
| 262,144 | 2 | 79.2% | 77.1% | 77.6% | 6.3 pp | 42.0% | 50.2% |
| 524,288 | 2 | 79.2% | 66.7% | 78.6% | 12.5 pp | 46.3% | 50.2% |
| 65,536 | 4 | **43.8%** | 35.4% | 27.3% | 0.0 pp | 23.2% | 44.6% |
| 262,144 | 4 | 35.4% | 33.3% | 36.2% | 6.3 pp | 37.1% | 47.7% |
| 524,288 | 4 | 35.4% | 33.3% | 36.8% | 6.3 pp | 47.2% | 50.5% |

More samples improve Level-4 AUC, but not the final policy. Level 4 reaches a
median 43.8% at 65,536 samples, then ends at 35.4% at both longer budgets. Level
2 also becomes less stable: its median final falls 6.3 points and its worst seed
falls 12.5 points at 524,288 samples.

## Median success trajectory

The 262,144-sample runs are exact prefixes of the 524,288-sample runs. The
condensed long-run curve is:

| Samples | Level 2 | Level 4 |
| ---: | ---: | ---: |
| 0 | 0.0% | 0.0% |
| 65,536 | 85.4% | 43.8% |
| 131,072 | 77.1% | 33.3% |
| 196,608 | 85.4% | 41.7% |
| 262,144 | 79.2% | 35.4% |
| 327,680 | 79.2% | 39.6% |
| 393,216 | 79.2% | 37.5% |
| 458,752 | 81.3% | 39.6% |
| 524,288 | 79.2% | 35.4% |

`summary.json` retains all 17 checkpoints, the per-seed peak, and each
peak-to-final drawdown.

## Exploration trajectory

The two columns per level are the median raw `logStd` values for the linear and
angular action heads.

| Samples | Level 2 head 0 | Level 2 head 1 | Level 4 head 0 | Level 4 head 1 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | -0.357 | -0.357 | -0.357 | -0.357 |
| 65,536 | -0.416 | -0.350 | -0.402 | -0.322 |
| 131,072 | -0.421 | -0.439 | -0.410 | -0.348 |
| 196,608 | -0.500 | -0.482 | -0.384 | -0.348 |
| 262,144 | -0.503 | -0.501 | -0.413 | -0.377 |
| 327,680 | -0.494 | -0.503 | -0.402 | -0.351 |
| 393,216 | -0.516 | -0.520 | -0.388 | -0.353 |
| 458,752 | -0.576 | -0.566 | -0.406 | -0.302 |
| 524,288 | -0.568 | -0.602 | -0.369 | -0.280 |

Exploration does not collapse. The lowest observed logStd is -0.681 on Level 2
and -0.498 on Level 4. Both are far above the proposed floor at
`log(0.1) = -2.303` and the collapse diagnostic at `log(0.05) = -2.996`.
Experiment 1 is therefore expected to be a no-op, but is still run unchanged as
predeclared.

## Reproduction

Run the exact anchor from `experiments/pytorch`:

```bash
uv run --locked tar-pytorch train --level 4 --arena standard --device cpu \
  --seed 17 --samples 65536 --environments 8 --rollout-samples 512 \
  --minibatch-size 64 --epochs 4 --hidden-size 64 --hidden-depth 2 \
  --learning-rate 0.0003 --threads 2 --eval-interval 16384 \
  --eval-episodes 48 --eval-seed 60000 --output <fresh-result>.json
```

Use `--eval-interval 32768` for the 262,144 and 524,288 tiers. Generate the
aggregate with:

```bash
uv run --locked python tools/summarize_round2_exp0.py \
  --root results/round2-exp0 --output results/round2-exp0/summary.json
```
