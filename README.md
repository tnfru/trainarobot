# Train a Robot

[![The lab after one minute of training: the robot drives to the goal on a floor with three blocks, success rate 77 percent](docs/images/lab.jpg)](https://trainarobot.run)

**Try it: [trainarobot.run](https://trainarobot.run)**

Train a Robot is a reinforcement learning lab that runs in the browser. A simulated robot
on a 2D floor learns from scratch to drive to a goal, with PPO or DQN. Simulation, training
and rendering run on your own machine without any setup. The site is a folder of finished
files on GitHub Pages. Your training, tests and results stay in your browser unless you
share them.

Ten short lessons teach one idea each and need no prior knowledge. The lab opens all
settings, seven floors, five robot models and a level editor.

What is unusual about it:

- **PPO and DQN without a machine learning library.** Networks, gradients and optimizers of
  the CPU version are plain TypeScript, checked against
  [numerical derivatives and PyTorch](#how-the-learning-code-is-checked). Only the version
  for the graphics card uses TensorFlow.js.
- **Four robots collect experience at once.** By default, four Web Workers drive in
  parallel, and a fifth learns from all of them.
- **WebGPU has to be faster to be used.** The page times it against the CPU first.
- **Your best runs are tested, not counted from training.** The network stops learning and
  drives 250 fixed episodes. The results stay in your browser.

## How it works

**Learning.** The robot senses distances with a simulated laser scanner and knows the
direction of the goal. A neural network turns this into speed and steering.
PPO (Proximal Policy Optimization) learns in
[`ppo-cpu-engine.ts`](lib/ppo-cpu-engine.ts) and DQN (Deep Q-Network) in
[`dqn-cpu-engine.ts`](lib/dqn-cpu-engine.ts). Their formulas and default settings are in
[`ppo.ts`](lib/ppo.ts) and [`dqn.ts`](lib/dqn.ts). The network with its gradients is in
[`neural.ts`](lib/neural.ts), the optimizers are in [`optimizer.ts`](lib/optimizer.ts).

**Workers.** [`trainer.worker.ts`](workers/trainer.worker.ts) holds the network and
learns. Several copies of [`rollout.worker.ts`](workers/rollout.worker.ts) simulate the
driving in parallel, using [`environment.ts`](lib/environment.ts).

**WebGPU.** [`ppo-webgpu-engine.ts`](lib/ppo-webgpu-engine.ts) and
[`dqn-webgpu-engine.ts`](lib/dqn-webgpu-engine.ts) are a second version of the training,
built on TensorFlow.js. They use the same formulas and settings. In automatic mode, the page
first times how long each version takes to choose the next actions for the parallel robots,
and the faster one takes over. Only this step is timed, not the learning update. If WebGPU is
missing or fails to start, training stays on the CPU. The lessons always use the CPU, so that
their results can be compared.

**Best runs.** [`leaderboard-evaluator.ts`](lib/leaderboard-evaluator.ts) drives the same 250
episodes with every network, with the same rewards, in
[its own worker](workers/leaderboard-test.worker.ts).
[`local-leaderboard.ts`](lib/local-leaderboard.ts) keeps the ten best results per ranking
for the same floor, robot and algorithm in the browser's local storage.

**Size and speed.** The default PPO network has 6,501 trainable parameters. On a cloud
machine with four cores at 2.1 GHz, Chromium 159 trained it at about 3,500 steps per
second on the CPU. One step is 0.08 seconds of driving, so each second of training covers
between four and five minutes on the floor.
[How this was measured](docs/development.md#training-speed)

## How the learning code is checked

[`gradient-check-smoke.ts`](scripts/gradient-check-smoke.ts) compares the gradients of PPO
and DQN with central differences, one parameter at a time. All 1,905 derivatives agree to
within 1e-9, on both sides of the PPO clipping and of the Huber loss. Adam and RMSprop have to
take the same steps as in PyTorch, including the limit on the gradient norm. A separate
[browser test](scripts/webgpu-runtime-gate.worker.ts) trains the CPU and the WebGPU version on
the same data and compares the resulting networks. There, TensorFlow.js derives the gradients
of the WebGPU version automatically.

## What was difficult

**The same seed does not give the same run everywhere.** A seed fixes all random choices of a
run. Even so, Node and Chromium round the last bit of functions such as `sin` and `atan2`
differently, and over thousands of steps the robots drift apart. A shared replay therefore
stores the recorded positions instead of simulating the run again.

**One training run proves little.** With identical settings, five seeds reached the
goal in 0, 43, 58, 65 and 70 percent of their last 100 attempts
([measurement](experiments/course/seeds/README.md)). The statements in the lessons
were therefore checked on five seeds, and one lesson is about this effect.

**WebAssembly was not worth it.** A WebAssembly version of the laser simulation was
31.9 percent faster with one worker in Chromium, but only 2.8 to 4.1 percent faster in
Firefox. Before measuring, the bar had been set at 25 percent in every case and in both
browsers. The code was removed, the
[measurements](benchmarks/wasm/results/20260831T131926966Z-0bbd589f0737-gate/decision.md)
stayed.

## Run and test

You need Node 22.13 or newer. The tests also need Chromium or Chrome.

```bash
npm ci
npm run dev    # http://localhost:3000
npm run build  # the finished site in dist/client
npm test       # everything, about 12 minutes
```

The site is built with React and [vinext](https://www.npmjs.com/package/vinext), which runs
Next.js apps on Vite. The tests are plain
programs without a test framework. In 12 minutes they cover the simulation, the learning code,
a production build, and all ten lessons and the lab in a real Chromium.

The site works without configuration. [Publishing the site](docs/deployment.md) describes
the way to GitHub Pages, [Development](docs/development.md) how to run single tests and
repeat the measurements.

## Limits

The dimensions, speeds and sensors of the robots come from published sources, but no trained
network has been tested on a real robot. Train a Robot is for learning and simulation only.
Results may be inaccurate and must not be used for safety-critical or real robot operation.

Train a Robot is not an offering of a robot manufacturer, not official hardware documentation
and not a simulation backed by a manufacturer.

## More

- [Lessons and challenges](docs/levels.md), [robots](docs/robot-profiles.md) and [training settings](docs/advanced-training.md)
- [Course design](docs/design/vision.md), the plan the lessons were built from

## Licence

[Apache License 2.0](LICENSE). Fonts, packages and the sources of the robot data are
listed in [Third-party material](docs/third-party.md).
