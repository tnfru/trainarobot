# PPO Round 2 product-parity baseline

Status: exact anchor passed; product-regime diagnostic recorded.

## Exact anchor after telemetry changes

The observational collision telemetry and disabled target-KL path reproduce the
accepted Round-1 anchor exactly. This proves the new static/moving classification
does not change environment, training, RNG, or evaluation semantics.

| Level | Seed finals | Median | Expected | Delta | Worst | Median AUC | Gate |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 2 | 79.2 / 91.7 / 85.4% | **85.4%** | 85.4% | 0.0 pp | 79.2% | 66.1% | pass |
| 4 | 52.1 / 35.4 / 43.8% | **43.8%** | 43.8% | 0.0 pp | 35.4% | 27.3% | pass |

The exact anchor uses eight environments, max gradient norm 0.5, and target KL
zero, matching the accepted Round-1 command. All six runs used 65,536 samples,
four PPO epochs, 512-sample rollouts, 64-sample minibatches, a 64 x 64 network,
two Torch threads, and the same seeded 48-episode evaluations.

## Product-regime 65k diagnostic

The browser defaults use four environments, max gradient norm 0.7, and target
KL 0.01. Those settings intentionally differ from the historical anchor, so
this tier establishes a fresh diagnostic baseline rather than claiming an
anchor reproduction.

| Level | Seed finals | Median | Worst | Median AUC | Median drawdown |
| --- | --- | ---: | ---: | ---: | ---: |
| 2 | 81.3 / 81.3 / 79.2% | **81.3%** | 79.2% | 60.9% | 2.1 pp |
| 4 | 50.0 / 33.3 / 27.1% | **33.3%** | 27.1% | 29.7% | 4.2 pp |

At Level 4 the final deterministic suite contains 53 goals, 88 non-moving
collisions, two moving-obstacle collisions, and one timeout across the three
seeds. The last update of seed 17 stopped after two of four configured epochs;
this is direct evidence that target KL is active in the product regime.

## Reproduction

Run the exact anchor with `--environments 8 --max-gradient-norm 0.5
--target-kl 0`, and the product diagnostic with `--environments 4
--max-gradient-norm 0.7 --target-kl 0.01`. Both use:

```bash
uv run --locked tar-pytorch train --level <2|4> --arena standard \
  --device cpu --seed <17|29|47> --samples 65536 --rollout-samples 512 \
  --minibatch-size 64 --epochs 4 --hidden-size 64 --hidden-depth 2 \
  --learning-rate 0.0003 --threads 2 --eval-interval 16384 \
  --eval-episodes 48 --eval-seed 60000 --output <fresh-result>.json
```

`run-product-anchor.zsh` is the resumable six-run product-diagnostic command.
