# JavaScript baseline at `64d98a8`

This measurement ran before any WebAssembly implementation existed. The source
tree was clean when the Node and browser runs captured their metadata.

## Root-cause result

The serial Node profiler covered 160 unique arena, robot, ray-count, and mover
configurations for 1,024 measured simulation steps each. LiDAR consumed 9,775.2
ms of 10,767.6 ms aggregate profiled outer time, or 90.78%. Collision/physics
consumed 2.17%, observation assembly 4.06%, and mover interpolation 0.98%.

The independent browser profile passes across the complete 480-case matrix
also selected LiDAR: 77.33% of profiled simulation outer time in Chromium and
66.81% in Firefox. Every browser case produced three throughput repetitions,
deterministic seeded checksums, and recursive process-tree PSS evidence.

The only justified WebAssembly prototype boundary is therefore `scanLidar`.
PPO, DQN, TensorFlow.js, collisions, mover interpolation, UI, and worker
orchestration remain outside the candidate.

## Predeclared gate-case JavaScript medians

These matrix medians use three 512-sample repetitions. They document scale but
do not decide the 25% gate; the decision run uses five 4,096-sample paired
repetitions after parity is green.

| Browser | Case | JS samples/s |
| --- | --- | ---: |
| Chromium 151 | Compact · TurtleBot 4 · 360 rays · static · 1 worker | 2,042.28 |
| Chromium 151 | Standard · PiCar-X · 360 rays · moving · 4 workers | 3,076.92 |
| Chromium 151 | Large · UGV Rover · 360 rays · moving · 8 workers | 3,558.03 |
| Firefox 153 | Compact · TurtleBot 4 · 360 rays · static · 1 worker | 1,657.60 |
| Firefox 153 | Standard · PiCar-X · 360 rays · moving · 4 workers | 3,169.10 |
| Firefox 153 | Large · UGV Rover · 360 rays · moving · 8 workers | 3,287.95 |

## Learner and boundary evidence

In the three 4,096-sample Node learner profiles, simulation represented 26.30%,
29.82%, and 33.08% of end-to-end time for 1, 4, and 8 workers respectively.
Even making simulation free would cap theoretical throughput improvement at
35.69%, 42.50%, and 49.42%. PPO updates remained the largest whole-pipeline
phase at 56.43% to 60.94%.

At 360 rays, typed-buffer packing cost 0.766 microseconds per operation while
structured-cloning a real rollout result cost 120.756 microseconds. The raw
JSON retains all repetitions, startup timings, component counters, memory
snapshots, clone shapes, checksums, and host conditions.

## Files

The two browser files and the CPU profile are not in the repository because of their size.

- `node-profile.json`: component, learner, serialization, and memory results.
- `node-baseline.cpuprofile`: V8 CPU profile for the serial Node run.
- `chromium-baseline.json`: all 480 Chromium cases.
- `firefox-baseline.json`: all 480 Firefox cases.
- `bundle-baseline.json`: production asset sizes before the WASM candidate.
- `manifest.json`: clean-source metadata and run status.
- `commands.txt`: exact commands and fixed conditions.

The baseline production build contains no WASM. Its rollout worker is 96,048
bytes raw, 29,309 bytes gzip, and 25,387 bytes Brotli. All client JavaScript is
1,745,052 bytes raw, 396,123 bytes gzip, and 327,897 bytes Brotli.
