# Advanced training controls

Train a Robot trains inside one dedicated JavaScript Web Worker. The runtime can use the JavaScript CPU engine or a verified hardware WebGPU adapter. Rollout environments are round-robin simulation streams for experience diversity; they are not CPU threads or independent learners.

## Controls and state transitions

| Control | Default | Offered values | Applying while paused |
| --- | --- | --- | --- |
| Compute backend | Auto | Auto, CPU, WebGPU | Keeps the policy contract, but changing backend restarts the runtime and its collectors. Auto selects only a verified hardware adapter. |
| Rollout environments | 4 | 1, 2, 4, 8 | Keeps policy and optimizer. Restarts unfinished environment episodes. PPO drops its partial rollout; DQN keeps shared replay. |
| Optimizer | Adam | Adam, RMSprop | Keeps policy weights. Resets optimizer moments and step. |
| Maximum gradient norm | 0.7 | 0.1 to 2.0 | Keeps policy and optimizer state. |
| Learning-rate decay | Constant | Constant, linear to the configured floor at 100,000 global samples | Keeps policy and optimizer state. |
| Learning-rate floor | 10% of initial rate | 5% to 50% | Keeps policy and optimizer state. It affects only the linear schedule. |
| PPO target KL | 0.010 | Off, or 0.005 to 0.050 | Keeps policy and optimizer state. Stops only the remaining epochs of an oversized PPO update. The next rollout continues normally. |
| PPO minimum sigma | Off | Off, or 0.05 to 0.50 | Keeps policy and optimizer state, clamps learned sigma, and drops the partial rollout. Off retains the numerical `exp(-12)` safety bound. |
| PPO update epochs | 2 | 1 to 8 | Keeps policy and optimizer state. |
| DQN exploration decay | 60,000 samples | 10,000 to 300,000 | Keeps policy and replay while changing the remaining epsilon schedule. |
| LiDAR frame stack | 1 | 1 to 4 | Starts a new policy because the observation width and policy compatibility change. |
| Network size | Balanced | Compact, Balanced, Large | Starts a new policy because tensor shapes change. |

PPO uses separate actor and critic networks plus trainable log-sigma parameters. Its Balanced preset retains the previous `32 × 32` hidden topology. DQN uses one online Q-network and an equally sized target copy. Its Balanced preset retains the previous `64 × 64` hidden topology. The UI remembers exploration and network presets separately for PPO and DQN.

Learning-rate, gradient norm, schedule, and decay-floor changes preserve collected experience. DQN initial epsilon and decay duration can adjust the remaining global-sample schedule while retaining policy and replay. PPO sigma is trainable policy state, so changing its initial value starts a new policy. Changing only its minimum floor keeps weights and optimizer state but drops the partial rollout before the clamp applies. Reward-value or dense/sparse changes preserve weights and optimizer state, but clear PPO rollout or DQN replay because old rewards are incompatible. Algorithm, LiDAR observation width or frame stack, robot action schema, or network topology changes start a new policy. Compatible changes keep the same session and policy version, increment `configVersion`, and add a chart marker.

Pause is acknowledged by the worker before fields become editable. Resume sends one configuration transaction with the expected session and configuration versions. Stale and duplicate control messages cannot partially apply a configuration.

## Runtime metadata

Trainer stats and episode replays include:

- runtime backend (`js-cpu` or `webgpu`);
- session, policy, and configuration versions;
- the sample at which the current configuration was applied;
- environment ID and environment count;
- configuration-change sample and changed parameter IDs;
- observation and action schema versions;
- algorithm, drive model, network preset, hidden layers, tensor widths, and parameter counts.
- arena, scenario, exact level-layout fingerprint, robot, seed, observation-normalization version, and reward-contract version.

PPO trainer stats also retain the latest approximate KL, clip fraction, configured and executed epochs, whether target KL stopped the remaining epochs, learned minimum sigma, policy entropy, and post-update value loss. Both CPU and WebGPU use the same formulas, configured floors, and strict `1.5 × target` stop rule.

Policy metadata accompanies exported snapshots and the networks tested for the best runs. PPO diagnostics remain local training telemetry and are never presented as a test result.

## Benchmark

Command:

```bash
npm run benchmark
```

Reference run on the development machine, 2026-08-27. Values are directional rather than browser guarantees.

The previous one-environment implementation measured a 9,291 steps/s median over three identical 4,096-sample runs. The current one-environment implementation measured 9,147 steps/s in the same workload, a 1.6% regression (within the 5% budget). The product default is four rollout environments; the table is a scaling reference, not a default comparison.

| PPO Balanced, 60 LiDAR rays | Steps/s | Observed transient heap/array-buffer delta |
| --- | ---: | ---: |
| 1 environment | 9,147 | GC-dependent; not a stable memory metric |
| 2 environments | 6,726 | GC-dependent; not a stable memory metric |
| 4 environments | 6,330 | GC-dependent; not a stable memory metric |
| 8 environments | 6,493 | GC-dependent; not a stable memory metric |

Full simulation throughput fell by about one third at 2 to 8 environments in this run. Environment count is therefore a diversity control, not a speed control. The learner remains shared and is the bottleneck.

Representative maximum settings (8 environments, 360 LiDAR rays):

| Algorithm / topology | Steps/s | Trainable parameters | Auxiliary parameters |
| --- | ---: | ---: | ---: |
| PPO Large (`64 × 64`) | 949 | 55,365 | 0 |
| DQN Large (`128 × 128`) | 1,797 | 64,263 | 64,263 target-copy parameters |

At 360 rays, the fixed DQN replay arrays require about 33.4 MiB for current and next observations. Network parameters plus Adam moments remain below roughly 2.1 MiB for the largest offered DQN topology. In-flight replay frames add workload-dependent memory; the bounded presets and maximum of eight environments avoid arbitrary browser-memory growth.
