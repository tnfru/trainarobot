# PPO Round 2, Experiment 2: two lidar frames

Status: accepted by the predeclared gate. The candidate earns a TypeScript CPU
and WebGPU port with a policy observation-schema bump.

## Candidate

- stack two raw lidar frames while keeping goal, velocity, and time-remaining
  scalars unstacked
- order frames newest first
- rotate the history exactly once per environment step
- fill both frames with the first scan on full and partial resets
- keep observation and replay-frame reads pure

Experiment 1 failed, so this candidate runs on the unchanged Experiment-0
baseline without a training sigma floor.

## Protocol

- 524,288 samples on Levels 2 and 4
- seeds 17, 29, and 47
- evaluation every 32,768 samples with the same sequential 48-episode suite
- all PPO parameters unchanged from Experiment 0

## Result

| Level | Candidate seed finals | Candidate median | Baseline median | Delta | Candidate AUC | Baseline AUC | Gate |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 2 | 81.3%, 79.2%, 81.3% | **81.3%** | 79.2% | +2.1 pp | 79.6% | 78.6% | pass |
| 4 | 45.8%, 37.5%, 37.5% | **37.5%** | 35.4% | +2.1 pp | 35.4% | 36.8% | pass |

The Level-4 result beats the baseline by exactly one success in the fixed
48-episode suite. Level 2 also improves by one success, so the static-level
regression guard passes. Level-4 AUC falls by 1.4 points; the accepted gain is
narrow and limited to the predeclared final-median gate.

## Final evaluation end reasons

| Level | Result | Goals by seed | Collisions by seed | Timeouts by seed | Median goal/collision/timeout |
| --- | --- | --- | --- | --- | --- |
| 2 | Baseline | 38 / 38 / 32 | 10 / 10 / 16 | 0 / 0 / 0 | 38 / 10 / 0 |
| 2 | K=2 | 39 / 38 / 39 | 9 / 10 / 9 | 0 / 0 / 0 | **39 / 9 / 0** |
| 4 | Baseline | 17 / 16 / 23 | 31 / 32 / 25 | 0 / 0 / 0 | 17 / 31 / 0 |
| 4 | K=2 | 22 / 18 / 18 | 26 / 30 / 30 | 0 / 0 / 0 | **18 / 30 / 0** |

On Level 4, the one-episode median improvement is exactly a one-collision
reduction with no timeout substitution. The harness reports collision as one
end reason and does not identify the contacted obstacle, so it cannot prove that
the avoided collision was specifically with a moving obstacle. Level 4 is the
moving-obstacle witness requested by the protocol, and its aggregate mechanism
proxy passes.

The median training wall time rises about 8% on Level 2 and 7.6% on Level 4.
Those runs shared the CPU and are not used for Experiment-3 throughput gates.

## Reproduction

Run from `experiments/pytorch` for each level and seed:

```bash
uv run --locked tar-pytorch train --level 4 --arena standard --device cpu \
  --seed 17 --samples 524288 --environments 8 --rollout-samples 512 \
  --minibatch-size 64 --epochs 4 --hidden-size 64 --hidden-depth 2 \
  --learning-rate 0.0003 --training-exploration-sigma-floor 0 \
  --lidar-frame-count 2 --threads 2 --eval-interval 32768 \
  --eval-episodes 48 --eval-seed 60000 --output <fresh-result>.json
```
