# Fable change 3: exploration floor and entropy default

Status: rejected. The candidate was reverted before any browser implementation.

## Candidate

- Clamp trained action sigma to at least 0.1 while keeping zero-sigma construction
  finite for evaluation and user configuration.
- Raise the default entropy coefficient from 0.002 to 0.01.

## Protocol

The run uses the corrected fixed-layout, truncation-bootstrap, sequential-evaluation
protocol documented in `../fable-corrected-baseline/README.md`.

## Result

| Level | Median final | Worst seed | Median AUC | Median train saturation | Median eval saturation | Baseline final |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 79.2% | 79.2% | 58.3% | 26.0% | 49.0% | 87.5% |
| 4 | 33.3% | 29.2% | 26.6% | 24.5% | 41.3% | 33.3% |

The candidate improved Level-4 AUC but did not strictly beat the Level-4 median-final
threshold. Level 2 regressed by 8.3 percentage points. Per protocol, it was not tuned
or ported to TypeScript.
