# Train-a-Robot PyTorch reference

This directory is an isolated local research harness. It does not run in the
browser product and does not communicate with a server. Its purpose is to
compare the browser's TypeScript PPO implementation with a vectorized PyTorch
reference under an environment contract verified by Golden Traces.

The supported scope is intentionally narrow: TurtleBot 3, levels 2 and 4, and
the explicit arena presets exported in `fixtures/golden-traces.json`. This is
not a second product runtime. A result found here still needs confirmation in
the browser implementation before it becomes a product default.

## What is verified

`tools/generate_golden.ts` drives the product's real TypeScript environment and
exports deterministic traces. The Python tests compare the following values at
every step:

- robot pose, heading, elapsed time, and previous command;
- all 60 LiDAR readings;
- goal pose and moving-obstacle poses;
- reward, termination/truncation, success, and end reason.

The fixtures cover levels 2 and 4 in the `legacy` (1 x 1 m), `legacyWide`
(1.6 x 1 m), `compact` (4 x 2 m), and `standard` (6 x 3 m) arenas. The tests
regenerate the fixtures, so a browser-environment change cannot silently leave
the Python contract stale.

## Setup and gates

Run these commands from this directory:

```bash
uv sync --locked --group dev
uv run ruff check src tests tools
uv run pytest
uv run tar-pytorch info
```

The root repository's Node dependencies must be installed for Golden Trace
regeneration because the generator imports the product TypeScript modules.
The committed gate at the time of the first measurements was 19 passing tests.

## Reproduce the committed measurements

The JavaScript baseline uses the browser PPO defaults and eight environments:

```bash
node --experimental-strip-types tools/profile_js.ts \
  --level=2 --arena=6x3 --environments=8 --samples=8192 \
  --output=results/js-profile-l2.json
node --experimental-strip-types tools/profile_js.ts \
  --level=4 --arena=6x3 --environments=8 --samples=8192 \
  --output=results/js-profile-l4.json
```

The matched PyTorch measurements preserve the same rollout, minibatch, epoch,
network, and environment counts:

```bash
for level in 2 4; do
  uv run tar-pytorch benchmark --level "$level" --arena standard --device cpu \
    --seed 991 --samples 8192 --environments 8 --rollout-samples 512 \
    --minibatch-size 64 --epochs 4 --hidden-size 32 --hidden-depth 2 \
    --threads 2 --output "results/pytorch-cpu-matched-l${level}.json"
done
```

The vector-batched comparison changes only the number of environments and
rollout geometry. It keeps the 64-sample minibatch, so its extra update work is
included in wall-clock throughput:

```bash
for level in 2 4; do
  uv run tar-pytorch benchmark --level "$level" --arena standard --device cpu \
    --seed 991 --samples 8192 --environments 128 --rollout-samples 4096 \
    --minibatch-size 64 --epochs 4 --hidden-size 32 --hidden-depth 2 \
    --threads 2 --output "results/pytorch-cpu-batched-l${level}.json"
done
```

The `pytorch-cpu-throughput-*` results use a 512-sample minibatch. They are an
engineering throughput ceiling, not an apples-to-apples PPO comparison.

The one-seed learning sanity checks are reproducible with:

```bash
for level in 2 4; do
  uv run tar-pytorch train --level "$level" --arena standard --device cpu \
    --seed 29 --samples 65536 --environments 8 --rollout-samples 512 \
    --minibatch-size 64 --epochs 4 --hidden-size 32 --hidden-depth 2 \
    --threads 2 --eval-interval 16384 --eval-episodes 24 \
    --output "results/pytorch-learning-l${level}-seed29.json"
done

uv run python tools/summarize_results.py
```

## Result interpretation

The compact machine-readable report is `results/summary.json`. These are
single-host, single-run measurements. Small differences are not evidence of a
better algorithm. In particular:

- the matched PyTorch path was slower than JavaScript;
- 128 vector environments with a 4,096-sample rollout were about 1.5-1.8 x as
  fast end-to-end while retaining the 64-sample minibatch;
- the larger 512-sample minibatch reached much higher throughput but changes
  PPO optimization and must not be presented as a direct runtime win;
- the 65,536-sample learning runs are smoke evidence, not a multi-seed model
  comparison.

## CUDA status

