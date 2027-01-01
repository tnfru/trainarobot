# Episode horizon sweep

## Question

After correcting termination versus truncation, which episode horizon is the
best evidence-backed candidate for the 6 x 3 metre arena?

## Protocol

- Source revision: `6baa500`, the termination/truncation correctness fix.
- Algorithm and backend: browser-equivalent JavaScript CPU PPO.
- Arena and robot: current 6 x 3 metre default with TurtleBot 3.
- Training budget: 60,000 environment samples per run.
- Seeds: 17, 29, and 47.
- Evaluation: 24 deterministic episodes every 10,000 samples.
- Training metric window: final 250 completed episodes.
- Reward normalization: explicitly off.
- Every run starts with a fresh policy.
- Levels: Stone Garden (2) and Crossing Traffic (4).

The harness applies the requested horizon without changing physics. Before the
selected horizon, it removes only the simulator's native timeout penalty and
boundary. At the selected horizon, it emits `truncated=true` and preserves the
terminal observation for value bootstrapping.

## Level 2: Stone Garden

All values are medians across three seeds.

| Horizon | Final eval | Eval AUC | Training success | Timeout | Collision | Value loss | Explained variance |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 360 | 33.3% | 21.5% | 18.0% | 18.8% | 63.2% | 75.1 | 0.147 |
| 540 | **41.7%** | **26.4%** | **30.4%** | 4.4% | 68.4% | 68.1 | **0.306** |
| 720 | 33.3% | 23.3% | 27.2% | 0.8% | 72.0% | 71.5 | 0.293 |
| 1,080 | 25.0% | 16.3% | 28.8% | 0.8% | 69.2% | **67.3** | 0.301 |

The 540-step horizon wins every learning metric that matters. It cuts timeout
share by 14.4 percentage points without giving the policy so long that failed
episodes dominate collection.

## Level 4: Crossing Traffic

The current product baseline is 420 steps. It is included separately from the
requested 360/540/720/1,080 sweep.

| Horizon | Final eval | Eval AUC | Training success | Timeout | Collision | Value loss | Explained variance |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 360 | 8.3% | **12.2%** | 10.0% | 8.8% | 81.2% | 76.9 | 0.293 |
| 420 current | 8.3% | 9.0% | 9.2% | 7.6% | 84.0% | 81.2 | 0.264 |
| 540 | 8.3% | 10.8% | 12.0% | 2.4% | 85.6% | 71.0 | 0.303 |
| 720 | **20.8%** | 9.7% | 11.2% | 0.8% | 87.6% | **70.4** | **0.366** |
| 1,080 | 12.5% | 10.8% | **14.4%** | 0.8% | 84.8% | 70.9 | **0.366** |

Level 4 remains observation-limited and seed-sensitive. The 720-step final
score is not enough to select it globally. Its three final scores were 20.8%,
8.3%, and 33.3%, while its AUC did not beat the shorter horizons.

## Decision

`540` is the strongest single next candidate. It materially improves Level 2,
does not regress Level 4 final evaluation versus the current 420-step baseline,
and improves Level 4 AUC, timeout share, value loss, and explained variance.

This benchmark does not change the product default. The candidate should be
confirmed with the separately tested 64 x 64, two-epoch PPO configuration
before integration. A longer horizon alone does not solve Crossing Traffic.

## Artifacts

- `results-l2.json`: requested four-horizon, three-seed Level 2 sweep.
- `results-l4.json`: requested four-horizon, three-seed Level 4 sweep.
- `results-l4-current.json`: three-seed current 420-step Level 4 control.

Reproduce the main sweep:

```sh
npm run benchmark:horizon -- \
  --levels=2,4 \
  --horizons=360,540,720,1080 \
  --seeds=17,29,47 \
  --steps=60000 \
  --eval-every=10000 \
  --eval-episodes=24
```
