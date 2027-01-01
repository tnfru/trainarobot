# WebAssembly production gate: reject

The LiDAR prototype preserves required simulation semantics within the
predeclared numerical tolerance, but it does not meet the production throughput
gate. The final branch therefore removes the production WASM runtime and keeps
only the reproducible benchmark, raw evidence, and this decision record.

The fixed decision rule required every one of the three representative cases to
improve median end-to-end rollout throughput by at least 25% in every available
browser. The paired runs include learner work, real 1/4/8 rollout workers,
typed-buffer packing, JS/WASM copies, worker scheduling, replay scans, and PPO
updates. Five repetitions per backend were alternated to limit order bias.

| Browser | Gate case | JS samples/s | WASM samples/s | Gain | Result |
| --- | --- | ---: | ---: | ---: | --- |
| Chromium 151 | Compact · TurtleBot 4 · 360 rays · static · 1 worker | 2,410.40 | 3,178.64 | 31.87% | pass |
| Chromium 151 | Standard · PiCar-X · 360 rays · moving · 4 workers | 3,062.66 | 3,653.55 | 19.29% | fail |
| Chromium 151 | Large · UGV Rover · 360 rays · moving · 8 workers | 2,767.38 | 3,196.75 | 15.52% | fail |
| Firefox 153 | Compact · TurtleBot 4 · 360 rays · static · 1 worker | 1,940.24 | 1,994.33 | 2.79% | fail |
| Firefox 153 | Standard · PiCar-X · 360 rays · moving · 4 workers | 2,842.12 | 2,951.35 | 3.84% | fail |
| Firefox 153 | Large · UGV Rover · 360 rays · moving · 8 workers | 2,888.05 | 3,006.37 | 4.10% | fail |

Only the single-worker Chromium case clears 25%. Chromium fails at four and
eight workers; Firefox fails all three cases. The combined gate is therefore
false even though parity is green.

## Correctness and costs

- Node, Chromium, and Firefox rollout parity each cover 160 configurations, 64
  steps, 260 terminal transitions, and 3,066,984 compared values. Maximum error
  in every runtime is
  2.9802169176917914e-8 absolute and 5.957358417181612e-8 relative versus
  tolerances of 2e-6 and 5e-6.
- The kernel is 1,065 bytes and is emitted twice by the production build, for
  2,130 raw WASM bytes. Each active worker reports 131,072 bytes of WASM memory
  in the gate run.
- Against the JS-only baseline, the candidate adds 8,819 raw / 2,663 gzip /
  2,378 Brotli bytes to the rollout worker and 10,940 raw / 3,298 gzip / 2,671
  Brotli bytes across client JavaScript. Including the duplicated WASM assets,
  all client assets grow by 13,210 raw / 4,518 gzip / 3,835 Brotli bytes.
- Across the 13 profile-pass worker initializations, median
  fetch/array-buffer/compile/instantiate/total load is
  2.60/0.40/0.20/0.10/3.60 ms in Chromium and
  3.78/0.18/0.22/0.06/4.46 ms in Firefox. The first cold worker records
  3.70/0.50/0.10/0.10/4.70 ms and 2.68/0.18/0.40/0.08/3.64 ms respectively.
- Recursive browser-process PSS is retained in every raw profile pass. Deltas
  are noisy, including negative values after garbage collection, so they are
  evidence rather than a claimed memory win.
- Default JS performs no WASM fetch or compile. Missing runtime, fetch/body,
  compile, memory, instantiation, ABI, runtime trap, memory growth, rollout
  worker, and browser launch failures are covered by fallback probes. The
  after-ready rollout-worker probe passes in both browsers and proves collector
  clearing: two four-worker batches commit eight samples, then the first PPO
  update occurs at sample 520 rather than 512 after inline recovery.

The experimental implementation remains recoverable in Git revision
`0bbd589f0737f5f26c38f1fb432c31ba2669a4c8`; it is not retained in the final
production tree. The final JS-only build contains zero WASM assets and restores
the rollout worker to 96,048 raw / 29,309 gzip / 25,387 Brotli bytes.