The main project intentionally locks the CPU PyTorch wheel through the explicit
`pytorch-cpu` index. The separate `cuda/` uv project locks the matching official
`torch==2.13.0+cu130` build from
`https://download.pytorch.org/whl/cu130`; it does not alter the CPU lock.

Create or refresh the repo-local CUDA environment with:

```bash
UV_CACHE_DIR="$PWD/cuda/.uv-cache" uv sync --project cuda --locked
PYTHONPATH="$PWD/src" UV_CACHE_DIR="$PWD/cuda/.uv-cache" \
  uv run --project cuda --locked python -m train_a_robot_pytorch.cli info
```

The CUDA commands use `python -m` plus `PYTHONPATH` because the small CUDA
project owns only the alternate binary dependency lock. The harness source
continues to live in the parent project.

Every CUDA benchmark below used `--cuda-memory-fraction 0.2`. The maximum
PyTorch allocator reservation was 26 MiB. A live `nvidia-smi` sample showed 222
MiB for the benchmark process while another process retained its
2,234 MiB allocation and 4,007 MiB remained free.

### Controlled CPU versus CUDA result

Both devices ran the same PyTorch 2.13 code, seed, sample budget, PPO settings,
and evaluation set. Wall-clock timing synchronizes CUDA before and after each
update so asynchronous kernels cannot make CUDA appear artificially fast.

| Level | Geometry | CPU steps/s | CUDA steps/s | CUDA / CPU |
| --- | --- | ---: | ---: | ---: |
| 2 | 8 env / 512 rollout | 4,398 | 1,737 | 0.39 x |
| 2 | 128 env / 4,096 rollout | 9,021 | 3,982 | 0.44 x |
| 4 | 8 env / 512 rollout | 4,369 | 1,660 | 0.38 x |
| 4 | 128 env / 4,096 rollout | 8,086 | 3,857 | 0.48 x |

The GPU is slower for this small-network workload. The environment still
performs scalar collision candidates and frequent host-visible control flow.
Kernel launch and synchronization overhead dominate the useful matrix work.
The network-size crossover below shows exactly when larger matrix work changes
that result.

The 65,536-sample, one-seed learning sanity result was:

| Level | Geometry | CPU final / AUC | CUDA final / AUC |
| --- | --- | ---: | ---: |
| 2 | 8 env / 512 rollout | 62.5% / 47.4% | 58.3% / 46.9% |
| 2 | 128 env / 4,096 rollout | 29.2% / 18.2% | 29.2% / 25.5% |
| 4 | 8 env / 512 rollout | 33.3% / 14.6% | 12.5% / 10.9% |
| 4 | 128 env / 4,096 rollout | 25.0% / 17.7% | 20.8% / 10.9% |

These learning differences are not a claim that CPU learns better. CPU and
CUDA random-number streams and kernels are not bit-identical, and one seed with
24 evaluation episodes is noisy. The valid performance conclusion is the large
and consistent wall-clock disadvantage of CUDA here.

Short deterministic environment traces verify numerical result parity. Across
256 transitions per level, termination and end-reason mismatches were zero.
Maximum observation error was `4.95e-6` on level 2 and `1.03e-5` on level 4;
maximum reward error was `8.59e-5`. Longer trajectories naturally diverge near
collision boundaries because small floating-point differences compound, so
they should be compared semantically rather than bit-for-bit.

Reproduce the CUDA matched benchmark and parity gate with:

```bash
PYTHONPATH="$PWD/src" UV_CACHE_DIR="$PWD/cuda/.uv-cache" \
  uv run --project cuda --locked python -m train_a_robot_pytorch.cli benchmark \
  --level 2 --arena standard --device cuda --cuda-memory-fraction 0.2 \
  --seed 991 --samples 8192 --environments 8 --rollout-samples 512 \
  --minibatch-size 64 --epochs 4 --hidden-size 32 --hidden-depth 2 --threads 2

PYTHONPATH="$PWD/src" UV_CACHE_DIR="$PWD/cuda/.uv-cache" \
  uv run --project cuda --locked python -m train_a_robot_pytorch.cli parity \
  --level 2 --arena standard --seed 991 --environments 8 --steps 32 \
  --cuda-memory-fraction 0.2
```

All raw controlled measurements and the combined report are committed under
`results/`. Regenerate `results/summary.json` with
`uv run python tools/summarize_results.py` in the CPU project.

## Network-size CPU/GPU crossover

