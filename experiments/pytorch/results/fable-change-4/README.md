# Fable change 4: time-remaining observation

Status: accepted. The PyTorch reference and TypeScript environment use the same
episode budget and expose one normalized time-remaining feature to the policy.

## Candidate

- Append `1 - steps / maximumEpisodeSteps` to each policy observation.
- Compute the episode budget once so the timeout and observation cannot diverge.
- Increase the observation schema version because exported policies gain one input.

## Protocol

The run uses the corrected fixed-layout, truncation-bootstrap, sequential-evaluation
protocol documented in `../fable-corrected-baseline/README.md`.

## Result

| Level | Median final | Worst seed | Median AUC | Median train saturation | Median eval saturation | Baseline final |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 85.4% | 79.2% | 66.1% | 28.9% | 49.7% | 87.5% |
| 4 | 43.8% | 35.4% | 27.3% | 23.2% | 44.6% | 33.3% |

The candidate beats the corrected Level-4 median-final gate by 10.4 percentage
points while preserving the Level-2 worst seed and AUC. It therefore earned a
TypeScript port and an observation-schema version bump.
