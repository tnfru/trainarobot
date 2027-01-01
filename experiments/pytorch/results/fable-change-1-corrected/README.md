# Fable change 1 on the corrected PPO harness

Status: rejected. The candidate was reverted before any browser implementation.

## Candidate

- Apply the tanh change-of-variables correction to every stored and recomputed PPO
  log-probability.
- Add `1e-3 * max(0, abs(mean) - 3)^2` to the actor loss.

The Jacobian correction cancels from PPO ratios and approximate KL for stored
pre-squash actions. The mean penalty is the only part that changes the gradient.

## Protocol

The run uses the corrected fixed-layout, truncation-bootstrap, sequential-evaluation
protocol documented in `../fable-corrected-baseline/README.md`.

## Result

| Level | Median final | Worst seed | Median AUC | Median train saturation | Median eval saturation | Corrected baseline final |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 83.3% | 81.3% | 58.9% | 29.5% | 48.8% | 87.5% |
| 4 | 33.3% | 29.2% | 27.6% | 25.3% | 35.6% | 33.3% |

The candidate improved Level-4 AUC and saturation but did not beat the strict
Level-4 median-final threshold. Level 2 regressed. Per protocol, no tuning or
TypeScript port followed.
