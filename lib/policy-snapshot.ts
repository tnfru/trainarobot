import type { PolicyExportMetadata } from "./types.ts";

export const POLICY_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export type DenseLayerSnapshot = {
  inputSize: number;
  outputSize: number;
  /** Output-major weights: outputIndex * inputSize + inputIndex. */
  weights: number[];
  biases: number[];
};

export type PolicySnapshot = {
  schemaVersion: typeof POLICY_SNAPSHOT_SCHEMA_VERSION;
  metadata: PolicyExportMetadata;
  layers: DenseLayerSnapshot[];
};

/** Convert TensorFlow's [input, output] row-major kernel into server inference layout. */
export function outputMajorDenseLayerSnapshot(
  inputSize: number,
  outputSize: number,
  kernelValues: ArrayLike<number>,
  biasValues: ArrayLike<number>,
): DenseLayerSnapshot {
  if (kernelValues.length !== inputSize * outputSize || biasValues.length !== outputSize) throw new Error("Dense layer snapshot shape mismatch");
  const weights = new Array<number>(kernelValues.length);
  for (let outputIndex = 0; outputIndex < outputSize; outputIndex += 1) {
    for (let inputIndex = 0; inputIndex < inputSize; inputIndex += 1) {
      weights[outputIndex * inputSize + inputIndex] = kernelValues[inputIndex * outputSize + outputIndex];
    }
  }
  return { inputSize, outputSize, weights, biases: Array.from(biasValues) };
}

/**
 * The value network next to the actor, for Lesson 6's value map: PPO's critic V(s), or
 * DQN's online network, whose best action value max Q(s, a) stands for V(s). It never goes
 * into a leaderboard artifact, which carries the actor only.
 */
export type ValueSnapshot = PolicySnapshot & { readout: "critic" | "max-q" };

export function densePolicyOutput(snapshot: PolicySnapshot, observation: readonly number[]): number[] {
  let activation = [...observation];
  snapshot.layers.forEach((layer, layerIndex) => {
    const output = new Array<number>(layer.outputSize);
    const outputLayer = layerIndex === snapshot.layers.length - 1;
    for (let outputIndex = 0; outputIndex < layer.outputSize; outputIndex += 1) {
      let sum = layer.biases[outputIndex];
      const offset = outputIndex * layer.inputSize;
      for (let inputIndex = 0; inputIndex < layer.inputSize; inputIndex += 1) {
        sum += layer.weights[offset + inputIndex] * activation[inputIndex];
      }
      output[outputIndex] = outputLayer ? sum : Math.tanh(sum);
    }
    activation = output;
  });
  return activation;
}

export function policySnapshotParameterCount(snapshot: PolicySnapshot): number {
  return snapshot.layers.reduce((count, layer) => count + layer.weights.length + layer.biases.length, 0);
}

/** The expected discounted return the snapshot predicts from `observation`. */
export function snapshotValue(snapshot: ValueSnapshot, observation: readonly number[]): number {
  const output = densePolicyOutput(snapshot, observation);
  return snapshot.readout === "critic" ? output[0] : Math.max(...output);
}
