# Development

`npm run dev` and `npm run build` download the Geist fonts from Google Fonts, so both need
internet access.

## Tests

`npm test` runs everything: checks in Node, a production build and tests in a real
Chromium. It takes about 12 minutes. The scripts in `scripts/*-smoke.*` have no test
framework. Each one is a program that ends with an error if a check fails, so a
single one can be started directly:

```bash
node --experimental-strip-types scripts/discount-factor-smoke.ts
```

| Command | What it covers |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript |
| `npm run test:fast` | The parts that need no browser and finish in seconds |
| `npm test` | The complete suite |
| `npm run test:course` | Lessons only, including their browser tests |
| `npm run test:layout` | Page layout. Needs `npm run dev` in a second terminal |
| `npm run test:webgpu:functional` | WebGPU training on a software adapter |
| `npm run test:webgpu:hardware` | WebGPU training on a real graphics card |

The browser tests look for Chromium in `CHROMIUM_BIN`, then in
`/usr/bin/chromium-browser`, `/usr/bin/chromium` and `/usr/bin/google-chrome`. To use
the version that the project pins:

```bash
npx playwright install chromium
export CHROMIUM_BIN=$(node -p 'require("playwright").chromium.executablePath()')
```

## Gradients and optimizers

`scripts/gradient-check-smoke.ts` is one of the fast parts. It reads its PyTorch values from
`experiments/pytorch/fixtures/optimizer-reference.json`. To compute them again:

```bash
cd experiments/pytorch
uv run python tools/generate_optimizer_reference.py
```

The comparison of the CPU and the WebGPU version is part of `npm run test:webgpu:functional`,
which `npm test` does not run.

## Measured numbers in the lessons

The lesson texts quote results of real training runs. A change to the simulation, the
reward, the network or the optimizer changes them. `scripts/course-run-smoke.ts` then
fails until the measurements are repeated:

```bash
npm run benchmark:course -- learning-rate
npm run checkpoints:course
```

The second command regenerates the trained policies that the start page and the
lessons load. It requires a clean Git working tree.

## Training speed

The README quotes two measured values:

- **Steps per second.** The lab shows the value on the Train tab, next to "Simulation". Three
  fresh runs on Stone garden with the default settings showed 3,411, 3,488 and 3,548 after
  15 seconds. They ran on a cloud machine with four cores of an Intel Xeon at 2.1 GHz, in
  headless Chromium 159, against the production build, on the CPU with four simulation
  workers.
- **Network size.** `npm run benchmark` prints 6,501 trainable parameters for the default
  PPO network with 60 laser rays. The count includes the second network that PPO uses only
  while learning, to judge situations.

`npm run benchmark` also measures the speed in Node, on a floor without obstacles and
without workers. Its values are higher and cannot be compared with those of the browser.

## Measurements and experiments

Numbers such as `#35` in comments and notes refer to issues of the private repository in
which the project was developed. Commit hashes in the results refer to it as well.

Numbers such as `#35` in comments and notes, and commit hashes in results, refer to the
issues and the history of the private repository in which the project was developed.

| Directory | Content |
| --- | --- |
| `experiments/course` | Measurements behind the lessons and medals |
| `experiments/ppo-collapse-current-regime` | Whether late training collapses, with rules fixed in advance |
| `experiments/ppo-target-kl` | The limit on policy change per update |
| `experiments/horizon-sweep` | Episode length |
| `experiments/office-generalization` | Training on one office floor, testing on others |
| `experiments/pytorch` | A PyTorch version of the environment, checked against the browser code |
| `benchmarks/wasm` | The rejected WebAssembly version of the laser simulation |
