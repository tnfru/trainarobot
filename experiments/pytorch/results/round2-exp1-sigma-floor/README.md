# PPO Round 2, Experiment 1: training sigma floor

Status: rejected. The candidate is an exact no-op at the observed exploration
scale and was not ported to TypeScript.

## Candidate

- clamp trained `logStd` to at least `log(0.1)` after each optimizer step
- retain the existing `-12` numerical guard when the configured floor is zero
- keep the entropy coefficient unchanged at 0.002

The optional implementation remains confined to the PyTorch experiment harness
so the result is reproducible. Product CPU and WebGPU code are unchanged.

## Protocol

- the Experiment-0 baseline protocol and current time-remaining observation
- 524,288 samples on Levels 2 and 4
- seeds 17, 29, and 47
- evaluation every 32,768 samples with the same sequential 48-episode suite
- all other PPO parameters unchanged

## Result

| Level | Candidate seed finals | Candidate median | Baseline median | Delta | Candidate AUC | Baseline AUC | Gate |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 2 | 79.2%, 79.2%, 66.7% | 79.2% | 79.2% | 0.0 pp | 78.6% | 78.6% | preserve only |
| 4 | 35.4%, 33.3%, 47.9% | **35.4%** | **35.4%** | 0.0 pp | 36.8% | 36.8% | fail |

Every per-seed success checkpoint, AUC, training success rate, action
saturation, and training end-reason count matches the no-floor baseline exactly.
The final logStd values also match exactly. They range from -0.675 to -0.227,
far above `log(0.1) = -2.303`.

The candidate therefore does not beat Level 4 and fails its predeclared gate.
No tuning was performed. Experiment 2 runs on the unchanged Experiment-0
baseline, not on the rejected floor.

## Reproduction

Run from `experiments/pytorch` for each level and seed:

```bash
uv run --locked tar-pytorch train --level 4 --arena standard --device cpu \
  --seed 17 --samples 524288 --environments 8 --rollout-samples 512 \
  --minibatch-size 64 --epochs 4 --hidden-size 64 --hidden-depth 2 \
  --learning-rate 0.0003 --training-exploration-sigma-floor 0.1 \
  --threads 2 --eval-interval 32768 --eval-episodes 48 --eval-seed 60000 \
  --output <fresh-result>.json
```
