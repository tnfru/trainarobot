import * as tf from "@tensorflow/tfjs-core";

import { outputMajorDenseLayerSnapshot, type DenseLayerSnapshot } from "./policy-snapshot.ts";

type DenseLayer = {
  kernel: tf.Variable<tf.Rank.R2>;
  bias: tf.Variable<tf.Rank.R1>;
};

/** A training batch as one tensor, one row per observation or action. */
export function rowTensor(rows: readonly (readonly number[])[], width: number) {
  return tf.tensor2d(rows as number[][], [rows.length, width]);
}

/** lib/neural.ts on the GPU: the same layers, drawn from the same random numbers. */
export class TensorDenseNetwork {
  readonly parameters: readonly tf.Variable[];
  private readonly layers: readonly DenseLayer[];
  private disposed = false;

  constructor(sizes: readonly number[], random: () => number, trainable = true) {
    if (sizes.length < 2 || sizes.some((size) => !Number.isInteger(size) || size <= 0)) {
      throw new Error("A dense network needs at least two positive integer layer widths");
    }

    this.layers = sizes.slice(1).map((outputSize, layerIndex) => {
      const inputSize = sizes[layerIndex];
      const limit = Math.sqrt(6 / (inputSize + outputSize));
      const values = new Float32Array(inputSize * outputSize);

      // Consume randomness in the CPU engine's output-major edge order, then
      // place each edge in TensorFlow's [input, output] row-major kernel.
      for (let outputIndex = 0; outputIndex < outputSize; outputIndex += 1) {
        for (let inputIndex = 0; inputIndex < inputSize; inputIndex += 1) {
          values[inputIndex * outputSize + outputIndex] = (random() * 2 - 1) * limit;
        }
      }

      return tf.tidy(() => ({
        kernel: tf.variable(tf.tensor2d(values, [inputSize, outputSize]), trainable),
        bias: tf.variable(tf.zeros([outputSize]), trainable),
      }));
    });
    this.parameters = this.layers.flatMap(({ kernel, bias }) => [kernel, bias]);
  }

  predict(input: tf.Tensor2D) {
    if (this.disposed) throw new Error("Cannot run a disposed tensor network");
    let activation = input;
    this.layers.forEach(({ kernel, bias }, index) => {
      const output = tf.add<tf.Tensor2D>(tf.matMul(activation, kernel), bias);
      activation = index === this.layers.length - 1
        ? output
        : tf.tanh<tf.Tensor2D>(output);
    });
    return activation;
  }

  copyParametersFrom(source: TensorDenseNetwork) {
    if (this.parameters.length !== source.parameters.length) {
      throw new Error("Cannot copy parameters between different network architectures");
    }
    tf.tidy(() => {
      this.parameters.forEach((parameter, index) => {
        if (!tf.util.arraysEqual(parameter.shape, source.parameters[index].shape)) {
          throw new Error("Cannot copy parameters between different network architectures");
        }
        parameter.assign(source.parameters[index]);
      });
    });
  }

  async policyLayers(): Promise<DenseLayerSnapshot[]> {
    if (this.disposed) throw new Error("Cannot snapshot a disposed tensor network");
    return Promise.all(this.layers.map(async ({ kernel, bias }) => {
      const [inputSize, outputSize] = kernel.shape;
      const [kernelValues, biasValues] = await Promise.all([kernel.data(), bias.data()]);
      return outputMajorDenseLayerSnapshot(inputSize, outputSize, kernelValues, biasValues);
    }));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.parameters.forEach((parameter) => parameter.dispose());
  }
}