The crossover holds every PPO setting fixed and changes only hidden width and
depth. Both backends use four epochs and a 64-sample minibatch. Level 2 and
8,192 environment samples are used for the throughput point.

| Network | Total parameters | 8 env CPU/GPU | 8 env ratio | 128 env CPU/GPU | 128 env ratio |
| --- | ---: | ---: | ---: | ---: | ---: |
| 64 x 64 | 16,965 | 4,445 / 1,774 | 0.40 x | 8,594 / 3,896 | 0.45 x |
| 256 x 256 x 256 | 297,733 | 3,188 / 1,759 | 0.55 x | 5,407 / 3,838 | 0.71 x |
| 512 x 512 x 512 | 1,119,749 | 1,819 / 1,688 | 0.93 x | 2,323 / 3,454 | 1.49 x |
| 1024 x 1024 x 1024 | 4,336,645 | 505 / 1,655 | 3.27 x | 587 / 3,394 | 5.78 x |

The crossover is workload-dependent:

- with the browser-like 8-environment/512-sample geometry, CUDA becomes faster
  only somewhere above 512 x 512 x 512;
- with 128 environments and a 4,096-sample rollout, CUDA crosses between
  256 x 256 x 256 and 512 x 512 x 512;
- the minibatch remains 64 in both geometries. The 128-environment variant is
  not a larger-update shortcut; it performs all resulting minibatches.

Per-process `nvidia-smi pmon` measurements showed only 10-22% mean SM
utilization for these short throughput points, with a 42% maximum. Maximum
process framebuffer use rose from 222 MiB at 64 x 64 to 308 MiB at 1024 x 3;
the PyTorch allocator itself peaked below 92 MiB. The crossover is compute
amortization, not a VRAM limit.

## Is network capacity the learning bottleneck?

No. A separate CPU-only matrix isolates capacity across seeds 17, 29, and 47.
Every run uses 65,536 samples, 8 environments, a 512-sample rollout, four PPO
epochs, a 64-sample minibatch, and the same deterministic 48-episode evaluation
suite (`eval-seed=60000`). The success-rate resolution is 1/48, or 2.08
percentage points.

| Level | Network | Median final | Worst seed | Median AUC | Mean goals / 48 |
| --- | --- | ---: | ---: | ---: | ---: |
| 2 | 64 x 64 | **66.7%** | **62.5%** | **57.3%** | **31.3** |
| 2 | 256 x 3 | 62.5% | 35.4% | 48.2% | 26.7 |
| 2 | 512 x 3 | 58.3% | 31.3% | 31.3% | 25.0 |
| 4 | 64 x 64 | **39.6%** | 18.8% | **23.2%** | **16.0** |
| 4 | 256 x 3 | 12.5% | 6.3% | 18.8% | 8.7 |
| 4 | 512 x 3 | 22.9% | **20.8%** | 12.5% | 13.0 |

The larger networks do not produce a monotonic quality gain. Level 2 gets
worse and substantially more seed-sensitive as capacity grows. On level 4,
512 x 3 has a slightly better worst seed than 64 x 64, but much worse median
success and AUC. Three seeds are not enough to rank small differences, but they
are enough to reject insufficient network capacity as the primary cause of the
poor learning.

The diagnostic metrics point in the same direction:

- level-4 median final value loss falls from 81.2 at 64 x 64 to 35.6 at 512 x
  3, while median success falls from 39.6% to 22.9%. Better critic fit does not
  solve control quality;
- deterministic action-component saturation remains high, roughly 33-49%, and
  does not improve monotonically with capacity;
- peak-to-final drawdown also has no monotonic relationship with network size.

The next experiments should therefore target horizon/timeout semantics,
observation memory for moving obstacles, reward/advantage scaling, and PPO
update stability. Making the network larger is mostly extra compute here.

Reproduce one capacity point with:

```bash
uv run tar-pytorch train --level 2 --arena standard --device cpu \
  --seed 17 --samples 65536 --environments 8 --rollout-samples 512 \
  --minibatch-size 64 --epochs 4 --hidden-size 64 --hidden-depth 2 \
  --threads 2 --eval-interval 16384 --eval-episodes 48 --eval-seed 60000
```

`tools/summarize_capacity.py` produces `results/capacity-summary.json`, which
includes each seed, Wilson intervals for the finite evaluation suite,
peak-to-final drawdown, value loss, end reasons, and action saturation. Run it
before `tools/summarize_results.py` when regenerating all reports.
