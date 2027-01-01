// The network learns one point, and the optimizer's state can be saved and restored.
import { NeuralNetwork } from "../lib/neural.ts";
import { createOptimizer, optimizerStateMagnitude } from "../lib/optimizer.ts";

let networkSeed = 7;
const random = () => {
  networkSeed = (networkSeed * 16807) % 2147483647;
  return networkSeed / 2147483647;
};
const network = new NeuralNetwork([2, 8, 1], random);
const networkOptimizer = createOptimizer("adam");
const input = [0.25, -0.4];
const target = 0.7;
for (let epoch = 0; epoch < 250; epoch += 1) {
  const pass = network.forward(input);
  const output = pass.activations.at(-1)?.[0] ?? 0;
  const gradient = network.createGradient();
  network.backward(pass, [output - target], gradient);
  networkOptimizer.step(network.parameterGroups(gradient), { learningRate: 0.01, samples: 1, maxGradientNorm: 0.7 });
}
const prediction = network.output(input)[0];
if (Math.abs(prediction - target) > 0.05) throw new Error(`Network failed to learn the smoke target: ${prediction}`);
const optimizerSnapshot = networkOptimizer.snapshot();
const restoredOptimizer = createOptimizer("adam");
restoredOptimizer.restore(optimizerSnapshot);
if (restoredOptimizer.snapshot().step !== optimizerSnapshot.step
  || Math.abs(optimizerStateMagnitude(restoredOptimizer.snapshot()) - optimizerStateMagnitude(optimizerSnapshot)) > 1e-12) {
  throw new Error("Optimizer snapshot/restore did not preserve state");
}
networkOptimizer.resetState();
if (networkOptimizer.snapshot().step !== 0 || optimizerStateMagnitude(networkOptimizer.snapshot()) !== 0) {
  throw new Error("Optimizer resetState did not clear moments and step");
}

console.log("Neural network passed");
