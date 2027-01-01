# Fable change 5: two stacked lidar frames

Status: rejected. The candidate was reverted before any TypeScript implementation.

## Candidate

- Stack the current and previous lidar scans, newest first.
- Initialize episode history with copies of the first scan.
- Rotate history exactly once per environment step while keeping observation reads pure.
- Keep goal, velocity, and time-remaining scalars unstacked.

## Protocol

The candidate runs on top of accepted Change 4 and uses its corrected
fixed-layout, truncation-bootstrap, sequential-evaluation protocol. The cumulative
Level-4 acceptance threshold is therefore Change 4's 43.8% median-final success.

## Result

| Level | Median final | Worst seed | Median AUC | Median train saturation | Median eval saturation | Change-4 final |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 79.2% | 70.8% | 58.3% | 25.5% | 47.4% | 85.4% |
| 4 | 43.8% | 43.8% | 21.6% | 20.0% | 39.9% | 43.8% |

Frame stacking tied rather than strictly beat the Level-4 median-final threshold,
while Level 2 and Level-4 AUC regressed. Per protocol, it was not tuned or ported to
TypeScript.
