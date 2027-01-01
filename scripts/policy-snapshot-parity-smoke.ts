import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../lib/config.ts";
import { densePolicyOutput, outputMajorDenseLayerSnapshot, POLICY_SNAPSHOT_SCHEMA_VERSION } from "../lib/policy-snapshot.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { leaderboardArtifactFixture } from "./leaderboard-test-fixture.ts";

const require = createRequire(import.meta.url);
const tf = require("@tensorflow/tfjs-core") as typeof import("@tensorflow/tfjs-core");
require("@tensorflow/tfjs-backend-cpu");
await tf.setBackend("cpu");
await tf.ready();

for (const [algorithmId, seed] of [["ppo", 301], ["dqn", 302]] as const) {
  const config = normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, algorithmId, computeBackend: "cpu" });
  const metadata = leaderboardArtifactFixture({ config, seed }).policy.metadata;
  const random = seededRandom(seed);
  const sizes = [metadata.observationSize, ...metadata.hiddenLayers, metadata.actionSize];
  const tensors: Array<{ kernel: import("@tensorflow/tfjs-core").Tensor2D; bias: import("@tensorflow/tfjs-core").Tensor1D }> = [];
  const layers = sizes.slice(1).map((outputSize, index) => {
    const inputSize = sizes[index];
    const kernelValues = Float32Array.from({ length: inputSize * outputSize }, () => random() * 2 - 1);
    const biasValues = Float32Array.from({ length: outputSize }, () => random() * 0.2 - 0.1);
    tensors.push({ kernel: tf.tensor2d(kernelValues, [inputSize, outputSize]), bias: tf.tensor1d(biasValues) });
    return outputMajorDenseLayerSnapshot(inputSize, outputSize, kernelValues, biasValues);
  });
  const observation = Array.from({ length: metadata.observationSize }, (_, index) => Math.sin(index * 0.17));
  let prediction = tf.tensor2d(observation, [1, observation.length]);
  tensors.forEach(({ kernel, bias }, index) => {
    const next = tf.add<import("@tensorflow/tfjs-core").Tensor2D>(tf.matMul(prediction, kernel), bias);
    prediction.dispose();
    prediction = index === tensors.length - 1 ? next : tf.tanh<import("@tensorflow/tfjs-core").Tensor2D>(next);
    if (prediction !== next) next.dispose();
  });
  const expected = Array.from(await prediction.data());
  const actual = densePolicyOutput({ schemaVersion: POLICY_SNAPSHOT_SCHEMA_VERSION, metadata, layers }, observation);
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-5, `${algorithmId} exported CPU inference differs at output ${index}`));
  prediction.dispose();
  tensors.forEach(({ kernel, bias }) => { kernel.dispose(); bias.dispose(); });
}

console.log("WebGPU policy snapshot CPU-inference parity smoke passed");
