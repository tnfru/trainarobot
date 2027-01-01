# PPO Round 2 product-parity revalidation protocol

Status: predeclared before any product-parity result was generated.

An independent review found two evidence gaps in the original Round-2 runs:

1. Level-4 collisions were not classified as static or moving, so the K=2
   observation candidate did not satisfy its mechanism gate.
2. The reference runs used eight environments, gradient clipping at 0.5, and no
   target-KL early stop. The browser defaults use four environments, gradient
   clipping at 0.7, and target KL 0.01.

The original results remain a reproducible test of the exact Round-1 harness.
They are not sufficient evidence for changing browser defaults. This addendum
revalidates only the product-facing winners in the product regime.

## Harness prerequisite

- classify final deterministic-evaluation collisions as static or moving while
  retaining the aggregate collision count
- expose max gradient norm and target KL on the CLI
- match the browser's target-KL rule: after each complete epoch, stop remaining
  epochs when approximate KL is greater than 1.5 times the positive target;
  target zero disables the stop
- prove the telemetry-only path with the exact 65,536-sample Round-1 anchor:
  eight environments, max gradient norm 0.5, target KL zero

The exact anchor must remain within two percentage points of the accepted
Round-1 medians (Level 2: 85.4%; Level 4: 43.8%). Otherwise all revalidation
stops.

## Product regime

All product-regime learning runs use:

- CPU, two Torch threads
- four environments
- max gradient norm 0.7
- target KL 0.01
- constant learning rate and unnormalized rewards
- 64 x 64 actor and critic, minibatch 64, learning rate 0.0003
- fixed standard arena, seeds 17, 29, and 47
- 48 sequential deterministic evaluation episodes, seed 60,000

First record a 65,536-sample product-regime baseline for Levels 2 and 4. It is
diagnostic, not compared with the old eight-environment anchor.

## K=2 gate

At 524,288 samples compare K=1 and K=2 with rollout 512 and four epochs on
Levels 2 and 4. K=2 passes only when all conditions hold:

1. Level-4 median final success is higher than K=1.
2. Level-2 median final success is no more than two percentage points lower.
3. Across the three paired final Level-4 evaluations, total moving-obstacle
   collisions fall by at least one and the moving-collision reduction is at
   least as large as the static-collision reduction.

No timeout may substitute for a collision reduction. A failed K=2 candidate is
removed from the product and Experiment 3 runs on K=1.

## Update-cost gate and tie-break

Experiment 3 repeats the original Level-4 matrix at 524,288 samples against the
winning observation configuration:

- baseline: rollout 512, four epochs
- A: rollout 1,024, four epochs
- B: rollout 512, two epochs
- C: rollout 1,024, two epochs

All twelve timing runs execute serially on the same idle host. Each candidate
must meet the original gate: median success within two percentage points of the
baseline with measurably higher throughput, or higher success without lower
throughput.

If several candidates pass, select in this predeclared order:

1. higher median final success; differences of one 48-episode result (2.083
   percentage points) are treated as a tie
2. higher worst-seed success, with the same one-result tie tolerance
3. at least five percent higher median throughput
4. if still tied, the candidate changing fewer product defaults; between two
   one-field candidates, prefer higher throughput

Reports retain all raw JSON, commands, wall time per 100,000 samples, throughput,
AUC, drawdown, log-standard-deviation trajectory, saturation, and end reasons.
