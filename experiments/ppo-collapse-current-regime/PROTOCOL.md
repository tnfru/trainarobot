# PPO collapse current-regime benchmark

This benchmark tests PR #13's proposed learning-rate and PPO sigma floors against the exact normalized product defaults in the revision being tested. It does not reuse the old `3ebc04e` trace.

## Full protocol

Run from a clean committed worktree:

```sh
npm run benchmark:ppo-collapse
```

The control in `results/main-7072529/` was recorded on an earlier revision that is not part of
this repository, so it cannot be repeated here. A full run contains its own control,
`current-defaults`.

The full profile runs levels 2 and 4, seeds 17, 29, and 47, and four paired variants for 500,000 environment samples each:

1. `current-defaults`: exact `DEFAULT_TRAINING_CONFIG` after normalization.
2. `lr-floor-only`: current defaults plus the supported `linear-100k` schedule and a 0.15 floor. Enabling the schedule is part of this intervention because a floor cannot affect a constant learning rate.
3. `sigma-floor-only`: current defaults plus a PPO minimum sigma of 0.10.
4. `combined`: both interventions and no other changes.

The benchmark evaluates every 25,000 samples with 48 deterministic episodes. The final 20% of the run is the late-training tail. This leaves 400,000 samples after the linear schedule reaches its floor at 100,000 samples.

All collector actions for a batch are selected before any transition in that batch is recorded. This matches the product worker's batch boundary. Policy RNG, training-environment RNG, checkpoint-selection evaluation RNG, and checkpoint-holdout RNG use separate deterministic namespaces. Evaluation uses the exported deterministic actor mean in fresh environments. It never calls `selectAction`, records transitions, resets collectors, or changes the engine.

## Predeclared product gates

A candidate is eligible only if the clean full protocol is complete and every gate passes:

- median paired final success improvement is at least 2 percentage points;
- median paired tail success improvement is at least 2 points;
- median paired success AUC does not regress;
- median peak-to-final drawdown improves by at least 2 points;
- the worst level's median final regression is no worse than 2 points;
- no individual paired run regresses by more than 10 points.

Mean reward is recorded as a secondary metric. The combined candidate is eligible only when its own gate and both single-factor gates pass. This prevents a combined result from hiding a failed individual feature.

## Immutable checkpoint gate

At each fixed evaluation boundary, the harness exports an immutable actor snapshot. A snapshot replaces the candidate only when its success rate on the fixed 48-episode selection suite is strictly higher. Equal rates retain the earlier boundary.

After training, the selected snapshot and final snapshot are compared on a separate 96-episode deterministic holdout suite that was not used for selection. An export-only checkpoint is supported only when all current-default runs collectively satisfy these gates:

- median holdout success improvement is at least 2 percentage points;
- median holdout mean-reward improvement is non-negative;
- the selected snapshot wins on success in at least two thirds of runs;
- the worst level's median success delta is non-negative;
- no run loses more than 5 success points.

This gate can support only a separately labeled immutable policy export. It does not test or justify restoring a live trainer, rewinding on pause, or restoring optimizer, replay, rollout, RNG, environment, counter, or metric state. If the gate is insufficient or fails, checkpoint behavior stays disabled.

## Durable evidence

Each invocation creates a new timestamped result directory and refuses to reuse it. Every selection evaluation is written immediately under `raw/`, including per-episode seeds and outcomes plus all PPO diagnostics since the previous boundary. Every improved immutable policy is written under `checkpoints/`. Each run also writes a disjoint selected-versus-final holdout comparison and a run summary. Atomic `manifest.json`, `progress.json`, and final `summary.json` files make interrupted runs explicit without discarding completed raw evidence.

Use `--output=/absolute/new/path` to choose another new result directory. A full run refuses a dirty source unless `--allow-dirty` is supplied; any dirty run is marked non-gating.

Full and smoke output directories, raw traces, progress snapshots, and experimental model checkpoints are ignored under the repository `results/` directory. Run decision-grade evidence into a durable external artifact location or `/tmp`, then retain only the manifest, final summary, compact per-run summaries, and integrity metadata needed for review. Do not stage bulk raw output in a product PR.

For a quick harness check:

```sh
npm run benchmark:ppo-collapse:smoke -- --output=/tmp/ppo-collapse-smoke
```

Smoke mode uses one level, one seed, 2,048 samples, and two-episode selection and holdout suites. Its gates always report `insufficient-protocol`.

The gate formulas also have synthetic exact-threshold, near-threshold failure, insufficiency, attribution, and checkpoint-verdict coverage:

```sh
npm run test:ppo-collapse-gates
```

The retained manifests, curated summaries, per-run evaluation summaries, aggregate calculations, gate verdicts, current-default equivalence, and archive inventories are independently rebuilt and checked with:

```sh
npm run test:ppo-collapse-evidence
```

The completed decision-grade evidence and its interpretation are archived in `results/` and summarized in `RESULTS.md`.
