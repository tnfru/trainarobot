# PPO target-KL benchmark

## Decision

Target KL is implemented as an update guard, not a KL penalty. After each PPO epoch, CPU and WebGPU compute the same reverse-KL approximation against the rollout policy. When approximate KL exceeds `1.5 × target`, PPO skips only the remaining epochs of that rollout. Training continues with the next rollout.

The first candidate is `0.010`. Setting the control to zero disables the guard.

## Controlled comparison

`results.json` compares Target KL disabled with `0.010` using:

- Levels 2 and 4;
- seeds 17, 29, and 47;
- 60,000 environment samples per run;
- deterministic evaluation every 10,000 samples with 24 episodes;
- corrected terminated-versus-truncated timeout bootstrapping;
- PPO with a `64 × 64` network, 512 global rollout samples, minibatches of 64, and two epochs;
- raw rewards, with reward normalization disabled;
- identical settings, seeds, evaluation starts, and sample budgets between both conditions.

| Level | Target KL | Median final success | Worst final success | Success AUC | Peak-to-final drawdown | Median observed KL | Early-stop frequency | Mean epochs | Median training time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | Off | 33.3% | 29.2% | 27.1% | 8.3 pp | 0.0073 | 0% | 2.00 | 18.0 s |
| 2 | 0.010 | 41.7% | 37.5% | 20.1% | 0.0 pp | 0.0082 | 11.1% | 1.89 | 17.3 s |
| 4 | Off | 12.5% | 8.3% | 12.2% | 0.0 pp | 0.0075 | 0% | 2.00 | 18.8 s |
| 4 | 0.010 | 8.3% | 8.3% | 9.0% | 4.2 pp | 0.0078 | 12.8% | 1.87 | 18.2 s |

Target KL is active at two epochs, but it is not a general quality improvement in this budget. It improved Level 2 final stability while reducing Level 2 AUC. It reduced both median final success and AUC on Level 4. The result supports `0.010` as a conservative safety guard, not as the fix for low navigation success.

## Eight-epoch stress diagnostic

`stress-8-epochs.json` is intentionally a one-seed mechanism check. It is not a quality verdict. With eight configured epochs, Target KL stopped 48.7% of Level 2 updates and 51.3% of Level 4 updates. Mean executed epochs fell to 5.41 and 5.54. Training time fell by 25% to 28%. This confirms that the guard skips remaining epochs and then resumes with the next rollout.

## Commands

```bash
npm run benchmark:target-kl -- --steps=60000 --eval-every=10000 --eval-episodes=24 --levels=2,4 --seeds=17,29,47 --targets=0,0.01 --epochs=2 --output=experiments/ppo-target-kl/results.json --label=controlled-main-comparison

npm run benchmark:target-kl -- --steps=20000 --eval-every=5000 --eval-episodes=12 --levels=2,4 --seeds=17 --targets=0,0.01 --epochs=8 --output=experiments/ppo-target-kl/stress-8-epochs.json --label=stress-diagnostic-8-epochs
```
