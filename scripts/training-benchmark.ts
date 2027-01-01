import { performance } from "node:perf_hooks";
import { networkShapeForConfig } from "../lib/algorithms.ts";
import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig, trainingConfigForAlgorithm } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { DEFAULT_ROBOT_ID, getRobotProfile } from "../lib/robots.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";

const benchmarkLevel = { robot: { x: 0.5, y: 0.5 }, goal: { x: 0.9, y: 0.5 }, obstacles: [] };

function benchmarkRuntime(
  algorithmId: "ppo" | "dqn",
  environmentCount: 1 | 2 | 4 | 8,
  networkPreset: "balanced" | "large",
  steps: number,
  lidarRays = 60,
) {
  let seed = 17;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const baseConfig = trainingConfigForAlgorithm(DEFAULT_TRAINING_CONFIG, algorithmId);
  const networkShape = networkShapeForConfig(algorithmId, networkPreset);
  const config = normalizeTrainingConfig({
    ...baseConfig,
    rolloutEnvironments: environmentCount,
    networkPreset: networkShape.presetId,
    networkDepth: networkShape.depth,
    networkWidth: networkShape.width,
    lidarRays,
  });
  const profile = getRobotProfile(DEFAULT_ROBOT_ID);
  const environments = Array.from({ length: environmentCount }, () => {
    const environment = new RobotEnvironment("custom", random, {
      level: benchmarkLevel,
      training: config,
      robotId: DEFAULT_ROBOT_ID,
    });
    return { environment, observation: environment.reset() };
  });
  const engine = createTrainingEngine({
    ...config,
    observationSize: environments[0].observation.length,
    driveModel: profile.simulationSpec.drive.model,
    random,
  });
  const beforeMemory = process.memoryUsage();
  const started = performance.now();
  for (let sample = 0; sample < steps; sample += 1) {
    const environmentId = sample % environmentCount;
    const slot = environments[environmentId];
    const selectedAction = engine.selectAction(slot.observation, environmentId);
    const result = slot.environment.step(selectedAction.environmentAction);
    engine.recordTransition({
      environmentId,
      observation: slot.observation,
      selectedAction,
      reward: result.reward,
      nextObservation: result.observation,
      terminated: result.terminated,
      truncated: result.truncated,
    });
    slot.observation = result.done ? slot.environment.reset() : result.observation;
  }
  const elapsedMs = performance.now() - started;
  const afterMemory = process.memoryUsage();
  return {
    algorithm: algorithmId,
    environments: environmentCount,
    network: networkPreset,
    lidarRays: config.lidarRays,
    steps,
    stepsPerSecond: Math.round(steps / (elapsedMs / 1_000)),
    elapsedMs: Math.round(elapsedMs),
    heapDeltaMiB: Number(((afterMemory.heapUsed - beforeMemory.heapUsed) / 1_048_576).toFixed(2)),
    arrayBufferDeltaMiB: Number(((afterMemory.arrayBuffers - beforeMemory.arrayBuffers) / 1_048_576).toFixed(2)),
    trainableParameters: engine.metadata().trainableParameterCount,
    auxiliaryParameters: engine.metadata().auxiliaryParameterCount,
  };
}

const environmentBenchmarks = ([1, 2, 4, 8] as const).map((environmentCount) => benchmarkRuntime("ppo", environmentCount, "balanced", 4_096));
const maximumBenchmarks = [
  benchmarkRuntime("ppo", 8, "large", 2_048, 360),
  benchmarkRuntime("dqn", 8, "large", 1_280, 360),
];

console.log(`TRAINING_BENCHMARK ${JSON.stringify({ environmentBenchmarks, maximumBenchmarks })}`);
