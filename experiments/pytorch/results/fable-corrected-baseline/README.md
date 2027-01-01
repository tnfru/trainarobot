# Corrected PPO baseline

This baseline supersedes the earlier capacity report for Fable's five-change gate.
The earlier harness zeroed timeout bootstrap values and selected the first 48
completions from eight asynchronous evaluators. It also used stale pre-fixed-layout
Golden Traces.

## Protocol

- PyTorch CPU reference aligned with current TypeScript truncation semantics
- one sequential seeded evaluator, so every policy sees the same 48 spawn cases
- current fixed-layout Golden Traces
- Levels 2 and 4, standard 6 x 3 arena, TurtleBot 3
- seeds 17, 29, and 47
- 65,536 samples, 8 training environments, 512-sample rollouts
- 64-sample minibatches, 4 epochs, 64 x 64 policy and critic
- evaluation at 0, 16,384, 32,768, 49,152, and 65,536 samples
- 48 deterministic episodes with evaluation seed 60,000

## Result

| Level | Median final | Worst seed | Median AUC | Median train saturation | Median eval saturation |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2 | 87.5% | 79.2% | 66.1% | 30.8% | 49.0% |
| 4 | 33.3% | 31.3% | 20.6% | 24.4% | 43.5% |

This Level-4 median is the acceptance threshold for the five ordered candidates.
