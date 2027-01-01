import type { OptimizerParameterGroup } from "./optimizer.ts";
import type { DenseLayerSnapshot } from "./policy-snapshot.ts";

export type ForwardPass = { activations: number[][] };
export type NetworkGradient = { weights: Float64Array[]; biases: Float64Array[] };

export class NeuralNetwork {
  private readonly sizes: number[];
  private readonly weights: Float64Array[];
  private readonly biases: Float64Array[];

  constructor(sizes: number[], random = Math.random) {
    this.sizes = sizes;
    this.weights = [];
    this.biases = [];

    for (let layer = 1; layer < sizes.length; layer += 1) {
      const inputSize = sizes[layer - 1];
      const outputSize = sizes[layer];
      const limit = Math.sqrt(6 / (inputSize + outputSize));
      const weights = new Float64Array(inputSize * outputSize);
      for (let index = 0; index < weights.length; index += 1) weights[index] = (random() * 2 - 1) * limit;
      this.weights.push(weights);
      this.biases.push(new Float64Array(outputSize));
    }
  }

  forward(input: number[]): ForwardPass {
    const activations: number[][] = [input];
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      const previous = activations[layer];
      const outputSize = this.sizes[layer + 1];
      const inputSize = this.sizes[layer];
      const output = new Array<number>(outputSize);
      const isOutput = layer === this.weights.length - 1;

      for (let out = 0; out < outputSize; out += 1) {
        let sum = this.biases[layer][out];
        const offset = out * inputSize;
        for (let inputIndex = 0; inputIndex < inputSize; inputIndex += 1) sum += this.weights[layer][offset + inputIndex] * previous[inputIndex];
        output[out] = isOutput ? sum : Math.tanh(sum);
      }
      activations.push(output);
    }
    return { activations };
  }

  output(input: number[]) {
    const pass = this.forward(input);
    return pass.activations[pass.activations.length - 1];
  }

  copyParametersFrom(source: NeuralNetwork) {
    if (this.sizes.length !== source.sizes.length || this.sizes.some((size, index) => size !== source.sizes[index])) {
      throw new Error("Cannot copy parameters between different network architectures");
    }
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      this.weights[layer].set(source.weights[layer]);
      this.biases[layer].set(source.biases[layer]);
    }
  }

  createGradient(): NetworkGradient {
    return {
      weights: this.weights.map((weights) => new Float64Array(weights.length)),
      biases: this.biases.map((biases) => new Float64Array(biases.length)),
    };
  }

  parameterGroups(gradient: NetworkGradient): OptimizerParameterGroup[] {
    if (gradient.weights.length !== this.weights.length || gradient.biases.length !== this.biases.length) {
      throw new Error("Network gradient has the wrong number of layers");
    }
    return this.weights.flatMap((weights, layer) => [
      { parameters: weights, gradient: gradient.weights[layer] },
      { parameters: this.biases[layer], gradient: gradient.biases[layer] },
    ]);
  }

  parameterSnapshot() {
    return this.weights.flatMap((weights, layer) => [weights.slice(), this.biases[layer].slice()]);
  }

  policyLayers(): DenseLayerSnapshot[] {
    return this.weights.map((weights, layer) => ({
      inputSize: this.sizes[layer],
      outputSize: this.sizes[layer + 1],
      weights: Array.from(weights),
      biases: Array.from(this.biases[layer]),
    }));
  }

  backward(pass: ForwardPass, outputGradient: number[], gradient: NetworkGradient) {
    let delta = outputGradient;

    for (let layer = this.weights.length - 1; layer >= 0; layer -= 1) {
      const inputActivation = pass.activations[layer];
      const outputSize = this.sizes[layer + 1];
      const inputSize = this.sizes[layer];

      for (let out = 0; out < outputSize; out += 1) {
        gradient.biases[layer][out] += delta[out];
        const offset = out * inputSize;
        for (let inputIndex = 0; inputIndex < inputSize; inputIndex += 1) gradient.weights[layer][offset + inputIndex] += delta[out] * inputActivation[inputIndex];
      }

      if (layer === 0) continue;
      const previousDelta = new Array<number>(inputSize).fill(0);
      for (let inputIndex = 0; inputIndex < inputSize; inputIndex += 1) {
        let sum = 0;
        for (let out = 0; out < outputSize; out += 1) sum += this.weights[layer][out * inputSize + inputIndex] * delta[out];
        const activation = inputActivation[inputIndex];
        previousDelta[inputIndex] = sum * (1 - activation * activation);
      }
      delta = previousDelta;
    }
  }
}
