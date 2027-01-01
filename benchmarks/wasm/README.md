# WebAssembly simulation benchmark

This engineering record implements the measurement gate in GitHub issue #1.
The benchmark chooses one simulation loop from evidence before a WebAssembly
prototype exists. PPO, DQN, TensorFlow.js, the UI, and worker orchestration stay
outside the candidate boundary.

## Predeclared matrix

The factor matrix is the Cartesian product of:

- all four product arena presets: 4 x 2 m, 6 x 3 m, 8 x 4 m, and 10 x 5 m;
- all five robot profiles and their default compatible sensor rigs;
- every supported policy LiDAR resolution: 24, 60, 120, and 360 rays;
- static lesson 2 and moving-obstacle lesson 4;
- 1, 4, and 8 rollout workers.

This produces 480 cases from `cases.ts`. Each case derives collector seeds from
the fixed root `0x5a17c0de`. The runner executes cases serially. Workers inside
one case run concurrently because that contention is part of the product path.

The longer production-gate runs are fixed before baseline measurement:

| Case | Arena | Robot | Rays | Movers | Workers |
| --- | --- | --- | ---: | --- | ---: |
| Single-core dense scan | Compact | TurtleBot 4 | 360 | No | 1 |
| Parallel moving scan | Standard | PiCar-X | 360 | Yes | 4 |
| Maximum representative load | Large | UGV Rover | 360 | Yes | 8 |

The matrix exposes scaling and selects the dominant simulation loop. The three
fixed gate cases decide whether any prototype may remain in production.

## Attribution

The browser harness mirrors `trainer.worker.ts#collectBatch` and measures these
serial phases:

1. learner inference;
2. rollout-worker round trip;
3. learner transition recording and updates;
4. trainer-side bookkeeping.

Opt-in worker timings split simulation into mover interpolation, swept
collision/physics, LiDAR, observation assembly, replay-frame work, resets, and
unattributed remainder. Profiling is disabled for throughput runs. The runner
also measures `structuredClone` on the real command/result shapes. Worker
round-trip minus the critical-path worker compute is reported separately as
message cloning, queueing, and scheduling overhead. These values are not added
across parallel workers.

Startup is construction-to-ready time for every rollout worker. For a WASM
candidate, the ready payload additionally reports fetch, compile, and
instantiation time. Browser memory uses Linux proportional set size across the
complete Playwright browser process tree. The runner discovers children through
every `/proc/<pid>/task/*/children` file and sums `/proc/<pid>/smaps_rollup`.
Chromium heap usage is supplemental. An unavailable metric is recorded as
`null`, not as zero.

## Fixed run conditions

- Run from a clean production build on the committed revision.
- Use Node 22 or newer and the lockfile versions.
- Pin the runner and child browsers to logical CPUs 0-7 with `taskset -c 0-7`.
- Close other CPU-heavy work. Run one browser and one case at a time.
- Use fresh browser profiles, headless mode, a 1280 x 720 viewport, and no extensions.
- Disable browser background throttling. Keep browser JIT and WebAssembly settings at defaults.
- Warm each case before measurement. Use five repetitions for gate cases and three for the matrix.
- Record OS, CPU model, CPU affinity, browser versions, cross-origin isolation,
  hardware concurrency, source revision, dirty state, commands, and timestamps
  in every raw artifact.

The committed host run uses an AMD Ryzen 7 5800X. Chromium and Firefox are both
available. Exact versions belong in the raw artifact because browser updates can
change JIT and WebAssembly results.

## Decision gate

The candidate proceeds only when all conditions below are true:

1. The measured dominant simulation loop is the only loop moved to WASM.
2. Every parity and fallback test is green in Chromium and Firefox.
3. Each of the three predeclared gate cases improves median end-to-end rollout
   throughput by at least 25% in every available browser. End-to-end includes
   learner work, worker scheduling, typed-buffer packing, JS/WASM copies, and
   replay-frame scans.
4. Each backend is deterministic across repeated seeded traces. LiDAR readings
   may differ by at most `2e-6` absolute or `5e-6` relative after a Float32
   boundary. Collision flags, terminal reason precedence, mover interpolation,
   arena contact semantics, observation length, and frame ordering must match.
5. The JS path remains the default. Missing WebAssembly, fetch failure, compile
   failure, initialization failure, and rollout-worker failure all continue with
   JS and expose the real fallback reason.

Bundle size, cold load/compile time, startup, and memory are reported but do not
replace the throughput and correctness gate. A material regression in any of
them requires an explicit engineering decision before production use.

If any required condition fails, the final tree retains the reproducible
benchmark, raw evidence, and rejection record only. It must not retain a
production WASM runtime or activation path.

## Raw artifacts

Committed runs live under `benchmarks/wasm/results/<revision>-<host>/`. The browser files
`*-baseline.json` and `*-comparison.json` (26 MB) are left out, their summaries are included:

- `node-profile.json`: serial component attribution and memory;
- `chromium-baseline.json` and `firefox-baseline.json`: full JS matrix;
- `chromium-comparison.json` and `firefox-comparison.json`: fixed JS/WASM gate runs;
- `parity.json`: deterministic traces, numerical error maxima, and fallback cases;
- `browser-correctness-probes.json`: fixed-action Chromium/Firefox parity plus
  after-ready rollout-worker failure recovery;
- `browser-correctness-harness.patch`: reproducible probe harness applied only
  to the preserved candidate revision, never shipped in the final runtime;
- `browser-launch-failure.json`: clean-source, automatically path-redacted
  evidence for an intentionally unavailable browser executable;
- `summary.json`: before/after table, gate verdict, bundle bytes, and limitations;
- `commands.txt`: exact commands and fixed-condition evidence.

JSON stores every repetition. Summaries use medians and never discard raw runs.
