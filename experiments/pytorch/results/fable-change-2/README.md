# Fable change 2: larger long-horizon rollouts

Status: rejected. No TypeScript or product-default change was made.

## Candidate

- Keep 512-sample rollouts on Level 2.
- Use 2,048-sample rollouts on Level 4.
- Keep the 64-sample minibatch and four PPO epochs.

## Protocol

The run uses the corrected fixed-layout, truncation-bootstrap, sequential-evaluation
protocol documented in `../fable-corrected-baseline/README.md`.

## Result

| Level | Rollout | Median final | Worst seed | Median AUC | Median train saturation | Median eval saturation | Baseline final |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 512 | 87.5% | 79.2% | 66.1% | 30.8% | 49.0% | 87.5% |
| 4 | 2,048 | 31.3% | 27.1% | 22.7% | 9.6% | 2.6% | 33.3% |

The longer rollout sharply reduced action saturation and slightly raised median AUC,
but Level-4 median-final success fell by 2.1 percentage points. Per protocol, it was
not tuned or ported to TypeScript.
