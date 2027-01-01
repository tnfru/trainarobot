# Fable change 1: squashed-Gaussian density and mean-saturation penalty

> Superseded by `../fable-change-1-corrected/README.md`. This first run used the
> pre-parity harness and is retained only as historical evidence.

Status: rejected. The candidate was reverted before any browser implementation.

## Candidate

- Apply the tanh change-of-variables correction to every stored and recomputed PPO
  log-probability.
- Add `1e-3 * max(0, abs(mean) - 3)^2` to the actor loss.

The Jacobian correction is constant for a stored pre-squash action. It cancels from
the PPO ratio and approximate KL when both the old and new log-probabilities include
it. The mean penalty is therefore the only part of this candidate that changes the
training gradient.

## Protocol

- PyTorch CPU reference
- Levels 2 and 4, standard 6 x 3 arena, TurtleBot 3
- seeds 17, 29, and 47
- 65,536 samples, 8 environments, 512-sample rollouts
- 64-sample minibatches, 4 epochs, 64 x 64 policy and critic
- evaluation at 0, 16,384, 32,768, 49,152, and 65,536 samples
- 48 deterministic evaluation episodes with evaluation seed 60,000

## Result

| Level | Median final | Worst seed | Median AUC | Median train saturation | Median eval saturation | Baseline median final |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 25.0% | 22.9% | 12.2% | 17.6% | 34.4% | 66.7% |
| 4 | 10.4% | 2.1% | 13.3% | 23.0% | 32.7% | 39.6% |

The candidate reduced action saturation but missed the required Level-4 success gate
by 29.2 percentage points. It was not tuned because the protocol requires a failed
candidate to be reverted.
